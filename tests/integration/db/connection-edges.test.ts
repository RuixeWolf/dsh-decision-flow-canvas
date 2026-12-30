import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appError,
  mapSqliteError,
  openSqliteConnection,
  type AppError,
} from '../../../src/index.js';
import { createTempDir, removeTempDir } from '../../helpers/db-fixtures.js';

let tempDir = '';

beforeEach(() => {
  tempDir = createTempDir();
});

afterEach(() => {
  removeTempDir(tempDir);
});

describe('connection factory and SQLite error mapping edges', () => {
  it('rejects invalid paths/timeouts, missing read-only files and read-only writes', async () => {
    expect(() =>
      openSqliteConnection({ path: ':memory:', databaseKind: 'workflow' }),
    ).toThrowError(/INVALID_REQUEST/);
    expect(() =>
      openSqliteConnection({ path: '  ', databaseKind: 'global' }),
    ).toThrowError(/INVALID_REQUEST/);
    expect(() =>
      openSqliteConnection({
        path: join(tempDir, 'db.sqlite'),
        databaseKind: 'workflow',
        busyTimeoutMs: -1,
      }),
    ).toThrowError(/INVALID_REQUEST/);
    let missing: AppError | null = null;
    try {
      openSqliteConnection({
        path: join(tempDir, 'missing.sqlite'),
        databaseKind: 'workflow',
        readOnly: true,
      });
    } catch (error) {
      missing = error as AppError;
    }
    expect(missing?.code).toBe('DATABASE_MISSING');

    const path = join(tempDir, 'read-only.sqlite');
    const writable = openSqliteConnection({
      path,
      databaseKind: 'workflow',
      busyTimeoutMs: 100,
    });
    writable.exec('CREATE TABLE t (a INTEGER)');
    writable.close();
    const readOnly = openSqliteConnection({
      path,
      databaseKind: 'workflow',
      readOnly: true,
      busyTimeoutMs: 100,
    });
    expect(() => readOnly.transaction(() => 1)).toThrowError(/INVALID_REQUEST/);
    await expect(readOnly.transactionAsync(async () => 1)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    readOnly.close();
    readOnly.close();
    expect(() => readOnly.assertOpen()).toThrowError(/DATABASE_CORRUPT/);

    const writable2 = openSqliteConnection({
      path: join(tempDir, 'nested.sqlite'),
      databaseKind: 'global',
      busyTimeoutMs: 100,
    });
    expect(() =>
      writable2.transaction(() => writable2.transaction(() => 1)),
    ).toThrowError(/PERSISTENCE_BUSY/);
    writable2.close();
  });

  it('maps SQLite busy, corruption, constraint and trigger markers to stable errors', () => {
    expect(mapSqliteError({ errcode: 5 }, 'workflow')).toMatchObject({
      code: 'PERSISTENCE_BUSY',
      params: { reason: 'sqlite_busy' },
    });
    expect(mapSqliteError({ errcode: 6 }, 'global')).toMatchObject({
      code: 'PERSISTENCE_BUSY',
      params: { reason: 'sqlite_locked' },
    });
    expect(mapSqliteError({ errcode: 11 }, 'workflow')).toMatchObject({
      code: 'DATABASE_CORRUPT',
      params: { reason: 'unreadable' },
    });
    expect(mapSqliteError({ errcode: 26 }, 'workflow')).toMatchObject({
      code: 'DATABASE_CORRUPT',
      params: { reason: 'unreadable' },
    });
    expect(mapSqliteError(new Error('FOREIGN KEY constraint failed'), 'workflow')).toMatchObject({
      code: 'LINEAGE_INVALID',
      params: { reason: 'dangling_reference' },
    });
    expect(mapSqliteError(new Error('UNIQUE constraint failed: t.a'), 'workflow')).toMatchObject({
      code: 'INVALID_REQUEST',
      params: { field: 'unique_constraint' },
    });
    expect(mapSqliteError(new Error('CHECK constraint failed: x'), 'workflow')).toMatchObject({
      code: 'INVALID_REQUEST',
      params: { field: 'database_constraint' },
    });
    expect(mapSqliteError(new Error('RELATION_IMMUTABLE:parentNodeId'), 'workflow')).toMatchObject({
      code: 'RELATION_IMMUTABLE',
      params: { field: 'parentNodeId' },
    });
    expect(mapSqliteError(new Error('LINEAGE_INVALID:cycle'), 'workflow')).toMatchObject({
      code: 'LINEAGE_INVALID',
      params: { reason: 'cycle' },
    });
    expect(
      mapSqliteError(new Error('CANDIDATE_GROUP_INVALID:preferred_not_member'), 'workflow'),
    ).toMatchObject({
      code: 'CANDIDATE_GROUP_INVALID',
      params: { reason: 'preferred_not_member' },
    });
    expect(
      mapSqliteError(new Error('APPEND_ONLY_VIOLATION:audit_events'), 'workflow'),
    ).toMatchObject({
      code: 'INVALID_REQUEST',
      params: { field: 'audit_events', reason: 'append_only' },
    });
    expect(
      mapSqliteError(new Error('APPEND_ONLY_VIOLATION:snapshots'), 'workflow'),
    ).toMatchObject({
      code: 'INVALID_REQUEST',
      params: { field: 'snapshots', reason: 'append_only' },
    });
    expect(mapSqliteError(new Error('INVALID_REQUEST:revision'), 'workflow')).toMatchObject({
      code: 'INVALID_REQUEST',
      params: { field: 'revision', reason: 'schema_invalid' },
    });
    expect(mapSqliteError(new Error('unknown failure'), 'global')).toMatchObject({
      code: 'DATABASE_CORRUPT',
      params: { databaseKind: 'global', reason: 'unreadable' },
    });
    const preserved = appError('NODE_BUSY', { reason: 'active_run' });
    expect(mapSqliteError(preserved, 'workflow')).toBe(preserved);
  });
});
