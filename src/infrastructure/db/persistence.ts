import type { Clock } from '../../application/ports/clock.js';
import type { AppResult } from '../../shared/errors/index.js';
import type { BackupRecord, MigrationBackupService } from './backup.js';
import type { SqliteConnection, SqliteConnectionOptions } from './connection.js';
import { openDatabaseWithMigrations, type DatabaseOpenMode } from './migrator.js';
import { DatabasePathService, type GlobalDatabasePaths, type WorkflowDatabasePaths } from './paths.js';
import { SqliteOperationRepository } from './repositories/operation-repository.js';
import { SqliteSessionBindingRepository } from './repositories/session-binding-repository.js';
import { SqliteWorkflowIndexRepository } from './repositories/workflow-index-repository.js';
import { SqliteWorkflowRepository } from './repositories/workflow-repository.js';

export interface OpenPersistenceOptions {
  readonly clock: Clock;
  readonly busyTimeoutMs?: number;
  readonly backupService?: MigrationBackupService;
  readonly openConnection?: (options: SqliteConnectionOptions) => SqliteConnection;
}

export interface GlobalPersistence {
  readonly paths: GlobalDatabasePaths;
  readonly connection: SqliteConnection;
  readonly workflowIndex: SqliteWorkflowIndexRepository;
  readonly sessionBindings: SqliteSessionBindingRepository;
  readonly version: number;
  readonly previousVersion: number;
  readonly migrated: boolean;
  readonly backup: BackupRecord | null;
}

export interface WorkflowPersistence {
  readonly paths: WorkflowDatabasePaths;
  readonly connection: SqliteConnection;
  readonly workflow: SqliteWorkflowRepository;
  readonly operations: SqliteOperationRepository;
  readonly version: number;
  readonly previousVersion: number;
  readonly migrated: boolean;
  readonly backup: BackupRecord | null;
}

export async function openGlobalPersistence(
  options: OpenPersistenceOptions & {
    readonly pathsService?: DatabasePathService;
  },
): Promise<AppResult<GlobalPersistence>> {
  const pathsService = options.pathsService ?? new DatabasePathService();
  const paths = pathsService.ensureGlobalDirectories();
  const opened = await openDatabaseWithMigrations({
    databaseKind: 'global',
    databasePath: paths.databasePath,
    backupsDir: paths.backupsDir,
    mode: 'create',
    clock: options.clock,
    ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    ...(options.backupService === undefined ? {} : { backupService: options.backupService }),
    ...(options.openConnection === undefined ? {} : { openConnection: options.openConnection }),
  });
  if (!opened.ok) return opened;
  return {
    ok: true,
    value: {
      paths,
      connection: opened.value.connection,
      workflowIndex: new SqliteWorkflowIndexRepository(opened.value.connection),
      sessionBindings: new SqliteSessionBindingRepository(opened.value.connection),
      version: opened.value.version,
      previousVersion: opened.value.previousVersion,
      migrated: opened.value.migrated,
      backup: opened.value.backup,
    },
  };
}

export async function openWorkflowPersistence(
  options: OpenPersistenceOptions & {
    readonly rootPath: string;
    readonly mode: DatabaseOpenMode;
    readonly pathsService?: DatabasePathService;
  },
): Promise<AppResult<WorkflowPersistence>> {
  const pathsService = options.pathsService ?? new DatabasePathService();
  const paths =
    options.mode === 'create'
      ? pathsService.ensureWorkflowDirectories(options.rootPath)
      : pathsService.workflowPaths(options.rootPath);
  const opened = await openDatabaseWithMigrations({
    databaseKind: 'workflow',
    databasePath: paths.databasePath,
    backupsDir: paths.backupsDir,
    mode: options.mode,
    clock: options.clock,
    ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    ...(options.backupService === undefined ? {} : { backupService: options.backupService }),
    ...(options.openConnection === undefined ? {} : { openConnection: options.openConnection }),
  });
  if (!opened.ok) return opened;
  return {
    ok: true,
    value: {
      paths,
      connection: opened.value.connection,
      workflow: new SqliteWorkflowRepository(opened.value.connection),
      operations: new SqliteOperationRepository(opened.value.connection),
      version: opened.value.version,
      previousVersion: opened.value.previousVersion,
      migrated: opened.value.migrated,
      backup: opened.value.backup,
    },
  };
}
