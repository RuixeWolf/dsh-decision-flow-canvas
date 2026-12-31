import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Clock } from '../../src/application/ports/clock.js'
import type {
  FoundationCreateSessionRequest,
  FoundationCreateSessionResult,
  FoundationHostPort,
  FoundationPreparationNotReady,
  FoundationPreparationRequest,
  FoundationPreparationResult,
  FoundationRegisteredWorkspace,
  FoundationSessionStateView,
  FoundationSessionSummary,
  FoundationWorkspaceSummary,
} from '../../src/application/ports/foundation-host.js'
import type {
  GlobalRepositories,
  UnitOfWork,
  WorkflowDatabasePort,
} from '../../src/application/ports/workflow-database.js'
import type { WorkflowTreePort } from '../../src/application/ports/workflow-tree.js'
import { RootProvisioningService } from '../../src/application/workflows/root-provisioning-service.js'
import { WorkflowCreationService } from '../../src/application/workflows/workflow-creation-service.js'
import { WorkflowQueryService } from '../../src/application/workflows/workflow-query-service.js'
import { WorkspaceTargetService } from '../../src/application/workflows/workspace-service.js'
import { sha256Digest } from '../../src/infrastructure/crypto/sha256-digest.js'
import { openAndBootstrapGlobalPersistence } from '../../src/infrastructure/db/global-bootstrap.js'
import { DatabasePathService } from '../../src/infrastructure/db/paths.js'
import type { GlobalPersistence } from '../../src/infrastructure/db/persistence.js'
import { SqliteWorkflowCreationRepository } from '../../src/infrastructure/db/repositories/workflow-creation-repository.js'
import {
  createUnitOfWork,
  createWorkflowDatabasePort,
} from '../../src/infrastructure/db/workflow-database-adapter.js'
import { DirectoryTreeService } from '../../src/infrastructure/fs/directory-tree-service.js'
import { SafeFileStore } from '../../src/infrastructure/fs/safe-file-store.js'
import { WorkspacePathService } from '../../src/infrastructure/fs/workspace-directory.js'
import { createCapabilityReport } from '../../src/shared/capability-report.js'
import { appError, type AppError, type AppResult } from '../../src/shared/errors/index.js'
import { err, ok } from '../../src/shared/result.js'
import type { ReadOnlyPosture } from '../../src/shared/vocabulary.js'
import {
  createSequentialIdGenerator,
  createTempDir,
  removeTempDir,
  TestClock,
} from './db-fixtures.js'
import { unwrap } from './fixtures.js'

export const MAIN_WORKSPACE_ID = 'ws-main'

export interface FakeSession {
  readonly sessionId: string
  readonly workspaceId: string
  readonly cwd: string | null
  readonly running: boolean
  readonly blank: boolean
  readonly agentAvailable: boolean
  readonly updatedAt: number
}

export class FakeFoundationHost implements FoundationHostPort {
  readonly workspaces = new Map<
    string,
    { workspaceId: string; title: string | null; mainDirectory: string }
  >()
  readonly sessions = new Map<string, FakeSession>()
  readonly calls = {
    listWorkspaces: 0,
    workspaceMainDirectory: 0,
    registerWorkspace: 0,
    createSession: 0,
    listSessions: 0,
    readSessionState: 0,
    readSessionPosture: 0,
    prepareExistingSession: 0,
    applyReadOnly: 0,
  }
  readonly createRequests: FoundationCreateSessionRequest[] = []
  readonly prepareRequests: FoundationPreparationRequest[] = []
  readonly stateOverrides = new Map<string, FoundationSessionStateView>()
  readonly postureOverrides = new Map<string, ReadOnlyPosture>()
  listSessionsError: AppError | null = null
  readStateError: AppError | null = null
  prepareError: AppError | null = null
  createOutcomes: FoundationCreateSessionResult[] = []
  prepareOutcomes: FoundationPreparationResult[] = []
  stateById = new Map<string, FoundationSessionStateView>()
  private nextSessionNumber = 1
  private nextWorkspaceNumber = 1
  private readonly clock: Clock
  registerWorkspaceError: AppError | null = null

