import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  parseStagingSidecar,
  serializeStagingSidecar,
  sha256Digest,
  type AuthorizedRoot,
  type OperationId,
  type StagingHandle,
  type StagingPlan,
} from '../../../src/index.js';
import { testUuid, unwrap } from '../../helpers/fixtures.js';
import {
  createStoreWithRoot,
  wrapFileSystem,
} from '../../helpers/fs-fixtures.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function err(result: { readonly ok: boolean; readonly error?: { readonly code: string; readonly params: Record<string, unknown> } }) {
  expect(result.ok).toBe(false);
  if (result.ok) return { code: '', params: {} };
  return { code: result.error?.code ?? '', params: result.error?.params ?? {} };
}

async function stageFiles(
  store: SafeFileStore,
  root: AuthorizedRoot,
  files: Readonly<Record<string, string>>,
  options: { readonly operationId?: OperationId; readonly marker?: string } = {},
): Promise<{
  readonly operationId: OperationId;
  readonly marker: string;
  readonly plan: StagingPlan;
  readonly handle: StagingHandle;
}> {
  const operationId = options.operationId ?? (testUuid(1) as OperationId);
  const marker = options.marker ?? `dfc:file_publish:${operationId}`;
  const plan = unwrap(await store.allocateStaging(root, { operationId, marker }));
  const handle = unwrap(await store.createStaging(root, plan));
  for (const [relativePath, content] of Object.entries(files)) {
    unwrap(await store.writeStagingFile(root, handle, relativePath, content));
  }
  return { operationId, marker, plan, handle };
}

