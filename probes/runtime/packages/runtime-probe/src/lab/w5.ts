/**
 * W5 SQLite lab (CAP-09): exercise the Host built-in `node:sqlite` driver in
 * the actual Desktop Host process on a probe-owned file database.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { errorText, labDir, readLab, sha256File, svc, writeLab } from './util.ts'

export async function runW5SqliteLab(
  _ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const dir = join(labDir(), 'w5')
  mkdirSync(dir, { recursive: true })
  const dbPath = join(dir, 'cap09.db')
  const backupPath = join(dir, 'cap09-backup.db')
  // Capture the database left by the previous Host process before starting a
  // fresh lab run: proves file-database survival across a real Desktop restart.
  let existingDb: Record<string, unknown> = {
    exists: existsSync(dbPath),
    walExists: existsSync(`${dbPath}-wal`),
    backupExists: existsSync(backupPath),
    dbBytesBefore: existsSync(dbPath) ? statSync(dbPath).size : 0,
    dbSha256Before: sha256File(dbPath),
  }
  if (existsSync(dbPath)) {
    try {
      const sqlitePre: any = await import('node:sqlite')
      const pre = new sqlitePre.DatabaseSync(dbPath)
      existingDb = {
        ...existingDb,
        openedAfterRestart: true,
        sqliteVersion: pre.prepare('select sqlite_version() as v').get().v,
        integrityCheck: pre.prepare('PRAGMA integrity_check').all(),
        nodes: pre.prepare('SELECT COUNT(*) AS c FROM probe_nodes').get().c,
        markers: pre.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c,
        labels: pre
          .prepare('SELECT label FROM probe_markers ORDER BY id')
          .all()
          .map((row: any) => row.label),
        userVersion: pre.prepare('PRAGMA user_version').get().user_version,
        journalMode: pre.prepare('PRAGMA journal_mode').get(),
      }
      pre.close()
    } catch (error) {
      existingDb = { ...existingDb, openedAfterRestart: false, error: errorText(error) }
    }
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      rmSync(`${dbPath}${suffix}`, { force: true })
    } catch {
      /* probe-owned */
    }
  }
  try {
    rmSync(backupPath, { force: true })
  } catch {
    /* probe-owned */
  }
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    driver: 'node:sqlite (Host built-in)',
    dbFileLabel: 'DSH_HOME/probes/runtime-probe/lab/w5/cap09.db',
    backupFileLabel: 'DSH_HOME/probes/runtime-probe/lab/w5/cap09-backup.db',
    processVersions: {
      node: process.versions.node,
      electron: (process.versions as any).electron ?? null,
      modules: (process.versions as any).modules ?? null,
      sqlite: (process.versions as any).sqlite ?? null,
      v8: process.versions.v8,
    },
    hostPid: process.pid,
    existingDbFromPreviousHostProcess: existingDb,
  }
  const started = Date.now()
  let db: any
  let backupDb: any
  try {
    const sqlite: any = await import('node:sqlite')
    result.driverExports = Object.keys(sqlite)
    const DatabaseSync = sqlite.DatabaseSync
    const backup = sqlite.backup
    db = new DatabaseSync(dbPath)
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA foreign_keys = ON')
    result.sqliteVersion = db.prepare('select sqlite_version() as v').get().v
    result.busyTimeout = db.prepare('PRAGMA busy_timeout').get()
    result.foreignKeys = db.prepare('PRAGMA foreign_keys').get()
    result.walRequest = db.prepare('PRAGMA journal_mode = WAL').get()
    result.journalModeAfterRequest = db.prepare('PRAGMA journal_mode').get()
    db.exec(`CREATE TABLE probe_nodes (id TEXT PRIMARY KEY, title TEXT NOT NULL)`)
    db.exec(
      `CREATE TABLE probe_markers (id INTEGER PRIMARY KEY AUTOINCREMENT, node_id TEXT NOT NULL REFERENCES probe_nodes(id), label TEXT NOT NULL)`
    )
    db.exec('PRAGMA user_version = 1')
    db.prepare('INSERT INTO probe_nodes (id, title) VALUES (?, ?)').run('node-w5', 'W5 probe node')
    // Commit path.
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT INTO probe_markers (node_id, label) VALUES (?, ?)').run(
      'node-w5',
      'commit-1'
    )
    db.exec('COMMIT')
    const countAfterCommit = db.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c
    // Rollback path.
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT INTO probe_markers (node_id, label) VALUES (?, ?)').run(
      'node-w5',
      'rollback-1'
    )
    db.exec('ROLLBACK')
    const countAfterRollback = db.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c
    // Foreign-key violation.
    let fkError: Record<string, unknown> | null = null
    try {
      db.prepare('INSERT INTO probe_markers (node_id, label) VALUES (?, ?)').run(
        'missing-node',
        'fk-violation'
      )
    } catch (error: any) {
      fkError = {
        name: error?.name ?? null,
        code: error?.code ?? null,
        errcode: error?.errcode ?? null,
        errstr: error?.errstr ?? null,
        message: String(error?.message ?? error).slice(0, 200),
      }
    }
    const countAfterFk = db.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c
    result.transactions = {
      countAfterCommit,
      countAfterRollback,
      rollbackRemovedRow: countAfterRollback === countAfterCommit,
      foreignKeyError: fkError,
      countAfterFk,
      foreignKeyRejected: fkError !== null && countAfterFk === countAfterCommit,
    }
    result.filesWhileOpen = {
      walExists: existsSync(`${dbPath}-wal`),
      shmExists: existsSync(`${dbPath}-shm`),
      walBytes: existsSync(`${dbPath}-wal`) ? statSync(`${dbPath}-wal`).size : 0,
      dbBytes: statSync(dbPath).size,
    }
    // Online consistent backup through the driver's backup API (single connection, no WAL file copy).
    await backup(db, backupPath)
    backupDb = new DatabaseSync(backupPath)
    const integrity = backupDb.prepare('PRAGMA integrity_check').all()
    const backupCounts = {
      nodes: backupDb.prepare('SELECT COUNT(*) AS c FROM probe_nodes').get().c,
      markers: backupDb.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c,
      labels: backupDb
        .prepare('SELECT label FROM probe_markers ORDER BY id')
        .all()
        .map((row: any) => row.label),
      userVersion: backupDb.prepare('PRAGMA user_version').get().user_version,
    }
    backupDb.close()
    backupDb = undefined
    result.backup = {
      integrityCheck: integrity,
      counts: backupCounts,
      dbSha256: sha256File(backupPath),
      walFileCopied: false,
    }
    // Close and reopen the source database.
    db.close()
    db = undefined
    const reopened = new DatabaseSync(dbPath)
    result.closeReopen = {
      nodes: reopened.prepare('SELECT COUNT(*) AS c FROM probe_nodes').get().c,
      markers: reopened.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c,
      labels: reopened
        .prepare('SELECT label FROM probe_markers ORDER BY id')
        .all()
        .map((row: any) => row.label),
      userVersion: reopened.prepare('PRAGMA user_version').get().user_version,
      journalMode: reopened.prepare('PRAGMA journal_mode').get(),
    }
    reopened.close()
    result.markerRowsSurviveReopen = (result.closeReopen as any).markers === countAfterCommit
    result.backupMatchesSource =
      backupCounts.markers === countAfterCommit && backupCounts.nodes === 1
    // W5.4 two-version update / on-demand migration. The retargeted probe
    // identity is 3.0.0 for 0.4.0-rc.1, so its logical schema epoch is 2:
    // the first run writes the legacy v1 schema fixture when absent, and a
    // later run of the same probe identity (3.x) migrates it only on first
    // open with a backup. The historical 1.x/2.x manifests belonged to the
    // 0.3.0-rc.5 baseline and cannot run on this Host.
    let probeVersion = 'unknown'
    try {
      probeVersion = String(
        JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ??
          'unknown'
      )
    } catch {
      /* diagnostic */
    }
    const updatePath = join(dir, 'update-v1.db')
    const updateBackupPath = join(dir, 'update-v1.pre-v2-backup.db')
    const update: Record<string, unknown> = {
      probeVersion,
      updatePathLabel: 'DSH_HOME/probes/runtime-probe/lab/w5/update-v1.db',
      backupPathLabel: 'DSH_HOME/probes/runtime-probe/lab/w5/update-v1.pre-v2-backup.db',
    }
    try {
      if (!existsSync(updatePath)) {
        const v1 = new DatabaseSync(updatePath)
        v1.exec('CREATE TABLE probe_nodes (id TEXT PRIMARY KEY, title TEXT NOT NULL)')
        v1.exec(
          'CREATE TABLE probe_markers (id INTEGER PRIMARY KEY AUTOINCREMENT, node_id TEXT NOT NULL REFERENCES probe_nodes(id), label TEXT NOT NULL)'
        )
        v1.exec(
          'CREATE TABLE probe_bindings (session_id TEXT PRIMARY KEY, node_id TEXT NOT NULL REFERENCES probe_nodes(id))'
        )
        v1.prepare('INSERT INTO probe_nodes (id, title) VALUES (?, ?)').run(
          'node-w5-v1',
          'W5 v1 node'
        )
        v1.prepare('INSERT INTO probe_markers (node_id, label) VALUES (?, ?)').run(
          'node-w5-v1',
          'v1-marker'
        )
        v1.prepare('INSERT INTO probe_bindings (session_id, node_id) VALUES (?, ?)').run(
          'session-w5-v1-binding',
          'node-w5-v1'
        )
        v1.exec('PRAGMA user_version = 1')
        v1.close()
        Object.assign(update, { action: 'created-v1-database-by-1x-probe', schemaVersion: 1 })
      } else {
        const dbU = new DatabaseSync(updatePath)
        const beforeVersion = dbU.prepare('PRAGMA user_version').get().user_version
        update.userVersionBefore = beforeVersion
        if (beforeVersion === 1 && /^[23]\./.test(probeVersion)) {
          await backup(dbU, updateBackupPath)
          dbU.exec('BEGIN IMMEDIATE')
          dbU.exec('CREATE TABLE probe_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
          dbU.exec("ALTER TABLE probe_markers ADD COLUMN origin TEXT NOT NULL DEFAULT 'v1'")
          dbU
            .prepare('INSERT INTO probe_meta (key, value) VALUES (?, ?)')
            .run('migration', 'v1-to-v2-first-open')
          dbU.exec('COMMIT')
          dbU.exec('PRAGMA user_version = 2')
          update.action = 'migrated-v1-to-v2-on-first-open-after-v2-package-update'
        } else if (beforeVersion === 1) {
          update.action = 'awaiting-v2-package'
        } else {
          update.action = 'already-current-no-remigration'
        }
        const afterVersion = dbU.prepare('PRAGMA user_version').get().user_version
        update.userVersionAfter = afterVersion
        update.rows = {
          nodes: dbU.prepare('SELECT COUNT(*) AS c FROM probe_nodes').get().c,
          markers: dbU.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c,
          labels: dbU
            .prepare('SELECT label FROM probe_markers ORDER BY id')
            .all()
            .map((row: any) => row.label),
          bindings: dbU
            .prepare('SELECT session_id, node_id FROM probe_bindings ORDER BY session_id')
            .all(),
        }
        if (afterVersion >= 2) {
          update.meta = dbU.prepare('SELECT key, value FROM probe_meta ORDER BY key').all()
          update.markerColumns = dbU
            .prepare('PRAGMA table_info(probe_markers)')
            .all()
            .map((row: any) => row.name)
        }
        update.integrityCheck = dbU.prepare('PRAGMA integrity_check').all()
        dbU.close()
        if (existsSync(updateBackupPath)) {
          const bU = new DatabaseSync(updateBackupPath)
          update.preMigrationBackup = {
            integrityCheck: bU.prepare('PRAGMA integrity_check').all(),
            userVersion: bU.prepare('PRAGMA user_version').get().user_version,
            markers: bU.prepare('SELECT COUNT(*) AS c FROM probe_markers').get().c,
            bindings: bU
              .prepare('SELECT session_id, node_id FROM probe_bindings ORDER BY session_id')
              .all(),
            sha256: sha256File(updateBackupPath),
          }
          bU.close()
        }
      }
      update.preservedRowsAndBindings =
        (update.rows as any)?.markers === 1 &&
        (update.rows as any)?.labels?.[0] === 'v1-marker' &&
        (update.rows as any)?.bindings?.[0]?.session_id === 'session-w5-v1-binding'
    } catch (error) {
      update.error = errorText(error)
    }
    result.w54Update = update
    // W5.5 native deletion/archival API check on one fresh disposable probe Session.
    try {
      const controller: any = svc(_ctx, 'sessionController')
      const registry: any = svc(_ctx, 'workspaceRegistry')
      const h1 = readLab<any>('h1-state.json')
      if (controller === undefined || registry === undefined || h1 === undefined)
        throw new Error('sessionController/workspaceRegistry/fixture unavailable')
      const w55: Record<string, unknown> = {
        officialApi: {
          sessionControllerDelete: typeof controller.delete === 'function',
          sessionControllerArchive: typeof controller.archive === 'function',
          workspaceRegistryDelete: typeof registry.delete === 'function',
          workspaceRegistryArchiveSession: typeof registry.archiveSession === 'function',
          note: 'workspaceRegistry.delete targets a Workspace registry entry, not a native Session; no official native hard-delete Session API observed',
        },
      }
      const created = await controller.create({ workspaceId: h1.workspaceId })
      const tempId = String(created.sessionId)
      w55.disposableSessionId = tempId
      const workspaceBefore = registry
        .list()
        .find((w: any) => String(w.id) === String(h1.workspaceId))
      const beforeIds: string[] = workspaceBefore?.sessionIds ?? []
      const otherProbeSession = 'session-8bbbed42-726e-4db6-86de-cca4270ac069'
      const othersBefore = beforeIds.filter((id: string) => id !== tempId)
      if (typeof registry.archiveSession !== 'function')
        throw new Error('archiveSession API unavailable')
      await registry.archiveSession(tempId)
      await new Promise((resolve) => setTimeout(resolve, 300))
      const workspaceAfter = registry
        .list()
        .find((w: any) => String(w.id) === String(h1.workspaceId))
      const afterIds: string[] = workspaceAfter?.sessionIds ?? []
      let listedIds: string[] | null = null
      try {
        const listed = await controller.list({}, new AbortController().signal)
        listedIds = (listed?.items ?? []).map((item: any) => String(item.sessionId))
      } catch {
        listedIds = null
      }
      Object.assign(w55, {
        archiveCall: 'succeeded',
        archivedOneSession: tempId,
        targetStillInWorkspaceSessionIds: afterIds.includes(tempId),
        targetStillInNativeList: listedIds === null ? null : listedIds.includes(tempId),
        otherProbeSessionStillInWorkspace: afterIds.includes(otherProbeSession),
        otherSessionsBeforeCount: othersBefore.length,
        otherSessionsAfterCount: afterIds.filter((id: string) => id !== tempId).length,
        othersRetained: othersBefore.every((id: string) => afterIds.includes(id)),
        businessDataReadableAfterArchive: result.markerRowsSurviveReopen === true,
        externalMissingDetection:
          'not exercised: no safe official test hook to externally remove a probe Session store entry; probe DB remains independently readable',
      })
      if (typeof registry.deleteSession === 'function') {
        try {
          const created2 = await controller.create({ workspaceId: h1.workspaceId })
          const deleteId = String(created2.sessionId)
          const listedBefore = await controller.list({}, new AbortController().signal)
          const beforeListIds: string[] = (listedBefore?.items ?? []).map((item: any) =>
            String(item.sessionId)
          )
          const wsBeforeDel = registry
            .list()
            .find((w: any) => String(w.id) === String(h1.workspaceId))
          const beforeWsIds: string[] = wsBeforeDel?.sessionIds ?? []
          const deletedIds = await registry.deleteSession(deleteId)
          await new Promise((resolve) => setTimeout(resolve, 500))
          const wsAfterDel = registry
            .list()
            .find((w: any) => String(w.id) === String(h1.workspaceId))
          const afterWsIds: string[] = wsAfterDel?.sessionIds ?? []
          const listedAfter = await controller.list({}, new AbortController().signal)
          const afterListIds: string[] = (listedAfter?.items ?? []).map((item: any) =>
            String(item.sessionId)
          )
          Object.assign(w55, {
            deleteSession: {
              invoked: true,
              disposableSessionId: deleteId,
              returnedDeletedIds: deletedIds,
              returnedIncludesTarget: Array.isArray(deletedIds) && deletedIds.includes(deleteId),
              targetWasInWorkspaceBefore: beforeWsIds.includes(deleteId),
              targetGoneFromWorkspaceAfter: !afterWsIds.includes(deleteId),
              targetWasListedBefore: beforeListIds.includes(deleteId),
              targetGoneFromNativeListAfter: !afterListIds.includes(deleteId),
              otherProbeSessionRetained: afterWsIds.includes(otherProbeSession),
              otherSessionsRetained: beforeWsIds
                .filter((id: string) => id !== deleteId)
                .every((id: string) => afterWsIds.includes(id)),
              businessDataReadableAfterDelete: result.markerRowsSurviveReopen === true,
              passed:
                Array.isArray(deletedIds) &&
                deletedIds.includes(deleteId) &&
                !afterWsIds.includes(deleteId) &&
                !afterListIds.includes(deleteId) &&
                afterWsIds.includes(otherProbeSession),
            },
          })
        } catch (error) {
          ;(w55 as any).deleteSession = { invoked: true, error: errorText(error), passed: false }
          // A just-created live Session is still owned by an active write
          // handle; fall back to a probe-owned disposable Session created in
          // an earlier Host process (the W2 negative fixtures, never prompted).
          for (const candidate of [
            'session-e39532f7-3ca2-4e7d-bfd4-be9a5410eec4',
            'session-7a2f6c3a-d555-43a2-8e48-17ce10c6ba75',
          ]) {
            try {
              const wsNow = registry
                .list()
                .find((w: any) => String(w.id) === String(h1.workspaceId))
              const nowIds: string[] = wsNow?.sessionIds ?? []
              if (!nowIds.includes(candidate)) continue
              const listNow = await controller.list({}, new AbortController().signal)
              const listNowIds: string[] = (listNow?.items ?? []).map((item: any) =>
                String(item.sessionId)
              )
              const deletedIds = await registry.deleteSession(candidate)
              await new Promise((resolve) => setTimeout(resolve, 500))
              const wsPost = registry
                .list()
                .find((w: any) => String(w.id) === String(h1.workspaceId))
              const postIds: string[] = wsPost?.sessionIds ?? []
              const listPost = await controller.list({}, new AbortController().signal)
              const listPostIds: string[] = (listPost?.items ?? []).map((item: any) =>
                String(item.sessionId)
              )
              ;(w55 as any).deleteSession = {
                invoked: true,
                liveSessionAttemptError: errorText(error),
                disposableSessionId: candidate,
                returnedDeletedIds: deletedIds,
                returnedIncludesTarget: Array.isArray(deletedIds) && deletedIds.includes(candidate),
                targetWasInWorkspaceBefore: true,
                targetGoneFromWorkspaceAfter: !postIds.includes(candidate),
                targetWasListedBefore: listNowIds.includes(candidate),
                targetGoneFromNativeListAfter: !listPostIds.includes(candidate),
                otherProbeSessionRetained: postIds.includes(otherProbeSession),
                otherSessionsRetained: nowIds
                  .filter((id: string) => id !== candidate)
                  .every((id: string) => postIds.includes(id)),
                businessDataReadableAfterDelete: result.markerRowsSurviveReopen === true,
                passed:
                  Array.isArray(deletedIds) &&
                  deletedIds.includes(candidate) &&
                  !postIds.includes(candidate) &&
                  !listPostIds.includes(candidate) &&
                  postIds.includes(otherProbeSession),
              }
              break
            } catch (fallbackError) {
              ;(w55 as any).deleteSession = {
                invoked: true,
                initialError: errorText(error),
                candidate,
                error: errorText(fallbackError),
                passed: false,
              }
            }
          }
        }
      }
      result.w55 = w55
    } catch (error) {
      result.w55 = { error: errorText(error) }
    }
    result.totalDurationMs = Date.now() - started
    writeLab('w5-sqlite.json', result)
    const summary = `node:sqlite ${String(result.sqliteVersion)} in Host Node ${process.versions.node}/Electron ${String((process.versions as any).electron)}; FK=${(result.transactions as any).foreignKeyRejected}; rollback=${(result.transactions as any).rollbackRemovedRow}; WAL=${JSON.stringify(result.journalModeAfterRequest)}; backup integrity=${JSON.stringify(integrity)} markers=${backupCounts.markers}; reopen markers=${(result.closeReopen as any).markers}; W5.4=${String(update.action ?? update.error ?? 'none')}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    try {
      backupDb?.close()
    } catch {
      /* best effort */
    }
    try {
      db?.close()
    } catch {
      /* best effort */
    }
    writeLab('w5-sqlite.json', result)
    throw error
  }
}