  constructor(clock: Clock) {
    this.clock = clock
  }

  addWorkspace(input: { workspaceId: string; title: string | null; mainDirectory: string }): void {
    this.workspaces.set(input.workspaceId, input)
  }

  addSession(input: Partial<FakeSession> & { sessionId: string }): FakeSession {
    const session: FakeSession = {
      workspaceId: input.workspaceId ?? MAIN_WORKSPACE_ID,
      cwd: input.cwd ?? null,
      running: input.running ?? false,
      blank: input.blank ?? true,
      agentAvailable: input.agentAvailable ?? true,
      updatedAt: input.updatedAt ?? Date.parse(this.clock.now()),
      sessionId: input.sessionId,
    }
    this.sessions.set(session.sessionId, session)
    return session
  }

  capabilities() {
    return createCapabilityReport()
  }

  async listWorkspaces(): Promise<AppResult<readonly FoundationWorkspaceSummary[]>> {
    this.calls.listWorkspaces += 1
    return ok(
      [...this.workspaces.values()].map((workspace) => ({
        workspaceId: workspace.workspaceId,
        title: workspace.title,
        sessionCount: [...this.sessions.values()].filter(
          (session) => session.workspaceId === workspace.workspaceId
        ).length,
      }))
    )
  }

  workspaceMainDirectory(workspaceId: string): AppResult<string> {
    this.calls.workspaceMainDirectory += 1
    const workspace = this.workspaces.get(workspaceId)
    if (workspace === undefined) {
      return err(appError('INVALID_REQUEST', { field: 'workspaceId', reason: 'schema_invalid' }))
    }
    return ok(workspace.mainDirectory)
  }

  async registerWorkspace(
    directory: string,
    title: string | null
  ): Promise<AppResult<FoundationRegisteredWorkspace>> {
    this.calls.registerWorkspace += 1
    if (this.registerWorkspaceError !== null) return err(this.registerWorkspaceError)
    for (const workspace of this.workspaces.values()) {
      if (workspace.mainDirectory.toLowerCase() === directory.toLowerCase()) {
        return ok({
          workspaceId: workspace.workspaceId,
          title: workspace.title,
          sessionCount: 0,
          created: false,
          hasMainDirectory: true,
        })
      }
    }
    const workspaceId = `ws-registered-${this.nextWorkspaceNumber}`
    this.nextWorkspaceNumber += 1
    this.workspaces.set(workspaceId, { workspaceId, title, mainDirectory: directory })
    return ok({ workspaceId, title, sessionCount: 0, created: true, hasMainDirectory: true })
  }

  async createSession(
    request: FoundationCreateSessionRequest
  ): Promise<AppResult<FoundationCreateSessionResult>> {
    this.calls.createSession += 1
    this.createRequests.push(request)
    const queued = this.createOutcomes.shift()
    let outcome: FoundationCreateSessionResult
    if (queued !== undefined) {
      outcome = queued
    } else {
      const workspace = this.workspaces.get(request.workspaceId)
      const sessionId = `session-real-${this.nextSessionNumber}`
      this.nextSessionNumber += 1
      this.addSession({
        sessionId,
        workspaceId: request.workspaceId,
        cwd: workspace?.mainDirectory ?? null,
        updatedAt: Date.parse(this.clock.now()),
      })
      outcome = { status: 'created', sessionId, agentPreset: null, usedSuggestedId: false }
    }
    if (outcome.status === 'created' || outcome.status === 'created-with-error') {
      if (!this.sessions.has(outcome.sessionId)) {
        const workspace = this.workspaces.get(request.workspaceId)
        this.addSession({
          sessionId: outcome.sessionId,
          workspaceId: request.workspaceId,
          cwd: workspace?.mainDirectory ?? null,
          updatedAt: Date.parse(this.clock.now()),
        })
      }
    }
    return ok(outcome)
  }

