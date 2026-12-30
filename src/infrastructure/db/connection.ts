import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { resolve } from 'node:path';

import { appError, type AppResult } from '../../shared/errors/index.js';
import type { DatabaseKind } from '../../shared/vocabulary.js';
import { isBusyError, mapSqliteError } from './errors.js';

export const DEFAULT_BUSY_TIMEOUT_MS = 5000;

/** SQLite application_id values ("DFCG" and "DFCW"). */
export const GLOBAL_APPLICATION_ID = 0x44464347;
export const WORKFLOW_APPLICATION_ID = 0x44464357;

export function applicationIdFor(kind: DatabaseKind): number {
  return kind === 'global' ? GLOBAL_APPLICATION_ID : WORKFLOW_APPLICATION_ID;
}

export function databaseKindForApplicationId(applicationId: number): DatabaseKind | null {
  if (applicationId === GLOBAL_APPLICATION_ID) return 'global';
  if (applicationId === WORKFLOW_APPLICATION_ID) return 'workflow';
  return null;
}

/**
 * Process-local re-entrancy guard for a database path. All product writes for
 * a path pass through this queue; cross-process exclusion is SQLite's job.
 */
export class SqliteWriteQueue {
  #active = false;

  acquire(): () => void {
    if (this.#active) {
      throw appError('PERSISTENCE_BUSY', { reason: 'writer_busy' });
    }
    this.#active = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active = false;
    };
  }

  run<T>(work: () => T): T {
    const release = this.acquire();
    try {
      return work();
    } finally {
      release();
    }
  }

  async runAsync<T>(work: () => Promise<T>): Promise<T> {
    const release = this.acquire();
    try {
      return await work();
    } finally {
      release();
    }
  }

  get active(): boolean {
    return this.#active;
  }
}

const QUEUES = new Map<string, SqliteWriteQueue>();

function queueKey(path: string): string {
  const normalized = resolve(path).normalize('NFC');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function writeQueueForPath(path: string): SqliteWriteQueue {
  const key = queueKey(path);
  let queue = QUEUES.get(key);
  if (queue === undefined) {
    queue = new SqliteWriteQueue();
    QUEUES.set(key, queue);
  }
  return queue;
}

export type SqlRow = Readonly<Record<string, unknown>>;

export interface RunResult {
  readonly changes: number;
}

export interface DatabaseIdentity {
  readonly applicationId: number;
  readonly userVersion: number;
}

export interface SqliteConnectionOptions {
  readonly path: string;
  readonly databaseKind: DatabaseKind;
  readonly readOnly?: boolean;
  readonly busyTimeoutMs?: number;
  readonly enableWal?: boolean;
}

export interface SqliteTransactionOptions {
  /** Test-side seam used only by callers that manage a transaction wrapper. */
  readonly immediate?: boolean;
}

function asNumber(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  return Number(value);
}

function readPragmaValue(connection: SqliteConnection, pragma: string): unknown {
  const row = connection.get(`PRAGMA ${pragma}`);
  if (row === undefined) return undefined;
  return Object.values(row)[0];
}

export function readDatabaseIdentity(connection: SqliteConnection): DatabaseIdentity {
  return {
    applicationId: asNumber(readPragmaValue(connection, 'application_id')),
    userVersion: asNumber(readPragmaValue(connection, 'user_version')),
  };
}

export function assertDatabaseIdentity(
  connection: SqliteConnection,
  expectedApplicationId: number,
  expectedUserVersion?: number,
): AppResult<DatabaseIdentity> {
  const identity = readDatabaseIdentity(connection);
  if (identity.applicationId !== expectedApplicationId) {
    const expectedKind = databaseKindForApplicationId(expectedApplicationId);
    const actualKind = databaseKindForApplicationId(identity.applicationId);
    const reason =
      expectedKind !== null && actualKind !== null && actualKind !== expectedKind
        ? 'wrong_database_kind'
        : 'application_id_mismatch';
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', {
        databaseKind: connection.databaseKind,
        reason,
      }),
    };
  }
  if (expectedUserVersion !== undefined && identity.userVersion !== expectedUserVersion) {
    return {
      ok: false,
      error: appError('DATABASE_CORRUPT', {
        databaseKind: connection.databaseKind,
        reason: 'ledger_inconsistent',
      }),
    };
  }
  return { ok: true, value: identity };
}

