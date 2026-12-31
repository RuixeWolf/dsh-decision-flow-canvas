/**
 * Browser-safe, closed DTOs and request validation of the P2 workflow Remote
 * boundary (workflow-management, session-integration, session-graph).
 *
 * Every type here is plain JSON data. Absolute user paths appear only as the
 * server-resolved display values (`mainDirectory`, `workRoot`) returned for the
 * user's explicit confirmation; business identifiers and safe enum values
 * otherwise. Raw host exceptions, SQL and user content never cross the wire.
 */
import {
  NATIVE_SESSION_STATUS_KINDS,
  NODE_HEALTHS,
  NODE_PHASES,
  READ_ONLY_POSTURES,
  ROOT_PROVISION_STAGES,
  WORKFLOW_CREATION_STATES,
  WORKFLOW_LIFECYCLES,
  type EdgeKind,
  type GateMode,
  type NativeSessionStatusKind,
  type NodeHealth,
  type NodePhase,
  type ReadOnlyPosture,
  type RootProvisionStage,
  type WorkflowCreationState,
  type WorkflowLifecycle,
} from '../vocabulary.js'

/** Maximum accepted idempotency key length. */
export const MAX_IDEMPOTENCY_KEY = 200
/** Maximum accepted workflow/stage title length. */
export const MAX_TITLE_LENGTH = 200
/** Maximum accepted description/goal length. */
export const MAX_DESCRIPTION_LENGTH = 4000
/** Maximum accepted stage count. */
export const MAX_STAGES = 20
/** Maximum accepted stage name length. */
export const MAX_STAGE_NAME_LENGTH = 80
/** Maximum accepted root constraints. */
export const MAX_CONSTRAINTS = 20
/** Maximum accepted single constraint length. */
export const MAX_CONSTRAINT_LENGTH = 500

export interface WorkspaceOptionDto {
  readonly workspaceId: string
  readonly title: string | null
  readonly mainDirectory: string
}
export interface WorkspaceOptionsRequest {
  readonly _view: 'options'
}
export interface WorkspaceOptionsResult {
  readonly options: readonly WorkspaceOptionDto[]
}

export interface RegisterWorkspaceFolderRequest {
  readonly directory: string
  readonly title: string | null
}
export interface WorkspaceFolderResult {
  readonly workspaceId: string
  readonly title: string | null
  readonly mainDirectory: string
  readonly created: boolean
}

export interface WorkflowListItemDto {
  readonly workflowId: string
  readonly workspaceId: string
  readonly title: string | null
  readonly lifecycle: WorkflowLifecycle | null
  readonly modifiedAt: string | null
  readonly lastOpenedAt: string | null
  readonly updatedAt: string
}
export interface ListWorkflowsRequest {
  readonly _view: 'all'
}
export interface ListWorkflowsResult {
  readonly workflows: readonly WorkflowListItemDto[]
}

export interface StageDto {
  readonly stageId: string
  readonly name: string
  readonly orderIndex: number
}

export interface WorkflowMetadataDto {
  readonly workflowId: string
  readonly workspaceId: string
  readonly title: string
  readonly description: string
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly lifecycle: WorkflowLifecycle
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly modifiedAt: string
  readonly workRoot: string
}

export type NativeBindingState = 'unbound' | 'reserved' | 'bound' | 'unverified'

export interface BoardNodeDto {
  readonly nodeId: string
  readonly groupId: string
  readonly stageId: string | null
  readonly parentNodeId: string | null
  readonly sourceNodeId: string | null
  readonly title: string
  readonly goal: string
  readonly constraints: readonly string[]
  readonly copyMode: 'root' | 'dispatch' | 'compact' | 'native_fork'
  readonly phase: NodePhase
  readonly health: NodeHealth
  readonly preferred: boolean
  readonly nativeSessionId: string | null
  readonly nativeBinding: NativeBindingState
  readonly createdAt: string
  readonly updatedAt: string
}

export interface BoardEdgeDto {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly kind: EdgeKind
}

export interface BoardProjectionDto {
  readonly workflow: WorkflowMetadataDto
  readonly stages: readonly StageDto[]
  readonly nodes: readonly BoardNodeDto[]
  readonly edges: readonly BoardEdgeDto[]
  readonly rootNodeId: string | null
}

export interface OpenWorkflowRequest {
  readonly workflowId: string
  readonly workspaceId: string
}

export interface BeginWorkflowCreationRequest {
  readonly idempotencyKey: string
  readonly workspaceId: string
  readonly title: string
  readonly description: string
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly stages: readonly string[]
}