  async listSessions(): Promise<AppResult<readonly FoundationSessionSummary[]>> {
    this.calls.listSessions += 1
    if (this.listSessionsError !== null) return err(this.listSessionsError)
    return ok(
      [...this.sessions.values()].map((session) => ({
        sessionId: session.sessionId,
        running: session.running,
        blank: session.blank,
        agentAvailable: session.agentAvailable,
        updatedAt: session.updatedAt,
        cwd: session.cwd,
      }))
    )
  }

  async readSessionState(sessionId: string): Promise<AppResult<FoundationSessionStateView>> {
    this.calls.readSessionState += 1
    if (this.readStateError !== null) return err(this.readStateError)
    if (!this.sessions.has(sessionId)) {
      return err(
        appError('MISSING_NATIVE_SESSION', { operation: 'readSessionState', sessionRef: sessionId })
      )
    }
    const override = this.stateOverrides.get(sessionId) ?? this.stateById.get(sessionId)
    if (override !== undefined) return ok(override)
    return ok({
      active: true,
      running: this.sessions.get(sessionId)?.running === true,
      pendingInput: [],
      queueSize: null,
    })
  }

  async readSessionPosture(sessionId: string): Promise<AppResult<ReadOnlyPosture>> {
    this.calls.readSessionPosture += 1
    return ok(this.postureOverrides.get(sessionId) ?? 'read_only')
  }

  async applyReadOnly(): Promise<AppResult<FoundationPreparationNotReady | null>> {
    this.calls.applyReadOnly += 1
    return ok(null)
  }

  async prepareExistingSession(
    request: FoundationPreparationRequest
  ): Promise<AppResult<FoundationPreparationResult>> {
    this.calls.prepareExistingSession += 1
    this.prepareRequests.push(request)
    if (this.prepareError !== null) return err(this.prepareError)
    const queued = this.prepareOutcomes.shift()
    if (queued !== undefined) return ok(queued)
    return ok({
      ready: true,
      sessionId: request.sessionId,
      enclosureLabel: request.enclosureSegments.join('/'),
      readOnlyApplied: true,
      readOnlyVerified: true,
      workingDirectoryVerified: true,
      sandboxRootVerified: true,
      promptSent: false,
    })
  }
}

export class FaultyTree extends DirectoryTreeService {
  failPublishBefore = 0
  failNodePublishBefore = 0
  failNodeDirectories = 0
  failFinalize = 0
  publishCalls = 0
  nodePublishCalls = 0
  corruptWorkflowDbWith: string | null = null
  tamperPublishedTitle: string | null = null
  tamperPublishedStages: 'rename' | 'drop' | null = null
  failWorkflowPublishAfter = 0

