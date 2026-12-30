import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { backup, type DatabaseSync } from 'node:sqlite';

import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { IsoTimestamp } from '../../shared/ids.js';
import type { DatabaseKind } from '../../shared/vocabulary.js';
import { openSqliteConnection } from './connection.js';
import {
  readLedgerOrNull,
  runIntegrityChecks,
  validateLedger,
  type MigrationLedgerRow,
} from './ledger.js';
import { migrationsFor } from './migrations/index.js';

export interface BackupExistingInput {
  readonly databasePath: string;
  readonly backupsDir: string;
  readonly databaseKind: DatabaseKind;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly ledger: readonly MigrationLedgerRow[];
  readonly createdAt: IsoTimestamp;
  readonly busyTimeoutMs?: number;
}

export interface BackupRecord {
  readonly backupPath: string;
  readonly metadataPath: string;
  readonly databaseKind: DatabaseKind;
  readonly sourceDbFileName: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly createdAt: IsoTimestamp;
  readonly sha256: string;
  readonly ledger: readonly MigrationLedgerRow[];
  readonly verified: true;
}

export interface MigrationBackupService {
  backupExisting(input: BackupExistingInput): Promise<AppResult<BackupRecord>>;
}

export interface OnlineBackupPort {
  backup(sourceDb: DatabaseSync, path: string): Promise<number>;
}

export interface MigrationBackupServiceOptions {
  readonly onlineBackup?: OnlineBackupPort;
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function timestampToken(timestamp: IsoTimestamp): string {
  return timestamp.replaceAll(/[-:.]/g, '');
}

function makeBackupPath(input: BackupExistingInput): string {
  const prefix = `${input.databaseKind}-v${input.fromVersion}-to-v${input.toVersion}-${timestampToken(input.createdAt)}`;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = join(input.backupsDir, `${prefix}-${randomUUID().slice(0, 8)}.sqlite`);
    if (!existsSync(candidate) && !existsSync(`${candidate}.json`)) return candidate;
  }
  throw appError('MIGRATION_FAILED', { databaseKind: input.databaseKind, reason: 'backup' });
}

function writeFailureMetadata(
  metadataPath: string,
  input: BackupExistingInput,
  backupPath: string,
  failureReason: 'backup' | 'backup_verify',
): void {
  let sha256: string | null = null;
  if (existsSync(backupPath)) {
    try {
      sha256 = sha256File(backupPath);
    } catch {
      sha256 = null;
    }
  }
  try {
    writeFileSync(
      metadataPath,
      `${JSON.stringify(
        {
          schemaVersion: 1,
          databaseKind: input.databaseKind,
          sourceDbFileName: basename(input.databasePath),
          fromVersion: input.fromVersion,
          toVersion: input.toVersion,
          createdAt: input.createdAt,
          sha256,
          verified: false,
          failureReason,
        },
        null,
        2,
      )}\n`,
      { encoding: 'utf8', flag: 'wx' },
    );
  } catch {
    // Failure metadata is diagnostic only; never mask the migration failure.
  }
}

function sameLedger(
  left: readonly MigrationLedgerRow[],
  right: readonly MigrationLedgerRow[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((row, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      row.version === other.version &&
      row.name === other.name &&
      row.checksum === other.checksum &&
      row.appliedAt === other.appliedAt
    );
  });
}

/**
 * Online SQLite backup using a separate read-only source connection. The
 * caller must already hold the write lock on the database being backed up.
 */
