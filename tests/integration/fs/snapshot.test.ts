import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  appError,
  type OperationId,
} from '../../../src/index.js';
import { testUuid, unwrap } from '../../helpers/fixtures.js';
import { createStoreWithRoot, wrapFileSystem } from '../../helpers/fs-fixtures.js';

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

function err(result: { readonly ok: boolean; readonly error?: { readonly code: string; readonly params: Record<string, unknown> } }) {
  expect(result.ok).toBe(false);
  if (result.ok) return { code: '', params: {} };
  return { code: result.error?.code ?? '', params: result.error?.params ?? {} };
}

function write(root: string, relative: string, content: string): void {
  const full = join(root, ...relative.split('/'));
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

describe('immutable snapshot primitive', () => {
  it('copies only explicit selections, verifies source/target manifests and preserves source hashes', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'alpha');
      write(temp.path, 'artifacts/sub/b.md', 'bravo');
      write(temp.path, 'notes.txt', 'notes');
      write(temp.path, 'secrets/db.sqlite', 'not-a-real-db');
      write(temp.path, 'logs/app.log', 'log-line');
      write(temp.path, 'inputs/upstream.txt', 'input');
      write(temp.path, '.staging/unowned.txt', 'unowned');
      const sourceHashes = {
        'artifacts/a.txt': sha256(readFileSync(join(temp.path, 'artifacts', 'a.txt'))),
        'artifacts/sub/b.md': sha256(readFileSync(join(temp.path, 'artifacts', 'sub', 'b.md'))),
        'notes.txt': sha256(readFileSync(join(temp.path, 'notes.txt'))),
      };

      const snapshot = unwrap(
        await store.createSnapshot(root, {
          snapshotId: 'snap-1',
          selections: ['artifacts/a.txt', 'artifacts/sub/b.md', 'notes.txt'],
          operationId: testUuid(61) as OperationId,
          marker: 'marker-61',
        }),
      );
      expect(snapshot.snapshotId).toBe('snap-1');
      expect(snapshot.destination).toBe('snapshots/snap-1');
      expect(snapshot.sourceManifestHash).toBe(snapshot.targetManifestHash);
      expect(snapshot.targetManifestHash).toBe(snapshot.manifestHash);
      expect(snapshot.files).toBe(3);
      expect(snapshot.bytes).toBe(5 + 5 + 5);
      expect(snapshot.manifest.entries.map((entry) => entry.displayPath)).toEqual([
        'artifacts/a.txt',
        'artifacts/sub/b.md',
        'notes.txt',
      ]);

      const snapshotRoot = join(temp.path, 'snapshots', 'snap-1');
      expect(readFileSync(join(snapshotRoot, 'artifacts', 'a.txt'), 'utf8')).toBe('alpha');
      expect(readFileSync(join(snapshotRoot, 'artifacts', 'sub', 'b.md'), 'utf8')).toBe('bravo');
      expect(readFileSync(join(snapshotRoot, 'notes.txt'), 'utf8')).toBe('notes');
      expect(existsSync(join(snapshotRoot, 'secrets'))).toBe(false);
      expect(existsSync(join(snapshotRoot, 'logs'))).toBe(false);
      expect(existsSync(join(snapshotRoot, 'inputs'))).toBe(false);
      expect(existsSync(join(snapshotRoot, '.staging'))).toBe(false);
      expect(existsSync(join(snapshotRoot, '.meta'))).toBe(false);
      expect(readFileSync(join(temp.path, '.staging', 'unowned.txt'), 'utf8')).toBe('unowned');
      expect(
        sha256(readFileSync(join(temp.path, 'artifacts', 'a.txt'))),
      ).toBe(sourceHashes['artifacts/a.txt']);
      expect(
        sha256(readFileSync(join(temp.path, 'artifacts', 'sub', 'b.md'))),
      ).toBe(sourceHashes['artifacts/sub/b.md']);
      expect(sha256(readFileSync(join(temp.path, 'notes.txt')))).toBe(sourceHashes['notes.txt']);

      const verified = unwrap(
        await store.verifyDestinationManifest(root, 'snapshots/snap-1', snapshot.manifestHash),
      );
      expect(verified).toMatchObject({ exists: true, hashMatches: true });
      const sidecars = await import('node:fs').then((fs) =>
        fs.readdirSync(join(temp.path, '.staging', '.meta')),
      );
      expect(sidecars).toHaveLength(1);
    } finally {
      temp.cleanup();
    }
  });

  it('refuses to overwrite an existing snapshot and leaves it unchanged', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'first');
      const first = unwrap(
        await store.createSnapshot(root, {
          snapshotId: 'snap-fixed',
          selections: ['artifacts/a.txt'],
          operationId: testUuid(62) as OperationId,
          marker: 'marker-62',
        }),
      );
      write(temp.path, 'artifacts/a.txt', 'second');
      const second = await store.createSnapshot(root, {
        snapshotId: 'snap-fixed',
        selections: ['artifacts/a.txt'],
        operationId: testUuid(63) as OperationId,
        marker: 'marker-63',
      });
      expect(err(second)).toMatchObject({
        code: 'DESTINATION_EXISTS',
        params: { targetPathKey: 'snapshots/snap-fixed' },
      });
      expect(
        readFileSync(join(temp.path, 'snapshots', 'snap-fixed', 'artifacts', 'a.txt'), 'utf8'),
      ).toBe('first');
      expect(first.manifestHash).toMatch(/^[0-9a-f]{64}$/);
      expect(existsSync(join(temp.path, 'artifacts', 'a.txt'))).toBe(true);
    } finally {
      temp.cleanup();
    }
  });

  it('fails without a partial snapshot when the source changes or disappears during copy', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'alpha');
      const changed = await store.createSnapshot(
        root,
        {
          snapshotId: 'snap-changed',
          selections: ['artifacts/a.txt'],
          operationId: testUuid(64) as OperationId,
          marker: 'marker-64',
        },
        {
          beforeStagingCreate: async () => {
            writeFileSync(join(temp.path, 'artifacts', 'a.txt'), 'omega');
            return { ok: true, value: undefined };
          },
          beforePublish: async () => ({ ok: true, value: undefined }),
        },
      );
      expect(err(changed)).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'hash_mismatch' },
      });
      expect(existsSync(join(temp.path, 'snapshots', 'snap-changed'))).toBe(false);
      expect(readFileSync(join(temp.path, 'artifacts', 'a.txt'), 'utf8')).toBe('omega');
      expect(existsSync(join(temp.path, '.staging'))).toBe(true);
      expect(
        (await import('node:fs')).readdirSync(join(temp.path, '.staging')).filter((name) => name !== '.meta'),
      ).toEqual([]);

      writeFileSync(join(temp.path, 'artifacts', 'a.txt'), 'alpha');
      const disappeared = await store.createSnapshot(
        root,
        {
          snapshotId: 'snap-missing',
          selections: ['artifacts/a.txt'],
          operationId: testUuid(65) as OperationId,
          marker: 'marker-65',
        },
        {
          beforeStagingCreate: async () => {
            unlinkSync(join(temp.path, 'artifacts', 'a.txt'));
            return { ok: true, value: undefined };
          },
          beforePublish: async () => ({ ok: true, value: undefined }),
        },
      );
      expect(err(disappeared)).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'missing' },
      });
      expect(existsSync(join(temp.path, 'snapshots', 'snap-missing'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('detects a source change after the copy but before the final revalidation', async () => {
    const { temp, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'a.txt', 'alpha');
      const fs = wrapFileSystem({
        readdir: async (path) => {
          const names = await DEFAULT_SAFE_FILE_SYSTEM.readdir(path);
          if (path.startsWith(join(temp.path, '.staging', 'stg-'))) {
            writeFileSync(join(temp.path, 'a.txt'), 'omega');
          }
          return names;
        },
      });
      const store = new SafeFileStore({ fs });
      const changedRoot = unwrap(await store.authorizeRoot(temp.path));
      const result = await store.createSnapshot(changedRoot, {
        snapshotId: 'snap-late-change',
        selections: ['a.txt'],
        operationId: testUuid(66) as OperationId,
        marker: 'marker-66',
      });
      expect(err(result)).toMatchObject({
        code: 'FILE_CHANGED',
        params: { reason: 'source_changed' },
      });
      expect(existsSync(join(temp.path, 'snapshots', 'snap-late-change'))).toBe(false);
      expect(readFileSync(join(temp.path, 'a.txt'), 'utf8')).toBe('omega');
      expect(root.rootId).toBeTruthy();
    } finally {
      temp.cleanup();
    }
  });

  it('rejects selected links/hard links and leaves existing snapshots and sources untouched', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'alpha');
      const original = join(temp.path, 'artifacts', 'original.txt');
      writeFileSync(original, 'original');
      const hard = join(temp.path, 'artifacts', 'hard.txt');
      try {
        linkSync(original, hard);
      } catch {
        writeFileSync(hard, 'original');
      }
      const hardResult = await store.createSnapshot(root, {
        snapshotId: 'snap-hard',
        selections: ['artifacts/hard.txt'],
        operationId: testUuid(67) as OperationId,
        marker: 'marker-67',
      });
      expect(err(hardResult)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'hard_link' },
      });
      expect(readFileSync(original, 'utf8')).toBe('original');
      expect(existsSync(join(temp.path, 'snapshots', 'snap-hard'))).toBe(false);

      const junctionTarget = join(temp.path, 'outside');
      mkdirSync(junctionTarget, { recursive: true });
      writeFileSync(join(junctionTarget, 'sentinel.txt'), 'sentinel');
      const junction = join(temp.path, 'artifacts', 'junction');
      symlinkSync(
        junctionTarget,
        junction,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const directorySelected = await store.createSnapshot(root, {
        snapshotId: 'snap-dir',
        selections: ['artifacts/junction'],
        operationId: testUuid(68) as OperationId,
        marker: 'marker-68',
      });
      expect(err(directorySelected).code).toBe('FILE_LINK_UNSAFE');
      expect(readFileSync(join(junctionTarget, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(existsSync(join(temp.path, 'snapshots', 'snap-dir'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('validates snapshot IDs, selections and limits before publishing anything', async () => {
    const { temp, store, root } = await createStoreWithRoot({
      limits: { maxFileBytes: 4, maxTotalBytes: 6, maxEntries: 2 },
    });
    try {
      write(temp.path, 'a.txt', 'abcd');
      write(temp.path, 'b.txt', 'efgh');
      for (const badId of ['', '../escape', 'a/b', '.hidden', 'trailing.', 'C:bad']) {
        const result = await store.createSnapshot(root, {
          snapshotId: badId,
          selections: ['a.txt'],
          operationId: testUuid(69) as OperationId,
          marker: 'marker-69',
        });
        expect(err(result).code, badId).toBe('PATH_UNSAFE');
      }
      const empty = await store.createSnapshot(root, {
        snapshotId: 'snap-empty',
        selections: [],
        operationId: testUuid(70) as OperationId,
        marker: 'marker-70',
      });
      expect(err(empty).code).toBe('INVALID_REQUEST');
      const missing = await store.createSnapshot(root, {
        snapshotId: 'snap-missing',
        selections: ['missing.txt'],
        operationId: testUuid(71) as OperationId,
        marker: 'marker-71',
      });
      expect(err(missing)).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'missing' },
      });
      const totalTooBig = await store.createSnapshot(root, {
        snapshotId: 'snap-total',
        selections: ['a.txt', 'b.txt'],
        operationId: testUuid(72) as OperationId,
        marker: 'marker-72',
      });
      expect(err(totalTooBig)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'tree_bytes', actual: 8, maximum: 6 },
      });
      writeFileSync(join(temp.path, 'c.txt'), 'c');
      const tooMany = await store.createSnapshot(root, {
        snapshotId: 'snap-many',
        selections: ['a.txt', 'b.txt', 'c.txt'],
        operationId: testUuid(73) as OperationId,
        marker: 'marker-73',
      });
      expect(err(tooMany)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'entries', actual: 3, maximum: 2 },
      });
      for (const snapshotId of ['snap-empty', 'snap-missing', 'snap-total', 'snap-many']) {
        expect(existsSync(join(temp.path, 'snapshots', snapshotId))).toBe(false);
      }
    } finally {
      temp.cleanup();
    }
  });

  it('cleans owned staging when a journal hook fails before publication', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'a.txt', 'a');
      const result = await store.createSnapshot(
        root,
        {
          snapshotId: 'snap-hook-fail',
          selections: ['a.txt'],
          operationId: testUuid(74) as OperationId,
          marker: 'marker-74',
        },
        {
          beforeStagingCreate: async () => ({ ok: true, value: undefined }),
          beforePublish: async () => ({
            ok: false,
            error: appError('STAGING_OWNERSHIP_INVALID', { reason: 'operation_mismatch' }),
          }),
        },
      );
      expect(err(result).code).toBe('STAGING_OWNERSHIP_INVALID');
      expect(existsSync(join(temp.path, 'snapshots', 'snap-hook-fail'))).toBe(false);
      const remaining = (await import('node:fs'))
        .readdirSync(join(temp.path, '.staging'))
        .filter((name) => name !== '.meta');
      expect(remaining).toEqual([]);
      const meta = (await import('node:fs')).readdirSync(join(temp.path, '.staging', '.meta'));
      expect(meta).toEqual([]);
      expect(readFileSync(join(temp.path, 'a.txt'), 'utf8')).toBe('a');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a snapshotId that collides with an existing sibling snapshot key', async () => {
    let injectCollision = false;
    const fs = wrapFileSystem({
      lstat: async (path) => {
        if (
          injectCollision &&
          path.replaceAll('\\', '/').endsWith('/snapshots/snap-1')
        ) {
          const error = new Error('missing exact name') as NodeJS.ErrnoException;
          error.code = 'ENOENT';
          throw error;
        }
        return DEFAULT_SAFE_FILE_SYSTEM.lstat(path);
      },
      readdir: async (path) => {
        if (
          injectCollision &&
          path.replaceAll('\\', '/').endsWith('/snapshots')
        ) {
          return ['Snap-1'];
        }
        return DEFAULT_SAFE_FILE_SYSTEM.readdir(path);
      },
    });
    const { temp, store, root } = await createStoreWithRoot({ fs });
    try {
      write(temp.path, 'artifacts/a.txt', 'alpha');
      mkdirSync(join(temp.path, 'snapshots', 'Snap-1'), { recursive: true });
      writeFileSync(join(temp.path, 'snapshots', 'Snap-1', 'keep.txt'), 'keep');
      injectCollision = true;
      const result = await store.createSnapshot(root, {
        snapshotId: 'snap-1',
        selections: ['artifacts/a.txt'],
        operationId: testUuid(991) as OperationId,
        marker: 'marker-991',
      });
      expect(err(result)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      expect(readFileSync(join(temp.path, 'snapshots', 'Snap-1', 'keep.txt'), 'utf8')).toBe('keep');
      expect(readdirSync(join(temp.path, 'snapshots'))).toEqual(['Snap-1']);
      expect(existsSync(join(temp.path, '.staging'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a final snapshot target junction with FILE_LINK_UNSAFE', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'alpha');
      mkdirSync(join(temp.path, 'snapshots'), { recursive: true });
      const outside = join(temp.path, 'outside-target');
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, 'sentinel.txt'), 'sentinel');
      symlinkSync(
        outside,
        join(temp.path, 'snapshots', 'snap-link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const result = await store.createSnapshot(root, {
        snapshotId: 'snap-link',
        selections: ['artifacts/a.txt'],
        operationId: testUuid(992) as OperationId,
        marker: 'marker-992',
      });
      expect(err(result)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      expect(readFileSync(join(outside, 'sentinel.txt'), 'utf8')).toBe('sentinel');
      expect(readdirSync(join(temp.path, 'snapshots'))).toEqual(['snap-link']);
      expect(existsSync(join(temp.path, '.staging'))).toBe(false);
    } finally {
      temp.cleanup();
    }
  });

  it('preserves explicitly selected user content inside a .meta-named directory', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/.meta/config.json', '{"secret":"user-content"}');
      const snapshot = unwrap(
        await store.createSnapshot(root, {
          snapshotId: 'snap-meta-content',
          selections: ['artifacts/.meta/config.json'],
          operationId: testUuid(993) as OperationId,
          marker: 'marker-993',
        }),
      );
      expect(snapshot.manifest.entries.map((entry) => entry.displayPath)).toEqual([
        'artifacts/.meta/config.json',
      ]);
      expect(
        readFileSync(
          join(temp.path, 'snapshots', 'snap-meta-content', 'artifacts', '.meta', 'config.json'),
          'utf8',
        ),
      ).toBe('{"secret":"user-content"}');
    } finally {
      temp.cleanup();
    }
  });
});
