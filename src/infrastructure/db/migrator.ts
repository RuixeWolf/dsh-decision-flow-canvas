import { existsSync, statSync } from 'node:fs';

import type { Clock } from '../../application/ports/clock.js';
import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { DatabaseKind } from '../../shared/vocabulary.js';
import {
  createMigrationBackupService,
  type BackupRecord,
  type MigrationBackupService,
} from './backup.js';
import {
  applicationIdFor,
  openSqliteConnection,
  type SqliteConnection,
  type SqliteConnectionOptions,
} from './connection.js';
import { mapSqliteError } from './errors.js';
import {
  insertLedgerRow,
  runIntegrityChecks,
  validateLedger,
  type MigrationLedgerRow,
} from './ledger.js';
import {
  latestMigrationVersion,
  migrationsFor,
  type MigrationDefinition,
} from './migrations/index.js';

export type DatabaseOpenMode = 'create' | 'existing_only';

export interface OpenDatabaseWithMigrationsOptions {
  readonly databaseKind: DatabaseKind;
  readonly databasePath: string;
  readonly backupsDir: string;
  readonly mode: DatabaseOpenMode;
  readonly clock: Clock;
  readonly busyTimeoutMs?: number;
  readonly backupService?: MigrationBackupService;
  readonly openConnection?: (options: SqliteConnectionOptions) => SqliteConnection;
}

export interface MigrationOpenResult {
  readonly connection: SqliteConnection;
  readonly databaseKind: DatabaseKind;
  readonly version: number;
  readonly previousVersion: number;
  readonly migrated: boolean;
  readonly created: boolean;
  readonly backup: BackupRecord | null;
}

interface ExistingValidation {
  readonly version: number;
  readonly ledger: readonly MigrationLedgerRow[];
}

function closeQuietly(connection: SqliteConnection | null): void {
  if (connection === null) return;
  try {
    connection.close();
  } catch {
    // Closing is best-effort while returning a stable failure.
  }
}

function validateExistingReadOnly(
  options: OpenDatabaseWithMigrationsOptions,
  migrations: readonly MigrationDefinition[],
): AppResult<ExistingValidation> {
  let connection: SqliteConnection | null = null;
  try {
    const open = options.openConnection ?? openSqliteConnection;
    connection = open({
      path: options.databasePath,
      databaseKind: options.databaseKind,
      readOnly: true,
      enableWal: false,
      ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    });
    const validated = validateLedger(connection, options.databaseKind, migrations);
    if (!validated.ok) return validated;
    const integrity = runIntegrityChecks(connection);
    if (!integrity.ok) return integrity;
    return { ok: true, value: { version: validated.value.version, ledger: validated.value.ledger } };
  } catch (error) {
    const mapped = mapSqliteError(error, options.databaseKind);
    if (mapped.code === 'DATABASE_MISSING' && existsSync(options.databasePath)) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', {
          databaseKind: options.databaseKind,
          reason: 'unreadable',
        }, mapped),
      };
    }
    return { ok: false, error: mapped };
  } finally {
    closeQuietly(connection);
  }
}

function backupError(error: unknown, databaseKind: DatabaseKind): AppError {
  if (error instanceof AppError) return error;
  return appError('MIGRATION_FAILED', { databaseKind, reason: 'backup' }, error);
}

function toFailureError(
  error: unknown,
  databaseKind: DatabaseKind,
  reachedCallback: boolean,
  backupTaken: boolean,
): AppError {
  if (error instanceof AppError) {
    if (error.code === 'PERSISTENCE_BUSY') {
      if (!reachedCallback) {
        return appError('MIGRATION_LOCK_TIMEOUT', { databaseKind }, error);
      }
      return appError('MIGRATION_FAILED', { databaseKind, reason: 'commit' }, error);
    }
    if (error.code === 'MIGRATION_FAILED' || error.code === 'DATABASE_CORRUPT') {
      if (error.code === 'DATABASE_CORRUPT' && reachedCallback && backupTaken) {
        return appError('MIGRATION_FAILED', { databaseKind, reason: 'commit' }, error);
      }
      return error;
    }
    return error;
  }
  return appError(
    'MIGRATION_FAILED',
    { databaseKind, reason: reachedCallback ? 'commit' : 'prepare' },
    error,
  );
}

