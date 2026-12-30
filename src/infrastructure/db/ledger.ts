import { appError, type AppResult } from '../../shared/errors/index.js';
import { isIsoTimestamp, type IsoTimestamp } from '../../shared/ids.js';
import type { DatabaseKind } from '../../shared/vocabulary.js';
import {
  applicationIdFor,
  assertDatabaseIdentity,
  type SqliteConnection,
} from './connection.js';
import { mapSqliteError } from './errors.js';
import { latestMigrationVersion, migrationFor, type MigrationDefinition } from './migrations/index.js';

export interface MigrationLedgerRow {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
  readonly appliedAt: IsoTimestamp;
}

export interface ValidatedLedger {
  readonly version: number;
  readonly ledger: readonly MigrationLedgerRow[];
}

interface RawLedgerRow {
  readonly version?: unknown;
  readonly name?: unknown;
  readonly checksum?: unknown;
  readonly applied_at?: unknown;
}

export function tableExists(connection: SqliteConnection, tableName: string): boolean {
  const row = connection.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = ?",
    tableName,
  );
  return Number(row?.count ?? 0) > 0;
}

export function readLedgerOrNull(
  connection: SqliteConnection,
): AppResult<readonly MigrationLedgerRow[] | null> {
  try {
    if (!tableExists(connection, 'schema_migrations')) return { ok: true, value: null };
    const rows = connection.all<RawLedgerRow>(
      'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC',
    );
    const parsed: MigrationLedgerRow[] = [];
    for (const row of rows) {
      if (
        typeof row.version !== 'number' ||
        !Number.isSafeInteger(row.version) ||
        row.version < 1 ||
        typeof row.name !== 'string' ||
        row.name.length === 0 ||
        typeof row.checksum !== 'string' ||
        !/^[0-9a-f]{64}$/.test(row.checksum) ||
        typeof row.applied_at !== 'string' ||
        !isIsoTimestamp(row.applied_at)
      ) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', {
            databaseKind: connection.databaseKind,
            reason: 'ledger_inconsistent',
          }),
        };
      }
      parsed.push({
        version: row.version,
        name: row.name,
        checksum: row.checksum,
        appliedAt: row.applied_at,
      });
    }
    return { ok: true, value: parsed };
  } catch (error) {
    return { ok: false, error: mapSqliteError(error, connection.databaseKind) };
  }
}

export function validateLedger(
  connection: SqliteConnection,
  databaseKind: DatabaseKind,
  migrations: readonly MigrationDefinition[],
): AppResult<ValidatedLedger> {
  const identity = assertDatabaseIdentity(connection, applicationIdFor(databaseKind));
  if (!identity.ok) return identity;
  const latest = latestMigrationVersion(databaseKind);
  if (identity.value.userVersion > latest) {
    return {
      ok: false,
      error: appError('SCHEMA_VERSION_UNSUPPORTED', {
        databaseKind,
        found: identity.value.userVersion,
        supported: latest,
      }),
    };
  }
  const ledgerResult = readLedgerOrNull(connection);
  if (!ledgerResult.ok) return ledgerResult;
  if (ledgerResult.value === null) {
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'missing_schema_migrations' }),
    };
  }
  const ledger = ledgerResult.value;
  if (ledger.length === 0) {
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'ledger_inconsistent' }),
    };
  }
  const maxLedgerVersion = ledger[ledger.length - 1]?.version ?? 0;
  for (const row of ledger) {
    if (row.version > latest) {
      return {
        ok: false,
        error: appError('SCHEMA_VERSION_UNSUPPORTED', {
          databaseKind,
          found: row.version,
          supported: latest,
        }),
      };
    }
  }
  if (identity.value.userVersion !== maxLedgerVersion) {
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'ledger_inconsistent' }),
    };
  }
  for (let index = 0; index < ledger.length; index += 1) {
    const row = ledger[index] as MigrationLedgerRow;
    if (row.version !== index + 1) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'ledger_inconsistent' }),
      };
    }
    const definition =
      migrations.find((candidate) => candidate.version === row.version) ??
      migrationFor(databaseKind, row.version);
    if (definition === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'ledger_inconsistent' }),
      };
    }
    if (row.name !== definition.name) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'ledger_inconsistent' }),
      };
    }
    if (row.checksum !== definition.checksum) {
      return {
        ok: false,
        error: appError('MIGRATION_CHECKSUM_MISMATCH', {
          databaseKind,
          version: row.version,
        }),
      };
    }
  }
  return { ok: true, value: { version: identity.value.userVersion, ledger } };
}

export function insertLedgerRow(
  connection: SqliteConnection,
  migration: MigrationDefinition,
  appliedAt: IsoTimestamp,
): void {
  connection.run(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
    migration.version,
    migration.name,
    migration.checksum,
    appliedAt,
  );
}

export function runIntegrityChecks(connection: SqliteConnection): AppResult<void> {
  try {
    const foreignKeyRows = connection.all('PRAGMA foreign_key_check');
    if (foreignKeyRows.length > 0) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', {
          databaseKind: connection.databaseKind,
          reason: 'integrity_check_failed',
        }),
      };
    }
    const rows = connection.all<{ integrity_check?: unknown }>('PRAGMA integrity_check');
    if (
      rows.length !== 1 ||
      typeof rows[0]?.integrity_check !== 'string' ||
      rows[0].integrity_check.toLowerCase() !== 'ok'
    ) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', {
          databaseKind: connection.databaseKind,
          reason: 'integrity_check_failed',
        }),
      };
    }
    return { ok: true, value: undefined };
  } catch (error) {
    const mapped = mapSqliteError(error, connection.databaseKind);
    if (mapped.code === 'DATABASE_CORRUPT') {
      const reason = (mapped.params as { readonly reason?: unknown }).reason;
      if (reason !== 'unreadable') return { ok: false, error: mapped };
    }
    return {
      ok: false,
      error: appError(
        'DATABASE_CORRUPT',
        { databaseKind: connection.databaseKind, reason: 'integrity_check_failed' },
        mapped,
      ),
    };
  }
}