export interface WorkflowCreationPlanDto {
  readonly workflowId: string
  readonly token: string
  readonly workspaceId: string
  readonly workspaceTitle: string | null
  readonly workRoot: string
  readonly title: string
  readonly description: string
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly stages: readonly string[]
}

export interface ConfirmWorkflowCreationRequest {
  readonly token: string
}

export interface ConfirmWorkflowCreationResult {
  readonly workflowId: string
  readonly workspaceId: string
  readonly workRoot: string
  readonly title: string
  readonly alreadyExisted: boolean
}

export interface CreateRootRequest {
  readonly workflowId: string
  readonly workspaceId: string
  readonly idempotencyKey: string
  readonly title: string
  readonly goal: string
  readonly constraints: readonly string[]
  readonly stageId: string | null
}

export interface RetryRootRequest {
  readonly workflowId: string
  readonly workspaceId: string
  readonly nodeId: string
  readonly idempotencyKey: string
  readonly confirmNotCreated: boolean
}

export interface ReconcileRootRequest {
  readonly workflowId: string
  readonly workspaceId: string
}

export interface ListRootCandidatesRequest {
  readonly workflowId: string
  readonly workspaceId: string
}

export interface AdoptRootCandidateRequest {
  readonly workflowId: string
  readonly workspaceId: string
  readonly nodeId: string
  readonly candidateSessionId: string
  readonly idempotencyKey: string
}

export interface RootNodeDto {
  readonly nodeId: string
  readonly title: string
  readonly goal: string
  readonly constraints: readonly string[]
  readonly stageId: string | null
  readonly phase: NodePhase
  readonly health: NodeHealth
  readonly nativeSessionId: string | null
}

export interface RootOperationDto {
  readonly operationId: string | null
  readonly state: 'pending' | 'in_progress' | 'succeeded' | 'failed' | 'recovery_required' | null
  readonly lastErrorCode: string | null
  readonly lastErrorParams: Readonly<Record<string, string | number | boolean | null>>
  readonly stage: RootProvisionStage | null
  readonly nativeRefKnown: boolean
}

export interface RootRecoveryDto {
  readonly inProgress: boolean
  /** `none` = no action; `direct` = explicit retry may reuse the same root; `confirm_not_created` = requires the user's confirmation. */
  readonly retry: 'none' | 'direct' | 'confirm_not_created'
  readonly resumeKnownSession: boolean
  readonly adoptable: boolean
}

export interface RootStateDto {
  readonly root: RootNodeDto | null
  readonly operation: RootOperationDto | null
  readonly recovery: RootRecoveryDto
  readonly ready: boolean
}

export interface RootCandidateDto {
  readonly sessionId: string
  readonly running: boolean
  readonly blank: boolean
  readonly agentAvailable: boolean
  readonly updatedAt: number
}

export interface RootCandidatesResult {
  readonly candidates: readonly RootCandidateDto[]
}

export interface NodeSessionDto {
  readonly nativeSessionId: string | null
  readonly binding: NativeBindingState
  readonly status: NativeSessionStatusKind
  readonly available: boolean
  readonly readOnly: ReadOnlyPosture
  readonly drift: boolean
}

export interface NodeSessionStatusDto extends NodeSessionDto {
  readonly nodeId: string
}

export interface GetSessionStatusesRequest {
  readonly workflowId: string
  readonly workspaceId: string
  readonly nodeIds: readonly string[]
}

export interface SessionStatusesResult {
  readonly statuses: readonly NodeSessionStatusDto[]
}

export interface GetNodeDetailRequest {
  readonly workflowId: string
  readonly workspaceId: string
  readonly nodeId: string
}

export interface NodeDetailDto {
  readonly node: BoardNodeDto
  readonly stageName: string | null
  readonly session: NodeSessionDto
  readonly createdAt: string
  readonly updatedAt: string
  readonly guardNotice: 'p2_not_p4_guard'
}

/** Closed machine rejection reason of an invalid P2 Remote request. */
export type WorkflowRequestRejection =
  'not-object' | 'unknown-field' | 'missing-field' | 'invalid-value' | 'too-long'

export type WorkflowRequestValidation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: WorkflowRequestRejection }