  override async publishWorkflowStaging(
    input: Parameters<WorkflowTreePort['publishWorkflowStaging']>[0]
  ): Promise<AppResult<{ readonly rootPath: string; readonly manifestHash: string }>> {
    this.publishCalls += 1
    if (this.failPublishBefore > 0) {
      this.failPublishBefore -= 1
      return err(appError('FILE_CHANGED', { reason: 'source_changed' }))
    }
    let published: Awaited<ReturnType<DirectoryTreeService['publishWorkflowStaging']>>
    if (this.corruptWorkflowDbWith !== null) {
      published = await super.publishWorkflowStaging(input)
      if (!published.ok) return published
      // Corrupt the published artifact after the rename to model an
      // unrecognized database in an existing target, not a staging tamper.
      writeFileSync(
        join(
          input.workspaceMainDir,
          '.decision-flow',
          'workflows',
          input.workflowId,
          'workflow.sqlite'
        ),
        this.corruptWorkflowDbWith,
        'utf8'
      )
      this.corruptWorkflowDbWith = null
    } else {
      published = await super.publishWorkflowStaging(input)
    }
    if (!published.ok) return published
    if (this.tamperPublishedTitle !== null) {
      const db = new DatabaseSync(
        join(
          input.workspaceMainDir,
          '.decision-flow',
          'workflows',
          input.workflowId,
          'workflow.sqlite'
        )
      )
      try {
        db.prepare('UPDATE workflows SET title = ?').run(this.tamperPublishedTitle)
      } finally {
        db.close()
      }
      this.tamperPublishedTitle = null
    }
    if (this.tamperPublishedStages !== null) {
      const db = new DatabaseSync(
        join(
          input.workspaceMainDir,
          '.decision-flow',
          'workflows',
          input.workflowId,
          'workflow.sqlite'
        )
      )
      try {
        if (this.tamperPublishedStages === 'rename') {
          db.prepare("UPDATE stages SET name = 'Tampered stage' WHERE order_index = 0").run()
        } else {
          db.prepare('DELETE FROM stages WHERE order_index = 1').run()
        }
      } finally {
        db.close()
      }
      this.tamperPublishedStages = null
    }
    if (this.failWorkflowPublishAfter > 0) {
      this.failWorkflowPublishAfter -= 1
      return err(appError('FILE_CHANGED', { reason: 'source_changed' }))
    }
    return published
  }

  override async publishNodeStaging(
    input: Parameters<WorkflowTreePort['publishNodeStaging']>[0]
  ): Promise<AppResult<{ readonly manifestHash: string }>> {
    this.nodePublishCalls += 1
    if (this.failNodePublishBefore > 0) {
      this.failNodePublishBefore -= 1
      return err(appError('FILE_CHANGED', { reason: 'source_changed' }))
    }
    return super.publishNodeStaging(input)
  }

  override async createNodeDirectories(
    input: Parameters<WorkflowTreePort['createNodeDirectories']>[0]
  ): Promise<AppResult<void>> {
    if (this.failNodeDirectories > 0) {
      this.failNodeDirectories -= 1
      return err(appError('FILE_IO_FAILED', { operation: 'mkdir', reason: 'io_error' }))
    }
    return super.createNodeDirectories(input)
  }

  override async finalizeWorkflowPublish(
    input: Parameters<WorkflowTreePort['finalizeWorkflowPublish']>[0]
  ): Promise<AppResult<void>> {
    if (this.failFinalize > 0) {
      this.failFinalize -= 1
      return err(appError('FILE_IO_FAILED', { operation: 'remove', reason: 'io_error' }))
    }
    return super.finalizeWorkflowPublish(input)
  }
}

export interface UnitOfWorkFaults {
  failBeforeNext: boolean
  failAfterNext: boolean
}

export interface WorkflowTestEnv {
  tempDir: string
  workspaceDir: string
  dshHome: string
  clock: TestClock
  host: FakeFoundationHost
  persistence: GlobalPersistence
  global: GlobalRepositories
  unitOfWork: UnitOfWork
  unitFaults: UnitOfWorkFaults
  tree: FaultyTree
  workflowDatabase: WorkflowDatabasePort
  workspaces: WorkspaceTargetService
  creation: WorkflowCreationService
  roots: RootProvisioningService
  queries: WorkflowQueryService
  restart(): Promise<void>
  close(): void
}

