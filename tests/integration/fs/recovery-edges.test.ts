import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SafeFileJournal,
  SafeFileRecovery,
  SafeFileStore,
  createFileManifest,
  sha256Digest,
  type AuthorizedRoot,
  type OperationId,
  type OperationRecord,
  type OperationResourceRef,
  type StagingHandle,
  type WorkflowPersistence,
} from '../../../src/index.js';
import {
  createSequentialIdGenerator,
  createTempDir,
  openTestWorkflow,
  removeTempDir,
  seedWorkflow,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { FIXED_TIMESTAMP, testId, testUuid, unwrap } from '../../helpers/fixtures.js';
import {
  createTempFsRoot,
  wrapFileSystem,
  type TempFsRoot,
} from '../../helpers/fs-fixtures.js';

interface EdgeFixture {
  readonly clock: TestClock;
  readonly dbDir: string;
  readonly temp: TempFsRoot;
  readonly persistence: WorkflowPersistence;
  readonly store: SafeFileStore;
  readonly root: AuthorizedRoot;
  readonly journal: SafeFileJournal;
  readonly recovery: SafeFileRecovery;
  cleanup(): void;
}

async function createEdgeFixture(
  fsOverrides?: Parameters<typeof wrapFileSystem>[0],
): Promise<EdgeFixture> {
  const clock = new TestClock();
  const dbDir = createTempDir('dfc-safe-edge-db-');
  const temp = createTempFsRoot('dfc-safe-edge-');
  const persistence = await openTestWorkflow(dbDir, join(dbDir, 'workflow'), clock);
  seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
  const fs = fsOverrides === undefined ? undefined : wrapFileSystem(fsOverrides);
  const store = new SafeFileStore(fs === undefined ? {} : { fs });
  const root = unwrap(await store.authorizeRoot(temp.path));
  const journal = new SafeFileJournal({
    store,
    operations: persistence.operations,
    root,
    clock,
  });
  const recovery = new SafeFileRecovery({
    store,
    operations: persistence.operations,
    root,
    clock,
    ids: createSequentialIdGenerator(2_500),
  });
  return {
    clock,
    dbDir,
    temp,
    persistence,
    store,
    root,
    journal,
    recovery,
    cleanup(): void {
      try {
        persistence.connection.close();
      } catch {
        // already closed
      }
      temp.cleanup();
      removeTempDir(dbDir);
    },
  };
}

let edgeCounter = 0;

function seedOperation(
  persistence: WorkflowPersistence,
  options: {
    readonly key: string;
    readonly resources: readonly OperationResourceRef[];
    readonly finalState?: 'in_progress' | 'recovery_required' | 'failed' | 'succeeded';
    readonly operationId?: OperationId;
    readonly marker?: string;
  },
): OperationRecord {
  edgeCounter += 1;
  const operationId = options.operationId ?? (testUuid(9_000 + edgeCounter) as OperationId);
  const marker = options.marker ?? `dfc:file_publish:${operationId}`;
  const created = unwrap(
    persistence.operations.createOrGet({
      id: operationId,
      idempotencyKey: options.key,
      kind: 'file_publish',
      workflowId: testId.workflow(1),
      nodeId: null,
      requestDigest: sha256Digest.sha256Hex(options.key),
      payload: { key: options.key },
      callMarker: marker,
      createdAt: FIXED_TIMESTAMP,
    }),
  ).operation;
  let current = unwrap(
    persistence.operations.transition({
      operationId: created.id,
      expectedRevision: created.revision,
      to: 'in_progress',
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
  if (options.resources.length > 0) {
    current = unwrap(
      persistence.operations.updateOwnedResources({
        operationId: current.id,
        expectedRevision: current.revision,
        ownedResources: options.resources,
        updatedAt: FIXED_TIMESTAMP,
      }),
    );
  }
  const finalState = options.finalState ?? 'recovery_required';
  if (finalState === 'in_progress') return current;
  if (finalState === 'succeeded') {
    return unwrap(
      persistence.operations.transition({
        operationId: current.id,
        expectedRevision: current.revision,
        to: 'succeeded',
        updatedAt: FIXED_TIMESTAMP,
      }),
    );
  }
  return unwrap(
    persistence.operations.transition({
      operationId: current.id,
      expectedRevision: current.revision,
      to: finalState,
      updatedAt: FIXED_TIMESTAMP,
      ...(finalState === 'recovery_required'
        ? {
            lastError: {
              code: 'RECOVERY_REQUIRED' as const,
              params: { operationId: current.id, reason: 'unknown_outcome' as const },
            },
          }
        : {}),
    }),
  );
}

async function prepareStagedOperation(
  fx: EdgeFixture,
  options: {
    readonly key: string;
    readonly files: Readonly<Record<string, string>>;
    readonly destination: string;
    readonly finalState?: 'in_progress' | 'recovery_required' | 'failed' | 'succeeded';
  },
): Promise<{
  readonly operation: OperationRecord;
  readonly operationId: OperationId;
  readonly marker: string;
  readonly stagingId: string;
  readonly handle: StagingHandle;
  readonly hash: string;
}> {
  edgeCounter += 1;
  const operationId = testUuid(9_500 + edgeCounter) as OperationId;
  const marker = `dfc:file_publish:${operationId}`;
  const plan = unwrap(
    await fx.store.allocateStaging(fx.root, { operationId, marker }),
  );
  const handle = unwrap(await fx.store.createStaging(fx.root, plan));
  for (const [relativePath, content] of Object.entries(options.files)) {
    unwrap(await fx.store.writeStagingFile(fx.root, handle, relativePath, content));
  }
  const manifest = unwrap(await fx.store.scanStaging(fx.root, handle));
  const hash = fx.store.manifestHash(manifest);
  unwrap(
    await fx.store.persistPublishIntent(fx.root, handle, {
      destination: options.destination,
      expectedManifestHash: hash,
    }),
  );
  const resource: OperationResourceRef = {
    ...plan.resource,
    publishIntent: { destination: options.destination, manifestHash: hash },
  };
  const operation = seedOperation(fx.persistence, {
    key: options.key,
    operationId,
    marker,
    resources: [resource],
    finalState: options.finalState ?? 'recovery_required',
  });
  return {
    operation,
    operationId,
    marker,
    stagingId: plan.stagingId,
    handle,
    hash,
  };
}

describe('recovery edge branches', () => {
  it('reports not_applicable for no or foreign-root publish intent', async () => {
    const fx = await createEdgeFixture();
    try {
      const operationId = testUuid(9_901) as OperationId;
      const marker = `dfc:file_publish:${operationId}`;
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const noIntent = seedOperation(fx.persistence, {
        key: 'no-intent',
        resources: [plan.resource],
        finalState: 'failed',
      });
      const noIntentReport = unwrap(await fx.recovery.recover(noIntent.id));
      expect(noIntentReport.outcome).toBe('not_applicable');
      expect(noIntentReport.operationUpdated).toBe(false);

      const foreignRootId = `root-${'f'.repeat(32)}`;
      const otherRoot = seedOperation(fx.persistence, {
        key: 'foreign-root-intent',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: foreignRootId,
            relativePath: plan.relativePath,
            marker,
            publishIntent: {
              destination: 'published/other-root',
              manifestHash: 'a'.repeat(64),
            },
          },
        ],
      });
      const otherRootReport = unwrap(await fx.recovery.recover(otherRoot.id));
      expect(otherRootReport.outcome).toBe('not_applicable');
      expect((await fx.recovery.checkEvidence(otherRoot)).status).toBe('unknown');

      const missingOperation = await fx.recovery.recover(testUuid(9_902) as OperationId);
      expect(missingOperation.ok).toBe(false);
      if (!missingOperation.ok) expect(missingOperation.error.code).toBe('INVALID_REQUEST');
    } finally {
      fx.cleanup();
    }
  });

  it('handles malformed resource paths, missing sidecar and non-directory targets safely', async () => {
    const fx = await createEdgeFixture();
    try {
      const hash = 'a'.repeat(64);
      const badPath = seedOperation(fx.persistence, {
        key: 'bad-relative-path',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: 'not-staging',
            marker: 'm',
            publishIntent: { destination: 'published/x', manifestHash: hash },
          },
        ],
      });
      const badPathReport = unwrap(await fx.recovery.recover(badPath.id));
      expect(badPathReport.outcome).toBe('ownership_invalid');
      expect(badPathReport.code).toBe('STAGING_OWNERSHIP_INVALID');

      mkdirSync(join(fx.temp.path, 'published'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'published', 'not-dir'), 'file-target');
      const nonDir = seedOperation(fx.persistence, {
        key: 'non-dir-target',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: `.staging/stg-${'a'.repeat(32)}`,
            marker: 'm',
            publishIntent: { destination: 'published/not-dir', manifestHash: hash },
          },
        ],
      });
      const nonDirReport = unwrap(await fx.recovery.recover(nonDir.id));
      expect(nonDirReport).toMatchObject({
        outcome: 'conflict',
        targetPreserved: true,
        code: 'FILE_INTEGRITY_MISMATCH',
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'not-dir'), 'utf8')).toBe(
        'file-target',
      );

      const missingSidecar = seedOperation(fx.persistence, {
        key: 'missing-sidecar',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: `.staging/stg-${'b'.repeat(32)}`,
            marker: 'm',
            publishIntent: { destination: 'published/missing-sidecar', manifestHash: hash },
          },
        ],
      });
      const missingSidecarReport = unwrap(await fx.recovery.recover(missingSidecar.id));
      expect(missingSidecarReport).toMatchObject({
        outcome: 'ownership_invalid',
        code: 'STAGING_OWNERSHIP_INVALID',
      });
    } finally {
      fx.cleanup();
    }
  });

  it('preserves a committed target when the operation is already failed', async () => {
    const fx = await createEdgeFixture();
    try {
      mkdirSync(join(fx.temp.path, 'artifacts'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'artifacts', 'a.txt'), 'alpha');
      const snapshot = unwrap(
        await fx.store.createSnapshot(fx.root, {
          snapshotId: 'failed-committed',
          selections: ['artifacts/a.txt'],
          operationId: testUuid(9_903) as OperationId,
          marker: 'marker-failed',
        }),
      );
      const failed = seedOperation(fx.persistence, {
        key: 'failed-but-committed',
        finalState: 'failed',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: `.staging/stg-${'c'.repeat(32)}`,
            marker: 'marker-failed',
            publishIntent: {
              destination: snapshot.destination,
              manifestHash: snapshot.manifestHash,
            },
          },
        ],
      });
      const report = unwrap(await fx.recovery.recover(failed.id));
      expect(report).toMatchObject({
        outcome: 'already_committed',
        targetPreserved: true,
        stagingPreserved: true,
        operationUpdated: false,
        code: null,
      });
      const after = unwrap(await fx.persistence.operations.get(failed.id));
      expect(after?.state).toBe('failed');
      expect(
        readFileSync(join(fx.temp.path, 'snapshots', 'failed-committed', 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      fx.cleanup();
    }
  });

  it('rejects a sidecar whose destination disagrees with journal intent and unsafe staging trees', async () => {
    const fx = await createEdgeFixture();
    try {
      const mismatch = await prepareStagedOperation(fx, {
        key: 'sidecar-destination-mismatch',
        files: { 'a.txt': 'alpha' },
        destination: 'published/sidecar-a',
      });
      // Instead of relying on a new handle, tamper only the sidecar's
      // destination while preserving its valid JSON schema.
      const sidecarPath = join(fx.temp.path, '.staging', '.meta', `${mismatch.stagingId}.json`);
      const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
      sidecar.expectedDestination = 'published/sidecar-b';
      writeFileSync(sidecarPath, JSON.stringify(sidecar));
      const mismatchReport = unwrap(await fx.recovery.recover(mismatch.operation.id));
      expect(mismatchReport.outcome).toBe('ownership_invalid');
      expect(mismatchReport.code).toBe('STAGING_OWNERSHIP_INVALID');

      const invalidDestination = await prepareStagedOperation(fx, {
        key: 'sidecar-invalid-destination',
        files: { 'a.txt': 'alpha' },
        destination: 'published/sidecar-invalid',
      });
      const invalidSidecarPath = join(
        fx.temp.path,
        '.staging',
        '.meta',
        `${invalidDestination.stagingId}.json`,
      );
      const invalidSidecar = JSON.parse(
        readFileSync(invalidSidecarPath, 'utf8'),
      ) as Record<string, unknown>;
      invalidSidecar.expectedDestination = '../escape';
      writeFileSync(invalidSidecarPath, JSON.stringify(invalidSidecar));
      const invalidReport = unwrap(
        await fx.recovery.recover(invalidDestination.operation.id),
      );
      expect(invalidReport).toMatchObject({
        outcome: 'ownership_invalid',
        code: 'STAGING_OWNERSHIP_INVALID',
        stagingPreserved: true,
        targetPreserved: true,
      });
      const directPublish = await fx.store.publishStaging(
        fx.root,
        invalidDestination.handle,
        { expectedManifestHash: invalidDestination.hash },
      );
      expect(directPublish.ok).toBe(false);
      if (!directPublish.ok) {
        expect(directPublish.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'sidecar_invalid' },
        });
      }
      expect(
        existsSync(join(fx.temp.path, '.staging', invalidDestination.stagingId, 'a.txt')),
      ).toBe(true);
      expect(existsSync(join(fx.temp.path, 'published', 'sidecar-invalid'))).toBe(false);

      const unsafe = await prepareStagedOperation(fx, {
        key: 'unsafe-staging-tree',
        files: { 'a.txt': 'alpha' },
        destination: 'published/unsafe',
      });
      const outside = join(fx.temp.path, 'outside-dir');
      mkdirSync(outside, { recursive: true });
      symlinkSync(
        outside,
        join(fx.temp.path, '.staging', unsafe.stagingId, 'link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const unsafeReport = unwrap(await fx.recovery.recover(unsafe.operation.id));
      expect(unsafeReport.outcome).toBe('ownership_invalid');
      expect(unsafeReport.code).toBe('STAGING_OWNERSHIP_INVALID');
      expect(existsSync(join(fx.temp.path, 'published', 'unsafe'))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('does not publish or mutate state when explicit retry is requested for terminal operations', async () => {
    const fx = await createEdgeFixture();
    try {
      for (const finalState of ['failed', 'succeeded'] as const) {
        const staged = await prepareStagedOperation(fx, {
          key: `terminal-retry-${finalState}`,
          files: { 'a.txt': 'alpha' },
          destination: `published/terminal-${finalState}`,
          finalState,
        });
        const report = unwrap(
          await fx.recovery.recover(staged.operation.id, { retry: true }),
        );
        expect(report, finalState).toMatchObject({
          outcome: 'not_applicable',
          targetPreserved: true,
          stagingPreserved: true,
          operationUpdated: false,
          code: null,
        });
        expect(existsSync(join(fx.temp.path, 'published', `terminal-${finalState}`))).toBe(false);
        expect(
          existsSync(join(fx.temp.path, '.staging', staged.stagingId, 'a.txt')),
        ).toBe(true);
        const operation = unwrap(await fx.persistence.operations.get(staged.operationId));
        expect(operation?.state).toBe(finalState);
      }
    } finally {
      fx.cleanup();
    }
  });

  it('rejects a target reached through a junction instead of treating outside files as committed evidence', async () => {
    const fx = await createEdgeFixture();
    try {
      const outside = join(fx.temp.path, 'outside-target');
      mkdirSync(join(outside, 'out'), { recursive: true });
      writeFileSync(join(outside, 'out', 'a.txt'), 'alpha');
      symlinkSync(
        outside,
        join(fx.temp.path, 'published'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const expectedHash = fx.store.manifestHash(
        createFileManifest([
          {
            pathKey: 'a.txt',
            displayPath: 'a.txt',
            kind: 'file',
            size: 5,
            sha256: createHash('sha256').update('alpha').digest('hex'),
          },
        ]),
      );
      const verification = await fx.store.verifyDestinationManifest(
        fx.root,
        'published/out',
        expectedHash,
      );
      expect(verification.ok).toBe(false);
      if (!verification.ok) expect(verification.error.code).toBe('FILE_LINK_UNSAFE');

      const operation = seedOperation(fx.persistence, {
        key: 'junction-target',
        resources: [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: `.staging/stg-${'a'.repeat(32)}`,
            marker: 'm',
            publishIntent: { destination: 'published/out', manifestHash: expectedHash },
          },
        ],
        finalState: 'recovery_required',
      });
      const report = await fx.recovery.recover(operation.id);
      expect(report.ok).toBe(false);
      if (!report.ok) expect(report.error.code).toBe('FILE_LINK_UNSAFE');
      const after = unwrap(await fx.persistence.operations.get(operation.id));
      expect(after?.state).toBe('recovery_required');
      expect(readFileSync(join(outside, 'out', 'a.txt'), 'utf8')).toBe('alpha');
    } finally {
      fx.cleanup();
    }
  });

  it('resolves a raced destination commit or conflict without overwriting the target', async () => {
    let raceMode: 'matching' | 'conflicting' = 'matching';
    const fx = await createEdgeFixture({
      rename: async (from, to) => {
        if (to.replaceAll('\\', '/').endsWith('published/raced')) {
          cpSync(from, to, { recursive: true });
          if (raceMode === 'conflicting') {
            writeFileSync(join(to, 'a.txt'), 'winner');
          }
          const error = new Error('target appeared') as NodeJS.ErrnoException;
          error.code = 'EEXIST';
          throw error;
        }
        await rename(from, to);
      },
    });
    try {
      const matching = await prepareStagedOperation(fx, {
        key: 'raced-matching',
        files: { 'a.txt': 'alpha' },
        destination: 'published/raced',
      });
      const matched = unwrap(await fx.recovery.recover(matching.operation.id, { retry: true }));
      expect(matched).toMatchObject({
        outcome: 'committed',
        operationUpdated: true,
        targetPreserved: true,
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'raced', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      const operation = unwrap(await fx.persistence.operations.get(matching.operationId));
      expect(operation?.state).toBe('succeeded');

      rmSync(join(fx.temp.path, 'published', 'raced'), { recursive: true, force: true });
      raceMode = 'conflicting';
      const conflicting = await prepareStagedOperation(fx, {
        key: 'raced-conflicting',
        files: { 'a.txt': 'alpha' },
        destination: 'published/raced',
      });
      const conflict = unwrap(
        await fx.recovery.recover(conflicting.operation.id, { retry: true }),
      );
      expect(conflict).toMatchObject({
        outcome: 'conflict',
        targetPreserved: true,
        code: 'FILE_INTEGRITY_MISMATCH',
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'raced', 'a.txt'), 'utf8')).toBe(
        'winner',
      );
      expect(
        readFileSync(join(fx.temp.path, '.staging', conflicting.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      fx.cleanup();
    }
  });

  it('propagates a link error from post-race verification instead of reporting conflict', async () => {
    let outsideDir = '';
    const fx = await createEdgeFixture({
      rename: async (from, to) => {
        if (to.replaceAll('\\', '/').endsWith('published/raced-link')) {
          mkdirSync(outsideDir, { recursive: true });
          writeFileSync(join(outsideDir, 'sentinel.txt'), 'sentinel');
          symlinkSync(
            outsideDir,
            to,
            process.platform === 'win32' ? 'junction' : 'dir',
          );
          const error = new Error('target appeared') as NodeJS.ErrnoException;
          error.code = 'EEXIST';
          throw error;
        }
        await rename(from, to);
      },
    });
    outsideDir = join(fx.temp.path, 'outside-raced-link');
    try {
      const staged = await prepareStagedOperation(fx, {
        key: 'raced-link',
        files: { 'a.txt': 'alpha' },
        destination: 'published/raced-link',
      });
      const report = await fx.recovery.recover(staged.operation.id, { retry: true });
      expect(report.ok).toBe(false);
      if (!report.ok) {
        expect(report.error).toMatchObject({
          code: 'FILE_LINK_UNSAFE',
          params: { reason: 'symlink_or_reparse' },
        });
      }
      const operation = unwrap(await fx.persistence.operations.get(staged.operationId));
      expect(operation?.state).toBe('recovery_required');
      expect(readFileSync(join(outsideDir, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(
        readFileSync(join(fx.temp.path, '.staging', staged.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      fx.cleanup();
    }
  });

  it('validates journal ownership, state, intent and publish preconditions', async () => {
    const fx = await createEdgeFixture();
    try {
      const wrongMarker = seedOperation(fx.persistence, {
        key: 'journal-wrong-marker',
        resources: [],
        finalState: 'in_progress',
        operationId: testUuid(9_910) as OperationId,
        marker: 'expected-marker',
      });
      const markerResult = await fx.journal.beginStaging({
        operationId: wrongMarker.id,
        marker: 'other-marker',
      });
      expect(markerResult.ok).toBe(false);
      if (!markerResult.ok) expect(markerResult.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const missing = await fx.journal.beginStaging({
        operationId: testUuid(9_911) as OperationId,
        marker: 'x',
      });
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.error.code).toBe('INVALID_REQUEST');
      const terminal = seedOperation(fx.persistence, {
        key: 'journal-terminal',
        resources: [],
        finalState: 'succeeded',
        operationId: testUuid(9_912) as OperationId,
      });
      const terminalResult = await fx.journal.beginStaging({
        operationId: terminal.id,
        marker: terminal.callMarker as string,
      });
      expect(terminalResult.ok).toBe(false);
      if (!terminalResult.ok) expect(terminalResult.error.code).toBe('OPERATION_STATE_INVALID');

      const operationId = testUuid(9_913) as OperationId;
      const marker = `dfc:file_publish:${operationId}`;
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      const withoutResource = seedOperation(fx.persistence, {
        key: 'journal-without-resource',
        resources: [
          {
            ...plan.resource,
            rootId: `root-${'f'.repeat(32)}`,
          },
        ],
        finalState: 'in_progress',
        operationId,
        marker,
      });
      const publishBeforeIntent = await fx.journal.publish(handle);
      expect(publishBeforeIntent.ok).toBe(false);
      if (!publishBeforeIntent.ok) {
        expect(publishBeforeIntent.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      }
      const intentMissingResource = await fx.journal.persistPublishIntent(handle, {
        destination: 'published/never',
      });
      expect(intentMissingResource.ok).toBe(false);
      if (!intentMissingResource.ok) {
        expect(intentMissingResource.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      }
      expect(withoutResource.state).toBe('in_progress');

      const validId = testUuid(9_914) as OperationId;
      const validMarker = `dfc:file_publish:${validId}`;
      seedOperation(fx.persistence, {
        key: 'journal-intent-mismatch',
        resources: [],
        finalState: 'in_progress',
        operationId: validId,
        marker: validMarker,
      });
      const begun = unwrap(
        await fx.journal.beginStaging({ operationId: validId, marker: validMarker }),
      );
      unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
      const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
      const hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.journal.persistPublishIntent(begun.handle, {
          destination: 'published/journal-intent',
          expectedManifestHash: hash,
        }),
      );
      const wrongDestination = await fx.journal.publish(begun.handle, {
        destination: 'published/other',
      });
      expect(wrongDestination.ok).toBe(false);
      if (!wrongDestination.ok) expect(wrongDestination.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const wrongHash = await fx.journal.publish(begun.handle, {
        expectedManifestHash: 'b'.repeat(64),
      });
      expect(wrongHash.ok).toBe(false);
      if (!wrongHash.ok) expect(wrongHash.error.code).toBe('FILE_INTEGRITY_MISMATCH');
      expect(existsSync(join(fx.temp.path, 'published', 'journal-intent'))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('checks finalize preconditions and destination verification mismatch branches', async () => {
    const fx = await createEdgeFixture();
    try {
      mkdirSync(join(fx.temp.path, 'a'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'a', 'x.txt'), 'x');
      const staged = await prepareStagedOperation(fx, {
        key: 'finalize-preconditions',
        files: { 'a.txt': 'alpha' },
        destination: 'published/finalize',
      });
      const published = unwrap(
        await fx.store.publishStaging(fx.root, staged.handle, {
          destination: 'published/finalize',
          expectedManifestHash: staged.hash,
        }),
      );
      expect(published.manifestHash).toBe(staged.hash);
      const missingFinalize = await fx.store.finalizeCommittedSidecar(fx.root, {
        stagingId: `stg-${'d'.repeat(32)}`,
        operationId: staged.operationId,
        marker: staged.marker,
        destination: 'published/finalize',
        expectedManifestHash: staged.hash,
      });
      expect(missingFinalize.ok).toBe(false);
      if (!missingFinalize.ok) {
        expect(missingFinalize.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      }
      const conflictingFinalize = await fx.store.finalizeCommittedSidecar(fx.root, {
        stagingId: staged.stagingId,
        operationId: staged.operationId,
        marker: staged.marker,
        destination: 'published/finalize',
        expectedManifestHash: 'c'.repeat(64),
      });
      expect(conflictingFinalize.ok).toBe(false);
      if (!conflictingFinalize.ok) expect(conflictingFinalize.error.code).toBe('STAGING_OWNERSHIP_INVALID');

      mkdirSync(join(fx.temp.path, 'published', 'linked'), { recursive: true });
      symlinkSync(
        join(fx.temp.path, 'a'),
        join(fx.temp.path, 'published', 'linked', 'dir-link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const linkedVerify = await fx.store.verifyDestinationManifest(
        fx.root,
        'published/linked',
        staged.hash,
      );
      expect(linkedVerify.ok).toBe(false);
      if (!linkedVerify.ok) expect(linkedVerify.error.code).toBe('FILE_LINK_UNSAFE');
      const missingVerify = unwrap(
        await fx.store.verifyDestinationManifest(fx.root, 'published/absent', staged.hash),
      );
      expect(missingVerify).toEqual({
        exists: false,
        hashMatches: false,
        manifestHash: null,
        manifest: null,
      });
    } finally {
      fx.cleanup();
    }
  });
});