export const NATIVE_SESSION_STATUSES_ALL = NATIVE_SESSION_STATUS_KINDS
export const READ_ONLY_POSTURES_ALL = READ_ONLY_POSTURES
export const ROOT_PROVISION_STAGES_ALL = ROOT_PROVISION_STAGES
export const WORKFLOW_CREATION_STATES_ALL = WORKFLOW_CREATION_STATES
export const NODE_PHASES_ALL = NODE_PHASES
export const NODE_HEALTHS_ALL = NODE_HEALTHS
export const WORKFLOW_LIFECYCLES_ALL = WORKFLOW_LIFECYCLES
export type { NativeSessionStatusKind, ReadOnlyPosture, RootProvisionStage, WorkflowCreationState }

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OPAQUE_SESSION_PATTERN = /^[\x21-\x7e]{1,256}$/

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail<T>(field: string, reason: WorkflowRequestRejection): WorkflowRequestValidation<T> {
  return { ok: false, field: field.slice(0, 60), reason }
}

function checkKeys(
  input: Record<string, unknown>,
  allowed: readonly string[]
): { readonly field: string; readonly reason: WorkflowRequestRejection } | null {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) return { field: key, reason: 'unknown-field' }
  }
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) return { field: key, reason: 'missing-field' }
  }
  return null
}

export function isUuidText(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export function isSafeIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_IDEMPOTENCY_KEY &&
    !hasControlCharacters(value)
  )
}

export function isSafeSessionIdText(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE_SESSION_PATTERN.test(value)
}

function isWorkspaceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !hasControlCharacters(value)
  )
}

function isGateMode(value: unknown): value is GateMode {
  return value === 'manual' || value === 'automatic'
}

function isTextMax(value: unknown, max: number, allowEmpty: boolean): value is string {
  return (
    typeof value === 'string' &&
    value.length <= max &&
    (allowEmpty || value.trim().length > 0) &&
    !hasControlCharacters(value)
  )
}

function isAbsoluteDisplayPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1000 &&
    !hasControlCharacters(value) &&
    (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'))
  )
}

function requireField<T>(
  record: Record<string, unknown>,
  key: string,
  guard: (value: unknown) => boolean
):
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: WorkflowRequestRejection } {
  const value = record[key]
  if (!guard(value)) return { ok: false, reason: 'invalid-value' }
  return { ok: true, value: value as T }
}

/** Normalizes a user-supplied stage name for duplicate detection only. */
export function stageNameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase()
}

/**
 * Validates workflow metadata fields shared by begin and confirm-time checks.
 * Returns a safe field name and reason; no user value is echoed.
 */
export function validateWorkflowMetadata(
  input: Record<string, unknown>
):
  | { readonly ok: true }
  | { readonly ok: false; readonly field: string; readonly reason: WorkflowRequestRejection } {
  const title = input['title']
  const description = input['description']
  const implementationMode = input['implementationMode']
  const acceptanceMode = input['acceptanceMode']
  const stages = input['stages']
  if (!isTextMax(title, MAX_TITLE_LENGTH, false))
    return { ok: false, field: 'title', reason: 'invalid-value' }
  if (!isTextMax(description, MAX_DESCRIPTION_LENGTH, true)) {
    return { ok: false, field: 'description', reason: 'invalid-value' }
  }
  if (!isGateMode(implementationMode)) {
    return { ok: false, field: 'implementationMode', reason: 'invalid-value' }
  }
  if (!isGateMode(acceptanceMode))
    return { ok: false, field: 'acceptanceMode', reason: 'invalid-value' }
  if (!Array.isArray(stages) || stages.length > MAX_STAGES) {
    return { ok: false, field: 'stages', reason: 'invalid-value' }
  }
  const seen = new Set<string>()
  for (const stage of stages) {
    if (!isTextMax(stage, MAX_STAGE_NAME_LENGTH, false)) {
      return { ok: false, field: 'stages', reason: 'invalid-value' }
    }
    const key = stageNameKey(stage)
    if (seen.has(key)) return { ok: false, field: 'stages', reason: 'invalid-value' }
    seen.add(key)
  }
  return { ok: true }
}

/** Validates optional root constraints: closed count/length, non-empty items. */
export function validateConstraints(
  constraints: unknown
):
  | { readonly ok: true }
  | { readonly ok: false; readonly field: string; readonly reason: WorkflowRequestRejection } {
  if (!Array.isArray(constraints) || constraints.length > MAX_CONSTRAINTS) {
    return { ok: false, field: 'constraints', reason: 'invalid-value' }
  }
  for (const item of constraints) {
    if (!isTextMax(item, MAX_CONSTRAINT_LENGTH, false)) {
      return { ok: false, field: 'constraints', reason: 'invalid-value' }
    }
  }
  return { ok: true }
}

