/**
 * Host Cordis plugin entry of Decision Flow Canvas (DSH Desktop 0.4.0-rc.2).
 *
 * The root package export `.` registers the `decisionFlow` service and its
 * generated Typert Remote contract. The foundation status query remains
 * read-only. P2 adds closed workflow-management, root-provisioning, board and
 * node queries/commands; all write commands are idempotent and validated here
 * before touching the application services. No generic proxy, arbitrary host
 * path, anonymous HTTP surface or Agent prompt/payload endpoint is exposed.
 */
import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { GlobalRepositories } from '../application/ports/workflow-database.js'
import { RootProvisioningService } from '../application/workflows/root-provisioning-service.js'
import {
  WorkflowCreationService,
  type CreationReconcileReport,
} from '../application/workflows/workflow-creation-service.js'
import { WorkflowQueryService } from '../application/workflows/workflow-query-service.js'
import { WorkspaceTargetService } from '../application/workflows/workspace-service.js'
import { sha256Digest } from '../infrastructure/crypto/sha256-digest.js'
import { openAndBootstrapGlobalPersistence } from '../infrastructure/db/global-bootstrap.js'
import { SqliteWorkflowCreationRepository } from '../infrastructure/db/repositories/workflow-creation-repository.js'
import {
  createUnitOfWork,
  createWorkflowDatabasePort,
} from '../infrastructure/db/workflow-database-adapter.js'
import { DirectoryTreeService } from '../infrastructure/fs/directory-tree-service.js'
import { SafeFileStore } from '../infrastructure/fs/safe-file-store.js'
import { WorkspacePathService } from '../infrastructure/fs/workspace-directory.js'
import { createUuidIdGenerator } from '../infrastructure/ids/uuid-id-generator.js'
import { createSystemClock } from '../infrastructure/time/system-clock.js'
import { createCapabilityReport } from '../shared/capability-report.js'
import { appError, type AppError } from '../shared/errors/error.js'
import {
  invalidRequestDescriptor,
  mapAppErrorToRemote,
  mapFoundationErrorToRemote,
} from '../shared/remote/errors.js'
import {
  FOUNDATION_REMOTE_SCHEMA_VERSION,
  FOUNDATION_TARGET_HOST_VERSION,
  validateFoundationStatusRequest,
  type FoundationCapabilitySection,
  type FoundationRendererSection,
  type FoundationRuntimeSection,
  type FoundationStatus,
  type FoundationStatusRequest,
} from '../shared/remote/types.js'
import {
  validateAdoptRootCandidateRequest,
  validateBeginWorkflowCreationRequest,
  validateConfirmWorkflowCreationRequest,
  validateCreateRootRequest,
  validateGetNodeDetailRequest,
  validateGetSessionStatusesRequest,
  validateListRootCandidatesRequest,
  validateListWorkflowsRequest,
  validateOpenWorkflowRequest,
  validateReconcileRootRequest,
  validateRegisterWorkspaceFolderRequest,
  validateRetryRootRequest,
  validateWorkspaceOptionsRequest,
  type AdoptRootCandidateRequest,
  type BeginWorkflowCreationRequest,
  type BoardProjectionDto,
  type ConfirmWorkflowCreationRequest,
  type ConfirmWorkflowCreationResult,
  type CreateRootRequest,
  type GetNodeDetailRequest,
  type GetSessionStatusesRequest,
  type ListRootCandidatesRequest,
  type ListWorkflowsRequest,
  type ListWorkflowsResult,
  type NodeDetailDto,
  type OpenWorkflowRequest,
  type ReconcileRootRequest,
  type RegisterWorkspaceFolderRequest,
  type RetryRootRequest,
  type RootCandidatesResult,
  type RootStateDto,
  type SessionStatusesResult,
  type WorkflowCreationPlanDto,
  type WorkflowRequestValidation,
  type WorkspaceFolderResult,
  type WorkspaceOptionsRequest,
  type WorkspaceOptionsResult,
} from '../shared/remote/workflow.js'
import {
  createFoundationHostAdapter,
  freshGenerationId,
  resolveHostServices,
  type FoundationHostServices,
} from './host/index.js'
import { toAnyRemoteError, toRemoteError } from './remote-errors.js'

