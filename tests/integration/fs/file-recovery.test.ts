import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  DurableOperationExecutor,
  OperationReconciler,
  OperationResourceCleaner,
  SafeFileJournal,
  SafeFileRecovery,
  SafeFileStore,
  SafeFileStoreOperationFilePort,
  pathKeyForDisplayPath,
  sha256Digest,
  toErrorDto,
  type AuthorizedRoot,
  type JsonValue,
  type OperationId,
  type OperationRecord,
  type SafeFileStoreOptions,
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

interface Fixture {
  readonly clock: TestClock;
  readonly dbDir: string;
  readonly temp: TempFsRoot;
  readonly persistence: WorkflowPersistence;
  readonly store: SafeFileStore;
  readonly root: AuthorizedRoot;
  readonly journal: SafeFileJournal;
  readonly recovery: SafeFileRecovery;
  readonly executor: DurableOperationExecutor;
  cleanup(): void;
}

async function createFixture(
  options: {
    readonly storeOptions?: Omit<SafeFileStoreOptions, 'fs'>;
    readonly fsOverrides?: Parameters<typeof wrapFileSystem>[0];
  } = {},
): Promise<Fixture> {
  const clock = new TestClock();
  const dbDir = createTempDir('dfc-safe-files-db-');
  const temp = createTempFsRoot();
  const persistence = await openTestWorkflow(dbDir, join(dbDir, 'workflow'), clock);
  seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
  const fs = options.fsOverrides === undefined ? undefined : wrapFileSystem(options.fsOverrides);
  const store = new SafeFileStore({
    ...(options.storeOptions ?? {}),
    ...(fs === undefined ? {} : { fs }),
  });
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
    ids: createSequentialIdGenerator(2_000),
  });
  const executor = new DurableOperationExecutor({
    operations: persistence.operations,
    clock,
    ids: createSequentialIdGenerator(900),
    digest: sha256Digest,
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
    executor,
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

function operationRequest(key: string): JsonValue {
  return { request: key };
}

async function runPublish(
  fx: Fixture,
  input: {
    readonly key: string;
    readonly files: Readonly<Record<string, string>>;
    readonly destination: string;
    readonly crashAfter?: 'publish' | 'intent';
    readonly mutateBeforeCrash?: (context: {
      readonly stagingId: string;
      readonly stagingAbs: string;
      readonly destinationAbs: string;
      readonly handle: StagingHandle;
      readonly hash: string;
    }) => void;
  },
): Promise<{ readonly operation: OperationRecord; readonly stagingId: string; readonly hash: string }> {
  let stagingId = '';
  let hash = '';
  const run = await fx.executor.run({
    idempotencyKey: input.key,
    kind: 'file_publish',
    workflowId: testId.workflow(1),
    nodeId: testId.node(4),
    request: operationRequest(input.key),
    execute: async ({ operationId, callMarker }) => {
      const begun = unwrap(
        await fx.journal.beginStaging({ operationId, marker: callMarker }),
      );
      stagingId = begun.plan.stagingId;
      const stagingAbs = join(fx.temp.path, '.staging', stagingId);
      for (const [relativePath, content] of Object.entries(input.files)) {
        unwrap(await fx.journal.writeStagingFile(begun.handle, relativePath, content));
      }
      const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
      hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.journal.persistPublishIntent(begun.handle, {
          destination: input.destination,
          expectedManifestHash: hash,
        }),
      );
      const destinationAbs = join(fx.temp.path, ...input.destination.split('/'));
      input.mutateBeforeCrash?.({
        stagingId,
        stagingAbs,
        destinationAbs,
        handle: begun.handle,
        hash,
      });
      if (input.crashAfter === 'intent') {
        throw new Error('simulated crash after intent before publish');
      }
      unwrap(await fx.journal.publish(begun.handle));
      if (input.crashAfter === 'publish') {
        throw new Error('simulated crash after publish before result persisted');
      }
      return {
        kind: 'succeeded',
        result: {
          destination: input.destination,
          manifestHash: hash,
          files: manifest.entries.length,
          bytes: manifest.entries.reduce((total, entry) => total + entry.size, 0),
        } satisfies JsonValue,
      };
    },
  });
  const operation = unwrap(run);
  return { operation, stagingId, hash };
}

function createFailedOperationWithResources(
  persistence: WorkflowPersistence,
  key: string,
  resources: OperationRecord['ownedResources'],
  operationId?: OperationId,
  finalState: 'failed' | 'recovery_required' = 'failed',
): OperationRecord {
  const created = unwrap(
    persistence.operations.createOrGet({
      id: operationId ?? (testUuid(700 + key.length) as OperationId),
      idempotencyKey: key,
      kind: 'file_cleanup',
      workflowId: testId.workflow(1),
      nodeId: null,
      requestDigest: sha256Digest.sha256Hex(key),
      payload: { key },
      callMarker: `dfc:file_cleanup:${key}`,
      createdAt: FIXED_TIMESTAMP,
    }),
  ).operation;
  const started = unwrap(
    persistence.operations.transition({
      operationId: created.id,
      expectedRevision: created.revision,
      to: 'in_progress',
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
  const owned = unwrap(
    persistence.operations.updateOwnedResources({
      operationId: started.id,
      expectedRevision: started.revision,
      ownedResources: resources,
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
  if (finalState === 'recovery_required') {
    return unwrap(
      persistence.operations.transition({
        operationId: owned.id,
        expectedRevision: owned.revision,
        to: 'recovery_required',
        updatedAt: FIXED_TIMESTAMP,
        lastError: {
          code: 'RECOVERY_REQUIRED',
          params: { operationId: owned.id, reason: 'unknown_outcome' },
        },
      }),
    );
  }
  return unwrap(
    persistence.operations.transition({
      operationId: owned.id,
      expectedRevision: owned.revision,
      to: 'failed',
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
}

function destinationOfLength(length: number): string {
  const segments: string[] = [];
  let remaining = length;
  while (remaining > 200) {
    segments.push('a'.repeat(200));
    remaining -= 201;
  }
  if (remaining > 0) segments.push('a'.repeat(remaining));
  return segments.join('/');
}

describe('SafeFileStore journal ownership and publication integration', () => {
  it('records owned resources before staging creation and publish intent before rename, then records result', async () => {
    let journalHasResourceBeforeMkdir = false;
    let sidecarAndJournalHaveIntentBeforeRename = false;
    const fxRef: { current?: Fixture } = {};
    const fsOverrides = {
      mkdir: async (path: string, options?: { readonly mode?: number }) => {
        const current = fxRef.current;
        if (current !== undefined && path.includes('.staging') && path.includes('stg-')) {
          const rel = relative(current.temp.path, path).replaceAll('\\', '/');
          const operations = current.persistence.operations.list();
          journalHasResourceBeforeMkdir =
            journalHasResourceBeforeMkdir ||
            (operations.ok &&
              operations.value.some((operation) =>
                operation.ownedResources.some(
                  (resource) =>
                    resource.kind === 'staging_path' && resource.relativePath === rel,
                ),
              ));
        }
        if (options === undefined) {
          await mkdir(path);
        } else {
          await mkdir(path, options);
        }
      },
      rename: async (from: string, to: string) => {
        const current = fxRef.current;
        if (current !== undefined && from.includes('.staging') && to.includes('published')) {
          const operations = current.persistence.operations.list();
          const operation = operations.ok ? operations.value[0] : undefined;
          const resource = operation?.ownedResources.find(
            (candidate) =>
              candidate.kind === 'staging_path' &&
              candidate.publishIntent !== undefined,
          );
          const stagingId = from.split(/[\\/]/).at(-1) ?? '';
          const sidecarPath = join(current.temp.path, '.staging', '.meta', `${stagingId}.json`);
          const sidecarText2 = existsSync(sidecarPath) ? readFileSync(sidecarPath, 'utf8') : '';
          sidecarAndJournalHaveIntentBeforeRename =
            resource?.kind === 'staging_path' &&
            resource.publishIntent?.destination === 'published/out' &&
            sidecarText2.includes('published/out');
        }
        await rename(from, to);
      },
    };
    const fx = await createFixture({ fsOverrides });
    fxRef.current = fx;
    try {
      writeFileSync(join(fx.temp.path, 'seed.txt'), 'seed');
      const run = await fx.executor.run({
        idempotencyKey: 'journal-success',
        kind: 'file_publish',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('journal-success'),
        execute: async ({ operationId, callMarker }) => {
          const begun = unwrap(
            await fx!.journal.beginStaging({ operationId, marker: callMarker }),
          );
          unwrap(
            await fx!.journal.writeStagingFile(begun.handle, 'artifacts/a.txt', 'alpha'),
          );
          const manifest = unwrap(await fx!.journal.scanStaging(begun.handle));
          const hash = fx!.store.manifestHash(manifest);
          unwrap(
            await fx!.journal.persistPublishIntent(begun.handle, {
              destination: 'published/out',
              expectedManifestHash: hash,
            }),
          );
          const beforePublish = unwrap(fx!.persistence.operations.get(operationId));
          if (beforePublish === null) throw new Error('operation missing before publish');
          const resource = beforePublish.ownedResources.find(
            (item) => item.kind === 'staging_path' && item.publishIntent !== undefined,
          );
          expect(resource?.kind === 'staging_path' && resource.publishIntent).toEqual({
            destination: 'published/out',
            manifestHash: hash,
          });
          const published = unwrap(await fx!.journal.publish(begun.handle));
          return {
            kind: 'succeeded',
            result: {
              destination: published.destination,
              manifestHash: published.manifestHash,
              files: published.files,
              bytes: published.bytes,
            } satisfies JsonValue,
          };
        },
      });
      const operation = unwrap(run);
      expect(operation.state).toBe('succeeded');
      expect(operation.result).toMatchObject({
        destination: 'published/out',
        files: 1,
        bytes: 5,
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'out', 'artifacts', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      expect(journalHasResourceBeforeMkdir).toBe(true);
      expect(sidecarAndJournalHaveIntentBeforeRename).toBe(true);
      const audits = unwrap(fx.persistence.workflow.listAuditEvents(testId.workflow(1)));
      expect(audits).toHaveLength(0);
    } finally {
      fx.cleanup();
    }
  });

  it('journals a snapshot operation before staging creation and before publication', async () => {
    let resourceRecordedBeforeStaging = false;
    let intentRecordedBeforeRename = false;
    const fxRef: { current?: Fixture } = {};
    const fsOverrides = {
      mkdir: async (path: string, options?: { readonly mode?: number }) => {
        const current = fxRef.current;
        if (current !== undefined && path.includes('.staging') && path.includes('stg-')) {
          const operations = current.persistence.operations.list();
          resourceRecordedBeforeStaging =
            operations.ok &&
            operations.value.some((operation) =>
              operation.ownedResources.some(
                (resource) =>
                  resource.kind === 'staging_path' &&
                  resource.relativePath.startsWith('.staging/'),
              ),
            );
        }
        if (options === undefined) {
          await mkdir(path);
        } else {
          await mkdir(path, options);
        }
      },
      rename: async (from: string, to: string) => {
        const current = fxRef.current;
        if (current !== undefined && from.includes('.staging') && to.includes('snapshots')) {
          const operations = current.persistence.operations.list();
          intentRecordedBeforeRename =
            operations.ok &&
            operations.value.some((operation) =>
              operation.ownedResources.some(
                (resource) =>
                  resource.kind === 'staging_path' &&
                  resource.publishIntent?.destination.startsWith('snapshots/') === true,
              ),
            );
        }
        await rename(from, to);
      },
    };
    const fx = await createFixture({ fsOverrides });
    fxRef.current = fx;
    try {
      mkdirSync(join(fx.temp.path, 'artifacts'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'artifacts', 'a.txt'), 'alpha');
      const run = await fx.executor.run({
        idempotencyKey: 'journal-snapshot',
        kind: 'file_snapshot',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('journal-snapshot'),
        execute: async ({ operationId, callMarker }) => {
          const snapshot = unwrap(
            await fx!.journal.createSnapshot({
              snapshotId: 'snap-journal',
              selections: ['artifacts/a.txt'],
              operationId,
              marker: callMarker,
            }),
          );
          return {
            kind: 'succeeded',
            result: {
              destination: snapshot.destination,
              manifestHash: snapshot.manifestHash,
              files: snapshot.files,
              bytes: snapshot.bytes,
            } satisfies JsonValue,
          };
        },
      });
      const operation = unwrap(run);
      expect(operation.state).toBe('succeeded');
      expect(resourceRecordedBeforeStaging).toBe(true);
      expect(intentRecordedBeforeRename).toBe(true);
      const resource = operation.ownedResources.find(
        (item) => item.kind === 'staging_path',
      );
      expect(resource?.kind === 'staging_path' && resource.publishIntent?.destination).toBe(
        'snapshots/snap-journal',
      );
      expect(readFileSync(join(fx.temp.path, 'snapshots', 'snap-journal', 'artifacts', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
    } finally {
      fx.cleanup();
    }
  });

  it('agrees on a 1024-character destination boundary across store, sidecar and journal', async () => {
    const fx = await createFixture();
    try {
      const destinationOk = destinationOfLength(1024);
      const destinationTooLong = destinationOfLength(1025);
      expect(destinationOk.length).toBe(1024);
      expect(destinationTooLong.length).toBe(1025);

      let persistedOk = false;
      const runOk = await fx.executor.run({
        idempotencyKey: 'length-1024',
        kind: 'file_publish',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('length-1024'),
        execute: async ({ operationId, callMarker }) => {
          const begun = unwrap(
            await fx.journal.beginStaging({ operationId, marker: callMarker }),
          );
          unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
          const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
          const hash = fx.store.manifestHash(manifest);
          const persisted = await fx.journal.persistPublishIntent(begun.handle, {
            destination: destinationOk,
            expectedManifestHash: hash,
          });
          persistedOk = persisted.ok;
          if (!persisted.ok) throw persisted.error;
          const current = unwrap(await fx.persistence.operations.get(operationId));
          const resource = current?.ownedResources.find(
            (item) => item.kind === 'staging_path' && item.publishIntent !== undefined,
          );
          expect(
            resource?.kind === 'staging_path' && resource.publishIntent?.destination,
          ).toBe(destinationOk);
          return { kind: 'succeeded', result: { length: destinationOk.length } satisfies JsonValue };
        },
      });
      expect(persistedOk).toBe(true);
      expect(unwrap(runOk).state).toBe('succeeded');

      let stagingId = '';
      let rejectedCode = '';
      const runRejected = await fx.executor.run({
        idempotencyKey: 'length-1025',
        kind: 'file_publish',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('length-1025'),
        execute: async ({ operationId, callMarker }) => {
          const begun = unwrap(
            await fx.journal.beginStaging({ operationId, marker: callMarker }),
          );
          stagingId = begun.plan.stagingId;
          unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
          const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
          const hash = fx.store.manifestHash(manifest);
          const persisted = await fx.journal.persistPublishIntent(begun.handle, {
            destination: destinationTooLong,
            expectedManifestHash: hash,
          });
          rejectedCode = persisted.ok ? '' : persisted.error.code;
          return {
            kind: 'failed',
            error: {
              code: 'FILE_IO_FAILED',
              params: { operation: 'write', reason: 'io_error' },
            },
          };
        },
      });
      expect(rejectedCode).toBe('PATH_UNSAFE');
      const rejected = unwrap(runRejected);
      expect(rejected.state).toBe('failed');
      expect(
        rejected.ownedResources.some(
          (item) => item.kind === 'staging_path' && item.publishIntent !== undefined,
        ),
      ).toBe(false);
      expect(
        readFileSync(join(fx.temp.path, '.staging', '.meta', `${stagingId}.json`), 'utf8'),
      ).toContain('"expectedDestination":null');
    } finally {
      fx.cleanup();
    }
  });

  it('caps persisted destinations at 1024 even when the injected path limit is larger', async () => {
    const fx = await createFixture({
      storeOptions: { limits: { maxPathUtf16CodeUnits: 2_000 } },
    });
    try {
      const destination = destinationOfLength(1500);
      expect(destination.length).toBe(1500);
      let stagingId = '';
      let rejectedCode = '';
      const run = await fx.executor.run({
        idempotencyKey: 'length-injected-limit',
        kind: 'file_publish',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('length-injected-limit'),
        execute: async ({ operationId, callMarker }) => {
          const begun = unwrap(
            await fx.journal.beginStaging({ operationId, marker: callMarker }),
          );
          stagingId = begun.plan.stagingId;
          unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
          const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
          const hash = fx.store.manifestHash(manifest);
          const persisted = await fx.journal.persistPublishIntent(begun.handle, {
            destination,
            expectedManifestHash: hash,
          });
          rejectedCode = persisted.ok ? '' : persisted.error.code;
          return {
            kind: 'failed',
            error: {
              code: 'FILE_IO_FAILED',
              params: { operation: 'write', reason: 'io_error' },
            },
          };
        },
      });
      expect(rejectedCode).toBe('PATH_UNSAFE');
      const operation = unwrap(run);
      expect(operation.state).toBe('failed');
      expect(
        operation.ownedResources.some(
          (item) => item.kind === 'staging_path' && item.publishIntent !== undefined,
        ),
      ).toBe(false);
      expect(
        readFileSync(join(fx.temp.path, '.staging', '.meta', `${stagingId}.json`), 'utf8'),
      ).toContain('"expectedDestination":null');
    } finally {
      fx.cleanup();
    }
  });

  it('persists a 400-character DESTINATION_EXISTS targetPathKey through operation error storage', async () => {
    const fx = await createFixture();
    try {
      const destination = destinationOfLength(400);
      expect(destination.length).toBe(400);
      mkdirSync(join(fx.temp.path, ...destination.split('/')), { recursive: true });
      let storedError: ReturnType<typeof toErrorDto> | null = null;
      const run = await fx.executor.run({
        idempotencyKey: 'long-destination-exists',
        kind: 'file_publish',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('long-destination-exists'),
        execute: async ({ operationId, callMarker }) => {
          const begun = unwrap(
            await fx.journal.beginStaging({ operationId, marker: callMarker }),
          );
          unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
          const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
          const hash = fx.store.manifestHash(manifest);
          const persisted = await fx.journal.persistPublishIntent(begun.handle, {
            destination,
            expectedManifestHash: hash,
          });
          if (persisted.ok) {
            return { kind: 'succeeded', result: { unexpected: true } };
          }
          storedError = toErrorDto(persisted.error);
          return { kind: 'failed', error: storedError };
        },
      });
      const operation = unwrap(run);
      expect(operation.state).toBe('failed');
      expect(storedError).not.toBeNull();
      if (storedError === null) return;
      const expectedKey = pathKeyForDisplayPath(destination);
      expect(expectedKey.length).toBe(400);
      expect(storedError).toEqual({
        code: 'DESTINATION_EXISTS',
        params: { targetPathKey: expectedKey },
      });
      expect(operation.lastError).toEqual(storedError);
    } finally {
      fx.cleanup();
    }
  });
});

describe('unknown publish recovery and conflict handling', () => {
  it('reconciles a crash after publish from target manifest evidence without republishing', async () => {
    const fx = await createFixture();
    try {
      const run = await runPublish(fx, {
        key: 'crash-after-publish',
        files: { 'artifacts/a.txt': 'alpha' },
        destination: 'published/committed',
        crashAfter: 'publish',
      });
      expect(run.operation.state).toBe('recovery_required');
      const targetFile = join(fx.temp.path, 'published', 'committed', 'artifacts', 'a.txt');
      expect(readFileSync(targetFile, 'utf8')).toBe('alpha');
      const evidence = await fx.recovery.checkEvidence(run.operation);
      expect(evidence.status).toBe('performed');
      if (evidence.status === 'performed') {
        expect(evidence.result).toMatchObject({
          destination: 'published/committed',
          manifestHash: run.hash,
          files: 1,
          bytes: 5,
          recovered: true,
        });
      }

      const reconciler = new OperationReconciler({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        clock: fx.clock,
        ids: createSequentialIdGenerator(3_000),
        handlers: [fx.recovery.asRecoveryHandler('file_publish')],
      });
      const first = unwrap(await reconciler.reconcile());
      expect(first.transitions).toEqual([
        {
          operationId: run.operation.id,
          before: 'recovery_required',
          after: 'succeeded',
          evidence: 'performed',
        },
      ]);
      expect(readFileSync(targetFile, 'utf8')).toBe('alpha');
      const auditsAfterFirst = unwrap(
        fx.persistence.workflow.listAuditEvents(testId.workflow(1)),
      );
      expect(auditsAfterFirst).toHaveLength(1);
      const second = unwrap(await reconciler.reconcile());
      expect(second.transitions).toEqual([]);
      expect(second.unchanged).toEqual([]);
      expect(unwrap(fx.persistence.workflow.listAuditEvents(testId.workflow(1)))).toHaveLength(1);
      const after = unwrap(await fx.persistence.operations.get(run.operation.id));
      expect(after?.state).toBe('succeeded');
      expect(after?.result).toMatchObject({
        destination: 'published/committed',
        manifestHash: run.hash,
        recovered: true,
      });

      const finalized = unwrap(await fx.recovery.recover(run.operation.id));
      expect(finalized.outcome).toBe('already_committed');
      expect(finalized.removedSidecar).toBe(true);
      expect(readFileSync(targetFile, 'utf8')).toBe('alpha');
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${run.stagingId}.json`)),
      ).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('marks a crash after publish as committed through explicit recovery and preserves the target', async () => {
    const fx = await createFixture();
    try {
      const run = await runPublish(fx, {
        key: 'explicit-committed',
        files: { 'a.txt': 'alpha' },
        destination: 'published/explicit-committed',
        crashAfter: 'publish',
      });
      const report = unwrap(await fx.recovery.recover(run.operation.id));
      expect(report).toMatchObject({
        outcome: 'committed',
        destination: 'published/explicit-committed',
        expectedManifestHash: run.hash,
        targetPreserved: true,
        operationUpdated: true,
      });
      const operation = unwrap(await fx.persistence.operations.get(run.operation.id));
      expect(operation?.state).toBe('succeeded');
      expect(readFileSync(join(fx.temp.path, 'published', 'explicit-committed', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      const again = unwrap(await fx.recovery.recover(run.operation.id));
      expect(again.outcome).toBe('already_committed');
      expect(again.operationUpdated).toBe(false);
      expect(readFileSync(join(fx.temp.path, 'published', 'explicit-committed', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
    } finally {
      fx.cleanup();
    }
  });

  it('requires an explicit retry when target is absent and intact staging exists', async () => {
    const fx = await createFixture();
    try {
      const run = await runPublish(fx, {
        key: 'retry-required',
        files: { 'a.txt': 'alpha' },
        destination: 'published/retry',
        crashAfter: 'intent',
      });
      expect(run.operation.state).toBe('recovery_required');
      const noRetry = unwrap(await fx.recovery.recover(run.operation.id));
      expect(noRetry).toMatchObject({
        outcome: 'retry_required',
        expectedManifestHash: run.hash,
        observedManifestHash: run.hash,
        stagingPreserved: true,
        targetPreserved: true,
        operationUpdated: false,
      });
      expect(existsSync(join(fx.temp.path, 'published', 'retry'))).toBe(false);
      expect(
        readFileSync(join(fx.temp.path, '.staging', run.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
      const still = unwrap(await fx.persistence.operations.get(run.operation.id));
      expect(still?.state).toBe('recovery_required');

      const retried = unwrap(await fx.recovery.recover(run.operation.id, { retry: true }));
      expect(retried).toMatchObject({
        outcome: 'retried_committed',
        stagingPreserved: false,
        removedStaging: true,
        operationUpdated: true,
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'retry', 'a.txt'), 'utf8')).toBe('alpha');
      expect(existsSync(join(fx.temp.path, '.staging', run.stagingId))).toBe(false);
      const after = unwrap(await fx.persistence.operations.get(run.operation.id));
      expect(after?.state).toBe('succeeded');
      const again = unwrap(await fx.recovery.recover(run.operation.id, { retry: true }));
      expect(again.outcome).toBe('already_committed');
      expect(readFileSync(join(fx.temp.path, 'published', 'retry', 'a.txt'), 'utf8')).toBe('alpha');
      const audit = unwrap(fx.persistence.workflow.listAuditEvents(testId.workflow(1))).filter(
        (event) => event.action === 'operation_reconciled' && event.operationId === run.operation.id,
      );
      expect(audit).toHaveLength(1);
    } finally {
      fx.cleanup();
    }
  });

  it('moves in_progress to recovery_required when staging is intact but no retry was requested', async () => {
    const fx = await createFixture();
    try {
      const operationId = testUuid(850) as OperationId;
      const marker = `dfc:file_publish:${operationId}`;
      const created = unwrap(
        fx.persistence.operations.createOrGet({
          id: operationId,
          idempotencyKey: 'in-progress-retry',
          kind: 'file_publish',
          workflowId: testId.workflow(1),
          nodeId: testId.node(4),
          requestDigest: sha256Digest.sha256Hex('in-progress-retry'),
          payload: { request: 'in-progress-retry' },
          callMarker: marker,
          createdAt: FIXED_TIMESTAMP,
        }),
      ).operation;
      let current = unwrap(
        fx.persistence.operations.transition({
          operationId: created.id,
          expectedRevision: created.revision,
          to: 'in_progress',
          updatedAt: FIXED_TIMESTAMP,
        }),
      );
      const begun = unwrap(
        await fx.journal.beginStaging({ operationId, marker }),
      );
      unwrap(await fx.journal.writeStagingFile(begun.handle, 'a.txt', 'alpha'));
      const manifest = unwrap(await fx.journal.scanStaging(begun.handle));
      const hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.journal.persistPublishIntent(begun.handle, {
          destination: 'published/in-progress',
          expectedManifestHash: hash,
        }),
      );
      current = unwrap(await fx.persistence.operations.get(operationId)) as OperationRecord;
      expect(current.state).toBe('in_progress');
      const report = unwrap(await fx.recovery.recover(operationId));
      expect(report.outcome).toBe('retry_required');
      expect(report.operationUpdated).toBe(true);
      const after = unwrap(await fx.persistence.operations.get(operationId));
      expect(after?.state).toBe('recovery_required');
      expect(existsSync(join(fx.temp.path, '.staging', begun.plan.stagingId, 'a.txt'))).toBe(true);
      expect(existsSync(join(fx.temp.path, 'published', 'in-progress'))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('preserves journaled snapshot staging after publish failure for explicit recovery retry', async () => {
    let failRename = true;
    const fx = await createFixture({
      fsOverrides: {
        rename: async (from, to) => {
          if (failRename && to.replaceAll('\\', '/').includes('/snapshots/')) {
            const error = new Error('simulated EXDEV') as NodeJS.ErrnoException;
            error.code = 'EXDEV';
            throw error;
          }
          await rename(from, to);
        },
      },
    });
    try {
      mkdirSync(join(fx.temp.path, 'artifacts'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'artifacts', 'a.txt'), 'alpha');
      const run = await fx.executor.run({
        idempotencyKey: 'snapshot-exdev-preserve',
        kind: 'file_snapshot',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: operationRequest('snapshot-exdev-preserve'),
        execute: async ({ operationId, callMarker }) => {
          const snapshot = await fx.journal.createSnapshot({
            snapshotId: 'snap-exdev',
            selections: ['artifacts/a.txt'],
            operationId,
            marker: callMarker,
          });
          if (!snapshot.ok) throw snapshot.error;
          return {
            kind: 'succeeded',
            result: {
              destination: snapshot.value.destination,
              manifestHash: snapshot.value.manifestHash,
              files: snapshot.value.files,
              bytes: snapshot.value.bytes,
            } satisfies JsonValue,
          };
        },
      });
      const operation = unwrap(run);
      expect(operation.state).toBe('recovery_required');
      const stagedDirs = readdirSync(join(fx.temp.path, '.staging')).filter(
        (name) => name !== '.meta',
      );
      expect(stagedDirs).toHaveLength(1);
      const sidecars = readdirSync(join(fx.temp.path, '.staging', '.meta'));
      expect(sidecars).toHaveLength(1);
      expect(
        readFileSync(
          join(fx.temp.path, '.staging', '.meta', sidecars[0] as string),
          'utf8',
        ),
      ).toContain('snapshots/snap-exdev');
      expect(existsSync(join(fx.temp.path, 'snapshots', 'snap-exdev'))).toBe(false);

      const noRetry = unwrap(await fx.recovery.recover(operation.id));
      expect(noRetry).toMatchObject({
        outcome: 'retry_required',
        stagingPreserved: true,
        targetPreserved: true,
      });
      failRename = false;
      const retried = unwrap(await fx.recovery.recover(operation.id, { retry: true }));
      expect(retried.outcome).toBe('retried_committed');
      expect(
        readFileSync(join(fx.temp.path, 'snapshots', 'snap-exdev', 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('alpha');
      const after = unwrap(await fx.persistence.operations.get(operation.id));
      expect(after?.state).toBe('succeeded');
    } finally {
      fx.cleanup();
    }
  });

  it('reports a conflict and preserves both sides when an existing target hash differs', async () => {
    const fx = await createFixture();
    try {
      const run = await runPublish(fx, {
        key: 'conflict-target',
        files: { 'a.txt': 'alpha' },
        destination: 'published/conflict',
        crashAfter: 'intent',
        mutateBeforeCrash: ({ destinationAbs }) => {
          mkdirSync(destinationAbs, { recursive: true });
          writeFileSync(join(destinationAbs, 'a.txt'), 'conflicting-target');
        },
      });
      expect(run.operation.state).toBe('recovery_required');
      const report = unwrap(await fx.recovery.recover(run.operation.id));
      expect(report).toMatchObject({
        outcome: 'conflict',
        destination: 'published/conflict',
        expectedManifestHash: run.hash,
        targetPreserved: true,
        stagingPreserved: true,
        operationUpdated: false,
        code: 'FILE_INTEGRITY_MISMATCH',
      });
      expect(readFileSync(join(fx.temp.path, 'published', 'conflict', 'a.txt'), 'utf8')).toBe(
        'conflicting-target',
      );
      expect(readFileSync(join(fx.temp.path, '.staging', run.stagingId, 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${run.stagingId}.json`)),
      ).toBe(true);
      const operation = unwrap(await fx.persistence.operations.get(run.operation.id));
      expect(operation?.state).toBe('recovery_required');
      const evidence = await fx.recovery.checkEvidence(run.operation);
      expect(evidence.status).toBe('unknown');
    } finally {
      fx.cleanup();
    }
  });

  it('reports integrity_invalid when staged content is tampered and ownership_invalid when sidecar is invalid', async () => {
    const fx = await createFixture();
    try {
      const tampered = await runPublish(fx, {
        key: 'tampered-staging',
        files: { 'a.txt': 'alpha' },
        destination: 'published/tampered',
        crashAfter: 'intent',
        mutateBeforeCrash: ({ stagingAbs }) => {
          writeFileSync(join(stagingAbs, 'a.txt'), 'tampered');
        },
      });
      const integrity = unwrap(await fx.recovery.recover(tampered.operation.id));
      expect(integrity).toMatchObject({
        outcome: 'integrity_invalid',
        code: 'FILE_INTEGRITY_MISMATCH',
        stagingPreserved: true,
        targetPreserved: true,
      });
      expect(readFileSync(join(fx.temp.path, '.staging', tampered.stagingId, 'a.txt'), 'utf8')).toBe(
        'tampered',
      );
      expect(existsSync(join(fx.temp.path, 'published', 'tampered'))).toBe(false);
      const currentTampered = unwrap(
        await fx.persistence.operations.get(tampered.operation.id),
      ) as OperationRecord;
      unwrap(
        await fx.persistence.operations.transition({
          operationId: currentTampered.id,
          expectedRevision: currentTampered.revision,
          to: 'failed',
          updatedAt: FIXED_TIMESTAMP,
        }),
      );

      const badSidecar = await runPublish(fx, {
        key: 'bad-sidecar',
        files: { 'a.txt': 'alpha' },
        destination: 'published/bad-sidecar',
        crashAfter: 'intent',
        mutateBeforeCrash: ({ stagingId }) => {
          writeFileSync(
            join(fx.temp.path, '.staging', '.meta', `${stagingId}.json`),
            '{"bad":true}',
          );
        },
      });
      const ownership = unwrap(await fx.recovery.recover(badSidecar.operation.id));
      expect(ownership).toMatchObject({
        outcome: 'ownership_invalid',
        code: 'STAGING_OWNERSHIP_INVALID',
        stagingPreserved: true,
      });
      expect(
        existsSync(join(fx.temp.path, '.staging', badSidecar.stagingId, 'a.txt')),
      ).toBe(true);
      expect(existsSync(join(fx.temp.path, 'published', 'bad-sidecar'))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });
});

describe('recovery cleanup only removes verified uncommitted staging', () => {
  it('removes owned staging and sidecar, preserves unowned files and snapshots, and is idempotent', async () => {
    const fx = await createFixture();
    try {
      mkdirSync(join(fx.temp.path, 'snapshots', 'existing'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'snapshots', 'existing', 'keep.txt'), 'snapshot');
      const operationId = testUuid(713) as OperationId;
      const marker = 'marker-owned';
      const plan = unwrap(
        await fx.store.allocateStaging(fx.root, {
          operationId,
          marker,
        }),
      );
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-owned',
        [plan.resource],
        operationId,
      );
      writeFileSync(join(fx.temp.path, '.staging', 'unowned.txt'), 'unowned');
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(4_000),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toHaveLength(1);
      expect(report.metadataUpdated).toBe(true);
      expect(report.auditAppended).toBe(true);
      expect(report.unowned).toEqual([
        { rootId: fx.root.rootId, relativePath: '.staging/unowned.txt', pathKind: 'file' },
      ]);
      expect(existsSync(join(fx.temp.path, '.staging', plan.stagingId))).toBe(false);
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(false);
      expect(readFileSync(join(fx.temp.path, '.staging', 'unowned.txt'), 'utf8')).toBe('unowned');
      expect(readFileSync(join(fx.temp.path, 'snapshots', 'existing', 'keep.txt'), 'utf8')).toBe(
        'snapshot',
      );
      const updated = unwrap(await fx.persistence.operations.get(failed.id));
      expect(updated?.ownedResources).toEqual([]);
      const repeat = unwrap(await cleaner.cleanup(updated as OperationRecord));
      expect(repeat.removed).toEqual([]);
      expect(repeat.metadataUpdated).toBe(false);
      expect(repeat.auditAppended).toBe(false);
      const audits = unwrap(fx.persistence.workflow.listAuditEvents(testId.workflow(1))).filter(
        (event) => event.action === 'operation_resources_cleaned',
      );
      expect(audits).toHaveLength(1);
    } finally {
      fx.cleanup();
    }
  });

  it('preserves publish-intent staging from automatic cleanup until explicit retry', async () => {
    const fx = await createFixture();
    try {
      const run = await runPublish(fx, {
        key: 'include-cleanup-intent',
        files: { 'a.txt': 'alpha' },
        destination: 'published/after-cleanup',
        crashAfter: 'intent',
      });
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(4_700),
      });
      const reconciler = new OperationReconciler({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        clock: fx.clock,
        ids: createSequentialIdGenerator(4_800),
        handlers: [fx.recovery.asRecoveryHandler('file_publish')],
        resourceCleaner: cleaner,
      });
      const reconciled = unwrap(await reconciler.reconcile({ includeCleanup: true }));
      expect(reconciled.transitions).toEqual([]);
      expect(reconciled.cleanups).toHaveLength(1);
      expect(reconciled.cleanups[0]?.removed).toEqual([]);
      expect(reconciled.cleanups[0]?.preserved.map((item) => item.reason)).toEqual([
        'publish_intent_requires_recovery',
      ]);
      expect(existsSync(join(fx.temp.path, '.staging', run.stagingId, 'a.txt'))).toBe(true);
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${run.stagingId}.json`)),
      ).toBe(true);
      expect(existsSync(join(fx.temp.path, 'published', 'after-cleanup'))).toBe(false);

      const retried = unwrap(await fx.recovery.recover(run.operation.id, { retry: true }));
      expect(retried.outcome).toBe('retried_committed');
      expect(readFileSync(join(fx.temp.path, 'published', 'after-cleanup', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
    } finally {
      fx.cleanup();
    }
  });

  it('preserves tampered, missing, wrong-operation and wrong-root sidecars with STAGING_OWNERSHIP_INVALID', async () => {
    const fx = await createFixture();
    try {
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(4_500),
      });
      const cases: readonly [
        'tampered' | 'missing' | 'wrong_operation' | 'wrong_root' | 'invalid_destination',
        number,
      ][] = [
        ['tampered', 101],
        ['missing', 102],
        ['wrong_operation', 103],
        ['wrong_root', 104],
        ['invalid_destination', 105],
      ];
      for (const [kind, seed] of cases) {
        const operationId = testUuid(8_200 + seed) as OperationId;
        const marker = `marker-${kind}`;
        const plan = unwrap(
          await fx.store.allocateStaging(fx.root, { operationId, marker }),
        );
        const handle = unwrap(await fx.store.createStaging(fx.root, plan));
        unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', kind));
        const sidecarPath = join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`);
        if (kind === 'tampered') {
          writeFileSync(sidecarPath, '{"tampered":true}');
        } else if (kind === 'missing') {
          unlinkSync(sidecarPath);
        } else if (kind === 'invalid_destination') {
          const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
          sidecar.expectedDestination = '../escape';
          sidecar.expectedManifestHash = 'a'.repeat(64);
          writeFileSync(sidecarPath, JSON.stringify(sidecar));
        } else {
          const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
          if (kind === 'wrong_operation') {
            sidecar.operationId = testUuid(999);
            sidecar.marker = 'wrong-marker';
          } else {
            sidecar.rootId = `root-${'0'.repeat(32)}`;
          }
          writeFileSync(sidecarPath, JSON.stringify(sidecar));
        }
        const failed = createFailedOperationWithResources(
          fx.persistence,
          `cleanup-${kind}`,
          [plan.resource],
          operationId,
        );
        const report = unwrap(await cleaner.cleanup(failed));
        expect(report.removed, kind).toEqual([]);
        expect(
          report.preserved.some((item) => item.reason === 'staging_ownership_invalid'),
          kind,
        ).toBe(true);
        expect(report.ownershipIssues.some((item) => item.code === 'STAGING_OWNERSHIP_INVALID'), kind).toBe(
          true,
        );
        expect(
          existsSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt')),
          kind,
        ).toBe(true);
        if (kind !== 'missing') {
          expect(existsSync(sidecarPath), kind).toBe(true);
        }
      }
    } finally {
      fx.cleanup();
    }
  });

  it('preserves staging when sidecar has a publish intent absent from the journal resource', async () => {
    const fx = await createFixture();
    try {
      const operationId = testUuid(8_402) as OperationId;
      const marker = 'marker-sidecar-only-intent';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const manifest = unwrap(await fx.store.scanStaging(fx.root, handle));
      const hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.store.persistPublishIntent(fx.root, handle, {
          destination: 'published/pending-intent',
          expectedManifestHash: hash,
        }),
      );
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-sidecar-only-intent',
        [plan.resource],
        operationId,
      );
      expect(failed.ownedResources[0]?.kind === 'staging_path' && failed.ownedResources[0].publishIntent).toBe(
        undefined,
      );
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_050),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'publish_intent_requires_recovery' },
      ]);
      expect(report.ownershipIssues).toEqual([]);
      expect(existsSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt'))).toBe(true);
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
      expect(existsSync(join(fx.temp.path, 'published', 'pending-intent'))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('preserves sidecar-only intent as pending recovery even when the destination exists', async () => {
    const fx = await createFixture();
    try {
      const operationId = testUuid(8_403) as OperationId;
      const marker = 'marker-sidecar-only-intent-existing';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const manifest = unwrap(await fx.store.scanStaging(fx.root, handle));
      const hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.store.persistPublishIntent(fx.root, handle, {
          destination: 'published/pending-intent-existing',
          expectedManifestHash: hash,
        }),
      );
      mkdirSync(join(fx.temp.path, 'published', 'pending-intent-existing'), {
        recursive: true,
      });
      writeFileSync(
        join(fx.temp.path, 'published', 'pending-intent-existing', 'existing.txt'),
        'existing',
      );
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-sidecar-only-intent-existing',
        [plan.resource],
        operationId,
      );
      const port = new SafeFileStoreOperationFilePort(fx.store, fx.root);
      const inspection = await port.inspect({
        rootId: fx.root.rootId,
        relativePath: plan.relativePath,
        pathKind: 'directory',
        expectedMarker: marker,
        expectedOperationId: operationId,
      });
      expect(inspection).toMatchObject({
        withinRoot: true,
        exists: true,
        pendingPublishIntent: true,
      });
      expect(inspection.ownershipError).toBeUndefined();
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: port,
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_060),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'publish_intent_requires_recovery' },
      ]);
      expect(report.ownershipIssues).toEqual([]);
      expect(
        readFileSync(
          join(fx.temp.path, 'published', 'pending-intent-existing', 'existing.txt'),
          'utf8',
        ),
      ).toBe('existing');
      expect(existsSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt'))).toBe(true);
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  it('reports STAGING_OWNERSHIP_INVALID for recorded staging resources outside the port root', async () => {
    const fx = await createFixture();
    try {
      const foreignResource = {
        kind: 'staging_path' as const,
        pathKind: 'directory' as const,
        rootId: `root-${'f'.repeat(32)}`,
        relativePath: `.staging/stg-${'a'.repeat(32)}`,
        marker: 'marker-foreign',
      };
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-foreign-port',
        [foreignResource],
      );
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_100),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: foreignResource, reason: 'outside_authorized_root' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: foreignResource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);
    } finally {
      fx.cleanup();
    }
  });

  it('reports STAGING_OWNERSHIP_INVALID in ownershipIssues when recorded staging inspection fails', async () => {
    let lockSidecar = false;
    const fx = await createFixture({
      fsOverrides: {
        open: async (path, flags, mode) => {
          if (
            lockSidecar &&
            path.replaceAll('\\', '/').includes('/.staging/.meta/')
          ) {
            const error = new Error('locked sidecar') as NodeJS.ErrnoException;
            error.code = 'EBUSY';
            throw error;
          }
          return mode === undefined
            ? DEFAULT_SAFE_FILE_SYSTEM.open(path, flags)
            : DEFAULT_SAFE_FILE_SYSTEM.open(path, flags, mode);
        },
      },
    });
    try {
      const operationId = testUuid(8_301) as OperationId;
      const marker = 'marker-locked-sidecar';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-inspection-failed',
        [plan.resource],
        operationId,
      );
      lockSidecar = true;
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_200),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'inspection_failed' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);
      expect(existsSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt'))).toBe(true);
      lockSidecar = false;
    } finally {
      fx.cleanup();
    }
  });

  it('never cleans a published snapshot as staging', async () => {
    const fx = await createFixture();
    try {
      mkdirSync(join(fx.temp.path, 'artifacts'), { recursive: true });
      writeFileSync(join(fx.temp.path, 'artifacts', 'a.txt'), 'alpha');
      const snapshot = unwrap(
        await fx.store.createSnapshot(fx.root, {
          snapshotId: 'snap-published',
          selections: ['artifacts/a.txt'],
          operationId: testUuid(300) as OperationId,
          marker: 'marker-published',
        }),
      );
      const sidecarFiles = readdirSync(join(fx.temp.path, '.staging', '.meta'));
      expect(sidecarFiles).toHaveLength(1);
      const stagingId = (sidecarFiles[0] as string).replace(/\.json$/, '');
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'published-snapshot-cleanup',
        [
          {
            kind: 'staging_path',
            pathKind: 'directory',
            rootId: fx.root.rootId,
            relativePath: `.staging/${stagingId}`,
            marker: 'marker-published',
            publishIntent: {
              destination: 'snapshots/snap-published',
              manifestHash: snapshot.manifestHash,
            },
          },
        ],
      );
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_000),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved.map((item) => item.reason)).toContain(
        'publish_intent_requires_recovery',
      );
      expect(report.ownershipIssues).toEqual([]);
      expect(
        readFileSync(join(fx.temp.path, 'snapshots', 'snap-published', 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('alpha');
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${stagingId}.json`)),
      ).toBe(true);
      const recoveryReport = unwrap(await fx.recovery.recover(failed.id));
      expect(recoveryReport.outcome).toBe('already_committed');
      expect(recoveryReport.operationUpdated).toBe(false);
      expect(
        readFileSync(join(fx.temp.path, 'snapshots', 'snap-published', 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      fx.cleanup();
    }
  });
});

describe('service metadata link rejection', () => {
  it('fails closed when .staging is a junction and never deletes outside files', async () => {
    const fx = await createFixture();
    const outside = createTempFsRoot('dfc-safe-outside-');
    try {
      const operationId = testUuid(8_411) as OperationId;
      const marker = 'marker-staging-link';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-staging-link',
        [plan.resource],
        operationId,
      );
      renameSync(
        join(fx.temp.path, '.staging'),
        join(outside.path, '.staging'),
      );
      symlinkSync(
        join(outside.path, '.staging'),
        join(fx.temp.path, '.staging'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      writeFileSync(join(outside.path, 'sentinel.txt'), 'sentinel');

      const inspected = await fx.store.inspectStagingOwnership(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(inspected.ok).toBe(false);
      if (!inspected.ok) {
        expect(inspected.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'sidecar_invalid' },
        });
      }
      const removed = await fx.store.removeOwnedStaging(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(removed.ok).toBe(false);
      if (!removed.ok) expect(removed.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const published = await fx.store.publishStaging(fx.root, handle);
      expect(published.ok).toBe(false);
      if (!published.ok) expect(published.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const scanned = await fx.store.scanStaging(fx.root, handle);
      expect(scanned.ok).toBe(false);
      if (!scanned.ok) expect(scanned.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const retried = await fx.store.retryPublishFromRecovery(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
        destination: 'published/staging-link',
        expectedManifestHash: 'a'.repeat(64),
      });
      expect(retried.ok).toBe(false);
      if (!retried.ok) expect(retried.error.code).toBe('STAGING_OWNERSHIP_INVALID');

      const port = new SafeFileStoreOperationFilePort(fx.store, fx.root);
      const inspection = await port.inspect({
        rootId: fx.root.rootId,
        relativePath: plan.relativePath,
        pathKind: 'directory',
        expectedMarker: marker,
        expectedOperationId: operationId,
      });
      expect(inspection).toMatchObject({
        withinRoot: true,
        exists: true,
        ownershipError: 'STAGING_OWNERSHIP_INVALID',
      });
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: port,
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_300),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'staging_ownership_invalid' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);

      expect(
        readFileSync(join(outside.path, '.staging', plan.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
      expect(
        existsSync(join(outside.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
      expect(readFileSync(join(outside.path, 'sentinel.txt'), 'utf8')).toBe('sentinel');
    } finally {
      try {
        rmdirSync(join(fx.temp.path, '.staging'));
      } catch {
        // best-effort removal of the test junction before root cleanup
      }
      outside.cleanup();
      fx.cleanup();
    }
  });

  it('fails closed when .meta is a junction and preserves both staging and outside sidecar', async () => {
    const fx = await createFixture();
    const outside = createTempFsRoot('dfc-safe-outside-');
    try {
      const operationId = testUuid(8_412) as OperationId;
      const marker = 'marker-meta-link';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-meta-link',
        [plan.resource],
        operationId,
      );
      renameSync(
        join(fx.temp.path, '.staging', '.meta'),
        join(outside.path, '.meta'),
      );
      symlinkSync(
        join(outside.path, '.meta'),
        join(fx.temp.path, '.staging', '.meta'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      writeFileSync(join(outside.path, 'sentinel.txt'), 'sentinel');

      const inspected = await fx.store.inspectStagingOwnership(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(inspected.ok).toBe(false);
      if (!inspected.ok) {
        expect(inspected.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'sidecar_invalid' },
        });
      }
      const removed = await fx.store.removeOwnedStaging(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(removed.ok).toBe(false);
      const scanned = await fx.store.scanStaging(fx.root, handle);
      expect(scanned.ok).toBe(false);
      if (!scanned.ok) expect(scanned.error.code).toBe('STAGING_OWNERSHIP_INVALID');

      const port = new SafeFileStoreOperationFilePort(fx.store, fx.root);
      const inspection = await port.inspect({
        rootId: fx.root.rootId,
        relativePath: plan.relativePath,
        pathKind: 'directory',
        expectedMarker: marker,
        expectedOperationId: operationId,
      });
      expect(inspection).toMatchObject({
        withinRoot: true,
        exists: true,
        ownershipError: 'STAGING_OWNERSHIP_INVALID',
      });
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: port,
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_310),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);

      expect(readFileSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      expect(
        existsSync(join(outside.path, '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
      expect(readFileSync(join(outside.path, 'sentinel.txt'), 'utf8')).toBe('sentinel');
    } finally {
      try {
        rmdirSync(join(fx.temp.path, '.staging', '.meta'));
      } catch {
        // best-effort removal of the test junction before root cleanup
      }
      outside.cleanup();
      fx.cleanup();
    }
  });

  it('fails closed when the staging directory itself is a junction', async () => {
    const fx = await createFixture();
    const outside = createTempFsRoot('dfc-safe-outside-');
    let stagingJunctionPath: string | null = null;
    try {
      const operationId = testUuid(8_413) as OperationId;
      const marker = 'marker-tree-link';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      const stagingAbs = join(fx.temp.path, '.staging', plan.stagingId);
      stagingJunctionPath = stagingAbs;
      rmdirSync(stagingAbs);
      const outsideStaging = join(outside.path, plan.stagingId);
      mkdirSync(outsideStaging, { recursive: true });
      writeFileSync(join(outsideStaging, 'a.txt'), 'outside-alpha');
      writeFileSync(join(outside.path, 'sentinel.txt'), 'sentinel');
      symlinkSync(
        outsideStaging,
        stagingAbs,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-tree-link',
        [plan.resource],
        operationId,
      );

      const inspected = await fx.store.inspectStagingOwnership(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(inspected.ok).toBe(false);
      if (!inspected.ok) {
        expect(inspected.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'unsafe_staging_tree' },
        });
      }
      const scanned = await fx.store.scanStaging(fx.root, handle);
      expect(scanned.ok).toBe(false);
      if (!scanned.ok) {
        expect(scanned.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'unsafe_staging_tree' },
        });
      }
      const published = await fx.store.publishStaging(fx.root, handle);
      expect(published.ok).toBe(false);
      if (!published.ok) expect(published.error.code).toBe('STAGING_OWNERSHIP_INVALID');
      const retried = await fx.store.retryPublishFromRecovery(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
        destination: 'published/tree-link',
        expectedManifestHash: 'a'.repeat(64),
      });
      expect(retried.ok).toBe(false);
      if (!retried.ok) expect(retried.error.code).toBe('STAGING_OWNERSHIP_INVALID');

      const port = new SafeFileStoreOperationFilePort(fx.store, fx.root);
      const inspection = await port.inspect({
        rootId: fx.root.rootId,
        relativePath: plan.relativePath,
        pathKind: 'directory',
        expectedMarker: marker,
        expectedOperationId: operationId,
      });
      expect(inspection).toMatchObject({
        withinRoot: true,
        exists: true,
        ownershipError: 'STAGING_OWNERSHIP_INVALID',
      });
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: port,
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_320),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'staging_ownership_invalid' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);
      expect(readFileSync(join(outsideStaging, 'a.txt'), 'utf8')).toBe('outside-alpha');
      expect(readFileSync(join(outside.path, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
    } finally {
      if (stagingJunctionPath !== null) {
        try {
          rmdirSync(stagingJunctionPath);
        } catch {
          // best-effort removal of the test junction before root cleanup
        }
      }
      outside.cleanup();
      fx.cleanup();
    }
  });

  it('reports ownership_invalid during recovery when the staging directory itself is a junction', async () => {
    const fx = await createFixture();
    const outside = createTempFsRoot('dfc-safe-outside-');
    let stagingJunctionPath: string | null = null;
    try {
      const operationId = testUuid(8_414) as OperationId;
      const marker = 'marker-recovery-tree-link';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      unwrap(await fx.store.createStaging(fx.root, plan));
      const stagingAbs = join(fx.temp.path, '.staging', plan.stagingId);
      stagingJunctionPath = stagingAbs;
      rmdirSync(stagingAbs);
      const outsideStaging = join(outside.path, plan.stagingId);
      mkdirSync(outsideStaging, { recursive: true });
      writeFileSync(join(outsideStaging, 'a.txt'), 'outside-alpha');
      writeFileSync(join(outside.path, 'sentinel.txt'), 'sentinel');
      symlinkSync(
        outsideStaging,
        stagingAbs,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const intentResource = {
        ...plan.resource,
        publishIntent: {
          destination: 'published/tree-link-recovery',
          manifestHash: 'a'.repeat(64),
        },
      };
      const op = createFailedOperationWithResources(
        fx.persistence,
        'recovery-tree-link',
        [intentResource],
        operationId,
        'recovery_required',
      );
      const report = unwrap(await fx.recovery.recover(op.id));
      expect(report).toMatchObject({
        outcome: 'ownership_invalid',
        code: 'STAGING_OWNERSHIP_INVALID',
        stagingPreserved: true,
        operationUpdated: false,
      });
      expect(readFileSync(join(outsideStaging, 'a.txt'), 'utf8')).toBe('outside-alpha');
      expect(readFileSync(join(outside.path, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
      const stored = unwrap(fx.persistence.operations.get(op.id));
      expect(stored?.state).toBe('recovery_required');
    } finally {
      if (stagingJunctionPath !== null) {
        try {
          rmdirSync(stagingJunctionPath);
        } catch {
          // best-effort removal of the test junction before root cleanup
        }
      }
      outside.cleanup();
      fx.cleanup();
    }
  });

  it('rejects a final target junction during ownership inspection, removal and cleanup', async () => {
    const fx = await createFixture();
    const outside = createTempFsRoot('dfc-safe-outside-');
    let targetLinkPath: string | null = null;
    try {
      const operationId = testUuid(8_415) as OperationId;
      const marker = 'marker-final-target-link';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      const handle = unwrap(await fx.store.createStaging(fx.root, plan));
      unwrap(await fx.store.writeStagingFile(fx.root, handle, 'a.txt', 'alpha'));
      const manifest = unwrap(await fx.store.scanStaging(fx.root, handle));
      const hash = fx.store.manifestHash(manifest);
      unwrap(
        await fx.store.persistPublishIntent(fx.root, handle, {
          destination: 'published/final-target-link',
          expectedManifestHash: hash,
        }),
      );
      mkdirSync(join(fx.temp.path, 'published'), { recursive: true });
      const outsideTarget = join(outside.path, 'target');
      mkdirSync(outsideTarget, { recursive: true });
      writeFileSync(join(outsideTarget, 'sentinel.txt'), 'sentinel');
      const targetAbs = join(fx.temp.path, 'published', 'final-target-link');
      targetLinkPath = targetAbs;
      symlinkSync(
        outsideTarget,
        targetAbs,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const inspected = await fx.store.inspectStagingOwnership(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(inspected.ok).toBe(false);
      if (!inspected.ok) {
        expect(inspected.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'sidecar_invalid' },
        });
      }
      const removed = await fx.store.removeOwnedStaging(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(removed.ok).toBe(false);
      if (!removed.ok) {
        expect(removed.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'sidecar_invalid' },
        });
      }
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-final-target-link',
        [plan.resource],
        operationId,
      );
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_330),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'staging_ownership_invalid' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);
      expect(readFileSync(join(outsideTarget, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(readFileSync(join(fx.temp.path, '.staging', plan.stagingId, 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      expect(
        existsSync(join(fx.temp.path, '.staging', '.meta', `${plan.stagingId}.json`)),
      ).toBe(true);
    } finally {
      if (targetLinkPath !== null) {
        try {
          if (process.platform === 'win32') rmdirSync(targetLinkPath);
          else unlinkSync(targetLinkPath);
        } catch {
          // best-effort removal of the test link before root cleanup
        }
      }
      outside.cleanup();
      fx.cleanup();
    }
  });

  it('treats a staging tree with folded sibling collisions as unsafe and preserves it', async () => {
    const fx = await createFixture();
    try {
      const operationId = testUuid(8_416) as OperationId;
      const marker = 'marker-colliding-staging-tree';
      const plan = unwrap(await fx.store.allocateStaging(fx.root, { operationId, marker }));
      unwrap(await fx.store.createStaging(fx.root, plan));
      const stagingAbs = join(fx.temp.path, '.staging', plan.stagingId);
      writeFileSync(join(stagingAbs, 'Caf\u00e9.txt'), 'nfc');
      writeFileSync(join(stagingAbs, 'Cafe\u0301.txt'), 'nfd');
      const inspected = await fx.store.inspectStagingOwnership(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(inspected.ok).toBe(true);
      if (inspected.ok) expect(inspected.value.treeSafe).toBe(false);
      const scanned = await fx.store.scanOwnedStaging(fx.root, {
        stagingId: plan.stagingId,
        operationId,
        marker,
      });
      expect(scanned.ok).toBe(false);
      if (!scanned.ok) {
        expect(scanned.error).toMatchObject({
          code: 'STAGING_OWNERSHIP_INVALID',
          params: { reason: 'unsafe_staging_tree' },
        });
      }
      const failed = createFailedOperationWithResources(
        fx.persistence,
        'cleanup-colliding-staging-tree',
        [plan.resource],
        operationId,
      );
      const cleaner = new OperationResourceCleaner({
        operations: fx.persistence.operations,
        workflow: fx.persistence.workflow,
        filePort: new SafeFileStoreOperationFilePort(fx.store, fx.root),
        clock: fx.clock,
        ids: createSequentialIdGenerator(5_340),
      });
      const report = unwrap(await cleaner.cleanup(failed));
      expect(report.removed).toEqual([]);
      expect(report.preserved).toEqual([
        { resource: plan.resource, reason: 'staging_ownership_invalid' },
      ]);
      expect(report.ownershipIssues).toEqual([
        { resource: plan.resource, code: 'STAGING_OWNERSHIP_INVALID' },
      ]);
      expect(readFileSync(join(stagingAbs, 'Caf\u00e9.txt'), 'utf8')).toBe('nfc');
      expect(readFileSync(join(stagingAbs, 'Cafe\u0301.txt'), 'utf8')).toBe('nfd');
    } finally {
      fx.cleanup();
    }
  });
});
