import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';

import {
  DatabasePathService,
  openSqliteConnection,
  openWorkflowPersistence,
  runIntegrityChecks,
} from '../dist/index.js';

const projectRoot = resolve(import.meta.dirname, '..');
const fixturePath = join(projectRoot, 'tests', 'fixtures', 'db', 'workflow-v1.sqlite');
const clock = { now: () => '2026-12-29T03:19:28.910Z' };

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareFixture(root, name) {
  const workflowRoot = join(root, name);
  mkdirSync(workflowRoot, { recursive: true });
  const dbPath = join(workflowRoot, 'workflow.sqlite');
  copyFileSync(fixturePath, dbPath);
  return { workflowRoot, dbPath };
}

const workDir = mkdtempSync(join(tmpdir(), 'dfc-persistence-rehearsal-'));
const pathsService = new DatabasePathService({
  dshHome: join(workDir, 'dsh-home'),
  env: {},
});
const summary = {
  tempRoot: workDir,
  fixtureSha256: sha256File(fixturePath),
  steps: {},
};

try {
  // 1. Upgrade a copied v1 fixture and verify the pre-migration backup.
  const upgrade = prepareFixture(workDir, 'upgrade');
  const opened = await openWorkflowPersistence({
    clock,
    pathsService,
    rootPath: upgrade.workflowRoot,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  });
  if (!opened.ok) throw new Error(`upgrade failed: ${opened.error.code}`);
  const backup = opened.value.backup;
  if (backup === null) throw new Error('upgrade did not retain a backup');
  const restoreRoot = join(workDir, 'restored');
  mkdirSync(restoreRoot, { recursive: true });
  const restoredCopy = join(restoreRoot, 'workflow.sqlite');
  copyFileSync(backup.backupPath, restoredCopy);
  const backupConnection = openSqliteConnection({
    path: restoredCopy,
    databaseKind: 'workflow',
    readOnly: true,
  });
  let backupIntegrity;
  let backupVersion;
  let backupNodes;
  try {
    backupIntegrity = runIntegrityChecks(backupConnection).ok;
    backupVersion = Number(
      Object.values(backupConnection.get('PRAGMA user_version') ?? {})[0],
    );
    backupNodes = Number(
      Object.values(backupConnection.get('SELECT COUNT(*) AS count FROM nodes') ?? {})[0],
    );
  } finally {
    backupConnection.close();
  }
  opened.value.connection.close();
  summary.steps.upgrade = {
    migrated: opened.value.migrated,
    previousVersion: opened.value.previousVersion,
    version: opened.value.version,
    backupFile: backup.backupPath,
    backupMetadata: backup.metadataPath,
    backupVerified: backup.verified,
    backupSha256: backup.sha256,
    backupIntegrity,
    backupVersion,
    backupNodes,
    retainedBackupFiles: readdirSync(join(upgrade.workflowRoot, 'backups')).sort(),
  };
  if (!backupIntegrity || backupVersion !== 1 || backupNodes !== 2) {
    throw new Error('backup verification rehearsal failed');
  }

  // 2. Restore rehearsal: copy backup to a new file and verify it read-only.
  const restoredConnection = openSqliteConnection({
    path: restoredCopy,
    databaseKind: 'workflow',
    readOnly: true,
  });
  try {
    summary.steps.restore = {
      restoredTo: restoredCopy,
      integrityOk: runIntegrityChecks(restoredConnection).ok,
      userVersion: Number(Object.values(restoredConnection.get('PRAGMA user_version') ?? {})[0]),
      nodes: Number(
        Object.values(restoredConnection.get('SELECT COUNT(*) AS count FROM nodes') ?? {})[0],
      ),
    };
  } finally {
    restoredConnection.close();
  }

  // 3. Current-version reopen is a no-op and creates no additional backup.
  const reopened = await openWorkflowPersistence({
    clock,
    pathsService,
    rootPath: upgrade.workflowRoot,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  });
  if (!reopened.ok) throw new Error(`reopen failed: ${reopened.error.code}`);
  summary.steps.currentNoop = {
    migrated: reopened.value.migrated,
    backup: reopened.value.backup,
    version: reopened.value.version,
    backupCount: readdirSync(join(upgrade.workflowRoot, 'backups')).filter((name) =>
      name.endsWith('.sqlite'),
    ).length,
  };
  reopened.value.connection.close();

  // 4. Failure rehearsal: corrupt database + WAL/SHM/backup sentinels stay in place.
  const corrupt = prepareFixture(workDir, 'corrupt');
  const bytes = readFileSync(corrupt.dbPath);
  bytes[10 * 4096] = 0;
  writeFileSync(corrupt.dbPath, bytes);
  writeFileSync(`${corrupt.dbPath}-wal`, 'sentinel-wal');
  writeFileSync(`${corrupt.dbPath}-shm`, 'sentinel-shm');
  mkdirSync(join(corrupt.workflowRoot, 'backups'), { recursive: true });
  const sentinelBackup = join(corrupt.workflowRoot, 'backups', 'old-backup.sqlite');
  writeFileSync(sentinelBackup, 'sentinel-backup');
  const corruptHashBefore = sha256File(corrupt.dbPath);
  const corruptOpen = await openWorkflowPersistence({
    clock,
    pathsService,
    rootPath: corrupt.workflowRoot,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  });
  summary.steps.corruptFailure = {
    ok: corruptOpen.ok,
    code: corruptOpen.ok ? null : corruptOpen.error.code,
    params: corruptOpen.ok ? null : corruptOpen.error.params,
    databaseBytesUnchanged: sha256File(corrupt.dbPath) === corruptHashBefore,
    databaseFileExists: existsSync(corrupt.dbPath),
    walExists: existsSync(`${corrupt.dbPath}-wal`),
    shmExists: existsSync(`${corrupt.dbPath}-shm`),
    sentinelBackupPreserved: existsSync(sentinelBackup),
    sentinelBackupContent: readFileSync(sentinelBackup, 'utf8'),
  };

  // 5. Missing explicit workflow root is not silently recreated.
  const missingRoot = join(workDir, 'missing-workflow');
  const missingOpen = await openWorkflowPersistence({
    clock,
    pathsService,
    rootPath: missingRoot,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  });
  summary.steps.missingFailure = {
    ok: missingOpen.ok,
    code: missingOpen.ok ? null : missingOpen.error.code,
    databaseCreated: existsSync(join(missingRoot, 'workflow.sqlite')),
  };

  // 6. Backup verification is separately checkable through the sidecar.
  summary.steps.sidecar = JSON.parse(readFileSync(backup.metadataPath, 'utf8'));
  const ok =
    backupIntegrity &&
    summary.steps.restore.integrityOk &&
    summary.steps.currentNoop.migrated === false &&
    summary.steps.currentNoop.backupCount === 1 &&
    summary.steps.corruptFailure.ok === false &&
    summary.steps.corruptFailure.code === 'DATABASE_CORRUPT' &&
    summary.steps.corruptFailure.databaseBytesUnchanged &&
    summary.steps.corruptFailure.walExists &&
    summary.steps.corruptFailure.shmExists &&
    summary.steps.corruptFailure.sentinelBackupPreserved &&
    summary.steps.missingFailure.code === 'DATABASE_MISSING' &&
    summary.steps.missingFailure.databaseCreated === false;
  summary.ok = ok;
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!ok) process.exitCode = 1;
} catch (error) {
  process.stderr.write(
    `rehearsal failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
} finally {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