export type {
  FoundationCapabilityEntry,
  FoundationCapabilitySection,
  FoundationCapabilityState,
  FoundationRendererSection,
  FoundationRuntimeSection,
  FoundationStatus,
  FoundationStatusRequest,
  FoundationStatusView,
} from '../shared/remote/types.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Decision Flow Canvas Host service. */
    decisionFlow: DecisionFlowService
  }
}

/** Stylesheet metadata keys registered through the Client module `meta()` descriptor. */
export const FOUNDATION_STYLE_KEYS: readonly string[] = Object.freeze([
  'node_modules/@xyflow/react/dist/style.css',
  'src/client/styles/panel.css',
])

interface P2Runtime {
  readonly creation: WorkflowCreationService
  readonly roots: RootProvisioningService
  readonly queries: WorkflowQueryService
  readonly workspaces: WorkspaceTargetService
  readonly startup: CreationReconcileReport | null
}

function pluginVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    ) as {
      name?: unknown
      version?: unknown
    }
    if (manifest.name === 'dsh-decision-flow-canvas' && typeof manifest.version === 'string') {
      return manifest.version
    }
  } catch {
    // The version is diagnostic only; a missing manifest never enables a mutation.
  }
  return 'unknown'
}

function rendererSection(): FoundationRendererSection {
  return {
    graphRenderer: 'react-flow',
    pinnedVersion: '13.1.0',
    styleKeys: [...FOUNDATION_STYLE_KEYS],
    canvasMode: 'empty-compatibility-canvas',
    nodeDragging: false,
    nodeConnecting: false,
    businessEdges: false,
  }
}

function runtimeSection(services: FoundationHostServices): FoundationRuntimeSection {
  const facts = services.facts
  return {
    dshVersion: facts.dshVersion,
    targetHostVersion: FOUNDATION_TARGET_HOST_VERSION,
    hostMatchesTarget: facts.dshVersion === FOUNDATION_TARGET_HOST_VERSION,
    platform: facts.platform,
    arch: facts.arch,
    node: facts.node,
    electron: facts.electron,
  }
}

function capabilitySection(): FoundationCapabilitySection {
  const report = createCapabilityReport()
  return {
    reportHostVersion: report.hostVersion,
    reportBasis: report.basis,
    entries: report.capabilities.map((entry) => ({
      key: entry.key,
      capId: entry.capId,
      status: entry.status,
      limits: [...entry.limits],
    })),
  }
}

/**
 * Host service registered under `decisionFlow`. The foundation status query is
 * unchanged. P2 handlers lazily share one initialized runtime (global database
 * bootstrapped once per Host generation, startup creation reconciliation) and
 * every failure crosses the boundary as a closed namespaced RemoteError.
 */
export default class DecisionFlowService extends TypertRemoteService {
  private readonly generationState: string
  private readonly hostServices: FoundationHostServices
  private readonly serviceVersion: string
  private runtimePromise: Promise<P2Runtime> | undefined

  constructor(ctx: Context) {
    super(ctx, 'decisionFlow')
    this.generationState = freshGenerationId()
    this.hostServices = resolveHostServices(this.ctx)
    this.serviceVersion = pluginVersion()
  }