export function validateWorkspaceOptionsRequest(
  input: unknown
): WorkflowRequestValidation<WorkspaceOptionsRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['_view'])
  if (problem !== null) return fail(problem.field, problem.reason)
  if (input._view !== 'options') return fail('_view', 'invalid-value')
  return { ok: true, value: { _view: 'options' } }
}

export function validateRegisterWorkspaceFolderRequest(
  input: unknown
): WorkflowRequestValidation<RegisterWorkspaceFolderRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['directory', 'title'])
  if (problem !== null) return fail(problem.field, problem.reason)
  const directory = requireField<string>(input, 'directory', (value) =>
    isAbsoluteDisplayPath(value)
  )
  if (!directory.ok) return fail('directory', directory.reason)
  if (input.title !== null && input.title !== undefined) {
    if (!isTextMax(input.title, MAX_TITLE_LENGTH, false)) return fail('title', 'invalid-value')
  }
  const title = typeof input.title === 'string' ? input.title : null
  return { ok: true, value: { directory: directory.value, title } }
}

export function validateListWorkflowsRequest(
  input: unknown
): WorkflowRequestValidation<ListWorkflowsRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['_view'])
  if (problem !== null) return fail(problem.field, problem.reason)
  if (input._view !== 'all') return fail('_view', 'invalid-value')
  return { ok: true, value: { _view: 'all' } }
}

export function validateOpenWorkflowRequest(
  input: unknown
): WorkflowRequestValidation<OpenWorkflowRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['workflowId', 'workspaceId'])
  if (problem !== null) return fail(problem.field, problem.reason)
  if (!isUuidText(input.workflowId)) return fail('workflowId', 'invalid-value')
  if (!isWorkspaceId(input.workspaceId)) return fail('workspaceId', 'invalid-value')
  return { ok: true, value: { workflowId: input.workflowId, workspaceId: input.workspaceId } }
}

export function validateBeginWorkflowCreationRequest(
  input: unknown
): WorkflowRequestValidation<BeginWorkflowCreationRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, [
    'idempotencyKey',
    'workspaceId',
    'title',
    'description',
    'implementationMode',
    'acceptanceMode',
    'stages',
  ])
  if (problem !== null) return fail(problem.field, problem.reason)
  if (!isSafeIdempotencyKey(input.idempotencyKey)) return fail('idempotencyKey', 'invalid-value')
  if (!isWorkspaceId(input.workspaceId)) return fail('workspaceId', 'invalid-value')
  const metadata = validateWorkflowMetadata(input)
  if (!metadata.ok) return fail(metadata.field, metadata.reason)
  return {
    ok: true,
    value: {
      idempotencyKey: input.idempotencyKey,
      workspaceId: input.workspaceId,
      title: input.title as string,
      description: input.description as string,
      implementationMode: input.implementationMode as GateMode,
      acceptanceMode: input.acceptanceMode as GateMode,
      stages: [...(input.stages as string[])],
    },
  }
}

export function validateConfirmWorkflowCreationRequest(
  input: unknown
): WorkflowRequestValidation<ConfirmWorkflowCreationRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['token'])
  if (problem !== null) return fail(problem.field, problem.reason)
  if (!isUuidText(input.token)) return fail('token', 'invalid-value')
  return { ok: true, value: { token: input.token } }
}

function validateWorkflowRef(input: Record<string, unknown>): string | null {
  if (!isUuidText(input.workflowId)) return 'workflowId'
  if (!isWorkspaceId(input.workspaceId)) return 'workspaceId'
  return null
}

export function validateCreateRootRequest(
  input: unknown
): WorkflowRequestValidation<CreateRootRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, [
    'workflowId',
    'workspaceId',
    'idempotencyKey',
    'title',
    'goal',
    'constraints',
    'stageId',
  ])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  if (!isSafeIdempotencyKey(input.idempotencyKey)) return fail('idempotencyKey', 'invalid-value')
  if (!isTextMax(input.title, MAX_TITLE_LENGTH, false)) return fail('title', 'invalid-value')
  if (!isTextMax(input.goal, MAX_DESCRIPTION_LENGTH, false)) return fail('goal', 'invalid-value')
  const constraints = validateConstraints(input.constraints)
  if (!constraints.ok) return fail(constraints.field, constraints.reason)
  if (input.stageId !== null && !isUuidText(input.stageId)) return fail('stageId', 'invalid-value')
  return {
    ok: true,
    value: {
      workflowId: input.workflowId as string,
      workspaceId: input.workspaceId as string,
      idempotencyKey: input.idempotencyKey,
      title: input.title as string,
      goal: input.goal as string,
      constraints: [...(input.constraints as string[])],
      stageId: (input.stageId as string | null) ?? null,
    },
  }
}

