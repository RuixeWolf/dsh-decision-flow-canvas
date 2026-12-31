/**
 * Client-side access to the P2 workflow Remote methods. The Client never
 * touches a database, filesystem or generic HTTP surface; every call goes
 * through the generated `remote.decisionFlow` namespace and maps failures to a
 * stable code plus safe params. No raw host exception crosses into UI state.
 */
import type {
  AdoptRootCandidateRequest,
  BeginWorkflowCreationRequest,
  BoardProjectionDto,
  ConfirmWorkflowCreationRequest,
  ConfirmWorkflowCreationResult,
  CreateRootRequest,
  GetNodeDetailRequest,
  GetSessionStatusesRequest,
  ListRootCandidatesRequest,
  ListWorkflowsResult,
  NodeDetailDto,
  OpenWorkflowRequest,
  ReconcileRootRequest,
  RegisterWorkspaceFolderRequest,
  RetryRootRequest,
  RootCandidatesResult,
  RootStateDto,
  SessionStatusesResult,
  WorkflowCreationPlanDto,
  WorkspaceFolderResult,
  WorkspaceOptionsRequest,
  WorkspaceOptionsResult,
} from '../shared/remote/workflow.js'

export interface WorkflowRemoteFailure {
  readonly code: string
  readonly details?: Readonly<Record<string, unknown>>
}

export type WorkflowRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: WorkflowRemoteFailure }

/** Structural generated namespace for the P2 Remote methods. */
export interface WorkflowRemoteNamespace {
  workspaceOptions(
    request: WorkspaceOptionsRequest
  ): Promise<WorkflowRemoteResult<WorkspaceOptionsResult>>
  registerWorkspaceFolder(
    request: RegisterWorkspaceFolderRequest
  ): Promise<WorkflowRemoteResult<WorkspaceFolderResult>>
  listWorkflows(request: {
    readonly _view: 'all'
  }): Promise<WorkflowRemoteResult<ListWorkflowsResult>>
  openWorkflow(request: OpenWorkflowRequest): Promise<WorkflowRemoteResult<BoardProjectionDto>>
  beginWorkflowCreation(
    request: BeginWorkflowCreationRequest
  ): Promise<WorkflowRemoteResult<WorkflowCreationPlanDto>>
  confirmWorkflowCreation(
    request: ConfirmWorkflowCreationRequest
  ): Promise<WorkflowRemoteResult<ConfirmWorkflowCreationResult>>
  createRoot(request: CreateRootRequest): Promise<WorkflowRemoteResult<RootStateDto>>
  retryRoot(request: RetryRootRequest): Promise<WorkflowRemoteResult<RootStateDto>>
  reconcileRoot(request: ReconcileRootRequest): Promise<WorkflowRemoteResult<RootStateDto>>
  listRootCandidates(
    request: ListRootCandidatesRequest
  ): Promise<WorkflowRemoteResult<RootCandidatesResult>>
  adoptRootCandidate(
    request: AdoptRootCandidateRequest
  ): Promise<WorkflowRemoteResult<RootStateDto>>
  getSessionStatuses(
    request: GetSessionStatusesRequest
  ): Promise<WorkflowRemoteResult<SessionStatusesResult>>
  getNodeDetail(request: GetNodeDetailRequest): Promise<WorkflowRemoteResult<NodeDetailDto>>
}

/** Sanitized client error; carries only a stable code and safe params. */
export class WorkflowClientError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>

  constructor(code: string, details: Readonly<Record<string, unknown>> = {}) {
    super(code)
    this.name = 'WorkflowClientError'
    this.code = code
    this.details = details
  }
}

function safeDetails(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (
      typeof item === 'string' ||
      typeof item === 'number' ||
      typeof item === 'boolean' ||
      item === null
    ) {
      output[key] = item
    }
  }
  return output
}

export function workflowErrorOf(error: unknown): WorkflowClientError {
  if (error instanceof WorkflowClientError) return error
  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown; details?: unknown }
    if (typeof record.code === 'string' && record.code.length > 0) {
      return new WorkflowClientError(record.code, safeDetails(record.details))
    }
  }
  return new WorkflowClientError('decision-flow/host-error')
}