  private async createRuntime(): Promise<P2Runtime> {
    // Host services are resolved on first use. During a fresh Desktop start the
    // plugin can activate before workspaceRegistry/sessionController are
    // available; capturing only facts in the constructor and resolving the
    // service instances lazily avoids caching a service-less adapter forever.
    const host = createFoundationHostAdapter(
      resolveHostServices(this.ctx),
      createCapabilityReport()
    )
    const clock = createSystemClock()
    const ids = createUuidIdGenerator()
    const digest = sha256Digest
    const store = new SafeFileStore({ clock, digest })
    const tree = new DirectoryTreeService({ store })
    const workspacePaths = new WorkspacePathService()
    const workflowDatabase = createWorkflowDatabasePort({ clock })
    const bootstrapped = await openAndBootstrapGlobalPersistence({ clock })
    if (!bootstrapped.ok) throw bootstrapped.error
    const persistence = bootstrapped.value.persistence
    const global: GlobalRepositories = {
      workflowCreations: new SqliteWorkflowCreationRepository(persistence.connection),
      workflowIndex: persistence.workflowIndex,
      sessionBindings: persistence.sessionBindings,
    }
    const unitOfWork = createUnitOfWork(persistence.connection)
    const workspaces = new WorkspaceTargetService({ host, workspacePaths, tree })
    const creation = new WorkflowCreationService({
      global,
      unitOfWork,
      workspaces,
      tree,
      workflowDatabase,
      clock,
      ids,
      digest,
    })
    const roots = new RootProvisioningService({
      global,
      workflowDatabase,
      host,
      tree,
      clock,
      ids,
      digest,
    })
    const queries = new WorkflowQueryService({ global, workflowDatabase, host, clock, ids })
    const startup = await creation.reconcilePending()
    return { creation, roots, queries, workspaces, startup: startup.ok ? startup.value : null }
  }

  private async run<TRequest, TResult>(
    input: unknown,
    validate: (input: unknown) => WorkflowRequestValidation<TRequest>,
    work: (runtime: P2Runtime, value: TRequest) => Promise<TResult>
  ): Promise<TResult> {
    const validated = validate(input)
    if (!validated.ok) {
      throw toAnyRemoteError(invalidRequestDescriptor(validated.field, validated.reason))
    }
    let runtime: P2Runtime
    try {
      let pending = this.runtimePromise
      if (pending === undefined) {
        pending = this.createRuntime()
        this.runtimePromise = pending
        void pending.catch(() => {
          if (this.runtimePromise === pending) this.runtimePromise = undefined
        })
      }
      runtime = await pending
    } catch (error) {
      if (error instanceof Error && error.name === 'AppError') {
        throw toAnyRemoteError(mapAppErrorToRemote(error as AppError))
      }
      throw toAnyRemoteError({
        code: 'decision-flow/host-unavailable',
        params: { reason: 'service-missing' },
      })
    }
    try {
      return await work(runtime, validated.value)
    } catch (error) {
      if (error instanceof Error && error.name === 'AppError') {
        throw toAnyRemoteError(mapAppErrorToRemote(error as AppError))
      }
      throw toAnyRemoteError({
        code: 'decision-flow/host-error',
        params: { operation: 'unknown', reason: 'unavailable' },
      })
    }
  }

  private unwrap<T>(
    result:
      { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AppError }
  ): T {
    if (!result.ok) throw result.error
    return result.value
  }

  /**
   * Read-only foundation status query: runtime facts, evidence-bounded
   * capability summary and renderer facts. Unknown fields, missing fields and
   * views outside the closed set fail with a namespaced error and cause no
   * mutation.
   * @param request - closed status request carrying one `view` selector.
   * @returns the closed status DTO for this Host generation.
   */
  @Remote
  async status(request: FoundationStatusRequest): Promise<FoundationStatus> {
    const validated = validateFoundationStatusRequest(request)
    if (!validated.ok) {
      throw toRemoteError(invalidRequestDescriptor(validated.field, validated.reason))
    }
    try {
      return {
        schemaVersion: FOUNDATION_REMOTE_SCHEMA_VERSION,
        generation: this.generationState,
        capturedAt: new Date().toISOString(),
        pluginVersion: this.serviceVersion,
        runtime: runtimeSection(this.hostServices),
        capabilities: capabilitySection(),
        renderer: rendererSection(),
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AppError') {
        throw toRemoteError(mapFoundationErrorToRemote(error as AppError))
      }
      throw toRemoteError(
        mapFoundationErrorToRemote(
          appError('NATIVE_OUTCOME_UNKNOWN', { operation: 'capabilities', sessionRef: null }, error)
        )
      )
    }
  }