function inspectCommittedVersion(
  connection: SqliteConnection,
  databaseKind: DatabaseKind,
  migrations: readonly MigrationDefinition[],
): number | null {
  if (!connection.isOpen || connection.isTransaction) return null;
  const ledger = validateLedger(connection, databaseKind, migrations);
  return ledger.ok ? ledger.value.version : null;
}

async function initializeNewDatabase(
  options: OpenDatabaseWithMigrationsOptions,
  migrations: readonly MigrationDefinition[],
): Promise<AppResult<MigrationOpenResult>> {
  let connection: SqliteConnection;
  try {
    connection = (options.openConnection ?? openSqliteConnection)({
      path: options.databasePath,
      databaseKind: options.databaseKind,
      ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'PERSISTENCE_BUSY') {
      return {
        ok: false,
        error: appError(
          'MIGRATION_LOCK_TIMEOUT',
          { databaseKind: options.databaseKind },
          error,
        ),
      };
    }
    return {
      ok: false,
      error:
        error instanceof AppError
          ? error
          : appError('MIGRATION_FAILED', { databaseKind: options.databaseKind, reason: 'prepare' }, error),
    };
  }
  const latest = latestMigrationVersion(options.databaseKind);
  let reachedCallback = false;
  try {
    await connection.transactionAsync(async () => {
      reachedCallback = true;
      try {
        connection.exec(`PRAGMA application_id = ${applicationIdFor(options.databaseKind)}`);
        for (const migration of migrations) {
          connection.exec(migration.sql);
          insertLedgerRow(connection, migration, options.clock.now());
          connection.exec(`PRAGMA user_version = ${migration.version}`);
        }
      } catch (error) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'apply' },
          error,
        );
      }
      let integrity;
      try {
        integrity = runIntegrityChecks(connection);
      } catch (error) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
          error,
        );
      }
      if (!integrity.ok) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
          integrity.error,
        );
      }
      const validated = validateLedger(connection, options.databaseKind, migrations);
      if (!validated.ok || validated.value.version !== latest) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
        );
      }
    });
    return {
      ok: true,
      value: {
        connection,
        databaseKind: options.databaseKind,
        version: latest,
        previousVersion: 0,
        migrated: true,
        created: true,
        backup: null,
      },
    };
  } catch (error) {
    const actualVersion = inspectCommittedVersion(connection, options.databaseKind, migrations);
    closeQuietly(connection);
    if (actualVersion === latest) {
      return {
        ok: false,
        error: appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'unknown_outcome' },
          error,
        ),
      };
    }
    const mapped = toFailureError(error, options.databaseKind, reachedCallback, false);
    if (mapped.code === 'MIGRATION_LOCK_TIMEOUT') {
      return { ok: false, error: mapped };
    }
    return { ok: false, error: mapped };
  }
}