/** Public P2 Client API consumed by the workbench components and tests. */
export interface WorkflowClientApi {
  workspaceOptions(): Promise<WorkspaceOptionsResult>
  registerWorkspaceFolder(request: RegisterWorkspaceFolderRequest): Promise<WorkspaceFolderResult>
  listWorkflows(): Promise<ListWorkflowsResult>
  openWorkflow(request: OpenWorkflowRequest): Promise<BoardProjectionDto>
  beginWorkflowCreation(request: BeginWorkflowCreationRequest): Promise<WorkflowCreationPlanDto>
  confirmWorkflowCreation(
    request: ConfirmWorkflowCreationRequest
  ): Promise<ConfirmWorkflowCreationResult>
  createRoot(request: CreateRootRequest): Promise<RootStateDto>
  retryRoot(request: RetryRootRequest): Promise<RootStateDto>
  reconcileRoot(request: ReconcileRootRequest): Promise<RootStateDto>
  listRootCandidates(request: ListRootCandidatesRequest): Promise<RootCandidatesResult>
  adoptRootCandidate(request: AdoptRootCandidateRequest): Promise<RootStateDto>
  getSessionStatuses(request: GetSessionStatusesRequest): Promise<SessionStatusesResult>
  getNodeDetail(request: GetNodeDetailRequest): Promise<NodeDetailDto>
}

/**
 * Creates the P2 Client API over a namespace resolver. A missing namespace or
 * an unexpected thrown value never leaks raw details into UI state.
 */
export function createWorkflowClientApi(
  namespace: () => WorkflowRemoteNamespace | undefined
): WorkflowClientApi {
  const call = async <T>(
    run: (ns: WorkflowRemoteNamespace) => Promise<WorkflowRemoteResult<T>>
  ): Promise<T> => {
    const resolved = namespace()
    if (resolved === undefined) throw new WorkflowClientError('decision-flow/unavailable')
    let result: WorkflowRemoteResult<T>
    try {
      result = await run(resolved)
    } catch (error) {
      if (error instanceof WorkflowClientError) throw error
      throw new WorkflowClientError('decision-flow/host-error')
    }
    if (typeof result !== 'object' || result === null) {
      throw new WorkflowClientError('decision-flow/host-error')
    }
    if (!result.ok) {
      const code =
        typeof result.error?.code === 'string' && result.error.code.length > 0
          ? result.error.code
          : 'decision-flow/host-error'
      throw new WorkflowClientError(code, safeDetails(result.error?.details))
    }
    if (result.value === undefined || result.value === null) {
      throw new WorkflowClientError('decision-flow/host-error')
    }
    return result.value
  }
  return {
    workspaceOptions: () => call((ns) => ns.workspaceOptions({ _view: 'options' })),
    registerWorkspaceFolder: (request) => call((ns) => ns.registerWorkspaceFolder(request)),
    listWorkflows: () => call((ns) => ns.listWorkflows({ _view: 'all' })),
    openWorkflow: (request) => call((ns) => ns.openWorkflow(request)),
    beginWorkflowCreation: (request) => call((ns) => ns.beginWorkflowCreation(request)),
    confirmWorkflowCreation: (request) => call((ns) => ns.confirmWorkflowCreation(request)),
    createRoot: (request) => call((ns) => ns.createRoot(request)),
    retryRoot: (request) => call((ns) => ns.retryRoot(request)),
    reconcileRoot: (request) => call((ns) => ns.reconcileRoot(request)),
    listRootCandidates: (request) => call((ns) => ns.listRootCandidates(request)),
    adoptRootCandidate: (request) => call((ns) => ns.adoptRootCandidate(request)),
    getSessionStatuses: (request) => call((ns) => ns.getSessionStatuses(request)),
    getNodeDetail: (request) => call((ns) => ns.getNodeDetail(request)),
  }
}
