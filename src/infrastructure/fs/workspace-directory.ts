import { isAbsolute, parse, resolve, sep } from 'node:path'
import type {
  WorkspaceDirectoryInspection,
  WorkspacePathPort,
} from '../../application/ports/workflow-tree.js'
import { AppError, appError, type AppResult } from '../../shared/errors/index.js'
import { ok } from '../../shared/result.js'
import { mapFileError } from './errors.js'
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  hasReliableIdentity,
  type SafeFileSystem,
} from './file-system.js'

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Verifies a user-selected or host-registered workspace directory without
 * following links: every path ancestor down to the directory must be a real
 * directory. Optionally requires the directory to be empty (dedicated
 * Workspace registration). Never creates or deletes anything.
 */
export class WorkspacePathService implements WorkspacePathPort {
  readonly #fs: SafeFileSystem

  constructor(options: { readonly fs?: SafeFileSystem } = {}) {
    this.#fs = options.fs ?? DEFAULT_SAFE_FILE_SYSTEM
  }

  async inspectWorkspaceDirectory(input: {
    readonly directory: string
    readonly requireEmpty: boolean
  }): Promise<AppResult<WorkspaceDirectoryInspection>> {
    if (
      typeof input.directory !== 'string' ||
      input.directory.length === 0 ||
      input.directory.length > 1000 ||
      hasControlCharacters(input.directory) ||
      !isAbsolute(input.directory)
    ) {
      return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_not_absolute' }) }
    }
    const resolved = resolve(input.directory)
    const root = parse(resolved).root
    const segments = resolved
      .slice(root.length)
      .split(sep)
      .filter((segment) => segment.length > 0)
    let current = root
    const chain = [
      root,
      ...segments.map(
        (segment) =>
          (current = current.endsWith(sep) ? `${current}${segment}` : `${current}${sep}${segment}`)
      ),
    ]
    for (const candidate of chain) {
      let stat
      try {
        stat = await this.#fs.lstat(candidate)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') {
          return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_missing' }, error) }
        }
        if (error instanceof AppError) return { ok: false, error }
        return { ok: false, error: mapFileError(error, 'lstat', { readOperation: true }) }
      }
      if (stat.isSymbolicLink()) {
        return { ok: false, error: appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }) }
      }
      if (!stat.isDirectory()) {
        return { ok: false, error: appError('PATH_UNSAFE', { reason: 'root_not_directory' }) }
      }
      if (!hasReliableIdentity(stat)) {
        return {
          ok: false,
          error: appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' }),
        }
      }
    }
    let entries: readonly string[]
    try {
      entries = await this.#fs.readdir(resolved)
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error }
      return { ok: false, error: mapFileError(error, 'readdir', { readOperation: true }) }
    }
    const empty = entries.length === 0
    if (input.requireEmpty && !empty) {
      return { ok: false, error: appError('WORKSPACE_NOT_EMPTY', {}) }
    }
    return ok({ realPath: resolved, empty, entries: [...entries].sort() })
  }
}