describe('controlled staging, sidecar ownership and exclusive writes', () => {
  it('generates staging IDs internally, creates a sidecar and keeps metadata outside content', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const plan = unwrap(
        await store.allocateStaging(root, {
          operationId: testUuid(1) as OperationId,
          marker: 'marker-1',
        }),
      );
      expect(plan.stagingId).toMatch(/^stg-[0-9a-f]{32}$/);
      expect(plan.relativePath).toBe(`.staging/${plan.stagingId}`);
      expect(plan.sidecarPath).toBe(`.staging/.meta/${plan.stagingId}.json`);
      expect(plan.resource).toEqual({
        kind: 'staging_path',
        pathKind: 'directory',
        rootId: root.rootId,
        relativePath: plan.relativePath,
        marker: 'marker-1',
      });
      expect(existsSync(join(temp.path, '.staging', plan.stagingId))).toBe(false);

      const handle = unwrap(await store.createStaging(root, plan));
      expect(handle.stagingId).toBe(plan.stagingId);
      expect(handle.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(existsSync(join(temp.path, '.staging', plan.stagingId))).toBe(true);
      const sidecarPath = join(temp.path, '.staging', '.meta', `${plan.stagingId}.json`);
      expect(existsSync(sidecarPath)).toBe(true);
      const sidecarText = readFileSync(sidecarPath, 'utf8');
      expect(sidecarText).not.toContain(temp.path);
      const sidecar = parseStagingSidecar(sidecarText);
      expect(sidecar).toMatchObject({
        schemaVersion: 1,
        stagingId: plan.stagingId,
        operationId: testUuid(1),
        marker: 'marker-1',
        rootId: root.rootId,
        relativePath: plan.relativePath,
        expectedDestination: null,
        expectedManifestHash: null,
      });
      expect(serializeStagingSidecar(sidecar)).toBe(sidecarText);

      unwrap(await store.writeStagingFile(root, handle, 'artifacts/a.txt', 'hello'));
      const scan = unwrap(await store.scanStaging(root, handle));
      expect(scan.entries).toEqual([
        {
          pathKey: 'artifacts/a.txt',
          displayPath: 'artifacts/a.txt',
          kind: 'file',
          size: 5,
          sha256: sha256('hello'),
        },
      ]);
      expect(existsSync(join(temp.path, '.staging', plan.stagingId, '.meta'))).toBe(false);
      expect(existsSync(join(temp.path, '.staging', plan.stagingId, '.staging'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('rejects forged plans, caller-controlled staging IDs and invalid ownership inputs', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const forged = {
        handleKind: 'dfc-staging-plan',
        rootId: root.rootId,
        operationId: testUuid(1),
        marker: 'm',
        stagingId: `stg-${'0'.repeat(32)}`,
        relativePath: `.staging/stg-${'0'.repeat(32)}`,
        sidecarPath: `.staging/.meta/stg-${'0'.repeat(32)}.json`,
        resource: {
          kind: 'staging_path',
          pathKind: 'directory',
          rootId: root.rootId,
          relativePath: `.staging/stg-${'0'.repeat(32)}`,
          marker: 'm',
        },
      } as StagingPlan;
      const forgedResult = await store.createStaging(root, forged);
      expect(err(forgedResult)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'forged_staging' },
      });
      const invalidOwnership = await store.allocateStaging(root, {
        operationId: 'not-a-uuid' as OperationId,
        marker: 'm',
      });
      expect(err(invalidOwnership).code).toBe('INVALID_REQUEST');
      const emptyMarker = await store.allocateStaging(root, {
        operationId: testUuid(2) as OperationId,
        marker: '',
      });
      expect(err(emptyMarker).code).toBe('INVALID_REQUEST');

      const plan = unwrap(
        await store.allocateStaging(root, {
          operationId: testUuid(3) as OperationId,
          marker: 'm3',
        }),
      );
      const forgedHandle = {
        handleKind: 'dfc-staging-handle',
        rootId: root.rootId,
        operationId: plan.operationId,
        marker: plan.marker,
        stagingId: plan.stagingId,
        relativePath: plan.relativePath,
        sidecarPath: plan.sidecarPath,
        createdAt: '2026-12-29T03:19:28.910Z',
        resource: plan.resource,
      } as StagingHandle;
      expect(err(await store.writeStagingFile(root, forgedHandle, 'a.txt', 'x')).code).toBe(
        'STAGING_OWNERSHIP_INVALID',
      );
      const realHandle = unwrap(await store.createStaging(root, plan));
      for (const badRoot of [null, undefined] as unknown as AuthorizedRoot[]) {
        const rejected = [
          await store.createStaging(badRoot, plan),
          await store.writeStagingFile(badRoot, realHandle, 'a.txt', 'x'),
          await store.publishStaging(badRoot, realHandle),
          await store.removeOwnedStaging(badRoot, {
            stagingId: plan.stagingId,
            operationId: plan.operationId,
            marker: plan.marker,
          }),
        ];
        for (const result of rejected) {
          expect(err(result)).toMatchObject({
            code: 'PATH_UNSAFE',
            params: { reason: 'forged_root' },
          });
        }
      }
    } finally {
      temp.cleanup();
    }
  });

  it('exclusively writes files, rejects overwrites/collisions/reserved paths and supports async content', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const { handle, plan } = await stageFiles(store, root, {});
      unwrap(await store.writeStagingFile(root, handle, 'artifacts/a.txt', 'first'));
      const duplicate = await store.writeStagingFile(root, handle, 'artifacts/a.txt', 'second');
      expect(err(duplicate)).toMatchObject({
        code: 'DESTINATION_EXISTS',
        params: { targetPathKey: 'artifacts/a.txt' },
      });
      expect(
        readFileSync(join(temp.path, '.staging', plan.stagingId, 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('first');

      const caseCollision = await store.writeStagingFile(root, handle, 'ARTIFACTS/a.txt', 'x');
      expect(err(caseCollision)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      unwrap(
        await store.writeStagingFile(root, handle, 'artifacts/Caf\u00e9.txt', 'nfc-content'),
      );
      const normalizationCollision = await store.writeStagingFile(
        root,
        handle,
        'artifacts/Cafe\u0301.txt',
        'nfd-content',
      );
      expect(err(normalizationCollision)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      expect(
        readFileSync(join(temp.path, '.staging', plan.stagingId, 'artifacts', 'Caf\u00e9.txt'), 'utf8'),
      ).toBe('nfc-content');
      for (const bad of ['.meta/x.json', '../escape.txt', '/absolute.txt', 'C:\\x', 'a//b', 'CON']) {
        const result = await store.writeStagingFile(root, handle, bad, 'x');
        expect(err(result).code, bad).toBe('PATH_UNSAFE');
      }
      const invalidContent = await store.writeStagingFile(
        root,
        handle,
        'invalid.txt',
        7 as unknown as string,
      );
      expect(err(invalidContent).code).toBe('INVALID_REQUEST');

      async function* chunks() {
        yield 'hello ';
        yield Buffer.from('stream');
      }
      const streamed = unwrap(
        await store.writeStagingFile(root, handle, 'streamed.txt', chunks()),
      );
      expect(streamed.size).toBe(12);
      expect(
        readFileSync(join(temp.path, '.staging', plan.stagingId, 'streamed.txt'), 'utf8'),
      ).toBe('hello stream');
      const zero = unwrap(await store.writeStagingFile(root, handle, 'empty.txt', ''));
      expect(zero.size).toBe(0);
      async function* invalidChunks() {
        yield 'ok';
        yield 42 as unknown as string;
      }
      const invalidGenerator = await store.writeStagingFile(
        root,
        handle,
        'invalid-generator.txt',
        invalidChunks() as never,
      );
      expect(err(invalidGenerator).code).toBe('INVALID_REQUEST');
      expect(
        existsSync(join(temp.path, '.staging', plan.stagingId, 'invalid-generator.txt')),
      ).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('rejects writes after sidecar tampering and enforces single-file limits before partial results', async () => {
    const { temp, store, root } = await createStoreWithRoot({ limits: { maxFileBytes: 4 } });
    try {
      const { handle, plan } = await stageFiles(store, root, {});
      const tooBig = await store.writeStagingFile(root, handle, 'big.txt', 'hello');
      expect(err(tooBig)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'single_file_bytes', actual: 5, maximum: 4 },
      });
      expect(existsSync(join(temp.path, '.staging', plan.stagingId, 'big.txt'))).toBe(false);
      expect((await store.writeStagingFile(root, handle, 'exact.txt', 'abcd')).ok).toBe(true);
      async function* tooLong() {
        yield 'ab';
        yield 'cde';
      }
      const streamTooBig = await store.writeStagingFile(root, handle, 'stream.txt', tooLong());
      expect(err(streamTooBig).code).toBe('FILE_LIMIT_EXCEEDED');
      expect(existsSync(join(temp.path, '.staging', plan.stagingId, 'stream.txt'))).toBe(false);

      const sidecarPath = join(temp.path, '.staging', '.meta', `${plan.stagingId}.json`);
      writeFileSync(sidecarPath, '{"tampered":true}');
      const tampered = await store.writeStagingFile(root, handle, 'after.txt', 'x');
      expect(err(tampered)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'sidecar_invalid' },
      });
    } finally {
      temp.cleanup();
    }
  });
});

describe('same-volume atomic no-overwrite publication', () => {
  it('persists publish intent, publishes once and never overwrites an existing destination', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, {
        'artifacts/a.txt': 'alpha',
        'notes.txt': 'notes',
      });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      const persisted = unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/out',
          expectedManifestHash: hash,
        }),
      );
      expect(persisted.manifestHash).toBe(hash);
      expect(persisted.sidecar.expectedDestination).toBe('published/out');
      expect(persisted.sidecar.expectedManifestHash).toBe(hash);
      const sidecarOnDisk = parseStagingSidecar(
        readFileSync(
          join(temp.path, '.staging', '.meta', `${staged.plan.stagingId}.json`),
          'utf8',
        ),
      );
      expect(sidecarOnDisk.expectedDestination).toBe('published/out');

      const published = unwrap(
        await store.publishStaging(root, staged.handle, {
          destination: 'published/out',
          expectedManifestHash: hash,
        }),
      );
      expect(published).toMatchObject({
        destination: 'published/out',
        targetPathKey: 'published/out',
        manifestHash: hash,
        files: 2,
        bytes: 10,
      });
      expect(existsSync(join(temp.path, '.staging', staged.plan.stagingId))).toBe(false);
      expect(readFileSync(join(temp.path, 'published', 'out', 'artifacts', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
      expect(readFileSync(join(temp.path, 'published', 'out', 'notes.txt'), 'utf8')).toBe('notes');
      expect(existsSync(join(temp.path, 'published', 'out', '.meta'))).toBe(false);
      const verified = unwrap(
        await store.verifyDestinationManifest(root, 'published/out', hash),
      );
      expect(verified).toMatchObject({ exists: true, hashMatches: true, manifestHash: hash });

      const writeAfter = await store.writeStagingFile(root, staged.handle, 'late.txt', 'late');
      expect(err(writeAfter).code).toBe('STAGING_OWNERSHIP_INVALID');
      const publishAgain = await store.publishStaging(root, staged.handle, {
        destination: 'published/out',
        expectedManifestHash: hash,
      });
      expect(err(publishAgain).code).toBe('STAGING_OWNERSHIP_INVALID');

      const finalized = unwrap(
        await store.finalizeCommittedSidecar(root, {
          stagingId: staged.plan.stagingId,
          operationId: staged.operationId,
          marker: staged.marker,
          destination: 'published/out',
          expectedManifestHash: hash,
        }),
      );
      expect(finalized.removedSidecar).toBe(true);
      expect(
        existsSync(join(temp.path, '.staging', '.meta', `${staged.plan.stagingId}.json`)),
      ).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('auto-persists intent on direct publish to an absent destination', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'a' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      const published = unwrap(
        await store.publishStaging(root, staged.handle, {
          destination: 'published/auto',
          expectedManifestHash: hash,
        }),
      );
      expect(published.manifestHash).toBe(hash);
      expect(existsSync(join(temp.path, 'published', 'auto', 'a.txt'))).toBe(true);
    } finally {
      temp.cleanup();
    }
  });

  it('requires persisted intent for no-input publish and reports a hash-mismatched existing target', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      const withoutIntent = await store.publishStaging(root, staged.handle);
      expect(err(withoutIntent)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'sidecar_mismatch' },
      });
      unwrap(
        await store.publishStaging(root, staged.handle, {
          destination: 'published/hash-check',
          expectedManifestHash: hash,
        }),
      );
      const wrong = unwrap(
        await store.verifyDestinationManifest(root, 'published/hash-check', sha256('wrong')),
      );
      expect(wrong).toMatchObject({
        exists: true,
        hashMatches: false,
        manifestHash: hash,
      });
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a final destination segment that collides with an existing sibling key', async () => {
    let injectCollision = false;
    const fs = wrapFileSystem({
      readdir: async (path) => {
        if (
          injectCollision &&
          path.replaceAll('\\', '/').endsWith('/published')
        ) {
          return ['Out'];
        }
        return DEFAULT_SAFE_FILE_SYSTEM.readdir(path);
      },
    });
    const { temp, store, root } = await createStoreWithRoot({ fs });
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/out',
          expectedManifestHash: hash,
        }),
      );
      mkdirSync(join(temp.path, 'published'), { recursive: true });
      injectCollision = true;
      const result = await store.publishStaging(root, staged.handle, {
        destination: 'published/out',
        expectedManifestHash: hash,
      });
      expect(err(result)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      expect(existsSync(join(temp.path, 'published', 'out'))).toBe(false);
      expect(
        readFileSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a destination parent junction for publish intent and ownership inspection', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/out',
          expectedManifestHash: hash,
        }),
      );
      const outside = join(temp.path, 'outside-target');
      mkdirSync(join(outside, 'out'), { recursive: true });
      writeFileSync(join(outside, 'out', 'keep.txt'), 'keep');
      symlinkSync(
        outside,
        join(temp.path, 'published'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const persistedAgain = await store.persistPublishIntent(root, staged.handle, {
        destination: 'published/out',
        expectedManifestHash: hash,
      });
      expect(err(persistedAgain)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      const ownership = await store.inspectStagingOwnership(root, {
        stagingId: staged.plan.stagingId,
        operationId: staged.operationId,
        marker: staged.marker,
      });
      expect(err(ownership)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'sidecar_invalid' },
      });
      const published = await store.publishStaging(root, staged.handle, {
        destination: 'published/out',
        expectedManifestHash: hash,
      });
      expect(err(published)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      expect(readFileSync(join(outside, 'out', 'keep.txt'), 'utf8')).toBe('keep');
      expect(
        readFileSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a final destination junction as FILE_LINK_UNSAFE for intent and publish', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      mkdirSync(join(temp.path, 'published'), { recursive: true });
      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/final-link',
          expectedManifestHash: hash,
        }),
      );
      const outside = join(temp.path, 'outside-target');
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, 'sentinel.txt'), 'sentinel');
      symlinkSync(
        outside,
        join(temp.path, 'published', 'final-link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const persistedAgain = await store.persistPublishIntent(root, staged.handle, {
        destination: 'published/final-link',
        expectedManifestHash: hash,
      });
      expect(err(persistedAgain)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      const published = await store.publishStaging(root, staged.handle, {
        destination: 'published/final-link',
        expectedManifestHash: hash,
      });
      expect(err(published)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      expect(readFileSync(join(outside, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(
        readFileSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'), 'utf8'),
      ).toBe('alpha');
    } finally {
      temp.cleanup();
    }
  });

  it('serializes writes from two authorized handles of the same root in one store', async () => {
    let activeRenames = 0;
    let maxActiveRenames = 0;
    const fs = wrapFileSystem({
      rename: async (from, to) => {
        activeRenames += 1;
        maxActiveRenames = Math.max(maxActiveRenames, activeRenames);
        try {
          await new Promise((resolve) => setTimeout(resolve, 25));
          await DEFAULT_SAFE_FILE_SYSTEM.rename(from, to);
        } finally {
          activeRenames -= 1;
        }
      },
    });
    const { temp, store, root } = await createStoreWithRoot({ fs });
    try {
      const secondHandle = unwrap(await store.authorizeRoot(temp.path));
      expect(secondHandle).not.toBe(root);
      expect(secondHandle.rootId).toBe(root.rootId);
      const stagedA = await stageFiles(store, root, { 'a.txt': 'alpha' }, {
        operationId: testUuid(41) as OperationId,
      });
      const stagedB = await stageFiles(store, secondHandle, { 'b.txt': 'beta' }, {
        operationId: testUuid(42) as OperationId,
      });
      const hashA = store.manifestHash(unwrap(await store.scanStaging(root, stagedA.handle)));
      const hashB = store.manifestHash(
        unwrap(await store.scanStaging(secondHandle, stagedB.handle)),
      );
      unwrap(
        await store.persistPublishIntent(root, stagedA.handle, {
          destination: 'published/a',
          expectedManifestHash: hashA,
        }),
      );
      unwrap(
        await store.persistPublishIntent(secondHandle, stagedB.handle, {
          destination: 'published/b',
          expectedManifestHash: hashB,
        }),
      );
      const [publishedA, publishedB] = await Promise.all([
        store.publishStaging(root, stagedA.handle, {
          destination: 'published/a',
          expectedManifestHash: hashA,
        }),
        store.publishStaging(secondHandle, stagedB.handle, {
          destination: 'published/b',
          expectedManifestHash: hashB,
        }),
      ]);
      expect(publishedA.ok).toBe(true);
      expect(publishedB.ok).toBe(true);
      expect(maxActiveRenames).toBe(1);
    } finally {
      temp.cleanup();
    }
  });

  it('honors a smaller injected path limit before mutating sidecar intent', async () => {
    const { temp, store, root } = await createStoreWithRoot({
      limits: { maxPathUtf16CodeUnits: 40 },
    });
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      const tooLong = 'd'.repeat(41);
      const result = await store.persistPublishIntent(root, staged.handle, {
        destination: tooLong,
        expectedManifestHash: hash,
      });
      expect(err(result)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'too_long' },
      });
      expect(
        readFileSync(
          join(temp.path, '.staging', '.meta', `${staged.plan.stagingId}.json`),
          'utf8',
        ),
      ).toContain('"expectedDestination":null');
    } finally {
      temp.cleanup();
    }
  });

  it('returns DESTINATION_EXISTS and preserves both existing empty/non-empty targets and staging', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      for (const nonEmpty of [false, true]) {
        const targetRelative = nonEmpty ? 'published/nonempty' : 'published/empty';
        const targetAbs = join(temp.path, ...targetRelative.split('/'));
        mkdirSync(targetAbs, { recursive: true });
        if (nonEmpty) writeFileSync(join(targetAbs, 'keep.txt'), 'keep');
        const staged = await stageFiles(
          store,
          root,
          { 'a.txt': 'new' },
          { operationId: testUuid(nonEmpty ? 12 : 11) as OperationId },
        );
        const manifest = unwrap(await store.scanStaging(root, staged.handle));
        const hash = store.manifestHash(manifest);
        const persisted = await store.persistPublishIntent(root, staged.handle, {
          destination: targetRelative,
          expectedManifestHash: hash,
        });
        expect(err(persisted)).toMatchObject({
          code: 'DESTINATION_EXISTS',
          params: { targetPathKey: targetRelative },
        });
        expect(existsSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'))).toBe(true);
        if (nonEmpty) {
          expect(readFileSync(join(targetAbs, 'keep.txt'), 'utf8')).toBe('keep');
        } else {
          expect(existsSync(join(targetAbs, 'a.txt'))).toBe(false);
        }
      }
    } finally {
      temp.cleanup();
    }
  });

  it('rejects cross-volume publication before rename and maps EXDEV', async () => {
    const base = await createStoreWithRoot();
    try {
      const exdevFs = wrapFileSystem({
        rename: async () => {
          const error = new Error('cross volume') as NodeJS.ErrnoException;
          error.code = 'EXDEV';
          throw error;
        },
      });
      const exdevStore = new SafeFileStore({ fs: exdevFs });
      const exdevRoot = await exdevStore.authorizeRoot(base.temp.path);
      expect(exdevRoot.ok).toBe(true);
      if (!exdevRoot.ok) return;
      const exdevStaged = await stageFiles(exdevStore, exdevRoot.value, { 'b.txt': 'b' }, {
        operationId: testUuid(31) as OperationId,
      });
      const exdevHash = exdevStore.manifestHash(
        unwrap(await exdevStore.scanStaging(exdevRoot.value, exdevStaged.handle)),
      );
      unwrap(
        await exdevStore.persistPublishIntent(exdevRoot.value, exdevStaged.handle, {
          destination: 'published/exdev',
          expectedManifestHash: exdevHash,
        }),
      );
      const exdevResult = await exdevStore.publishStaging(exdevRoot.value, exdevStaged.handle, {
        destination: 'published/exdev',
        expectedManifestHash: exdevHash,
      });
      expect(err(exdevResult)).toMatchObject({
        code: 'CROSS_VOLUME_UNSUPPORTED',
        params: { reason: 'exdev' },
      });
      expect(existsSync(join(base.temp.path, 'published', 'exdev'))).toBe(false);
    } finally {
      base.temp.cleanup();
    }
  });

  it('detects volume mismatch before rename using the injected volume seam', async () => {
    const temp = createStoreWithRoot();
    const storeRef = temp;
    const created = await storeRef;
    try {
      let mismatchPath: string | null = null;
      const fs = wrapFileSystem({
        volumeId: async (path) => {
          const id = await DEFAULT_SAFE_FILE_SYSTEM.volumeId(path);
          return mismatchPath !== null && path === mismatchPath ? `${id}-other` : id;
        },
      });
      const store = new SafeFileStore({ fs });
      const root = unwrap(await store.authorizeRoot(created.temp.path));
      const staged = await stageFiles(store, root, { 'a.txt': 'a' });
      const hash = store.manifestHash(unwrap(await store.scanStaging(root, staged.handle)));
      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/mismatch',
          expectedManifestHash: hash,
        }),
      );
      mismatchPath = join(created.temp.path, 'published');
      const result = await store.publishStaging(root, staged.handle, {
        destination: 'published/mismatch',
        expectedManifestHash: hash,
      });
      expect(err(result)).toMatchObject({
        code: 'CROSS_VOLUME_UNSUPPORTED',
        params: { reason: 'device_mismatch' },
      });
      expect(existsSync(join(created.temp.path, 'published', 'mismatch'))).toBe(false);
    } finally {
      created.temp.cleanup();
    }
  });

  it('fails closed on hash mismatch, tampering, injected digest/rename failure without a target', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      const wrongHash = sha256('wrong');
      const wrongIntent = await store.persistPublishIntent(root, staged.handle, {
        destination: 'published/wrong-hash',
        expectedManifestHash: wrongHash,
      });
      expect(err(wrongIntent)).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'manifest_mismatch' },
      });
      expect(existsSync(join(temp.path, 'published', 'wrong-hash'))).toBe(false);

      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/tampered',
          expectedManifestHash: hash,
        }),
      );
      appendFileSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'), '!');
      const tampered = await store.publishStaging(root, staged.handle, {
        destination: 'published/tampered',
        expectedManifestHash: hash,
      });
      expect(err(tampered)).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'manifest_mismatch' },
      });
      expect(existsSync(join(temp.path, 'published', 'tampered'))).toBe(false);

      const staged2 = await stageFiles(store, root, { 'b.txt': 'beta' }, {
        operationId: testUuid(42) as OperationId,
      });
      const hash2 = store.manifestHash(unwrap(await store.scanStaging(root, staged2.handle)));
      unwrap(
        await store.persistPublishIntent(root, staged2.handle, {
          destination: 'published/rename-fail',
          expectedManifestHash: hash2,
        }),
      );
      const renameFs = wrapFileSystem({
        rename: async () => {
          const error = new Error('denied') as NodeJS.ErrnoException;
          error.code = 'EPERM';
          throw error;
        },
      });
      const renameStore = new SafeFileStore({ fs: renameFs });
      const renameRoot = unwrap(await renameStore.authorizeRoot(temp.path));
      // Build staging in the wrapped store so its private handle is valid.
      const staged3 = await stageFiles(renameStore, renameRoot, { 'c.txt': 'gamma' }, {
        operationId: testUuid(43) as OperationId,
      });
      const hash3 = renameStore.manifestHash(
        unwrap(await renameStore.scanStaging(renameRoot, staged3.handle)),
      );
      unwrap(
        await renameStore.persistPublishIntent(renameRoot, staged3.handle, {
          destination: 'published/rename-fail',
          expectedManifestHash: hash3,
        }),
      );
      const renameFail = await renameStore.publishStaging(renameRoot, staged3.handle, {
        destination: 'published/rename-fail',
        expectedManifestHash: hash3,
      });
      expect(err(renameFail)).toMatchObject({
        code: 'FILE_IO_FAILED',
        params: { operation: 'rename', reason: 'permission_denied' },
      });
      expect(existsSync(join(temp.path, 'published', 'rename-fail'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('fails closed without a target when injected manifest hashing throws during publish', async () => {
    let failHashing = false;
    const digest = {
      sha256Hex(input: string | Uint8Array): string {
        if (failHashing) throw new Error('injected hash failure');
        return sha256Digest.sha256Hex(input);
      },
    };
    const { temp, store, root } = await createStoreWithRoot({ digest });
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const manifest = unwrap(await store.scanStaging(root, staged.handle));
      const hash = store.manifestHash(manifest);
      unwrap(
        await store.persistPublishIntent(root, staged.handle, {
          destination: 'published/hash-injected',
          expectedManifestHash: hash,
        }),
      );
      failHashing = true;
      const failed = await store.publishStaging(root, staged.handle, {
        destination: 'published/hash-injected',
        expectedManifestHash: hash,
      });
      expect(err(failed).code).toBe('FILE_IO_FAILED');
      expect(existsSync(join(temp.path, 'published', 'hash-injected'))).toBe(false);
      expect(existsSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'))).toBe(true);
      failHashing = false;
      const retried = unwrap(
        await store.publishStaging(root, staged.handle, {
          destination: 'published/hash-injected',
          expectedManifestHash: hash,
        }),
      );
      expect(retried.manifestHash).toBe(hash);
      expect(readFileSync(join(temp.path, 'published', 'hash-injected', 'a.txt'), 'utf8')).toBe(
        'alpha',
      );
    } finally {
      temp.cleanup();
    }
  });

  it('validates destinations and enforces manifest byte/entry limits before publication', async () => {
    const { temp, store, root } = await createStoreWithRoot({
      limits: { maxFileBytes: 4, maxTotalBytes: 6 },
    });
    try {
      const staged = await stageFiles(store, root, {
        'a.txt': 'abcd',
        'b.txt': 'efgh',
      });
      const tooBig = await store.scanStaging(root, staged.handle);
      expect(err(tooBig)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'tree_bytes', actual: 8, maximum: 6 },
      });
      const publish = await store.persistPublishIntent(root, staged.handle, {
        destination: 'published/too-big',
      });
      expect(err(publish).code).toBe('FILE_LIMIT_EXCEEDED');
      expect(existsSync(join(temp.path, 'published', 'too-big'))).toBe(false);

      for (const badDestination of [
        '../escape',
        '.staging/x',
        'snapshots',
        'snapshots/a/b',
        '.meta/x',
        'C:\\x',
      ]) {
        const result = await store.persistPublishIntent(root, staged.handle, {
          destination: badDestination,
        });
        expect(err(result).code, badDestination).toBe('PATH_UNSAFE');
      }
      const snapshotDestination = await store.persistPublishIntent(root, staged.handle, {
        destination: 'snapshots/snap-1',
      });
      expect(err(snapshotDestination).code).toBe('FILE_LIMIT_EXCEEDED');
    } finally {
      temp.cleanup();
    }
  });
});

