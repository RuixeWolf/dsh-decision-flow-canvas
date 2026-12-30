import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths';

import { appError } from '../../shared/errors/index.js';

export const GLOBAL_DATA_DIRECTORY_NAME = 'dsh-decision-flow-canvas';
export const WORKFLOW_DATABASE_FILE = 'workflow.sqlite';
export const GLOBAL_DATABASE_FILE = 'global.sqlite';
export const BACKUPS_DIRECTORY_NAME = 'backups';

export interface DatabasePathOptions {
  readonly dshHome?: string;
  readonly env?: Record<string, string | undefined>;
}

export interface WorkflowDatabasePaths {
  readonly rootPath: string;
  readonly pathKey: string;
  readonly databasePath: string;
  readonly backupsDir: string;
}

export interface GlobalDatabasePaths {
  readonly dataDir: string;
  readonly databasePath: string;
  readonly backupsDir: string;
}

/**
 * Canonical path key used only for locator uniqueness. On Windows paths are
 * case-insensitive; on POSIX the normalized spelling remains case-sensitive.
 */
export function normalizePathKey(rootPath: string): string {
  if (typeof rootPath !== 'string' || rootPath.trim().length === 0) {
    throw appError('INVALID_REQUEST', { field: 'workflowRoot', reason: 'empty_value' });
  }
  if (!isAbsolute(rootPath)) {
    throw appError('INVALID_REQUEST', { field: 'workflowRoot', reason: 'schema_invalid' });
  }
  const normalized = resolve(rootPath).normalize('NFC');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * Resolves product storage locations through the official DSH home-path
 * library. Workflow roots are never discovered by scanning: callers must pass
 * an explicit absolute root.
 */
export class DatabasePathService {
  readonly #home: string;

  constructor(options: DatabasePathOptions = {}) {
    const env = options.env ?? process.env;
    if (options.dshHome !== undefined && options.dshHome.trim().length === 0) {
      throw appError('INVALID_REQUEST', { field: 'dshHome', reason: 'empty_value' });
    }
    this.#home = resolveDshHome(options.dshHome, env);
  }

  dshHome(): string {
    return this.#home;
  }

  globalPaths(): GlobalDatabasePaths {
    const dataDir = dshPath({ category: 'data', dshHome: this.#home }, GLOBAL_DATA_DIRECTORY_NAME);
    return {
      dataDir,
      databasePath: join(dataDir, GLOBAL_DATABASE_FILE),
      backupsDir: join(dataDir, BACKUPS_DIRECTORY_NAME),
    };
  }

  workflowPaths(rootPath: string): WorkflowDatabasePaths {
    const pathKey = normalizePathKey(rootPath);
    const root = resolve(rootPath);
    return {
      rootPath: root,
      pathKey,
      databasePath: join(root, WORKFLOW_DATABASE_FILE),
      backupsDir: join(root, BACKUPS_DIRECTORY_NAME),
    };
  }

  ensureGlobalDirectories(): GlobalDatabasePaths {
    const paths = this.globalPaths();
    mkdirSync(paths.dataDir, { recursive: true });
    mkdirSync(paths.backupsDir, { recursive: true });
    return paths;
  }

  ensureWorkflowDirectories(rootPath: string): WorkflowDatabasePaths {
    const paths = this.workflowPaths(rootPath);
    mkdirSync(paths.rootPath, { recursive: true });
    mkdirSync(paths.backupsDir, { recursive: true });
    return paths;
  }
}
