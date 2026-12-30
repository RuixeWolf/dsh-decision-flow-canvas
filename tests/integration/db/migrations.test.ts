import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appError,
  canonicalJson,
  createMigrationBackupService,
  migrationFor,
  openGlobalPersistence,
  openSqliteConnection,
  openWorkflowPersistence,
  runIntegrityChecks,
  sha256Digest,
  type AppError,
  type BackupExistingInput,
  type BackupRecord,
  type MigrationBackupService,
  type SqliteConnection,
} from '../../../src/index.js';
import {
  createTempDir,
  removeTempDir,
  testPaths,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { FIXED_TIMESTAMP, testUuid, unwrap } from '../../helpers/fixtures.js';

const PROJECT_ROOT = process.cwd();
const FIXTURE_PATH = join(PROJECT_ROOT, 'tests/fixtures/db/workflow-v1.sqlite');
const PROVENANCE_PATH = join(PROJECT_ROOT, 'tests/fixtures/db/workflow-v1.provenance.json');
const FIXTURE_ID = {
  workflow: '00000000-0000-4000-8000-000000000101',
  stage: '00000000-0000-4000-8000-000000000102',
  group: '00000000-0000-4000-8000-000000000103',
  rootNode: '00000000-0000-4000-8000-000000000104',
  copyNode: '00000000-0000-4000-8000-000000000105',
  snapshot: '00000000-0000-4000-8000-000000000106',
  operation: '00000000-0000-4000-8000-000000000107',
  audit: '00000000-0000-4000-8000-000000000108',
} as const;

interface Provenance {
  readonly fixture: string;
  readonly generatedBy: string;
  readonly migration: { readonly version: number; readonly name: string; readonly checksum: string };
  readonly applicationId: number;
  readonly userVersion: number;
  readonly fileSha256: string;
  readonly rowCounts: Readonly<Record<string, number>>;
  readonly dataDigest: string;
  readonly seeded: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
}

let tempDir = '';

beforeEach(() => {
  tempDir = createTempDir();
});

afterEach(() => {
  removeTempDir(tempDir);
});

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function expectErrorCode(result: { readonly ok: boolean; readonly error?: AppError }, code: string): AppError {
  expect(result.ok).toBe(false);
  if (result.ok || result.error === undefined) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
  return result.error;
}

function wrapConnection(
  connection: SqliteConnection,
  hooks: {
    readonly exec?: (sql: string, target: SqliteConnection) => void;
    readonly all?: (sql: string, target: SqliteConnection) => readonly unknown[];
    readonly transactionAsync?: <T>(
      work: () => Promise<T>,
      target: SqliteConnection,
      options?: { readonly immediate?: boolean },
    ) => Promise<T>;
  },
): SqliteConnection {
  return new Proxy(connection, {
    get(target, property) {
      if (property === 'exec' && hooks.exec !== undefined) {
        const hook = hooks.exec;
        return (sql: string) => hook(sql, target);
      }
      if (property === 'all' && hooks.all !== undefined) {
        const hook = hooks.all;
        return (sql: string) => hook(sql, target);
      }
      if (property === 'transactionAsync' && hooks.transactionAsync !== undefined) {
        const hook = hooks.transactionAsync;
        return (work: () => Promise<unknown>, options?: { readonly immediate?: boolean }) =>
          hook(work, target, options);
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function openConnectionWith(
  wrap: (connection: SqliteConnection) => SqliteConnection,
): (options: Parameters<typeof openSqliteConnection>[0]) => SqliteConnection {
  return (options) => {
    const connection = openSqliteConnection(options);
    return options.readOnly === true ? connection : wrap(connection);
  };
}

function backupFiles(directory: string): readonly string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).sort();
}

function assertUpgradeFailureState(
  dbPath: string,
  expectedVersion: 1 | 2,
  backupDir: string,
): { readonly verifiedBackups: number; readonly failureBackups: number } {
  const connection = openSqliteConnection({
    path: dbPath,
    databaseKind: 'workflow',
    busyTimeoutMs: 100,
  });
  try {
    expect(Number(Object.values(connection.get('PRAGMA user_version') ?? {})[0])).toBe(expectedVersion);
    const ledger = connection.all<{ version: number }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    expect(ledger.map((row) => row.version)).toEqual(
      expectedVersion === 1 ? [1] : [1, 2],
    );
    const triggers = connection.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger'",
    );
    expect(triggers.length === 0).toBe(expectedVersion === 1);
    expect(
      Number(
        Object.values(
          connection.get('SELECT COUNT(*) AS count FROM nodes') ?? { count: 0 },
        )[0],
      ),
    ).toBe(2);
  } finally {
    connection.close();
  }
  const files = backupFiles(backupDir);
  const sqliteFiles = files.filter((name) => name.endsWith('.sqlite'));
  const metadata = files
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(backupDir, name), 'utf8')) as { verified?: boolean });
  expect(sqliteFiles.length).toBe(metadata.length);
  return {
    verifiedBackups: metadata.filter((item) => item.verified === true).length,
    failureBackups: metadata.filter((item) => item.verified === false).length,
  };
}