export async function createWorkflowEnv(
  options: { workspaceDir?: string; dshHome?: string; tempDir?: string } = {}
): Promise<WorkflowTestEnv> {
  const tempDir = options.tempDir ?? createTempDir('dfc-workflows-')
  const dshHome = options.dshHome ?? join(tempDir, 'dsh-home')
  const workspaceDir = options.workspaceDir ?? join(tempDir, 'workspace')
  mkdirSync(workspaceDir, { recursive: true })
  const clock = new TestClock()
  const ids = createSequentialIdGenerator(1000)
  const host = new FakeFoundationHost(clock)
  host.addWorkspace({
    workspaceId: MAIN_WORKSPACE_ID,
    title: 'Main Workspace',
    mainDirectory: workspaceDir,
  })

  const env = {
    tempDir,
    workspaceDir,
    dshHome,
    clock,
    host,
    unitFaults: { failBeforeNext: false, failAfterNext: false },
  } as unknown as WorkflowTestEnv

  const build = async (): Promise<void> => {
    const pathsService = new DatabasePathService({ dshHome, env: {} })
    const bootstrapped = await openAndBootstrapGlobalPersistence({ clock, pathsService })
    const persistence = unwrap(bootstrapped).persistence
    const global: GlobalRepositories = {
      workflowCreations: new SqliteWorkflowCreationRepository(persistence.connection),
      workflowIndex: persistence.workflowIndex,
      sessionBindings: persistence.sessionBindings,
    }
    const baseUnit = createUnitOfWork(persistence.connection)
    const faults = env.unitFaults
    const unitOfWork: UnitOfWork = {
      run<T>(work: () => AppResult<T>): AppResult<T> {
        if (faults.failBeforeNext) {
          faults.failBeforeNext = false
          return {
            ok: false,
            error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
          }
        }
        const result = baseUnit.run(work)
        if (faults.failAfterNext) {
          faults.failAfterNext = false
          return {
            ok: false,
            error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
          }
        }
        return result
      },
    }
    const store = new SafeFileStore({ clock, digest: sha256Digest })
    const tree = new FaultyTree({ store })
    const workspacePaths = new WorkspacePathService()
    const workflowDatabase = createWorkflowDatabasePort({ clock })
    const workspaces = new WorkspaceTargetService({ host, workspacePaths, tree })
    const creation = new WorkflowCreationService({
      global,
      unitOfWork,
      workspaces,
      tree,
      workflowDatabase,
      clock,
      ids,
      digest: sha256Digest,
    })
    const roots = new RootProvisioningService({
      global,
      workflowDatabase,
      host,
      tree,
      clock,
      ids,
      digest: sha256Digest,
    })
    const queries = new WorkflowQueryService({ global, workflowDatabase, host, clock, ids })
    Object.assign(env, {
      persistence,
      global,
      unitOfWork,
      tree,
      workflowDatabase,
      workspaces,
      creation,
      roots,
      queries,
    })
  }

  await build()
  env.close = (): void => {
    try {
      env.persistence.connection.close()
    } catch {
      // Already closed.
    }
  }
  env.restart = async (): Promise<void> => {
    env.close()
    await build()
  }
  return env
}

export function cleanupWorkflowEnv(env: WorkflowTestEnv): void {
  env.close()
  removeTempDir(env.tempDir)
}

export async function createWorkflowInEnv(
  env: WorkflowTestEnv,
  overrides: Partial<{
    idempotencyKey: string
    workspaceId: string
    title: string
    description: string
    implementationMode: 'manual' | 'automatic'
    acceptanceMode: 'manual' | 'automatic'
    stages: readonly string[]
  }> = {}
): Promise<{
  workflowId: string
  workspaceId: string
  workRoot: string
  title: string
  stages: readonly string[]
}> {
  const plan = unwrap(
    await env.creation.begin({
      idempotencyKey: overrides.idempotencyKey ?? 'create-workflow-1',
      workspaceId: overrides.workspaceId ?? MAIN_WORKSPACE_ID,
      title: overrides.title ?? 'Architecture review',
      description: overrides.description ?? 'Choose an architecture',
      implementationMode: overrides.implementationMode ?? 'manual',
      acceptanceMode: overrides.acceptanceMode ?? 'manual',
      stages: overrides.stages ?? ['Discovery', 'Decision'],
    })
  )
  const confirmed = unwrap(await env.creation.confirm(plan.token))
  return {
    workflowId: confirmed.workflowId,
    workspaceId: confirmed.workspaceId,
    workRoot: confirmed.workRoot,
    title: confirmed.title,
    stages: overrides.stages ?? ['Discovery', 'Decision'],
  }
}