export function createMigrationBackupService(
  options: MigrationBackupServiceOptions = {},
): MigrationBackupService {
  const runBackup =
    options.onlineBackup?.backup ??
    ((sourceDb: DatabaseSync, targetPath: string) =>
      backup(sourceDb, targetPath, { rate: 100 }));
  return {
    async backupExisting(input: BackupExistingInput): Promise<AppResult<BackupRecord>> {
      let backupPath: string | null = null;
      let metadataPath: string | null = null;
      let phase: 'backup' | 'backup_verify' = 'backup';
      try {
        mkdirSync(input.backupsDir, { recursive: true });
        backupPath = makeBackupPath(input);
        metadataPath = `${backupPath}.json`;
        const readOnlySource = openSqliteConnection({
          path: input.databasePath,
          databaseKind: input.databaseKind,
          readOnly: true,
          enableWal: false,
          ...(input.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: input.busyTimeoutMs }),
        });
        try {
          await runBackup(readOnlySource.native(), backupPath);
        } finally {
          readOnlySource.close();
        }
        phase = 'backup_verify';
        if (!existsSync(backupPath) || statSync(backupPath).size === 0) {
          throw appError('MIGRATION_FAILED', {
            databaseKind: input.databaseKind,
            reason: 'backup_verify',
          });
        }
        const verified = openSqliteConnection({
          path: backupPath,
          databaseKind: input.databaseKind,
          readOnly: true,
          enableWal: false,
          ...(input.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: input.busyTimeoutMs }),
        });
        try {
          const validated = validateLedger(verified, input.databaseKind, migrationsFor(input.databaseKind));
          if (!validated.ok || validated.value.version !== input.fromVersion) {
            throw appError('MIGRATION_FAILED', {
              databaseKind: input.databaseKind,
              reason: 'backup_verify',
            });
          }
          if (!sameLedger(validated.value.ledger, input.ledger)) {
            throw appError('MIGRATION_FAILED', {
              databaseKind: input.databaseKind,
              reason: 'backup_verify',
            });
          }
          const ledger = readLedgerOrNull(verified);
          if (!ledger.ok || ledger.value === null || !sameLedger(ledger.value, input.ledger)) {
            throw appError('MIGRATION_FAILED', {
              databaseKind: input.databaseKind,
              reason: 'backup_verify',
            });
          }
          const integrity = runIntegrityChecks(verified);
          if (!integrity.ok) {
            throw appError('MIGRATION_FAILED', {
              databaseKind: input.databaseKind,
              reason: 'backup_verify',
            });
          }
        } finally {
          verified.close();
        }
        // Opening a WAL-mode backup read-only can leave empty -wal/-shm
        // companions. The backup file is standalone; remove only these empty
        // verification artifacts so the backup remains one database file.
        for (const suffix of ['-wal', '-shm']) {
          const companion = `${backupPath}${suffix}`;
          try {
            if (!existsSync(companion)) continue;
            if (suffix === '-wal' && statSync(companion).size > 0) continue;
            unlinkSync(companion);
          } catch {
            // Best-effort cleanup; verification already succeeded.
          }
        }
        const sha256 = sha256File(backupPath);
        const metadata = {
          schemaVersion: 1,
          databaseKind: input.databaseKind,
          sourceDbFileName: basename(input.databasePath),
          fromVersion: input.fromVersion,
          toVersion: input.toVersion,
          createdAt: input.createdAt,
          sha256,
          integrityCheck: 'ok',
          verified: true,
          ledger: input.ledger,
        };
        writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, {
          encoding: 'utf8',
          flag: 'wx',
        });
        return {
          ok: true,
          value: {
            backupPath,
            metadataPath,
            databaseKind: input.databaseKind,
            sourceDbFileName: basename(input.databasePath),
            fromVersion: input.fromVersion,
            toVersion: input.toVersion,
            createdAt: input.createdAt,
            sha256,
            ledger: input.ledger,
            verified: true,
          },
        };
      } catch (error) {
        if (backupPath !== null && metadataPath !== null && !existsSync(metadataPath)) {
          writeFailureMetadata(metadataPath, input, backupPath, phase);
        }
        if (error instanceof AppError) return { ok: false, error };
        return {
          ok: false,
          error: appError(
            'MIGRATION_FAILED',
            { databaseKind: input.databaseKind, reason: phase },
            error,
          ),
        };
      }
    },
  };
}

export const defaultMigrationBackupService = createMigrationBackupService();