export class SqliteConnection {
  readonly path: string;
  readonly databaseKind: DatabaseKind;
  readonly readOnly: boolean;
  readonly #raw: DatabaseSync;
  readonly #queue: SqliteWriteQueue | null;
  #open = true;

  constructor(raw: DatabaseSync, options: SqliteConnectionOptions) {
    this.#raw = raw;
    this.path = options.path;
    this.databaseKind = options.databaseKind;
    this.readOnly = options.readOnly ?? false;
    this.#queue = this.readOnly ? null : writeQueueForPath(options.path);
  }

  native(): DatabaseSync {
    return this.#raw;
  }

  get isOpen(): boolean {
    return this.#open;
  }

  get isTransaction(): boolean {
    return this.#raw.isTransaction;
  }

  assertOpen(): void {
    if (!this.#open) {
      throw appError('DATABASE_CORRUPT', { databaseKind: this.databaseKind, reason: 'unreadable' });
    }
  }

  exec(sql: string): void {
    this.assertOpen();
    try {
      this.#raw.exec(sql);
    } catch (error) {
      throw mapSqliteError(error, this.databaseKind);
    }
  }

  run(sql: string, ...params: readonly SQLInputValue[]): RunResult {
    this.assertOpen();
    try {
      const statement = this.#raw.prepare(sql);
      const result = statement.run(...params);
      return { changes: asNumber(result.changes) };
    } catch (error) {
      throw mapSqliteError(error, this.databaseKind);
    }
  }

  get<T = SqlRow>(sql: string, ...params: readonly SQLInputValue[]): T | undefined {
    this.assertOpen();
    try {
      const statement = this.#raw.prepare(sql);
      const row = statement.get(...params);
      return row === undefined ? undefined : (row as T);
    } catch (error) {
      throw mapSqliteError(error, this.databaseKind);
    }
  }

  all<T = SqlRow>(sql: string, ...params: readonly SQLInputValue[]): readonly T[] {
    this.assertOpen();
    try {
      const statement = this.#raw.prepare(sql);
      return statement.all(...params) as unknown as readonly T[];
    } catch (error) {
      throw mapSqliteError(error, this.databaseKind);
    }
  }

  changes(sql: string, ...params: readonly SQLInputValue[]): number {
    return this.run(sql, ...params).changes;
  }

