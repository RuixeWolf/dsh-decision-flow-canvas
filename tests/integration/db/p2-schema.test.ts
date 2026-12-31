import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  GLOBAL_APPLICATION_ID,
  openGlobalPersistence,
  openWorkflowPersistence,
  readPragmaNumber,
  WORKFLOW_APPLICATION_ID,
} from '../../../src/index.js'
import { sha256Digest } from '../../../src/infrastructure/crypto/sha256-digest.js'
import {
  GLOBAL_INITIALIZATION_MARKER_FILE,
  openAndBootstrapGlobalPersistence,
} from '../../../src/infrastructure/db/global-bootstrap.js'
import {
  GLOBAL_MIGRATIONS,
  latestMigrationVersion,
  migrationFor,
  WORKFLOW_MIGRATIONS,
} from '../../../src/infrastructure/db/migrations/index.js'
import {
  createSequentialIdGenerator,
  createTempDir,
  removeTempDir,
  TestClock,
  testPaths,
} from '../../helpers/db-fixtures.js'
import { testId, unwrap } from '../../helpers/fixtures.js'

let tempDir = ''
let clock: TestClock

beforeEach(() => {
  tempDir = createTempDir('dfc-p2-schema-')
  clock = new TestClock()
})

afterEach(() => {
  removeTempDir(tempDir)
})

function ledgerRow(
  version: number,
  name: string,
  sql: string
): readonly [number, string, string, string] {
  return [version, name, sha256Digest.sha256Hex(sql.replaceAll('\r\n', '\n')), clock.now()]
}