export function validateRetryRootRequest(
  input: unknown
): WorkflowRequestValidation<RetryRootRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, [
    'workflowId',
    'workspaceId',
    'nodeId',
    'idempotencyKey',
    'confirmNotCreated',
  ])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  if (!isUuidText(input.nodeId)) return fail('nodeId', 'invalid-value')
  if (!isSafeIdempotencyKey(input.idempotencyKey)) return fail('idempotencyKey', 'invalid-value')
  if (typeof input.confirmNotCreated !== 'boolean')
    return fail('confirmNotCreated', 'invalid-value')
  return {
    ok: true,
    value: {
      workflowId: input.workflowId as string,
      workspaceId: input.workspaceId as string,
      nodeId: input.nodeId as string,
      idempotencyKey: input.idempotencyKey,
      confirmNotCreated: input.confirmNotCreated,
    },
  }
}

export function validateReconcileRootRequest(
  input: unknown
): WorkflowRequestValidation<ReconcileRootRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['workflowId', 'workspaceId'])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  return {
    ok: true,
    value: { workflowId: input.workflowId as string, workspaceId: input.workspaceId as string },
  }
}

export function validateListRootCandidatesRequest(
  input: unknown
): WorkflowRequestValidation<ListRootCandidatesRequest> {
  return validateReconcileRootRequest(input)
}

export function validateAdoptRootCandidateRequest(
  input: unknown
): WorkflowRequestValidation<AdoptRootCandidateRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, [
    'workflowId',
    'workspaceId',
    'nodeId',
    'candidateSessionId',
    'idempotencyKey',
  ])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  if (!isUuidText(input.nodeId)) return fail('nodeId', 'invalid-value')
  if (!isSafeSessionIdText(input.candidateSessionId))
    return fail('candidateSessionId', 'invalid-value')
  if (!isSafeIdempotencyKey(input.idempotencyKey)) return fail('idempotencyKey', 'invalid-value')
  return {
    ok: true,
    value: {
      workflowId: input.workflowId as string,
      workspaceId: input.workspaceId as string,
      nodeId: input.nodeId as string,
      candidateSessionId: input.candidateSessionId,
      idempotencyKey: input.idempotencyKey,
    },
  }
}

export function validateGetSessionStatusesRequest(
  input: unknown
): WorkflowRequestValidation<GetSessionStatusesRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['workflowId', 'workspaceId', 'nodeIds'])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  if (!Array.isArray(input.nodeIds) || input.nodeIds.length > 200)
    return fail('nodeIds', 'invalid-value')
  if (!input.nodeIds.every((id) => isUuidText(id))) return fail('nodeIds', 'invalid-value')
  return {
    ok: true,
    value: {
      workflowId: input.workflowId as string,
      workspaceId: input.workspaceId as string,
      nodeIds: [...(input.nodeIds as string[])],
    },
  }
}

export function validateGetNodeDetailRequest(
  input: unknown
): WorkflowRequestValidation<GetNodeDetailRequest> {
  if (!isRecord(input)) return fail('$', 'not-object')
  const problem = checkKeys(input, ['workflowId', 'workspaceId', 'nodeId'])
  if (problem !== null) return fail(problem.field, problem.reason)
  const ref = validateWorkflowRef(input)
  if (ref !== null) return fail(ref, 'invalid-value')
  if (!isUuidText(input.nodeId)) return fail('nodeId', 'invalid-value')
  return {
    ok: true,
    value: {
      workflowId: input.workflowId as string,
      workspaceId: input.workspaceId as string,
      nodeId: input.nodeId as string,
    },
  }
}

/** Maps a project error code to a stable namespaced P2 Remote error code. */
export type P2RemoteErrorCode =
  | 'decision-flow/workflow-not-found'
  | 'decision-flow/node-not-found'
  | 'decision-flow/root-already-exists'
  | 'decision-flow/workspace-not-found'
  | 'decision-flow/workspace-not-empty'
  | 'decision-flow/operation-conflict'
  | 'decision-flow/recovery-required'
  | 'decision-flow/binding-registry-incomplete'
  | 'decision-flow/native-session-already-bound'
  | 'decision-flow/root-provisioning-failed'
  | 'decision-flow/storage-error'
  | 'decision-flow/unsafe-path'
  | 'decision-flow/destination-exists'
  | 'decision-flow/conflict'
  | 'decision-flow/unavailable'
  | 'decision-flow/persistence-busy'