  /**
   * Short synchronous write transaction. No callback may await I/O: callers
   * release the transaction and queue before external work.
   */
  transaction<T>(work: () => T, options: SqliteTransactionOptions = {}): T {
    this.assertOpen();
    if (this.readOnly) {
      throw appError('INVALID_REQUEST', { field: 'connection', reason: 'unsupported' });
    }
    if (this.#raw.isTransaction) {
      throw appError('PERSISTENCE_BUSY', { reason: 'writer_busy' });
    }
    const execute = (): T => {
      try {
        this.#raw.exec(options.immediate === false ? 'BEGIN' : 'BEGIN IMMEDIATE');
      } catch (error) {
        throw mapSqliteError(error, this.databaseKind);
      }
      let result: T;
      try {
        result = work();
        this.#raw.exec('COMMIT');
      } catch (error) {
        try {
          if (this.#raw.isTransaction) this.#raw.exec('ROLLBACK');
        } catch {
          // Preserve the original failure; ROLLBACK failures are diagnosable
          // through a later integrity_check on reopen.
        }
        throw mapSqliteError(error, this.databaseKind);
      }
      return result;
    };
    return this.#queue === null ? execute() : this.#queue.run(execute);
  }

  /**
   * Migration-only lock holder: SQLite's write lock is acquired before the
   * pre-migration backup and kept while the backup completes. Application
   * operations must never use this to await host or file work.
   */
  async transactionAsync<T>(
    work: () => Promise<T>,
    options: SqliteTransactionOptions = {},
  ): Promise<T> {
    this.assertOpen();
    if (this.readOnly) {
      throw appError('INVALID_REQUEST', { field: 'connection', reason: 'unsupported' });
    }
    if (this.#raw.isTransaction) {
      throw appError('PERSISTENCE_BUSY', { reason: 'writer_busy' });
    }
    const execute = async (): Promise<T> => {
      try {
        this.#raw.exec(options.immediate === false ? 'BEGIN' : 'BEGIN IMMEDIATE');
      } catch (error) {
        throw mapSqliteError(error, this.databaseKind);
      }
      let result: T;
      try {
        result = await work();
        this.#raw.exec('COMMIT');
      } catch (error) {
        try {
          if (this.#raw.isTransaction) this.#raw.exec('ROLLBACK');
        } catch {
          // Preserve the original failure for the caller's recovery report.
        }
        throw mapSqliteError(error, this.databaseKind);
      }
      return result;
    };
    return this.#queue === null ? execute() : this.#queue.runAsync(execute);
  }

  close(): void {
    if (!this.#open) return;
    this.#open = false;
    try {
      this.#raw.close();
    } catch (error) {
      throw mapSqliteError(error, this.databaseKind);
    }
  }
}

export function openSqliteConnection(options: SqliteConnectionOptions): SqliteConnection {
  if (typeof options.path !== 'string' || options.path.trim().length === 0 || options.path === ':memory:') {
    throw appError('INVALID_REQUEST', { field: 'path', reason: 'unsupported' });
  }
  const readOnly = options.readOnly ?? false;
  const busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0) {
    throw appError('INVALID_REQUEST', { field: 'busyTimeoutMs', reason: 'schema_invalid' });
  }
  let raw: DatabaseSync;
  try {
    raw = new DatabaseSync(options.path, { readOnly });
  } catch (error) {
    if (isBusyError(error)) throw mapSqliteError(error, options.databaseKind);
    const percent = asShapePercent(error);
    if (percent === 14) {
      throw appError('DATABASE_MISSING', { databaseKind: options.databaseKind }, error);
    }
    throw mapSqliteError(error, options.databaseKind);
  }
  const connection = new SqliteConnection(raw, { ...options, readOnly, busyTimeoutMs });
  try {
    connection.exec('PRAGMA foreign_keys = ON');
    const foreignKeys = asNumber(readPragmaValue(connection, 'foreign_keys'));
    if (foreignKeys !== 1) {
      throw appError('INVALID_REQUEST', { field: 'foreign_keys', reason: 'unsupported' });
    }
    connection.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    const effectiveTimeout = asNumber(readPragmaValue(connection, 'busy_timeout'));
    if (effectiveTimeout !== busyTimeoutMs) {
      throw appError('INVALID_REQUEST', { field: 'busy_timeout', reason: 'unsupported' });
    }
    if (!readOnly && options.enableWal !== false) {
      const modeRow = connection.get('PRAGMA journal_mode = WAL');
      const mode = String(Object.values(modeRow ?? {})[0] ?? '').toLowerCase();
      if (mode !== 'wal') {
        throw appError('INVALID_REQUEST', { field: 'journal_mode', reason: 'unsupported' });
      }
    }
  } catch (error) {
    try {
      raw.close();
    } catch {
      // Ignore close failures while reporting the setup failure.
    }
    throw error;
  }
  return connection;
}

function asShapePercent(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const shape = error as { errcode?: unknown };
  return typeof shape.errcode === 'number' ? shape.errcode & 0xff : null;
}

export function readPragmaNumber(connection: SqliteConnection, pragma: string): number {
  return asNumber(readPragmaValue(connection, pragma));
}

export function readPragmaText(connection: SqliteConnection, pragma: string): string {
  return String(readPragmaValue(connection, pragma) ?? '');
}

export function sqliteVersion(connection: SqliteConnection): string {
  const row = connection.get<{ version: string }>('SELECT sqlite_version() AS version');
  return row?.version ?? 'unknown';
}

export type { SQLOutputValue };
