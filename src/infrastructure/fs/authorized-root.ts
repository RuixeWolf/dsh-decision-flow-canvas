import { createHash } from 'node:crypto';
import { dirname, isAbsolute, resolve } from 'node:path';

import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import { DEFAULT_SAFE_FILE_SYSTEM, type SafeFileSystem } from './file-system.js';
import { mapFileError } from './errors.js';
import { hasReliableIdentity, objectIdentity, sameObjectIdentity } from './file-system.js';

export interface AuthorizedRoot {
  readonly handleKind: 'dfc-authorized-root';
  /** Opaque deterministic path identifier; never exposes the absolute path. */
  readonly rootId: string;
}

export interface RootState {
  readonly location: string;
  readonly rootId: string;
  readonly identity: ReturnType<typeof objectIdentity>;
  readonly parentPath: string;
  readonly parentIdentity: ReturnType<typeof objectIdentity>;
}

const ROOT_STATES = new WeakMap<AuthorizedRoot, RootState>();

export function getRootState(handle: unknown): RootState | undefined {
  if (typeof handle !== 'object' || handle === null) return undefined;
  return ROOT_STATES.get(handle as AuthorizedRoot);
}

export function isAuthorizedRoot(handle: unknown): handle is AuthorizedRoot {
  return getRootState(handle) !== undefined;
}

function rootIdFor(location: string): string {
  const key =
    process.platform === 'win32'
      ? location.normalize('NFC').toLowerCase()
      : location.normalize('NFC');
  return `root-${createHash('sha256').update(`dfc-auth-root:${key}`).digest('hex').slice(0, 32)}`;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validateRootPathSyntax(rootPath: unknown): string {
  if (typeof rootPath !== 'string') {
    throw appError('PATH_UNSAFE', { reason: 'invalid_type' });
  }
  if (rootPath.length === 0) {
    throw appError('PATH_UNSAFE', { reason: 'empty' });
  }
  if (hasControlCharacters(rootPath)) {
    throw appError('PATH_UNSAFE', { reason: 'control_character' });
  }
  if (!isAbsolute(rootPath)) {
    throw appError('PATH_UNSAFE', { reason: 'root_not_absolute' });
  }
  const location = resolve(rootPath);
  const baseName = location.split(/[\\/]/u).filter((part) => part.length > 0).at(-1) ?? '';
  if (baseName.endsWith('.') || baseName.endsWith(' ')) {
    throw appError('PATH_UNSAFE', { reason: 'root_invalid' });
  }
  if (/^[A-Za-z]:/.test(location) && location.slice(2).includes(':')) {
    throw appError('PATH_UNSAFE', { reason: 'root_invalid' });
  }
  return location;
}

async function lstatRootOrThrow(
  fs: SafeFileSystem,
  path: string,
) {
  try {
    return await fs.lstat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw appError('FILE_CHANGED', { reason: 'root_changed' }, error);
    }
    throw mapFileError(error, 'lstat', { readOperation: true });
  }
}

/**
 * Root factory: only an existing, real, absolute directory whose immediate
 * parent is also a real directory can become an AuthorizedRoot handle.
 */
export async function createAuthorizedRoot(
  rootPath: unknown,
  fs: SafeFileSystem = DEFAULT_SAFE_FILE_SYSTEM,
): Promise<AppResult<AuthorizedRoot>> {
  try {
    const location = validateRootPathSyntax(rootPath);
    let rootStat;
    try {
      rootStat = await fs.lstat(location);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_missing' }, error) };
      }
      return { ok: false, error: mapFileError(error, 'lstat', { readOperation: true }) };
    }
    if (rootStat.isSymbolicLink()) {
      return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }) };
    }
    if (!rootStat.isDirectory()) {
      return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_not_directory' }) };
    }
    if (!hasReliableIdentity(rootStat)) {
      return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' }) };
    }

    const parentPath = dirname(location);
    let parentIdentity = objectIdentity(rootStat);
    if (parentPath !== location) {
      let parentStat;
      try {
        parentStat = await fs.lstat(parentPath);
      } catch (error) {
        return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_invalid' }, error) };
      }
      if (parentStat.isSymbolicLink()) {
        return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }) };
      }
      if (!parentStat.isDirectory()) {
        return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_invalid' }) };
      }
      if (!hasReliableIdentity(parentStat)) {
        return {
          ok: false,
          error: appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' }),
        };
      }
      parentIdentity = objectIdentity(parentStat);
    }

    const rootId = rootIdFor(location);
    const handle: AuthorizedRoot = Object.freeze({
      handleKind: 'dfc-authorized-root',
      rootId,
    });
    ROOT_STATES.set(handle, {
      location,
      rootId,
      identity: objectIdentity(rootStat),
      parentPath,
      parentIdentity,
    });
    return { ok: true, value: handle };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error };
    return { ok: false, error: mapFileError(error, 'lstat') };
  }
}

/** Revalidates the root and its immediate parent identity before/after use. */
export async function verifyRootIdentity(
  handle: unknown,
  fs: SafeFileSystem = DEFAULT_SAFE_FILE_SYSTEM,
): Promise<AppResult<RootState>> {
  const state = getRootState(handle);
  if (state === undefined) {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'forged_root' }) };
  }
  try {
    const current = await lstatRootOrThrow(fs, state.location);
    if (current.isSymbolicLink()) {
      return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }) };
    }
    if (!current.isDirectory() || !hasReliableIdentity(current)) {
      return { ok: false, error: appError('FILE_CHANGED', { reason: 'root_changed' }) };
    }
    if (!sameObjectIdentity(objectIdentity(current), state.identity)) {
      return { ok: false, error: appError('FILE_CHANGED', { reason: 'root_changed' }) };
    }
    if (state.parentPath !== state.location) {
      const parent = await lstatRootOrThrow(fs, state.parentPath);
      if (parent.isSymbolicLink()) {
        return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }) };
      }
      if (
        !parent.isDirectory() ||
        !sameObjectIdentity(objectIdentity(parent), state.parentIdentity)
      ) {
        return { ok: false, error: appError('FILE_CHANGED', { reason: 'root_changed' }) };
      }
    }
    return { ok: true, value: state };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error };
    return { ok: false, error: mapFileError(error, 'lstat', { readOperation: true }) };
  }
}
