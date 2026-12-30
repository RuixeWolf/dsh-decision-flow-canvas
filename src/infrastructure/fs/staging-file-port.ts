import { lstat, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

import type {
  OperationFilePort,
  StagingRootEntry,
} from '../../application/ports/operation-file.js';
import type { StagingPathInspection } from '../../application/ports/operation-file.js';

const OWNER_MARKER_FILE = '.dfc-owner';
const OWNER_MARKER_SUFFIX = '.dfc-owner';

function markerPathFor(target: string, pathKind: 'file' | 'directory'): string {
  return pathKind === 'directory' ? join(target, OWNER_MARKER_FILE) : `${target}${OWNER_MARKER_SUFFIX}`;
}

function isWithin(root: string, target: string): boolean {
  const relativePath = relative(root, target);
  return relativePath.length > 0 && !relativePath.startsWith('..') && !isAbsolute(relativePath);
}

/**
 * Minimal staging ownership adapter for P1 recovery tests and cleanup. It is
 * not the full SafeFileStore; it rejects traversal/absolute paths, never
 * follows symlinks, and only removes resources whose ownership marker matches.
 */
export class NodeStagingFilePort implements OperationFilePort {
  readonly #roots = new Map<string, string>();

  constructor(authorizedRoots: Readonly<Record<string, string>>) {
    for (const [rootId, rootPath] of Object.entries(authorizedRoots)) {
      if (rootId.length === 0 || rootId.length > 120) {
        throw new TypeError('staging root id must be between 1 and 120 characters');
      }
      if (typeof rootPath !== 'string' || !isAbsolute(rootPath)) {
        throw new TypeError('staging root must be an absolute path');
      }
      this.#roots.set(rootId, resolve(rootPath));
    }
  }

  #resolve(
    rootId: string,
    relativePath: string,
  ): { readonly withinRoot: false } | { readonly withinRoot: true; readonly target: string; readonly root: string } {
    const root = this.#roots.get(rootId);
    if (root === undefined) return { withinRoot: false };
    if (
      typeof relativePath !== 'string' ||
      relativePath.length === 0 ||
      relativePath.includes('\0') ||
      relativePath.includes(':') ||
      isAbsolute(relativePath)
    ) {
      return { withinRoot: false };
    }
    const segments = relativePath.split(/[\\/]+/);
    if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
      return { withinRoot: false };
    }
    const target = resolve(root, ...segments);
    if (!isWithin(root, target)) return { withinRoot: false };
    return { withinRoot: true, target, root };
  }

  async inspect(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
  }): Promise<StagingPathInspection> {
    const resolved = this.#resolve(input.rootId, input.relativePath);
    if (!resolved.withinRoot) {
      return {
        withinRoot: false,
        exists: false,
        pathKind: null,
        marker: null,
        hasUnexpectedContent: false,
      };
    }
    let targetStat;
    try {
      targetStat = await lstat(resolved.target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          withinRoot: true,
          exists: false,
          pathKind: null,
          marker: null,
          hasUnexpectedContent: false,
        };
      }
      throw error;
    }
    if (targetStat.isSymbolicLink()) {
      return {
        withinRoot: true,
        exists: true,
        pathKind: null,
        marker: null,
        hasUnexpectedContent: true,
      };
    }
    const actualKind = targetStat.isFile()
      ? 'file'
      : targetStat.isDirectory()
        ? 'directory'
        : null;
    const markerPath =
      actualKind === null ? null : markerPathFor(resolved.target, actualKind);
    let marker: string | null = null;
    let unexpected = false;
    if (markerPath !== null) {
      try {
        const markerStat = await lstat(markerPath);
        if (markerStat.isFile() && !markerStat.isSymbolicLink()) {
          const content = await readFile(markerPath, 'utf8');
          marker = content.length <= 256 ? content : null;
        } else {
          unexpected = true;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (actualKind === 'directory') {
        const entries = await readdir(resolved.target);
        if (entries.some((entry) => entry !== OWNER_MARKER_FILE)) unexpected = true;
      }
    }
    return {
      withinRoot: true,
      exists: true,
      pathKind: actualKind,
      marker,
      hasUnexpectedContent: unexpected,
    };
  }

  async remove(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
  }): Promise<void> {
    const resolved = this.#resolve(input.rootId, input.relativePath);
    if (!resolved.withinRoot) throw new Error('resource is outside authorized staging root');
    const inspection = await this.inspect(input);
    if (
      !inspection.withinRoot ||
      !inspection.exists ||
      inspection.hasUnexpectedContent ||
      inspection.pathKind !== input.pathKind ||
      inspection.marker === null
    ) {
      throw new Error('staging resource is not safely removable');
    }
    const markerPath =
      input.pathKind === 'directory'
        ? join(resolved.target, OWNER_MARKER_FILE)
        : `${resolved.target}${OWNER_MARKER_SUFFIX}`;
    if (input.pathKind === 'file') {
      await unlink(resolved.target);
      await unlink(markerPath);
    } else {
      await unlink(markerPath);
      await rmdir(resolved.target);
    }
  }

  async listRoot(input: { readonly rootId: string }): Promise<readonly StagingRootEntry[]> {
    const root = this.#roots.get(input.rootId);
    if (root === undefined) return [];
    let rootStat;
    try {
      rootStat = await lstat(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
    const entries = await readdir(root, { withFileTypes: true });
    const result: StagingRootEntry[] = [];
    for (const entry of entries) {
      if (entry.name === OWNER_MARKER_FILE || entry.name.endsWith(OWNER_MARKER_SUFFIX)) {
        continue;
      }
      let entryStat;
      try {
        entryStat = await lstat(join(root, entry.name));
      } catch {
        continue;
      }
      const pathKind = entryStat.isSymbolicLink()
        ? null
        : entryStat.isFile()
          ? 'file'
          : entryStat.isDirectory()
            ? 'directory'
            : null;
      result.push({ relativePath: entry.name, pathKind });
    }
    return result.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  }
}