describe('database migrations and backups', () => {
  it('initializes new global/workflow databases and treats current-version opens as no-ops', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const global1 = unwrap(await openGlobalPersistence({ clock, pathsService, busyTimeoutMs: 100 }));
    expect(global1.version).toBe(1);
    expect(global1.migrated).toBe(true);
    expect(global1.backup).toBeNull();
    global1.connection.close();
    const globalHash = sha256File(global1.paths.databasePath);

    const global2 = unwrap(await openGlobalPersistence({ clock, pathsService, busyTimeoutMs: 100 }));
    expect(global2.migrated).toBe(false);
    expect(global2.backup).toBeNull();
    expect(sha256File(global2.paths.databasePath)).toBe(globalHash);
    expect(backupFiles(global2.paths.backupsDir)).toEqual([]);
    global2.connection.close();

    const root = join(tempDir, 'workflow');
    const workflow1 = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: root,
        mode: 'create',
        busyTimeoutMs: 100,
      }),
    );
    expect(workflow1.version).toBe(2);
    expect(workflow1.migrated).toBe(true);
    expect(workflow1.backup).toBeNull();
    workflow1.connection.close();
    const workflowHash = sha256File(workflow1.paths.databasePath);

    const workflow2 = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: root,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    );
    expect(workflow2.migrated).toBe(false);
    expect(workflow2.backup).toBeNull();
    expect(sha256File(workflow2.paths.databasePath)).toBe(workflowHash);
    expect(backupFiles(workflow2.paths.backupsDir)).toEqual([]);
    workflow2.connection.close();
  });

  it('freezes a real v1 fixture and upgrades only the opened workflow with a verified backup', async () => {
    const provenance = JSON.parse(readFileSync(PROVENANCE_PATH, 'utf8')) as Provenance;
    expect(provenance.fixture).toBe('workflow-v1.sqlite');
    expect(provenance.generatedBy).toBe('scripts/generate-workflow-v1-fixture.mjs');
    expect(provenance.userVersion).toBe(1);
    expect(provenance.applicationId).toBe(0x44464357);
    expect(provenance.rowCounts.nodes).toBe(2);
    expect(provenance.rowCounts.snapshots).toBe(1);
    expect(provenance.rowCounts.operations).toBe(1);
    expect(provenance.rowCounts.audit_events).toBe(1);
    expect(sha256File(FIXTURE_PATH)).toBe(provenance.fileSha256);
    expect(sha256Digest.sha256Hex(canonicalJson(provenance.seeded as never))).toBe(
      provenance.dataDigest,
    );
    const fixtureReader = new DatabaseSync(FIXTURE_PATH, { readOnly: true });
    try {
      for (const [table, rows] of Object.entries(provenance.seeded)) {
        const actualRows = fixtureReader
          .prepare(`SELECT * FROM ${table}`)
          .all()
          .map((row) => Object.fromEntries(Object.entries(row)));
        expect(actualRows, table).toEqual(rows);
      }
    } finally {
      fixtureReader.close();
    }
    const core = migrationFor('workflow', 1);
    expect(core?.checksum).toBe(provenance.migration.checksum);

    const rootA = join(tempDir, 'workflow-a');
    const rootB = join(tempDir, 'workflow-b');
    mkdirSync(rootA, { recursive: true });
    mkdirSync(rootB, { recursive: true });
    const dbA = join(rootA, 'workflow.sqlite');
    const dbB = join(rootB, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, dbA);
    copyFileSync(FIXTURE_PATH, dbB);
    const hashB = sha256File(dbB);

    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const opened = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: rootA,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    );
    try {
      expect(opened.version).toBe(2);
      expect(opened.migrated).toBe(true);
      expect(opened.backup).not.toBeNull();
      const backup = opened.backup as BackupRecord;
      expect(backup.verified).toBe(true);
      expect(backup.fromVersion).toBe(1);
      expect(backup.toVersion).toBe(2);
      expect(backup.sourceDbFileName).toBe('workflow.sqlite');
      expect(existsSync(backup.backupPath)).toBe(true);
      expect(existsSync(backup.metadataPath)).toBe(true);
      expect(sha256File(backup.backupPath)).toBe(backup.sha256);
      const metadata = JSON.parse(readFileSync(backup.metadataPath, 'utf8')) as {
        verified: boolean;
        sha256: string;
        fromVersion: number;
        toVersion: number;
        integrityCheck: string;
        ledger: readonly { version: number; checksum: string }[];
      };
      expect(metadata).toMatchObject({
        verified: true,
        sha256: backup.sha256,
        fromVersion: 1,
        toVersion: 2,
        integrityCheck: 'ok',
      });
      expect(metadata.ledger).toHaveLength(1);
      expect(metadata.ledger[0]?.checksum).toBe(provenance.migration.checksum);

      const backupConnection = openSqliteConnection({
        path: backup.backupPath,
        databaseKind: 'workflow',
        readOnly: true,
      });
      try {
        expect(Number(Object.values(backupConnection.get('PRAGMA user_version') ?? {})[0])).toBe(1);
        expect(runIntegrityChecks(backupConnection).ok).toBe(true);
        expect(
          Number(Object.values(backupConnection.get('SELECT COUNT(*) AS count FROM nodes') ?? {})[0]),
        ).toBe(2);
        expect(
          Number(Object.values(backupConnection.get('SELECT COUNT(*) AS count FROM snapshots') ?? {})[0]),
        ).toBe(1);
      } finally {
        backupConnection.close();
      }

      const workflows = unwrap(opened.workflow.listWorkflows());
      expect(workflows.map((item) => item.id)).toEqual([FIXTURE_ID.workflow]);
      expect(workflows[0]?.revision).toBe(3);
      const nodes = unwrap(opened.workflow.listNodes(FIXTURE_ID.workflow as never));
      expect(nodes.map((node) => node.id)).toEqual([FIXTURE_ID.rootNode, FIXTURE_ID.copyNode]);
      expect(nodes[0]?.nativeSessionId).toBe('fixture-session-root');
      expect(nodes[1]?.sourceNodeId).toBe(FIXTURE_ID.rootNode);
      const stages = unwrap(opened.workflow.listStages(FIXTURE_ID.workflow as never));
      expect(stages).toHaveLength(1);
      expect(stages[0]?.name).toBe('Discovery');
      const groups = unwrap(opened.workflow.listCandidateGroups(FIXTURE_ID.workflow as never));
      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({
        id: FIXTURE_ID.group,
        preferredNodeId: FIXTURE_ID.rootNode,
        stageId: FIXTURE_ID.stage,
        revision: 0,
      });
      const snapshots = unwrap(opened.workflow.listSnapshotsByNode(FIXTURE_ID.rootNode as never));
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.payload).toEqual({ summary: 'synthetic checkpoint', step: 1 });
      const operation = unwrap(opened.operations.get(FIXTURE_ID.operation as never));
      expect(operation?.state).toBe('succeeded');
      expect(operation?.payload).toEqual({ fixture: true });
      expect(operation?.callMarker).toBe(`dfc:fixture_operation:${FIXTURE_ID.operation}`);
      const audits = unwrap(opened.workflow.listAuditEvents(FIXTURE_ID.workflow as never));
      expect(audits.map((item) => item.action)).toEqual(['fixture_seeded']);
      expect(sha256File(dbB)).toBe(hashB);
      expect(sha256File(FIXTURE_PATH)).toBe(provenance.fileSha256);
    } finally {
      opened.connection.close();
    }
    expect(backupFiles(join(rootB, 'backups'))).toEqual([]);
    expect(assertUpgradeFailureState(dbB, 1, join(rootB, 'backups')).verifiedBackups).toBe(0);
    expect(assertUpgradeFailureState(dbA, 2, join(rootA, 'backups')).verifiedBackups).toBe(1);
  });

  it('refuses future, checksum-mismatched, ledger-mismatched and wrong-kind databases without modification', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const cases: {
      readonly name: string;
      readonly mutate: (dbPath: string) => void;
      readonly code: string;
      readonly params?: Record<string, unknown>;
    }[] = [
      {
        name: 'future',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.exec('PRAGMA user_version = 99');
          db.close();
        },
        code: 'SCHEMA_VERSION_UNSUPPORTED',
        params: { databaseKind: 'workflow', found: 99, supported: 2 },
      },
      {
        name: 'checksum',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.prepare('UPDATE schema_migrations SET checksum = ? WHERE version = 1').run('0'.repeat(64));
          db.close();
        },
        code: 'MIGRATION_CHECKSUM_MISMATCH',
        params: { databaseKind: 'workflow', version: 1 },
      },
      {
        name: 'ledger',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.exec('PRAGMA user_version = 2');
          db.close();
        },
        code: 'DATABASE_CORRUPT',
        params: { databaseKind: 'workflow', reason: 'ledger_inconsistent' },
      },
      {
        name: 'wrong-kind',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.exec(`PRAGMA application_id = ${0x44464347}`);
          db.close();
        },
        code: 'DATABASE_CORRUPT',
        params: { databaseKind: 'workflow', reason: 'wrong_database_kind' },
      },
      {
        name: 'unknown-app-id',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.exec('PRAGMA application_id = 12345');
          db.close();
        },
        code: 'DATABASE_CORRUPT',
        params: { databaseKind: 'workflow', reason: 'application_id_mismatch' },
      },
      {
        name: 'missing-ledger',
        mutate: (dbPath) => {
          const db = new DatabaseSync(dbPath);
          db.exec('DROP TABLE schema_migrations');
          db.close();
        },
        code: 'DATABASE_CORRUPT',
        params: { databaseKind: 'workflow', reason: 'missing_schema_migrations' },
      },
    ];

    for (const testCase of cases) {
      const root = join(tempDir, testCase.name);
      mkdirSync(root, { recursive: true });
      const dbPath = join(root, 'workflow.sqlite');
      copyFileSync(FIXTURE_PATH, dbPath);
      testCase.mutate(dbPath);
      const hashBefore = sha256File(dbPath);
      const result = await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: root,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      });
      const error = expectErrorCode(result, testCase.code);
      if (testCase.params !== undefined) expect(error.params).toEqual(testCase.params);
      expect(sha256File(dbPath), testCase.name).toBe(hashBefore);
      expect(backupFiles(join(root, 'backups')), testCase.name).toEqual([]);
      expect(existsSync(`${dbPath}-wal`), testCase.name).toBe(false);
      expect(existsSync(`${dbPath}-shm`), testCase.name).toBe(false);
    }

    const missingRoot = join(tempDir, 'missing');
    const missing = await openWorkflowPersistence({
      clock,
      pathsService,
      rootPath: missingRoot,
      mode: 'existing_only',
      busyTimeoutMs: 100,
    });
    expectErrorCode(missing, 'DATABASE_MISSING');
    expect(existsSync(join(missingRoot, 'workflow.sqlite'))).toBe(false);
    expect(existsSync(join(missingRoot, 'backups'))).toBe(false);

    const emptyRoot = join(tempDir, 'empty');
    mkdirSync(emptyRoot, { recursive: true });
    const emptyPath = join(emptyRoot, 'workflow.sqlite');
    writeFileSync(emptyPath, '');
    const empty = await openWorkflowPersistence({
      clock,
      pathsService,
      rootPath: emptyRoot,
      mode: 'existing_only',
      busyTimeoutMs: 100,
    });
    expectErrorCode(empty, 'DATABASE_MISSING');
    expect(statSync(emptyPath).size).toBe(0);
    expect(backupFiles(join(emptyRoot, 'backups'))).toEqual([]);
  });

  it('isolates unreadable/corrupt databases and preserves WAL, SHM and backup files', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const root = join(tempDir, 'corrupt');
    mkdirSync(join(root, 'backups'), { recursive: true });
    const dbPath = join(root, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, dbPath);
    const bytes = readFileSync(dbPath);
    bytes[10 * 4096] = 0;
    writeFileSync(dbPath, bytes);
    writeFileSync(`${dbPath}-wal`, 'sentinel-wal');
    writeFileSync(`${dbPath}-shm`, 'sentinel-shm');
    const backupPath = join(root, 'backups', 'old-backup.sqlite');
    const metadataPath = `${backupPath}.json`;
    writeFileSync(backupPath, 'sentinel-backup');
    writeFileSync(metadataPath, '{"verified":true}');
    const hashBefore = sha256File(dbPath);
    const result = await openWorkflowPersistence({
      clock,
      pathsService,
      rootPath: root,
      mode: 'existing_only',
      busyTimeoutMs: 100,
    });
    const error = expectErrorCode(result, 'DATABASE_CORRUPT');
    expect(error.params).toMatchObject({ reason: 'integrity_check_failed' });
    expect(sha256File(dbPath)).toBe(hashBefore);
    expect(existsSync(`${dbPath}-wal`)).toBe(true);
    expect(readFileSync(`${dbPath}-wal`, 'utf8')).toBe('sentinel-wal');
    expect(existsSync(`${dbPath}-shm`)).toBe(true);
    expect(existsSync(`${dbPath}-shm`)).toBe(true);
    expect(readFileSync(backupPath, 'utf8')).toBe('sentinel-backup');
    expect(readFileSync(metadataPath, 'utf8')).toBe('{"verified":true}');
  });

  it('backs up committed WAL data from a separate read-only source connection', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const root = join(tempDir, 'wal-source');
    mkdirSync(root, { recursive: true });
    const dbPath = join(root, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, dbPath);
    const writer = new DatabaseSync(dbPath);
    try {
      writer.exec('PRAGMA journal_mode = WAL');
      writer.exec('PRAGMA wal_autocheckpoint = 0');
      writer
        .prepare(
          `INSERT INTO stages (id, workflow_id, name, order_index, goal, suggested_task, constraints_json)
           VALUES (?, ?, 'WAL committed stage', 1, NULL, NULL, '[]')`,
        )
        .run(testUuid(109), FIXTURE_ID.workflow);
      const opened = unwrap(
        await openWorkflowPersistence({
          clock,
          pathsService,
          rootPath: root,
          mode: 'existing_only',
          busyTimeoutMs: 100,
        }),
      );
      try {
        expect(opened.migrated).toBe(true);
        const backup = opened.backup as BackupRecord;
        const backupConnection = openSqliteConnection({
          path: backup.backupPath,
          databaseKind: 'workflow',
          readOnly: true,
        });
        try {
          const stages = backupConnection.all<{ name: string }>('SELECT name FROM stages ORDER BY order_index');
          expect(stages.map((stage) => stage.name)).toEqual(['Discovery', 'WAL committed stage']);
          expect(Number(Object.values(backupConnection.get('PRAGMA user_version') ?? {})[0])).toBe(1);
        } finally {
          backupConnection.close();
        }
        const upgraded = opened.connection.all<{ name: string }>('SELECT name FROM stages ORDER BY order_index');
        expect(upgraded.map((stage) => stage.name)).toEqual(['Discovery', 'WAL committed stage']);
      } finally {
        opened.connection.close();
      }
    } finally {
      if (writer.isTransaction) writer.exec('ROLLBACK');
      writer.close();
    }
  });

  it('injects failures before/during backup, DDL, validation and commit without partial schema', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));

    const failureCase = async (
      name: string,
      configure: {
        readonly backupService?: MigrationBackupService;
        readonly wrap?: (connection: SqliteConnection) => SqliteConnection;
      },
      expectedCode: string,
      expectedReason?: string,
    ) => {
      const root = join(tempDir, name);
      mkdirSync(root, { recursive: true });
      const dbPath = join(root, 'workflow.sqlite');
      copyFileSync(FIXTURE_PATH, dbPath);
      const opened = await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: root,
        mode: 'existing_only',
        busyTimeoutMs: 100,
        ...(configure.backupService === undefined ? {} : { backupService: configure.backupService }),
        ...(configure.wrap === undefined
          ? {}
          : { openConnection: openConnectionWith(configure.wrap) }),
      });
      const error = expectErrorCode(opened, expectedCode);
      if (expectedReason !== undefined) expect(error.params).toMatchObject({ reason: expectedReason });
      return { root, dbPath, error };
    };

    // Backup verification fails after writing a diagnostic backup.
    const verificationRoot = join(tempDir, 'backup-verify');
    mkdirSync(verificationRoot, { recursive: true });
    const verificationDb = join(verificationRoot, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, verificationDb);
    const lock = new DatabaseSync(verificationDb);
    try {
      lock.exec('BEGIN IMMEDIATE');
      const backupService = createMigrationBackupService();
      const tampered: BackupExistingInput = {
        databasePath: verificationDb,
        backupsDir: join(verificationRoot, 'backups'),
        databaseKind: 'workflow',
        fromVersion: 1,
        toVersion: 2,
        ledger: [],
        createdAt: FIXED_TIMESTAMP,
        busyTimeoutMs: 100,
      };
      const failed = await backupService.backupExisting(tampered);
      const verifyError = expectErrorCode(failed, 'MIGRATION_FAILED');
      expect(verifyError.params).toEqual({ databaseKind: 'workflow', reason: 'backup_verify' });
      const files = backupFiles(join(verificationRoot, 'backups'));
      expect(files.some((file) => file.endsWith('.sqlite'))).toBe(true);
      const meta = files.find((file) => file.endsWith('.json'));
      expect(meta).toBeDefined();
      if (meta !== undefined) {
        const parsed = JSON.parse(
          readFileSync(join(verificationRoot, 'backups', meta), 'utf8'),
        ) as { verified: boolean; failureReason: string };
        expect(parsed.verified).toBe(false);
        expect(parsed.failureReason).toBe('backup_verify');
      }
    } finally {
      if (lock.isTransaction) lock.exec('ROLLBACK');
      lock.close();
    }

    // Backup service fails before a backup is produced; migration does not run.
    const backupBefore = await failureCase(
      'backup-before',
      {
        backupService: {
          async backupExisting() {
            return {
              ok: false,
              error: appError('MIGRATION_FAILED', { databaseKind: 'workflow', reason: 'backup' }),
            };
          },
        },
      },
      'MIGRATION_FAILED',
      'backup',
    );
    expect(assertUpgradeFailureState(backupBefore.dbPath, 1, join(backupBefore.root, 'backups'))).toEqual({
      verifiedBackups: 0,
      failureBackups: 0,
    });

    const verifyMigration = await failureCase(
      'backup-verify-migration',
      {
        backupService: {
          async backupExisting() {
            return {
              ok: false,
              error: appError('MIGRATION_FAILED', {
                databaseKind: 'workflow',
                reason: 'backup_verify',
              }),
            };
          },
        },
      },
      'MIGRATION_FAILED',
      'backup_verify',
    );
    expect(
      assertUpgradeFailureState(
        verifyMigration.dbPath,
        1,
        join(verifyMigration.root, 'backups'),
      ),
    ).toEqual({ verifiedBackups: 0, failureBackups: 0 });

    // Failure during the online backup call: partial backup and failure
    // diagnostics remain, the original DB stays at v1, and no DDL runs.
    const midBackup = await failureCase(
      'backup-during',
      {
        backupService: createMigrationBackupService({
          onlineBackup: {
            async backup(_source, targetPath) {
              writeFileSync(targetPath, 'partial-backup');
              throw new Error('injected mid-backup failure');
            },
          },
        }),
      },
      'MIGRATION_FAILED',
      'backup',
    );
    expect(
      assertUpgradeFailureState(midBackup.dbPath, 1, join(midBackup.root, 'backups')),
    ).toEqual({ verifiedBackups: 0, failureBackups: 1 });
    const midBackupFiles = backupFiles(join(midBackup.root, 'backups'));
    const midBackupSqlite = midBackupFiles.find((name) => name.endsWith('.sqlite'));
    const midBackupMetadata = midBackupFiles.find((name) => name.endsWith('.json'));
    expect(midBackupSqlite).toBeDefined();
    expect(midBackupMetadata).toBeDefined();
    if (midBackupSqlite !== undefined && midBackupMetadata !== undefined) {
      expect(readFileSync(join(midBackup.root, 'backups', midBackupSqlite), 'utf8')).toBe(
        'partial-backup',
      );
      expect(
        JSON.parse(readFileSync(join(midBackup.root, 'backups', midBackupMetadata), 'utf8')),
      ).toMatchObject({ verified: false, failureReason: 'backup' });
    }

    // DDL failure mid-migration rolls back migration 002 and retains the verified backup.
    const ddlFailure = await failureCase(
      'ddl-failure',
      {
        wrap: (connection) =>
          wrapConnection(connection, {
            exec(sql, target) {
              if (sql.includes('CREATE TRIGGER nodes_group_immutable')) {
                const cutoff = sql.indexOf('CREATE TRIGGER nodes_group_immutable');
                target.exec(sql.slice(0, cutoff));
                throw new Error('injected partial DDL failure');
              }
              target.exec(sql);
            },
          }),
      },
      'MIGRATION_FAILED',
      'apply',
    );
    const ddlState = assertUpgradeFailureState(
      ddlFailure.dbPath,
      1,
      join(ddlFailure.root, 'backups'),
    );
    expect(ddlState).toEqual({ verifiedBackups: 1, failureBackups: 0 });

    // Post-migration validation failure rolls back.
    const validationFailure = await failureCase(
      'validation-failure',
      {
        wrap: (connection) =>
          wrapConnection(connection, {
            all(sql, target) {
              if (sql === 'PRAGMA integrity_check') throw new Error('injected validation failure');
              return target.all(sql);
            },
          }),
      },
      'MIGRATION_FAILED',
      'validate',
    );
    expect(
      assertUpgradeFailureState(
        validationFailure.dbPath,
        1,
        join(validationFailure.root, 'backups'),
      ),
    ).toEqual({ verifiedBackups: 1, failureBackups: 0 });

    // Failure immediately before COMMIT rolls back and retains backup.
    const commitBefore = await failureCase(
      'commit-before',
      {
        wrap: (connection) =>
          wrapConnection(connection, {
            transactionAsync: async (work, target, options) =>
              target.transactionAsync(async () => {
                await work();
                throw new Error('injected before commit');
              }, options),
          }),
      },
      'MIGRATION_FAILED',
      'commit',
    );
    expect(
      assertUpgradeFailureState(commitBefore.dbPath, 1, join(commitBefore.root, 'backups')),
    ).toEqual({ verifiedBackups: 1, failureBackups: 0 });

    // Failure after COMMIT reports unknown_outcome while leaving a fully consistent v2.
    const commitAfter = await failureCase(
      'commit-after',
      {
        wrap: (connection) =>
          wrapConnection(connection, {
            transactionAsync: async (work, target, options) => {
              await target.transactionAsync(work, options);
              throw new Error('injected after commit');
            },
          }),
      },
      'MIGRATION_FAILED',
      'unknown_outcome',
    );
    expect(
      assertUpgradeFailureState(commitAfter.dbPath, 2, join(commitAfter.root, 'backups')),
    ).toEqual({ verifiedBackups: 1, failureBackups: 0 });
  }, 45_000);

  it('reports explicit lock timeouts and uses one migration winner for concurrent opens', async () => {
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    // Convert fixture copy to WAL first so lock contention occurs on BEGIN IMMEDIATE.
    const timeoutRoot = join(tempDir, 'lock-timeout');
    mkdirSync(timeoutRoot, { recursive: true });
    const timeoutDb = join(timeoutRoot, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, timeoutDb);
    const prepareWal = new DatabaseSync(timeoutDb);
    prepareWal.exec('PRAGMA journal_mode = WAL');
    prepareWal.close();
    const hashBefore = sha256File(timeoutDb);
    const external = new DatabaseSync(timeoutDb);
    try {
      external.exec('BEGIN IMMEDIATE');
      const locked = await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: timeoutRoot,
        mode: 'existing_only',
        busyTimeoutMs: 25,
      });
      const error = expectErrorCode(locked, 'MIGRATION_LOCK_TIMEOUT');
      expect(error.params).toEqual({ databaseKind: 'workflow' });
    } finally {
      if (external.isTransaction) external.exec('ROLLBACK');
      external.close();
    }
    expect(sha256File(timeoutDb)).toBe(hashBefore);
    expect(backupFiles(join(timeoutRoot, 'backups'))).toEqual([]);
    expect(assertUpgradeFailureState(timeoutDb, 1, join(timeoutRoot, 'backups')).verifiedBackups).toBe(0);

    // Concurrent opens in one process: one migrates, the other gets a retryable error.
    const raceRoot = join(tempDir, 'race');
    mkdirSync(raceRoot, { recursive: true });
    const raceDb = join(raceRoot, 'workflow.sqlite');
    copyFileSync(FIXTURE_PATH, raceDb);
    const [first, second] = await Promise.all([
      openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: raceRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
      openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: raceRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    ]);
    const successes = [first, second].filter((item) => item.ok);
    const failures = [first, second].filter((item) => !item.ok);
    expect(successes).toHaveLength(1);
    if (failures[0] !== undefined && !failures[0].ok) {
      expect(['MIGRATION_LOCK_TIMEOUT', 'PERSISTENCE_BUSY']).toContain(failures[0].error.code);
    }
    if (successes[0]?.ok === true) successes[0].value.connection.close();
    expect(backupFiles(join(raceRoot, 'backups')).filter((name) => name.endsWith('.sqlite'))).toHaveLength(1);
    const retry = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: raceRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    );
    expect(retry.migrated).toBe(false);
    expect(retry.backup).toBeNull();
    retry.connection.close();
    expect(assertUpgradeFailureState(raceDb, 2, join(raceRoot, 'backups')).verifiedBackups).toBe(1);
  });
});