function writeV1Global(dbPath: string): void {
  mkdirSync(join(dbPath, '..'), { recursive: true })
  const migration = migrationFor('global', 1)
  if (migration === null) throw new Error('missing global migration 1')
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`PRAGMA application_id = ${GLOBAL_APPLICATION_ID}`)
    db.exec(migration.sql)
    const row = ledgerRow(1, migration.name, migration.sql)
    db.prepare(
      'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)'
    ).run(...row)
    db.exec('PRAGMA user_version = 1')
    db.prepare(
      `INSERT INTO workflow_index (workflow_id, workspace_id, root_path, path_key, label_cache, lifecycle_cache, last_opened_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      testId.workflow(1),
      'ws-1',
      '/legacy/root',
      '/legacy/root',
      'Legacy label',
      'active',
      null,
      clock.now()
    )
  } finally {
    db.close()
  }
}

function downgradeWorkflowToV2(rootPath: string): void {
  const dbPath = join(rootPath, 'workflow.sqlite')
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('DROP INDEX idx_nodes_single_initial_root')
    db.exec('DELETE FROM schema_migrations WHERE version = 3')
    db.exec('PRAGMA user_version = 2')
  } finally {
    db.close()
  }
}

function userVersionOf(dbPath: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return Number(Object.values(db.prepare('PRAGMA user_version').get() ?? {})[0])
  } finally {
    db.close()
  }
}

function indexNamesOf(dbPath: string): readonly string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .all()
      .map((row) => String((row as { name: unknown }).name))
  } finally {
    db.close()
  }
}

function tableNamesOf(dbPath: string): readonly string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String((row as { name: unknown }).name))
  } finally {
    db.close()
  }
}

describe('P2 immutable migrations', () => {
  it('appends global 002 and workflow 003 without changing the frozen migration list', () => {
    expect(GLOBAL_MIGRATIONS.map((migration) => `${migration.version}:${migration.name}`)).toEqual([
      '1:001_init',
      '2:002_workflow_creation',
    ])
    expect(
      WORKFLOW_MIGRATIONS.map((migration) => `${migration.version}:${migration.name}`)
    ).toEqual(['1:001_core', '2:002_integrity', '3:003_single_root'])
    expect(latestMigrationVersion('global')).toBe(2)
    expect(latestMigrationVersion('workflow')).toBe(3)
    expect(migrationFor('global', 1)?.name).toBe('001_init')
    expect(migrationFor('workflow', 2)?.name).toBe('002_integrity')
  })

  it('initializes fresh global v2 databases with creation intents and the modified-time cache', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const persistence = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    try {
      expect(persistence.version).toBe(2)
      expect(persistence.migrated).toBe(true)
      expect(persistence.backup).toBeNull()
      const tables = tableNamesOf(persistence.paths.databasePath)
      expect(tables).toEqual(
        expect.arrayContaining(['workflow_creations', 'workflow_index', 'session_bindings'])
      )
      expect(readPragmaNumber(persistence.connection, 'user_version')).toBe(2)
      const columns = persistence.connection
        .all<{ name: string }>('PRAGMA table_info(workflow_index)')
        .map((row) => row.name)
      expect(columns).toContain('modified_at_cache')
      const creationColumns = persistence.connection
        .all<{ name: string }>('PRAGMA table_info(workflow_creations)')
        .map((row) => row.name)
      expect(creationColumns).toEqual(
        expect.arrayContaining([
          'token',
          'idempotency_key',
          'request_digest',
          'workflow_id',
          'workspace_id',
          'root_path',
          'path_key',
          'payload_json',
          'state',
          'revision',
          'staging_id',
          'publish_manifest_hash',
          'result_json',
          'error_json',
          'created_at',
          'updated_at',
        ])
      )
      // A fresh migrated database starts with an incomplete binding registry until explicit bootstrap.
      expect(unwrap(persistence.sessionBindings.getRegistryState())).toEqual({
        complete: false,
        missingRoots: 0,
      })
      const ledger = persistence.connection.all<{ version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version'
      )
      expect(ledger.map((row) => `${row.version}:${row.name}`)).toEqual([
        '1:001_init',
        '2:002_workflow_creation',
      ])
    } finally {
      persistence.connection.close()
    }
  })

  it('upgrades a real v1 global database to v2 with a verified backup and preserves existing index rows', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const globalPaths = paths.globalPaths()
    mkdirSync(globalPaths.backupsDir, { recursive: true })
    writeV1Global(globalPaths.databasePath)
    const before = readFileSync(globalPaths.databasePath)
    const opened = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    try {
      expect(opened.version).toBe(2)
      expect(opened.migrated).toBe(true)
      expect(opened.backup).not.toBeNull()
      expect(opened.backup?.verified).toBe(true)
      expect(opened.backup?.fromVersion).toBe(1)
      expect(opened.backup?.toVersion).toBe(2)
      expect(opened.backup?.backupPath).toBeDefined()
      if (opened.backup !== null) {
        expect(userVersionOf(opened.backup.backupPath)).toBe(1)
      }
      const ledger = opened.connection.all<{ version: number }>(
        'SELECT version FROM schema_migrations ORDER BY version'
      )
      expect(ledger.map((row) => row.version)).toEqual([1, 2])
      const rows = opened.connection.all<{
        workflow_id: string
        label_cache: string | null
        modified_at_cache: string | null
      }>('SELECT workflow_id, label_cache, modified_at_cache FROM workflow_index')
      expect(rows).toEqual([
        { workflow_id: testId.workflow(1), label_cache: 'Legacy label', modified_at_cache: null },
      ])
      expect(tableNamesOf(globalPaths.databasePath)).toContain('workflow_creations')
      const backups = readdirSync(globalPaths.backupsDir)
      expect(backups.filter((name) => name.endsWith('.sqlite'))).toHaveLength(1)
      expect(backups.filter((name) => name.endsWith('.json'))).toHaveLength(1)
      expect(before.length).toBeGreaterThan(0)
    } finally {
      opened.connection.close()
    }
  }, 30_000)

  it('rejects future global and workflow schema versions with SCHEMA_VERSION_UNSUPPORTED', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const global = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    const globalDb = global.paths.databasePath
    global.connection.close()
    {
      const db = new DatabaseSync(globalDb)
      db.exec('PRAGMA user_version = 99')
      db.close()
    }
    const futureGlobal = await openGlobalPersistence({
      clock,
      pathsService: paths,
      busyTimeoutMs: 100,
    })
    expect(futureGlobal.ok).toBe(false)
    if (!futureGlobal.ok) {
      expect(futureGlobal.error.code).toBe('SCHEMA_VERSION_UNSUPPORTED')
      expect(futureGlobal.error.params).toEqual({ databaseKind: 'global', found: 99, supported: 2 })
    }
    const root = join(tempDir, 'workflow-future')
    const workflow = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: root,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    const workflowDb = workflow.paths.databasePath
    workflow.connection.close()
    {
      const db = new DatabaseSync(workflowDb)
      db.exec('PRAGMA user_version = 99')
      db.close()
    }
    const futureWorkflow = await openWorkflowPersistence({
      clock,
      pathsService: paths,
      rootPath: root,
      mode: 'existing_only',
      busyTimeoutMs: 100,
    })
    expect(futureWorkflow.ok).toBe(false)
    if (!futureWorkflow.ok) {
      expect(futureWorkflow.error.code).toBe('SCHEMA_VERSION_UNSUPPORTED')
      expect(futureWorkflow.error.params).toEqual({
        databaseKind: 'workflow',
        found: 99,
        supported: 3,
      })
    }
    expect(existsSync(join(root, 'workflow.sqlite'))).toBe(true)
  })
})

describe('workflow 003: single initial root index and on-demand upgrade', () => {
  it('creates fresh workflow databases at v3 with the partial unique root index', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const root = join(tempDir, 'workflow-v3')
    const workflow = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: root,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      expect(workflow.version).toBe(3)
      expect(readPragmaNumber(workflow.connection, 'application_id')).toBe(WORKFLOW_APPLICATION_ID)
      expect(readPragmaNumber(workflow.connection, 'user_version')).toBe(3)
      expect(indexNamesOf(workflow.paths.databasePath)).toContain('idx_nodes_single_initial_root')
      const ledger = workflow.connection.all<{ version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version'
      )
      expect(ledger.map((row) => `${row.version}:${row.name}`)).toEqual([
        '1:001_core',
        '2:002_integrity',
        '3:003_single_root',
      ])
    } finally {
      workflow.connection.close()
    }
  })

  it('rejects a second initial root at the database level while still allowing a root copy', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const root = join(tempDir, 'single-root')
    const workflow = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: root,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      const workflowId = testId.workflow(1)
      const ids = createSequentialIdGenerator(100)
      unwrap(
        workflow.workflow.createWorkflow({
          id: workflowId,
          workspaceId: 'ws-1',
          title: 'Single root',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: clock.now(),
        })
      )
      const group = ids.next('candidateGroup')
      unwrap(
        workflow.workflow.createCandidateGroup({
          id: group,
          workflowId,
          parentNodeId: null,
          stageId: null,
          taskTitle: 'Root group',
          createdAt: clock.now(),
        })
      )
      const rootNode = ids.next('node')
      const baseNode = {
        workflowId,
        groupId: group,
        stageId: null,
        parentNodeId: null,
        sourceNodeId: null,
        nativeSessionId: null,
        nativeForkRef: null,
        title: 'Root',
        goal: 'Goal',
        constraints: [],
        copyMode: 'root' as const,
        phase: 'draft' as const,
        health: 'ok' as const,
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: clock.now(),
      }
      unwrap(workflow.workflow.createNode({ ...baseNode, id: rootNode }))
      // A second initial root is rejected by the partial unique index (mapped to a stable error).
      const secondRoot = workflow.workflow.createNode({ ...baseNode, id: ids.next('node') })
      expect(secondRoot.ok).toBe(false)
      if (!secondRoot.ok)
        expect(['INVALID_REQUEST', 'ROOT_ALREADY_EXISTS']).toContain(secondRoot.error.code)
      // A copy of the root is allowed: only (parent IS NULL AND source IS NULL) is unique.
      // A root copy preserves the source's group and parent, so it must share the root group.
      const copy = unwrap(
        workflow.workflow.createNode({
          ...baseNode,
          id: ids.next('node'),
          groupId: group,
          sourceNodeId: rootNode,
          copyMode: 'compact',
        })
      )
      expect(copy.sourceNodeId).toBe(rootNode)
      const roots = unwrap(workflow.workflow.listNodes(workflowId))
      expect(
        roots.filter((node) => node.parentNodeId === null && node.sourceNodeId === null)
      ).toHaveLength(1)
      expect(roots).toHaveLength(2)
    } finally {
      workflow.connection.close()
    }
  })

  it('upgrades only the opened workflow from v2 to v3 with a verified backup, leaving unopened workflows untouched', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const rootA = join(tempDir, 'workflow-a')
    const rootB = join(tempDir, 'workflow-b')
    for (const root of [rootA, rootB]) {
      const created = unwrap(
        await openWorkflowPersistence({
          clock,
          pathsService: paths,
          rootPath: root,
          mode: 'create',
          busyTimeoutMs: 100,
        })
      )
      created.connection.close()
      downgradeWorkflowToV2(root)
      expect(userVersionOf(join(root, 'workflow.sqlite'))).toBe(2)
    }
    const bytesB = readFileSync(join(rootB, 'workflow.sqlite'))

    // Opening A migrates only A.
    const openedA = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: rootA,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      })
    )
    try {
      expect(openedA.version).toBe(3)
      expect(openedA.migrated).toBe(true)
      expect(openedA.backup?.verified).toBe(true)
      expect(openedA.backup?.fromVersion).toBe(2)
      expect(openedA.backup?.toVersion).toBe(3)
      if (openedA.backup !== null) expect(userVersionOf(openedA.backup.backupPath)).toBe(2)
      expect(indexNamesOf(join(rootA, 'workflow.sqlite'))).toContain(
        'idx_nodes_single_initial_root'
      )
    } finally {
      openedA.connection.close()
    }
    // B was never opened: schema version and database bytes stay unchanged, no backup was written.
    expect(userVersionOf(join(rootB, 'workflow.sqlite'))).toBe(2)
    expect(readFileSync(join(rootB, 'workflow.sqlite')).equals(bytesB)).toBe(true)
    expect(readdirSync(join(rootB, 'backups'))).toEqual([])

    const openedB = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: rootB,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      })
    )
    try {
      expect(openedB.version).toBe(3)
      expect(openedB.migrated).toBe(true)
      expect(openedB.backup?.fromVersion).toBe(2)
      expect(indexNamesOf(join(rootB, 'workflow.sqlite'))).toContain(
        'idx_nodes_single_initial_root'
      )
    } finally {
      openedB.connection.close()
    }
  }, 30_000)

  it('keeps migration 003 absent when a v2 workflow has duplicate roots: upgrade fails without partial schema', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const root = join(tempDir, 'duplicate-roots')
    const created = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath: root,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    const workflowId = testId.workflow(1)
    try {
      unwrap(
        created.workflow.createWorkflow({
          id: workflowId,
          workspaceId: 'ws-1',
          title: 'Duplicated roots',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: clock.now(),
        })
      )
    } finally {
      created.connection.close()
    }
    // Simulate a legacy v2 database that already contains two initial roots.
    downgradeWorkflowToV2(root)
    const raw = new DatabaseSync(join(root, 'workflow.sqlite'))
    try {
      const groupOne = testId.group(1)
      const groupTwo = testId.group(2)
      raw
        .prepare(
          `INSERT INTO candidate_groups (id, workflow_id, parent_node_id, stage_id, task_title, preferred_node_id, revision, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, ?, NULL, 0, ?, ?)`
        )
        .run(groupOne, workflowId, 'G1', clock.now(), clock.now())
      raw
        .prepare(
          `INSERT INTO candidate_groups (id, workflow_id, parent_node_id, stage_id, task_title, preferred_node_id, revision, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, ?, NULL, 0, ?, ?)`
        )
        .run(groupTwo, workflowId, 'G2', clock.now(), clock.now())
      for (const [id, group] of [
        [testId.node(1), groupOne],
        [testId.node(2), groupTwo],
      ] as const) {
        raw
          .prepare(
            `INSERT INTO nodes (id, workflow_id, group_id, stage_id, parent_node_id, source_node_id, native_session_id, native_fork_ref_json,
            title, goal, constraints_json, copy_mode, phase, health, archived_at, revision, resume_phase, failed_from,
            implementation_mode_override, acceptance_mode_override, created_at, updated_at)
           VALUES (?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, '[]', 'root', 'draft', 'ok', NULL, 0, NULL, NULL, NULL, NULL, ?, ?)`
          )
          .run(id, workflowId, group, `Root ${id}`, 'Goal', clock.now(), clock.now())
      }
    } finally {
      raw.close()
    }
    const upgraded = await openWorkflowPersistence({
      clock,
      pathsService: paths,
      rootPath: root,
      mode: 'existing_only',
      busyTimeoutMs: 100,
    })
    expect(upgraded.ok).toBe(false)
    if (!upgraded.ok) expect(upgraded.error.code).toBe('MIGRATION_FAILED')
    // The v2 database stays intact without the new index after the failed migration.
    expect(userVersionOf(join(root, 'workflow.sqlite'))).toBe(2)
    expect(indexNamesOf(join(root, 'workflow.sqlite'))).not.toContain(
      'idx_nodes_single_initial_root'
    )
  }, 30_000)
})

describe('global initialization marker and binding registry bootstrap', () => {
  it('bootstraps an empty complete binding registry only on a truly fresh installation and writes the marker', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const fresh = unwrap(await openAndBootstrapGlobalPersistence({ clock, pathsService: paths }))
    try {
      expect(fresh.freshInstall).toBe(true)
      expect(fresh.registryBootstrapped).toBe(true)
      expect(fresh.globalLossDetected).toBe(false)
      expect(fresh.initializationMarkerPresent).toBe(true)
      expect(existsSync(fresh.markerPath)).toBe(true)
      expect(fresh.markerPath.endsWith(GLOBAL_INITIALIZATION_MARKER_FILE)).toBe(true)
      expect(unwrap(fresh.persistence.sessionBindings.getRegistryState())).toEqual({
        complete: true,
        missingRoots: 0,
      })
      expect(unwrap(fresh.persistence.sessionBindings.list())).toEqual([])
      const marker = JSON.parse(readFileSync(fresh.markerPath, 'utf8')) as {
        schemaVersion: number
        initializedAt: string
      }
      expect(marker).toEqual({ schemaVersion: 1, initializedAt: clock.now() })
    } finally {
      fresh.persistence.connection.close()
    }
    const second = unwrap(await openAndBootstrapGlobalPersistence({ clock, pathsService: paths }))
    try {
      expect(second.freshInstall).toBe(false)
      expect(second.registryBootstrapped).toBe(false)
      expect(second.globalLossDetected).toBe(false)
      expect(unwrap(second.persistence.sessionBindings.getRegistryState()).complete).toBe(true)
    } finally {
      second.persistence.connection.close()
    }
  })

  it('keeps the binding registry incomplete when the global database is lost but the initialization marker remains', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const first = unwrap(await openAndBootstrapGlobalPersistence({ clock, pathsService: paths }))
    const globalPaths = first.persistence.paths
    first.persistence.connection.close()
    // Simulate global database loss while the data directory marker survives.
    rmSync(globalPaths.databasePath, { force: true })
    rmSync(`${globalPaths.databasePath}-wal`, { force: true })
    rmSync(`${globalPaths.databasePath}-shm`, { force: true })
    expect(existsSync(join(globalPaths.dataDir, GLOBAL_INITIALIZATION_MARKER_FILE))).toBe(true)
    const lost = unwrap(await openAndBootstrapGlobalPersistence({ clock, pathsService: paths }))
    try {
      expect(lost.freshInstall).toBe(false)
      expect(lost.registryBootstrapped).toBe(false)
      expect(lost.globalLossDetected).toBe(true)
      expect(lost.initializationMarkerPresent).toBe(true)
      expect(unwrap(lost.persistence.sessionBindings.getRegistryState())).toEqual({
        complete: false,
        missingRoots: 0,
      })
      expect(unwrap(lost.persistence.workflowIndex.list())).toEqual([])
    } finally {
      lost.persistence.connection.close()
    }
  })

  it('creates the marker for an existing pre-marker database without resetting its recorded registry state', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const existing = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    const markerPath = join(existing.paths.dataDir, GLOBAL_INITIALIZATION_MARKER_FILE)
    expect(existsSync(markerPath)).toBe(false)
    unwrap(
      existing.sessionBindings.setRegistryState({ complete: true, missingRoots: 0 }, clock.now())
    )
    existing.connection.close()
    const bootstrapped = unwrap(
      await openAndBootstrapGlobalPersistence({ clock, pathsService: paths })
    )
    try {
      expect(bootstrapped.freshInstall).toBe(false)
      expect(bootstrapped.registryBootstrapped).toBe(false)
      expect(bootstrapped.globalLossDetected).toBe(false)
      expect(existsSync(markerPath)).toBe(true)
      expect(unwrap(bootstrapped.persistence.sessionBindings.getRegistryState()).complete).toBe(
        true
      )
    } finally {
      bootstrapped.persistence.connection.close()
    }
  })
})
