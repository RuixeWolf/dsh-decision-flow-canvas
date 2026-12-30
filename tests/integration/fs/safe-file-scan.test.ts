import { createHash } from 'node:crypto';
import {
  appendFileSync,
  linkSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  type FileManifest,
} from '../../../src/index.js';
import { unwrap } from '../../helpers/fixtures.js';
import { createStoreWithRoot, wrapFileSystem, wrapHandle } from '../../helpers/fs-fixtures.js';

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

describe('controlled directory and selection scans', () => {
  it('builds a root-relative manifest with streaming SHA-256 and preserves source bytes', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/b.txt', 'bravo');
      write(temp.path, 'artifacts/sub/a.md', 'alpha');
      write(temp.path, 'notes/方案 草稿.txt', 'unicode content');
      const manifest = await store.scanDirectory(root, 'artifacts');
      expect(manifest.ok).toBe(true);
      if (!manifest.ok) return;
      expect(manifest.value.schemaVersion).toBe(1);
      expect(manifest.value.entries.map((entry) => entry.displayPath)).toEqual([
        'artifacts/b.txt',
        'artifacts/sub/a.md',
      ]);
      expect(manifest.value.entries[0]).toEqual({
        pathKey: 'artifacts/b.txt',
        displayPath: 'artifacts/b.txt',
        kind: 'file',
        size: 5,
        sha256: sha256('bravo'),
      });
      expect(manifest.value.entries[1]?.sha256).toBe(sha256('alpha'));

      const selected = await store.scanSelection(root, [
        'notes/方案 草稿.txt',
        'artifacts/sub/a.md',
      ]);
      expect(selected.ok).toBe(true);
      if (!selected.ok) return;
      expect(selected.value.entries.map((entry) => entry.displayPath)).toEqual([
        'artifacts/sub/a.md',
        'notes/方案 草稿.txt',
      ]);
      expect(selected.value.entries[1]?.sha256).toBe(sha256('unicode content'));
    } finally {
      temp.cleanup();
    }
  });

  it('produces identical hashes across enumeration order, roots and mtime changes', async () => {
    const first = await createStoreWithRoot();
    const second = await createStoreWithRoot();
    try {
      write(first.temp.path, 'a.txt', 'one');
      write(first.temp.path, 'b/c.txt', 'two');
      write(first.temp.path, 'artifacts/a.txt', 'alpha');
      write(first.temp.path, 'artifacts/b.txt', 'bravo');
      write(second.temp.path, 'b/c.txt', 'two');
      write(second.temp.path, 'a.txt', 'one');
      utimesSync(join(second.temp.path, 'a.txt'), new Date(2000, 1, 1), new Date(2000, 1, 1));

      const firstAll = await first.store.scanSelection(first.root, ['a.txt', 'b/c.txt']);
      const secondAll = await second.store.scanSelection(second.root, ['b/c.txt', 'a.txt']);
      expect(firstAll.ok).toBe(true);
      expect(secondAll.ok).toBe(true);
      if (!firstAll.ok || !secondAll.ok) return;
      expect(firstAll.value).toEqual(secondAll.value);
      const firstHash = first.store.manifestHash(firstAll.value);
      expect(firstHash).toBe(second.store.manifestHash(secondAll.value));

      const dirFirst = await first.store.scanDirectory(first.root, 'a.txt');
      expect(dirFirst.ok).toBe(false);
      expect(err(dirFirst).code).toBe('FILE_INTEGRITY_MISMATCH');

      // Inject a reversed directory enumeration order for the same directory.
      let reverseNames = false;
      const orderedFs = wrapFileSystem({
        readdir: async (path) => {
          const names = [...(await DEFAULT_SAFE_FILE_SYSTEM.readdir(path))];
          return reverseNames ? names.reverse() : names;
        },
      });
      const orderedStore = new SafeFileStore({ fs: orderedFs });
      const orderedRoot = unwrap(await orderedStore.authorizeRoot(first.temp.path));
      const normalOrder = await orderedStore.scanDirectory(orderedRoot, 'artifacts');
      expect(normalOrder.ok).toBe(true);
      reverseNames = true;
      const reversedOrder = await orderedStore.scanDirectory(orderedRoot, 'artifacts');
      expect(reversedOrder.ok).toBe(true);
      if (!normalOrder.ok || !reversedOrder.ok) return;
      expect(normalOrder.value).toEqual(reversedOrder.value);
      expect(orderedStore.manifestHash(normalOrder.value)).toBe(
        orderedStore.manifestHash(reversedOrder.value),
      );

      const filePath = join(first.temp.path, 'a.txt');
      const initialStat = statSync(filePath);
      const before = await first.store.scanSelection(first.root, ['a.txt']);
      utimesSync(join(first.temp.path, 'a.txt'), new Date(2005, 1, 1), new Date(2005, 1, 1));
      const after = await first.store.scanSelection(first.root, ['a.txt']);
      expect(before.ok).toBe(true);
      expect(after.ok).toBe(true);
      if (!before.ok || !after.ok) return;
      expect(first.store.manifestHash(before.value)).toBe(first.store.manifestHash(after.value));

      // Same size and restored mtime, different content: the hash must change.
      writeFileSync(filePath, 'two');
      utimesSync(filePath, initialStat.atime, initialStat.mtime);
      const changed = await first.store.scanSelection(first.root, ['a.txt']);
      expect(changed.ok).toBe(true);
      if (!changed.ok) return;
      expect(changed.value.entries[0]?.size).toBe(before.value.entries[0]?.size);
      expect(changed.value.entries[0]?.sha256).not.toBe(before.value.entries[0]?.sha256);
      expect(first.store.manifestHash(changed.value)).not.toBe(first.store.manifestHash(before.value));
    } finally {
      first.temp.cleanup();
      second.temp.cleanup();
    }
  });

  it('rejects injection-shaped bad paths before filesystem access and handles selection errors', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'good.txt', 'ok');
      const badCases: readonly unknown[] = [
        '../outside.txt',
        'artifacts/../../outside.txt',
        'C:\\outside.txt',
        '\\\\server\\share',
        'report.txt:secret',
        'CON',
        'trailing.',
        '.staging/x',
        'snapshots/x',
      ];
      for (const bad of badCases) {
        const directory = await store.scanDirectory(root, bad as string);
        expect(err(directory).code, String(bad)).toBe('PATH_UNSAFE');
        const selection = await store.scanSelection(root, [bad as string]);
        expect(err(selection).code, String(bad)).toBe('PATH_UNSAFE');
      }
      expect(err(await store.scanSelection(root, [])).code).toBe('INVALID_REQUEST');
      expect(err(await store.scanSelection(root, ['good.txt', 'GOOD.txt'])).code).toBe('PATH_UNSAFE');
      const missing = await store.scanSelection(root, ['missing.txt']);
      expect(err(missing)).toMatchObject({ code: 'FILE_INTEGRITY_MISMATCH', params: { reason: 'missing' } });
      const tooDeep = await store.scanDirectory(root, 'no/such/dir');
      expect(err(tooDeep).code).toBe('FILE_INTEGRITY_MISMATCH');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects directory junctions and hard links without modifying their targets', async ({ skip }) => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      mkdirSync(join(temp.path, 'outside'), { recursive: true });
      writeFileSync(join(temp.path, 'outside', 'sentinel.txt'), 'outside-sentinel');
      mkdirSync(join(temp.path, 'artifacts'), { recursive: true });
      const junction = join(temp.path, 'artifacts', 'junction');
      try {
        symlinkSync(
          join(temp.path, 'outside'),
          junction,
          process.platform === 'win32' ? 'junction' : 'dir',
        );
      } catch (error) {
        expect(['EPERM', 'EACCES', 'ENOSYS']).toContain((error as NodeJS.ErrnoException).code);
        skip('platform cannot create directory links in this environment');
        return;
      }
      const junctionScan = await store.scanDirectory(root, 'artifacts');
      expect(err(junctionScan)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      expect((await store.scanSelection(root, ['outside/sentinel.txt'])).ok).toBe(true);
      writeFileSync(join(temp.path, 'outside', 'sentinel.txt'), 'outside-sentinel');

      writeFileSync(join(temp.path, 'original.txt'), 'hard-target');
      const hard = join(temp.path, 'hard.txt');
      try {
        linkSync(join(temp.path, 'original.txt'), hard);
      } catch (error) {
        writeFileSync(hard, 'hard-target');
        skip(`hard link fixture unavailable: ${(error as NodeJS.ErrnoException).code ?? 'unknown'}`);
        return;
      }
      const hardScan = await store.scanSelection(root, ['hard.txt']);
      expect(err(hardScan)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'hard_link' },
      });
      const original = await store.scanSelection(root, ['original.txt']);
      expect(err(original)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'hard_link' },
      });
      writeFileSync(hard, 'hard-target');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects a file symlink when the platform permits creating one, else records a skip', async ({ skip }) => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      writeFileSync(join(temp.path, 'outside.txt'), 'sentinel');
      const link = join(temp.path, 'link.txt');
      try {
        symlinkSync(join(temp.path, 'outside.txt'), link, 'file');
      } catch (error) {
        expect(['EPERM', 'EACCES', 'ENOSYS']).toContain((error as NodeJS.ErrnoException).code);
        skip(`file symlink not permitted on this account/platform: ${(error as NodeJS.ErrnoException).code ?? 'unknown'}`);
        return;
      }
      const result = await store.scanSelection(root, ['link.txt']);
      expect(err(result)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'symlink_or_reparse' },
      });
      expect((await store.scanSelection(root, ['outside.txt'])).ok).toBe(true);
    } finally {
      temp.cleanup();
    }
  });

  it('rejects Unicode NFC/NFD alias collisions in scanned directories and selections', async ({ skip }) => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const artifacts = join(temp.path, 'artifacts');
      mkdirSync(artifacts, { recursive: true });
      const nfcName = 'Caf\u00e9.txt';
      const nfdName = 'Cafe\u0301.txt';
      writeFileSync(join(artifacts, nfcName), 'nfc');
      try {
        writeFileSync(join(artifacts, nfdName), 'nfd');
      } catch (error) {
        skip(`filesystem cannot store distinct NFC/NFD names: ${(error as NodeJS.ErrnoException).code ?? 'unknown'}`);
        return;
      }
      if (readFileSync(join(artifacts, nfcName), 'utf8') !== 'nfc') {
        skip('filesystem normalizes NFC/NFD names to the same entry');
        return;
      }
      const directoryScan = await store.scanDirectory(root, 'artifacts');
      expect(err(directoryScan)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      const selectionScan = await store.scanSelection(root, [
        `artifacts/${nfcName}`,
        `artifacts/${nfdName}`,
      ]);
      expect(err(selectionScan)).toMatchObject({
        code: 'PATH_UNSAFE',
        params: { reason: 'collision' },
      });
      expect(readFileSync(join(artifacts, nfcName), 'utf8')).toBe('nfc');
      expect(readFileSync(join(artifacts, nfdName), 'utf8')).toBe('nfd');
    } finally {
      temp.cleanup();
    }
  });

  it('rejects non-regular file types through stat semantics', async () => {
    const { temp, root } = await createStoreWithRoot();
    try {
      writeFileSync(join(temp.path, 'special.bin'), 'abc');
      const specialPath = join(temp.path, 'special.bin');
      const fs = wrapFileSystem({
        lstat: async (path) => {
          const stat = await lstat(path, { bigint: true });
          if (path !== specialPath) return stat;
          return new Proxy(stat, {
            get(target, property) {
              if (property === 'isFile') return () => false;
              if (property === 'isDirectory') return () => false;
              if (property === 'isSymbolicLink') return () => false;
              const value = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      });
      const store = new SafeFileStore({ fs });
      const specialRoot = await store.authorizeRoot(temp.path);
      expect(specialRoot.ok).toBe(true);
      if (!specialRoot.ok) return;
      const result = await store.scanSelection(specialRoot.value, ['special.bin']);
      expect(err(result)).toMatchObject({
        code: 'FILE_LINK_UNSAFE',
        params: { reason: 'non_regular_file' },
      });
      expect(root.rootId).toBeTruthy();
    } finally {
      temp.cleanup();
    }
  });

  it('maps disappearing files, growth and injected identity changes to stable errors', async () => {
    const base = await createStoreWithRoot();
    try {
      write(base.temp.path, 'data.txt', 'abcdef');
      const filePath = join(base.temp.path, 'data.txt');

      const disappearingFs = wrapFileSystem({
        open: async (path, flags, mode) => {
          if (path === filePath) {
            const error = new Error('missing') as NodeJS.ErrnoException;
            error.code = 'ENOENT';
            throw error;
          }
          return mode === undefined
            ? DEFAULT_SAFE_FILE_SYSTEM.open(path, flags)
            : DEFAULT_SAFE_FILE_SYSTEM.open(path, flags, mode);
        },
      });
      const disappearingStore = new SafeFileStore({ fs: disappearingFs });
      const disappearingRoot = await disappearingStore.authorizeRoot(base.temp.path);
      expect(disappearingRoot.ok).toBe(true);
      if (!disappearingRoot.ok) return;
      expect(err(await disappearingStore.scanSelection(disappearingRoot.value, ['data.txt']))).toMatchObject({
        code: 'FILE_INTEGRITY_MISMATCH',
        params: { reason: 'missing' },
      });

      const growingFs = wrapFileSystem({
        open: async (path, flags, mode) => {
          const handle =
            mode === undefined
              ? await DEFAULT_SAFE_FILE_SYSTEM.open(path, flags)
              : await DEFAULT_SAFE_FILE_SYSTEM.open(path, flags, mode);
          if (path === filePath) appendFileSync(filePath, 'grow');
          return handle;
        },
      });
      const growingStore = new SafeFileStore({ fs: growingFs });
      const growingRoot = await growingStore.authorizeRoot(base.temp.path);
      expect(growingRoot.ok).toBe(true);
      if (!growingRoot.ok) return;
      const grew = await growingStore.scanSelection(growingRoot.value, ['data.txt']);
      expect(err(grew)).toMatchObject({ code: 'FILE_CHANGED', params: { reason: 'size_changed' } });

      writeFileSync(filePath, 'abcdef');
      let statCalls = 0;
      const identityFs = wrapFileSystem({
        open: async (path, flags, mode) => {
          const handle =
            mode === undefined
              ? await DEFAULT_SAFE_FILE_SYSTEM.open(path, flags)
              : await DEFAULT_SAFE_FILE_SYSTEM.open(path, flags, mode);
          if (path !== filePath) return handle;
          return wrapHandle(handle, {
            stat: async () => {
              const stat = await handle.stat();
              statCalls += 1;
              if (statCalls < 2) return stat;
              return new Proxy(stat, {
                get(target, property) {
                  if (property === 'ino') return target.ino + 100n;
                  const value = Reflect.get(target, property, target);
                  return typeof value === 'function' ? value.bind(target) : value;
                },
              });
            },
          });
        },
      });
      const identityStore = new SafeFileStore({ fs: identityFs });
      const identityRoot = await identityStore.authorizeRoot(base.temp.path);
      expect(identityRoot.ok).toBe(true);
      if (!identityRoot.ok) return;
      const changed = await identityStore.scanSelection(identityRoot.value, ['data.txt']);
      expect(err(changed)).toMatchObject({
        code: 'FILE_CHANGED',
        params: { reason: 'identity_changed' },
      });
    } finally {
      base.temp.cleanup();
    }
  });

  it('detects directory entries added during the walk', async () => {
    const { temp, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'a');
      let firstRead = true;
      const fs = wrapFileSystem({
        readdir: async (path) => {
          const base = DEFAULT_SAFE_FILE_SYSTEM;
          if (path.endsWith('artifacts') && firstRead) {
            const names = await base.readdir(path);
            firstRead = false;
            writeFileSync(join(temp.path, 'artifacts', 'late.txt'), 'late');
            return names;
          }
          return base.readdir(path);
        },
      });
      const store = new SafeFileStore({ fs });
      const changedRoot = await store.authorizeRoot(temp.path);
      expect(changedRoot.ok).toBe(true);
      if (!changedRoot.ok) return;
      const result = await store.scanDirectory(changedRoot.value, 'artifacts');
      expect(err(result)).toMatchObject({
        code: 'FILE_CHANGED',
        params: { reason: 'directory_changed' },
      });
      expect(root.rootId).toBeTruthy();
    } finally {
      temp.cleanup();
    }
  });

  it('enforces injectable single-file, total-byte and entry limits at exact boundaries', async () => {
    const { temp, root } = await createStoreWithRoot();
    try {
      write(temp.path, 'artifacts/a.txt', 'hello'); // 5 bytes
      write(temp.path, 'artifacts/b.txt', 'world'); // 5 bytes

      const equalFile = new SafeFileStore({ limits: { maxFileBytes: 5 } });
      const equalRoot = await equalFile.authorizeRoot(temp.path);
      expect(equalRoot.ok).toBe(true);
      if (!equalRoot.ok) return;
      expect((await equalFile.scanDirectory(equalRoot.value, 'artifacts')).ok).toBe(true);

      const smallFile = new SafeFileStore({ limits: { maxFileBytes: 4 } });
      const smallRoot = await smallFile.authorizeRoot(temp.path);
      expect(smallRoot.ok).toBe(true);
      if (!smallRoot.ok) return;
      const fileTooBig = await smallFile.scanSelection(smallRoot.value, ['artifacts/a.txt']);
      expect(err(fileTooBig)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'single_file_bytes', actual: 5, maximum: 4 },
      });

      const equalTotal = new SafeFileStore({ limits: { maxTotalBytes: 10 } });
      const eqRoot = await equalTotal.authorizeRoot(temp.path);
      expect(eqRoot.ok).toBe(true);
      if (!eqRoot.ok) return;
      expect((await equalTotal.scanDirectory(eqRoot.value, 'artifacts')).ok).toBe(true);

      const smallTotal = new SafeFileStore({ limits: { maxTotalBytes: 9 } });
      const stRoot = await smallTotal.authorizeRoot(temp.path);
      expect(stRoot.ok).toBe(true);
      if (!stRoot.ok) return;
      const treeTooBig = await smallTotal.scanDirectory(stRoot.value, 'artifacts');
      expect(err(treeTooBig)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'tree_bytes', actual: 10, maximum: 9 },
      });

      write(temp.path, 'artifacts/c.txt', 'third');
      const twoEntries = new SafeFileStore({ limits: { maxEntries: 2 } });
      const teRoot = await twoEntries.authorizeRoot(temp.path);
      expect(teRoot.ok).toBe(true);
      if (!teRoot.ok) return;
      const tooMany = await twoEntries.scanDirectory(teRoot.value, 'artifacts');
      expect(err(tooMany)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'entries', actual: 3, maximum: 2 },
      });
      const selectionTooMany = await twoEntries.scanSelection(teRoot.value, [
        'artifacts/a.txt',
        'artifacts/b.txt',
        'artifacts/c.txt',
      ]);
      expect(err(selectionTooMany)).toMatchObject({
        code: 'FILE_LIMIT_EXCEEDED',
        params: { limit: 'entries', actual: 3, maximum: 2 },
      });
      void root;
    } finally {
      temp.cleanup();
    }
  });

  it('fails safely if manifest hashing fails during scan', async () => {
    const failingDigest = {
      sha256Hex(): string {
        throw new Error('digest exploded');
      },
    };
    const { temp, store, root } = await createStoreWithRoot({ digest: failingDigest });
    try {
      write(temp.path, 'artifacts/a.txt', 'a');
      const result = await store.scanDirectory(root, 'artifacts');
      expect(err(result).code).toBe('FILE_IO_FAILED');
      const selection = await store.scanSelection(root, ['artifacts/a.txt']);
      expect(selection.ok).toBe(false);
      const manifest: FileManifest = {
        schemaVersion: 1,
        entries: [],
      };
      expect(() => store.manifestHash(manifest)).toThrowError();
    } finally {
      temp.cleanup();
    }
  });
});