  @Remote
  async workspaceOptions(request: WorkspaceOptionsRequest): Promise<WorkspaceOptionsResult> {
    return this.run(request, validateWorkspaceOptionsRequest, async (runtime) => {
      const options = this.unwrap(await runtime.workspaces.listOptions())
      return { options: [...options] }
    })
  }

  @Remote
  async registerWorkspaceFolder(
    request: RegisterWorkspaceFolderRequest
  ): Promise<WorkspaceFolderResult> {
    return this.run(request, validateRegisterWorkspaceFolderRequest, async (runtime, value) => {
      return this.unwrap(await runtime.workspaces.registerDedicated(value))
    })
  }

  @Remote
  async listWorkflows(request: ListWorkflowsRequest): Promise<ListWorkflowsResult> {
    return this.run(request, validateListWorkflowsRequest, async (runtime) => {
      return this.unwrap(await runtime.queries.listWorkflows())
    })
  }

  @Remote
  async openWorkflow(request: OpenWorkflowRequest): Promise<BoardProjectionDto> {
    return this.run(request, validateOpenWorkflowRequest, async (runtime, value) => {
      return this.unwrap(await runtime.queries.openWorkflow(value))
    })
  }

  @Remote
  async beginWorkflowCreation(
    request: BeginWorkflowCreationRequest
  ): Promise<WorkflowCreationPlanDto> {
    return this.run(request, validateBeginWorkflowCreationRequest, async (runtime, value) => {
      return this.unwrap(await runtime.creation.begin(value))
    })
  }

  @Remote
  async confirmWorkflowCreation(
    request: ConfirmWorkflowCreationRequest
  ): Promise<ConfirmWorkflowCreationResult> {
    return this.run(request, validateConfirmWorkflowCreationRequest, async (runtime, value) => {
      return this.unwrap(await runtime.creation.confirm(value.token))
    })
  }

  @Remote
  async createRoot(request: CreateRootRequest): Promise<RootStateDto> {
    return this.run(request, validateCreateRootRequest, async (runtime, value) => {
      return this.unwrap(await runtime.roots.createRoot(value))
    })
  }

  @Remote
  async retryRoot(request: RetryRootRequest): Promise<RootStateDto> {
    return this.run(request, validateRetryRootRequest, async (runtime, value) => {
      return this.unwrap(await runtime.roots.retryRoot(value))
    })
  }

  @Remote
  async reconcileRoot(request: ReconcileRootRequest): Promise<RootStateDto> {
    return this.run(request, validateReconcileRootRequest, async (runtime, value) => {
      return this.unwrap(await runtime.roots.reconcileRoot(value))
    })
  }

  @Remote
  async listRootCandidates(request: ListRootCandidatesRequest): Promise<RootCandidatesResult> {
    return this.run(request, validateListRootCandidatesRequest, async (runtime, value) => {
      const candidates = this.unwrap(await runtime.roots.listRootCandidates(value))
      return { candidates: [...candidates] }
    })
  }

  @Remote
  async adoptRootCandidate(request: AdoptRootCandidateRequest): Promise<RootStateDto> {
    return this.run(request, validateAdoptRootCandidateRequest, async (runtime, value) => {
      return this.unwrap(await runtime.roots.adoptRootCandidate(value))
    })
  }

  @Remote
  async getSessionStatuses(request: GetSessionStatusesRequest): Promise<SessionStatusesResult> {
    return this.run(request, validateGetSessionStatusesRequest, async (runtime, value) => {
      return this.unwrap(await runtime.queries.getSessionStatuses(value))
    })
  }

  @Remote
  async getNodeDetail(request: GetNodeDetailRequest): Promise<NodeDetailDto> {
    return this.run(request, validateGetNodeDetailRequest, async (runtime, value) => {
      return this.unwrap(await runtime.queries.getNodeDetail(value))
    })
  }
}
