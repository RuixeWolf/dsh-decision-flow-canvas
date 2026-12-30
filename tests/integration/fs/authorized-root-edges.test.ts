import { lstat } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  createAuthorizedRoot,
  isAuthorizedRoot,
} from '../../../src/index.js';
import { unwrap } from '../../helpers/fixtures.js';
import { createTempFsRoot, wrapFileSystem } from '../../helpers/fs-fixtures.js';

type StatOverrides = {
  readonly isSymbolicLink?: () => boolean;
  readonly isDirectory?: () => boolean;
  readonly dev?: bigint;
  readonly ino?: bigint;
};

function proxied(stat: BigIntStats, overrides: StatOverrides): BigIntStats {
  return new Proxy(stat, {
    get(target, property) {
      if (property === 'isSymbolicLink' && overrides.isSymbolicLink !== undefined) {
        return overrides.isSymbolicLink;
      }
      if (property === 'isDirectory' && overrides.isDirectory !== undefined) {
        return overrides.isDirectory;
      }
      if (property === 'dev' && overrides.dev !== undefined) return overrides.dev;
      if (property === 'ino' && overrides.ino !== undefined) return overrides.ino;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function codeOf(result: { readonly ok: boolean; readonly error?: { readonly code: string } }): string | null {
  return result.ok ? null : (result.error?.code ?? null);
}

describe('AuthorizedRoot defensive branches', () => {
  it('rejects unsafe root syntax and maps root/parent lookup and identity failures', async () => {
    const temp = createTempFsRoot();
    try {
      for (const invalid of [join(temp.path, 'trailing.'), join(temp.path, 'trailing ')]) {
        const result = await createAuthorizedRoot(invalid);
        expect(codeOf(result)).toBe('PATH_UNSAFE');
        if (!result.ok) {
          expect((result.error.params as { readonly reason?: string }).reason).toBe('root_invalid');
        }
      }
      if (process.platform === 'win32') {
        const ads = await createAuthorizedRoot(`${join(temp.path, 'root')}:stream`);
        expect(codeOf(ads)).toBe('PATH_UNSAFE');
      }
      expect(isAuthorizedRoot(null)).toBe(false);
      expect(isAuthorizedRoot('root')).toBe(false);
      expect(isAuthorizedRoot({ handleKind: 'dfc-authorized-root', rootId: 'x' })).toBe(false);

      const child = join(temp.path, 'child');
      await DEFAULT_SAFE_FILE_SYSTEM.mkdir(child);
      const parent = temp.path;
      let mode = 'normal';
      const fs = wrapFileSystem({
        lstat: async (path) => {
          if (path === child) {
            if (mode === 'root-EACCES') {
              const error = new Error('denied') as NodeJS.ErrnoException;
              error.code = 'EACCES';
              throw error;
            }
            if (mode === 'root-EIO') {
              const error = new Error('io') as NodeJS.ErrnoException;
              error.code = 'EIO';
              throw error;
            }
          }
          if (path === parent) {
            if (mode === 'parent-EACCES') {
              const error = new Error('denied') as NodeJS.ErrnoException;
              error.code = 'EACCES';
              throw error;
            }
            if (mode === 'parent-symlink') {
              return proxied(await lstat(path, { bigint: true }), {
                isSymbolicLink: () => true,
              });
            }
            if (mode === 'parent-file') {
              return proxied(await lstat(path, { bigint: true }), {
                isDirectory: () => false,
              });
            }
            if (mode === 'parent-unreliable') {
              return proxied(await lstat(path, { bigint: true }), { dev: 0n, ino: 0n });
            }
          }
          const stat = (await lstat(path, { bigint: true })) as BigIntStats;
          if (path === child && mode === 'root-unreliable') {
            return proxied(stat, { dev: 0n, ino: 0n });
          }
          return stat;
        },
      });
      for (const [nextMode, expectedCode] of [
        ['root-EACCES', 'FILE_LOCKED'],
        ['root-EIO', 'FILE_IO_FAILED'],
        ['root-unreliable', 'FILE_LINK_UNSAFE'],
        ['parent-EACCES', 'PATH_UNSAFE'],
        ['parent-symlink', 'FILE_LINK_UNSAFE'],
        ['parent-file', 'PATH_UNSAFE'],
        ['parent-unreliable', 'FILE_LINK_UNSAFE'],
      ] as const) {
        mode = nextMode;
        const result = await createAuthorizedRoot(child, fs);
        expect(codeOf(result), nextMode).toBe(expectedCode);
      }
    } finally {
      temp.cleanup();
    }
  });

  it('revalidates root and parent identity/symlink/error branches after authorization', async () => {
    const temp = createTempFsRoot();
    try {
      writeFileSync(join(temp.path, 'x.txt'), 'x');
      const rootPath = temp.path;
      const parentPath = dirname(rootPath);
      let mode = 'normal';
      const fs = wrapFileSystem({
        lstat: async (path) => {
          if (path === rootPath) {
            if (mode === 'root-raw') {
              const error = new Error('raw') as NodeJS.ErrnoException;
              error.code = 'EIO';
              throw error;
            }
            if (mode === 'root-missing') {
              const error = new Error('gone') as NodeJS.ErrnoException;
              error.code = 'ENOENT';
              throw error;
            }
          }
          if (path === parentPath) {
            if (mode === 'parent-raw') {
              const error = new Error('raw') as NodeJS.ErrnoException;
              error.code = 'EIO';
              throw error;
            }
            if (mode === 'parent-missing') {
              const error = new Error('gone') as NodeJS.ErrnoException;
              error.code = 'ENOENT';
              throw error;
            }
          }
          const stat = (await lstat(path, { bigint: true })) as BigIntStats;
          if (path === rootPath) {
            if (mode === 'root-symlink') {
              return proxied(stat, { isSymbolicLink: () => true });
            }
            if (mode === 'root-not-dir') {
              return proxied(stat, { isDirectory: () => false });
            }
            if (mode === 'root-unreliable') {
              return proxied(stat, { dev: 0n, ino: 0n });
            }
          }
          if (path === parentPath) {
            if (mode === 'parent-symlink') {
              return proxied(stat, { isSymbolicLink: () => true });
            }
            if (mode === 'parent-not-dir') {
              return proxied(stat, { isDirectory: () => false });
            }
            if (mode === 'parent-unreliable') {
              return proxied(stat, { dev: 0n, ino: 0n });
            }
          }
          return stat;
        },
      });
      const store = new SafeFileStore({ fs });
      const root = unwrap(await store.authorizeRoot(temp.path));
      for (const [nextMode, expectedCode] of [
        ['root-symlink', 'FILE_LINK_UNSAFE'],
        ['root-not-dir', 'FILE_CHANGED'],
        ['root-unreliable', 'FILE_CHANGED'],
        ['root-missing', 'FILE_CHANGED'],
        ['root-raw', 'FILE_IO_FAILED'],
        ['parent-symlink', 'FILE_LINK_UNSAFE'],
        ['parent-not-dir', 'FILE_CHANGED'],
        ['parent-unreliable', 'FILE_CHANGED'],
        ['parent-missing', 'FILE_CHANGED'],
        ['parent-raw', 'FILE_IO_FAILED'],
      ] as const) {
        mode = nextMode;
        const result = await store.scanSelection(root, ['x.txt']);
        expect(codeOf(result), nextMode).toBe(expectedCode);
      }
    } finally {
      temp.cleanup();
    }
  });
});