async function upgradeExistingDatabase(
  options: OpenDatabaseWithMigrationsOptions,
  previous: ExistingValidation,
  migrations: readonly MigrationDefinition[],
): Promise<AppResult<MigrationOpenResult>> {
  let connection: SqliteConnection;
  try {
    connection = (options.openConnection ?? openSqliteConnection)({
      path: options.databasePath,
      databaseKind: options.databaseKind,
      ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'PERSISTENCE_BUSY') {
      return {
        ok: false,
        error: appError(
          'MIGRATION_LOCK_TIMEOUT',
          { databaseKind: options.databaseKind },
          error,
        ),
      };
    }
    return {
      ok: false,
      error:
        error instanceof AppError
          ? error
          : appError('MIGRATION_FAILED', { databaseKind: options.databaseKind, reason: 'prepare' }, error),
    };
  }
  const latest = latestMigrationVersion(options.databaseKind);
  const backupService = options.backupService ?? createMigrationBackupService();
  let reachedCallback = false;
  let backupTaken: BackupRecord | null = null;
  let noOp = false;
  try {
    await connection.transactionAsync(async () => {
      reachedCallback = true;
      const locked = validateLedger(connection, options.databaseKind, migrations);
      if (!locked.ok) throw locked.error;
      if (locked.value.version === latest) {
        noOp = true;
        return;
      }
      if (locked.value.version > latest) {
        throw appError('SCHEMA_VERSION_UNSUPPORTED', {
          databaseKind: options.databaseKind,
          found: locked.value.version,
          supported: latest,
        });
      }
      const backupResult = await backupService.backupExisting({
        databasePath: options.databasePath,
        backupsDir: options.backupsDir,
        databaseKind: options.databaseKind,
        fromVersion: locked.value.version,
        toVersion: latest,
        ledger: locked.value.ledger,
        createdAt: options.clock.now(),
        ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
      });
      if (!backupResult.ok) throw backupError(backupResult.error, options.databaseKind);
      backupTaken = backupResult.value;
      const pending = migrations.filter((migration) => migration.version > locked.value.version);
      for (const migration of pending) {
        try {
          connection.exec(migration.sql);
          insertLedgerRow(connection, migration, options.clock.now());
          connection.exec(`PRAGMA user_version = ${migration.version}`);
        } catch (error) {
          throw appError(
            'MIGRATION_FAILED',
            { databaseKind: options.databaseKind, reason: 'apply' },
            error,
          );
        }
      }
      let integrity;
      try {
        integrity = runIntegrityChecks(connection);
      } catch (error) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
          error,
        );
      }
      if (!integrity.ok) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
          integrity.error,
        );
      }
      const validated = validateLedger(connection, options.databaseKind, migrations);
      if (!validated.ok || validated.value.version !== latest) {
        throw appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'validate' },
        );
      }
    });
    return {
      ok: true,
      value: {
        connection,
        databaseKind: options.databaseKind,
        version: latest,
        previousVersion: previous.version,
        migrated: !noOp,
        created: false,
        backup: backupTaken,
      },
    };
  } catch (error) {
    const actualVersion = inspectCommittedVersion(connection, options.databaseKind, migrations);
    closeQuietly(connection);
    if (actualVersion === latest) {
      return {
        ok: false,
        error: appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'unknown_outcome' },
          error,
        ),
      };
    }
    const mapped = toFailureError(error, options.databaseKind, reachedCallback, backupTaken !== null);
    if (mapped.code === 'DATABASE_CORRUPT' && reachedCallback && backupTaken !== null) {
      return {
        ok: false,
        error: appError(
          'MIGRATION_FAILED',
          { databaseKind: options.databaseKind, reason: 'commit' },
          mapped,
        ),
      };
    }
    return { ok: false, error: mapped };
  }
}

export async function openDatabaseWithMigrations(
  options: OpenDatabaseWithMigrationsOptions,
): Promise<AppResult<MigrationOpenResult>> {
  const migrations = migrationsFor(options.databaseKind);
  const latest = latestMigrationVersion(options.databaseKind);
  const exists = existsSync(options.databasePath);
  let size: number;
  try {
    size = exists ? statSync(options.databasePath).size : 0;
  } catch (error) {
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', {
        databaseKind: options.databaseKind,
        reason: 'unreadable',
      }, error),
    };
  }

  if (exists && size > 0) {
    const validation = validateExistingReadOnly(options, migrations);
    if (!validation.ok) return validation;
    if (validation.value.version === latest) {
      try {
        const connection = (options.openConnection ?? openSqliteConnection)({
          path: options.databasePath,
          databaseKind: options.databaseKind,
          ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
        });
        return {
          ok: true,
          value: {
            connection,
            databaseKind: options.databaseKind,
            version: latest,
            previousVersion: latest,
            migrated: false,
            created: false,
            backup: null,
          },
        };
      } catch (error) {
        return { ok: false, error: mapSqliteError(error, options.databaseKind) };
      }
    }
    return upgradeExistingDatabase(options, validation.value, migrations);
  }

  if (options.mode === 'existing_only') {
    return {
      ok: false,
      error: appError('DATABASE_MISSING', { databaseKind: options.databaseKind }),
    };
  }
  return initializeNewDatabase(options, migrations);
}