describe('ownership cleanup boundaries', () => {
  it('removes only verified owned staging and sidecar, preserving unowned and committed paths', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      writeFileSync(join(temp.path, '.staging', 'unowned.txt'), 'user');
      const list = unwrap(await store.listStagingRoot(root));
      expect(list).toEqual([
        { name: staged.plan.stagingId, pathKind: 'directory' },
        { name: 'unowned.txt', pathKind: 'file' },
      ]);
      const removed = unwrap(
        await store.removeOwnedStaging(root, {
          stagingId: staged.plan.stagingId,
          operationId: staged.operationId,
          marker: staged.marker,
        }),
      );
      expect(removed).toEqual({ removedStaging: true, removedSidecar: true });
      expect(existsSync(join(temp.path, '.staging', staged.plan.stagingId))).toBe(false);
      expect(
        existsSync(join(temp.path, '.staging', '.meta', `${staged.plan.stagingId}.json`)),
      ).toBe(false);
      expect(readFileSync(join(temp.path, '.staging', 'unowned.txt'), 'utf8')).toBe('user');

      const tampered = await stageFiles(store, root, { 'b.txt': 'beta' }, {
        operationId: testUuid(51) as OperationId,
      });
      writeFileSync(
        join(temp.path, '.staging', '.meta', `${tampered.plan.stagingId}.json`),
        '{"tampered":true}',
      );
      const refused = await store.removeOwnedStaging(root, {
        stagingId: tampered.plan.stagingId,
        operationId: tampered.operationId,
        marker: tampered.marker,
      });
      expect(err(refused).code).toBe('STAGING_OWNERSHIP_INVALID');
      expect(existsSync(join(temp.path, '.staging', tampered.plan.stagingId, 'b.txt'))).toBe(true);

      const committed = await stageFiles(store, root, { 'c.txt': 'gamma' }, {
        operationId: testUuid(52) as OperationId,
      });
      const hash = store.manifestHash(unwrap(await store.scanStaging(root, committed.handle)));
      unwrap(
        await store.publishStaging(root, committed.handle, {
          destination: 'published/committed',
          expectedManifestHash: hash,
        }),
      );
      // Even a tampered/recreated staging directory cannot be cleaned once the
      // publish intent points at an existing committed target.
      mkdirSync(join(temp.path, '.staging', committed.plan.stagingId), { recursive: true });
      writeFileSync(join(temp.path, '.staging', committed.plan.stagingId, 'c.txt'), 'gamma');
      const cleanupCommitted = await store.removeOwnedStaging(root, {
        stagingId: committed.plan.stagingId,
        operationId: committed.operationId,
        marker: committed.marker,
      });
      expect(err(cleanupCommitted)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'unexpected_content' },
      });
      expect(readFileSync(join(temp.path, 'published', 'committed', 'c.txt'), 'utf8')).toBe('gamma');

      const orphan = await stageFiles(store, root, { 'd.txt': 'delta' }, {
        operationId: testUuid(53) as OperationId,
      });
      rmSync(join(temp.path, '.staging', orphan.plan.stagingId), {
        recursive: true,
        force: true,
      });
      const sidecarOnly = unwrap(
        await store.removeOwnedStaging(root, {
          stagingId: orphan.plan.stagingId,
          operationId: orphan.operationId,
          marker: orphan.marker,
        }),
      );
      expect(sidecarOnly).toEqual({ removedStaging: false, removedSidecar: true });
      expect(
        existsSync(join(temp.path, '.staging', '.meta', `${orphan.plan.stagingId}.json`)),
      ).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('refuses to remove a staging tree containing a symlink or hard link', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const staged = await stageFiles(store, root, { 'a.txt': 'alpha' });
      const link = join(temp.path, '.staging', staged.plan.stagingId, 'link');
      try {
        symlinkSync(join(temp.path, '.staging', 'unowned-target.txt'), link, 'file');
      } catch (error) {
        // On Windows symlink creation may be denied; a junction is always
        // available and still exercises the unsafe-tree branch.
        mkdirSync(join(temp.path, 'outside-dir'), { recursive: true });
        symlinkSync(
          join(temp.path, 'outside-dir'),
          link,
          process.platform === 'win32' ? 'junction' : 'dir',
        );
        void error;
      }
      const refused = await store.removeOwnedStaging(root, {
        stagingId: staged.plan.stagingId,
        operationId: staged.operationId,
        marker: staged.marker,
      });
      expect(err(refused)).toMatchObject({
        code: 'STAGING_OWNERSHIP_INVALID',
        params: { reason: 'unsafe_staging_tree' },
      });
      expect(existsSync(join(temp.path, '.staging', staged.plan.stagingId, 'a.txt'))).toBe(true);
    } finally {
      temp.cleanup();
    }
  });

  it('parses and rejects malformed sidecar JSON and schema fields', () => {
    expect(() => parseStagingSidecar('not json')).toThrowError();
    expect(() => parseStagingSidecar('{}')).toThrowError();
    expect(() => parseStagingSidecar('null')).toThrowError();
    expect(() => parseStagingSidecar('[]')).toThrowError();
    expect(() => parseStagingSidecar(JSON.stringify({ schemaVersion: 1 }))).toThrowError();
    const base = {
      schemaVersion: 1,
      stagingId: `stg-${'a'.repeat(32)}`,
      operationId: testUuid(1),
      marker: 'm',
      rootId: `root-${'b'.repeat(32)}`,
      rootDev: '1',
      rootIno: '2',
      relativePath: `.staging/stg-${'a'.repeat(32)}`,
      createdAt: '2026-12-29T03:19:28.910Z',
      expectedDestination: null,
      expectedManifestHash: null,
    };
    expect(parseStagingSidecar(JSON.stringify(base))).toEqual(base);
    expect(() => parseStagingSidecar(JSON.stringify({ ...base, extra: true }))).toThrowError();
    expect(() =>
      parseStagingSidecar(JSON.stringify({ ...base, expectedDestination: 'published/x' })),
    ).toThrowError();
    expect(() =>
      parseStagingSidecar(JSON.stringify({ ...base, expectedManifestHash: 'bad' })),
    ).toThrowError();
  });
});
