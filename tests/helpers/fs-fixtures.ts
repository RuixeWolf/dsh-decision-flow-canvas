import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  type AuthorizedRoot,
  type SafeFileHandle,
  type SafeFileStoreOptions,
  type SafeFileSystem,
} from '../../src/index.js';
import { unwrap } from './fixtures.js';

export interface TempFsRoot {
  readonly path: string;
  cleanup(): void;
}

export function createTempFsRoot(prefix = 'dfc-safe-files-'): TempFsRoot {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return {
    path,
    cleanup(): void {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

export async function createStoreWithRoot(
  options: Omit<SafeFileStoreOptions, 'fs'> & { readonly fs?: SafeFileSystem } = {},
): Promise<{
  readonly temp: TempFsRoot;
  readonly store: SafeFileStore;
  readonly root: AuthorizedRoot;
}> {
  const temp = createTempFsRoot();
  const store = new SafeFileStore(options);
  const root = unwrap(await store.authorizeRoot(temp.path));
  return { temp, store, root };
}

export type FileSystemOverrides = Partial<SafeFileSystem>;

export function wrapFileSystem(overrides: FileSystemOverrides): SafeFileSystem {
  const base = DEFAULT_SAFE_FILE_SYSTEM;
  return {
    lstat: overrides.lstat ?? ((path) => base.lstat(path)),
    open:
      overrides.open ??
      ((path, flags, mode) =>
        mode === undefined ? base.open(path, flags) : base.open(path, flags, mode)),
    readdir: overrides.readdir ?? ((path) => base.readdir(path)),
    mkdir:
      overrides.mkdir ??
      ((path, options) =>
        options === undefined ? base.mkdir(path) : base.mkdir(path, options)),
    rename: overrides.rename ?? ((from, to) => base.rename(from, to)),
    unlink: overrides.unlink ?? ((path) => base.unlink(path)),
    rmdir: overrides.rmdir ?? ((path) => base.rmdir(path)),
    volumeId: overrides.volumeId ?? ((path) => base.volumeId(path)),
    syncDirectory:
      overrides.syncDirectory ??
      (async (path: string) => {
        await base.syncDirectory?.(path);
      }),
  };
}

export function wrapHandle(
  handle: SafeFileHandle,
  overrides: Partial<SafeFileHandle> = {},
): SafeFileHandle {
  return {
    stat: overrides.stat ?? (() => handle.stat()),
    read:
      overrides.read ??
      ((buffer, offset, length, position) => handle.read(buffer, offset, length, position)),
    write:
      overrides.write ??
      ((buffer, offset, length, position) => handle.write(buffer, offset, length, position)),
    truncate: overrides.truncate ?? ((length) => handle.truncate(length)),
    sync: overrides.sync ?? (() => handle.sync()),
    close: overrides.close ?? (() => handle.close()),
  };
}
