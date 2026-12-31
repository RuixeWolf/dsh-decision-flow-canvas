import { CAPABILITY_KEYS, type CapabilityKey } from '../capability.js'
import { isUuid } from '../ids.js'
import type {
  BusyReason,
  CandidateGroupInvalidReason,
  CapabilityUnavailableReason,
  CrossVolumeReason,
  DatabaseCorruptReason,
  DatabaseKind,
  DecisionAnswerInvalidReason,
  FileChangedReason,
  FileIntegrityReason,
  FileIoFailureReason,
  FileIoOperation,
  FileLimitName,
  FileLinkUnsafeReason,
  FileLockedReason,
  GateKind,
  GateStaleReason,
  HandoffInvalidReason,
  HostOperation,
  ImmutableRelationField,
  InvalidRequestReason,
  LineageInvalidReason,
  MigrationFailureReason,
  NodeHealth,
  NodeMutationAction,
  NodePhase,
  OperationStatus,
  PathUnsafeReason,
  PersistenceBusyReason,
  RecoveryRequiredReason,
  RevisionEntity,
  RootProvisionFailureReason,
  RootProvisionStage,
  StagingOwnershipInvalidReason,
  TransitionEndpoint,
} from '../vocabulary.js'
import {
  BUSY_REASONS,
  CANDIDATE_GROUP_INVALID_REASONS,
  CAPABILITY_UNAVAILABLE_REASONS,
  CROSS_VOLUME_REASONS,
  DATABASE_CORRUPT_REASONS,
  DATABASE_KINDS,
  DECISION_ANSWER_INVALID_REASONS,
  FILE_CHANGED_REASONS,
  FILE_INTEGRITY_REASONS,
  FILE_IO_FAILURE_REASONS,
  FILE_IO_OPERATIONS,
  FILE_LIMIT_NAMES,
  FILE_LINK_UNSAFE_REASONS,
  FILE_LOCKED_REASONS,
  GATE_STALE_REASONS,
  HANDOFF_INVALID_REASONS,
  HOST_OPERATIONS,
  IMMUTABLE_RELATION_FIELDS,
  includesValue,
  INVALID_REQUEST_REASONS,
  LINEAGE_INVALID_REASONS,
  MIGRATION_FAILURE_REASONS,
  NODE_HEALTHS,
  NODE_MUTATION_ACTIONS,
  NODE_PHASES,
  OPERATION_STATUSES,
  PATH_UNSAFE_REASONS,
  PERSISTENCE_BUSY_REASONS,
  RECOVERY_REQUIRED_REASONS,
  REVISION_ENTITIES,
  ROOT_PROVISION_FAILURE_REASONS,
  ROOT_PROVISION_STAGES,
  STAGING_OWNERSHIP_INVALID_REASONS,
  WORKFLOW_WRITE_ACTIONS,
} from '../vocabulary.js'

/**
 * Frozen P1 error code catalogue. Codes are machine protocol and never
 * change with locale. Later changes may add codes; existing codes never
 * change meaning or spelling.
 */
export const ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_TRANSITION',
  'RELATION_IMMUTABLE',
  'LINEAGE_INVALID',
  'CANDIDATE_GROUP_INVALID',
  'CONFLICT_REVISION',
  'NODE_BUSY',
  'NODE_UNHEALTHY',
  'NODE_NOT_COMPLETED',
  'NODE_LOCKED',
  'HANDOFF_INVALID',
  'DECISION_ANSWER_INVALID',
  'UNRESOLVED_DECISIONS',
  'DECISION_READONLY',
  'GATE_STALE',
  'CAPABILITY_UNAVAILABLE',
  'PERMISSION_DENIED',
  'MISSING_NATIVE_SESSION',
  'NATIVE_OUTCOME_UNKNOWN',
  'PERSISTENCE_BUSY',
  'OPERATION_IDEMPOTENCY_CONFLICT',
  'OPERATION_STATE_INVALID',
  'RECOVERY_REQUIRED',
  'SCHEMA_VERSION_UNSUPPORTED',
  'MIGRATION_FAILED',
  'MIGRATION_CHECKSUM_MISMATCH',
  'MIGRATION_LOCK_TIMEOUT',
  'DATABASE_MISSING',
  'DATABASE_CORRUPT',
  'NATIVE_SESSION_ALREADY_BOUND',
  'BINDING_REGISTRY_INCOMPLETE',
  'PATH_UNSAFE',
  'FILE_LINK_UNSAFE',
  'FILE_LIMIT_EXCEEDED',
  'FILE_CHANGED',
  'FILE_INTEGRITY_MISMATCH',
  'FILE_LOCKED',
  'DESTINATION_EXISTS',
  'CROSS_VOLUME_UNSUPPORTED',
  'STAGING_OWNERSHIP_INVALID',
  'FILE_IO_FAILED',
  'WORKFLOW_NOT_FOUND',
  'NODE_NOT_FOUND',
  'ROOT_ALREADY_EXISTS',
  'WORKSPACE_NOT_FOUND',
  'WORKSPACE_NOT_EMPTY',
  'ROOT_PROVISIONING_FAILED',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

const ERROR_CODE_SET: ReadonlySet<string> = new Set(ERROR_CODES)

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && ERROR_CODE_SET.has(value)
}

/** Typed, safe primitive parameters for every error code. */
export interface ErrorParamsMap {
  readonly INVALID_REQUEST: {
    readonly field: string
    readonly reason: InvalidRequestReason
  }
  readonly INVALID_TRANSITION: {
    readonly from: TransitionEndpoint
    readonly to: TransitionEndpoint
  }
  readonly RELATION_IMMUTABLE: {
    readonly field: ImmutableRelationField
  }
  readonly LINEAGE_INVALID: {
    readonly reason: LineageInvalidReason
  }
  readonly CANDIDATE_GROUP_INVALID: {
    readonly reason: CandidateGroupInvalidReason
  }
  readonly CONFLICT_REVISION: {
    readonly entity: RevisionEntity
    readonly expected: number
    readonly actual: number
  }
  readonly NODE_BUSY: {
    readonly reason: BusyReason
  }
  readonly NODE_UNHEALTHY: {
    readonly health: NodeHealth
  }
  readonly NODE_NOT_COMPLETED: {
    readonly phase: NodePhase
  }
  readonly NODE_LOCKED: {
    readonly nodeId: string
    readonly action: NodeMutationAction
  }
  readonly HANDOFF_INVALID: {
    readonly reason: HandoffInvalidReason
  }
  readonly DECISION_ANSWER_INVALID: {
    readonly decisionId: string
    readonly reason: DecisionAnswerInvalidReason
  }
  readonly UNRESOLVED_DECISIONS: {
    readonly count: number
  }
  readonly DECISION_READONLY: {
    readonly decisionId: string
  }
  readonly GATE_STALE: {
    readonly gate: GateKind
    readonly reason: GateStaleReason
  }
  readonly CAPABILITY_UNAVAILABLE: {
    readonly capability: CapabilityKey
    readonly operation: HostOperation
    readonly reason: CapabilityUnavailableReason
  }
  readonly PERMISSION_DENIED: {
    readonly operation: HostOperation
  }
  readonly MISSING_NATIVE_SESSION: {
    readonly operation: HostOperation
    readonly sessionRef: string
  }
  readonly NATIVE_OUTCOME_UNKNOWN: {
    readonly operation: HostOperation
    readonly sessionRef: string | null
  }
  readonly PERSISTENCE_BUSY: {
    readonly reason: PersistenceBusyReason
  }
  readonly OPERATION_IDEMPOTENCY_CONFLICT: {
    readonly existingOperationId: string
  }
  readonly OPERATION_STATE_INVALID: {
    readonly from: OperationStatus
    readonly to: OperationStatus
  }
  readonly RECOVERY_REQUIRED: {
    readonly operationId: string
    readonly reason: RecoveryRequiredReason
  }
  readonly SCHEMA_VERSION_UNSUPPORTED: {
    readonly databaseKind: DatabaseKind
    readonly found: number
    readonly supported: number
  }
  readonly MIGRATION_FAILED: {
    readonly databaseKind: DatabaseKind
    readonly reason: MigrationFailureReason
  }
  readonly MIGRATION_CHECKSUM_MISMATCH: {
    readonly databaseKind: DatabaseKind
    readonly version: number
  }
  readonly MIGRATION_LOCK_TIMEOUT: {
    readonly databaseKind: DatabaseKind
  }
  readonly DATABASE_MISSING: {
    readonly databaseKind: DatabaseKind
  }
  readonly DATABASE_CORRUPT: {
    readonly databaseKind: DatabaseKind
    readonly reason: DatabaseCorruptReason
  }
  readonly NATIVE_SESSION_ALREADY_BOUND: {
    readonly nativeSessionId: string
  }
  readonly BINDING_REGISTRY_INCOMPLETE: {
    readonly missingRoots: number
  }
  readonly PATH_UNSAFE: {
    readonly reason: PathUnsafeReason
  }
  readonly FILE_LINK_UNSAFE: {
    readonly reason: FileLinkUnsafeReason
  }
  readonly FILE_LIMIT_EXCEEDED: {
    readonly limit: FileLimitName
    readonly actual: number
    readonly maximum: number
  }
  readonly FILE_CHANGED: {
    readonly reason: FileChangedReason
  }
  readonly FILE_INTEGRITY_MISMATCH: {
    readonly reason: FileIntegrityReason
  }
  readonly FILE_LOCKED: {
    readonly reason: FileLockedReason
  }
  readonly DESTINATION_EXISTS: {
    readonly targetPathKey: string
  }
  readonly CROSS_VOLUME_UNSUPPORTED: {
    readonly reason: CrossVolumeReason
  }
  readonly STAGING_OWNERSHIP_INVALID: {
    readonly reason: StagingOwnershipInvalidReason
  }
  readonly FILE_IO_FAILED: {
    readonly operation: FileIoOperation
    readonly reason: FileIoFailureReason
  }
  readonly WORKFLOW_NOT_FOUND: {
    readonly workflowId: string
  }
  readonly NODE_NOT_FOUND: {
    readonly nodeId: string
  }
  readonly ROOT_ALREADY_EXISTS: {
    readonly workflowId: string
  }
  readonly WORKSPACE_NOT_FOUND: {
    readonly workspaceId: string
  }
  readonly WORKSPACE_NOT_EMPTY: Record<string, never>
  readonly ROOT_PROVISIONING_FAILED: {
    readonly stage: RootProvisionStage
    readonly reason: RootProvisionFailureReason
  }
}

export type ErrorParams<C extends ErrorCode> = ErrorParamsMap[C]

export const ERROR_PARAM_KEYS: Readonly<Record<ErrorCode, readonly string[]>> = {
  INVALID_REQUEST: ['field', 'reason'],
  INVALID_TRANSITION: ['from', 'to'],
  RELATION_IMMUTABLE: ['field'],
  LINEAGE_INVALID: ['reason'],
  CANDIDATE_GROUP_INVALID: ['reason'],
  CONFLICT_REVISION: ['entity', 'expected', 'actual'],
  NODE_BUSY: ['reason'],
  NODE_UNHEALTHY: ['health'],
  NODE_NOT_COMPLETED: ['phase'],
  NODE_LOCKED: ['nodeId', 'action'],
  HANDOFF_INVALID: ['reason'],
  DECISION_ANSWER_INVALID: ['decisionId', 'reason'],
  UNRESOLVED_DECISIONS: ['count'],
  DECISION_READONLY: ['decisionId'],
  GATE_STALE: ['gate', 'reason'],
  CAPABILITY_UNAVAILABLE: ['capability', 'operation', 'reason'],
  PERMISSION_DENIED: ['operation'],
  MISSING_NATIVE_SESSION: ['operation', 'sessionRef'],
  NATIVE_OUTCOME_UNKNOWN: ['operation', 'sessionRef'],
  PERSISTENCE_BUSY: ['reason'],
  OPERATION_IDEMPOTENCY_CONFLICT: ['existingOperationId'],
  OPERATION_STATE_INVALID: ['from', 'to'],
  RECOVERY_REQUIRED: ['operationId', 'reason'],
  SCHEMA_VERSION_UNSUPPORTED: ['databaseKind', 'found', 'supported'],
  MIGRATION_FAILED: ['databaseKind', 'reason'],
  MIGRATION_CHECKSUM_MISMATCH: ['databaseKind', 'version'],
  MIGRATION_LOCK_TIMEOUT: ['databaseKind'],
  DATABASE_MISSING: ['databaseKind'],
  DATABASE_CORRUPT: ['databaseKind', 'reason'],
  NATIVE_SESSION_ALREADY_BOUND: ['nativeSessionId'],
  BINDING_REGISTRY_INCOMPLETE: ['missingRoots'],
  PATH_UNSAFE: ['reason'],
  FILE_LINK_UNSAFE: ['reason'],
  FILE_LIMIT_EXCEEDED: ['limit', 'actual', 'maximum'],
  FILE_CHANGED: ['reason'],
  FILE_INTEGRITY_MISMATCH: ['reason'],
  FILE_LOCKED: ['reason'],
  DESTINATION_EXISTS: ['targetPathKey'],
  CROSS_VOLUME_UNSUPPORTED: ['reason'],
  STAGING_OWNERSHIP_INVALID: ['reason'],
  FILE_IO_FAILED: ['operation', 'reason'],
  WORKFLOW_NOT_FOUND: ['workflowId'],
  NODE_NOT_FOUND: ['nodeId'],
  ROOT_ALREADY_EXISTS: ['workflowId'],
  WORKSPACE_NOT_FOUND: ['workspaceId'],
  WORKSPACE_NOT_EMPTY: [],
  ROOT_PROVISIONING_FAILED: ['stage', 'reason'],
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown, maxLength = 200): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}

function isOpaqueText(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{1,256}$/.test(value)
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isPositiveInt(value: unknown): value is number {
  return isNonNegativeInt(value) && value >= 1
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Safe relative path key text: no absolute/drive/backslash/control segments. */
function isPathKeyText(value: unknown): value is string {
  // A 1,024-UTF-16-unit destination can expand under Unicode case folding.
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false
  if (hasControlCharacters(value) || value.includes('\\') || value.includes(':')) return false
  return value
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        !segment.endsWith(' ') &&
        !segment.endsWith('.')
    )
}

function hasExactKeys(params: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(params)
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(params, key))
}

function isHostOperation(value: unknown): value is HostOperation {
  return includesValue(HOST_OPERATIONS, value)
}

/**
 * Runtime validation for serialized error parameters. Used by the DTO
 * boundary so an internal cause, stack, raw host message or arbitrary field
 * can never hitchhike through an error payload.
 */
export function validateErrorParams(code: ErrorCode, params: unknown): boolean {
  if (!isErrorCode(code)) return false
  if (!isRecord(params) || !hasExactKeys(params, ERROR_PARAM_KEYS[code])) return false
  switch (code) {
    case 'INVALID_REQUEST':
      return isText(params.field, 120) && includesValue(INVALID_REQUEST_REASONS, params.reason)
    case 'INVALID_TRANSITION':
      return isEndpoint(params.from) && isEndpoint(params.to)
    case 'RELATION_IMMUTABLE':
      return includesValue(IMMUTABLE_RELATION_FIELDS, params.field)
    case 'LINEAGE_INVALID':
      return includesValue(LINEAGE_INVALID_REASONS, params.reason)
    case 'CANDIDATE_GROUP_INVALID':
      return includesValue(CANDIDATE_GROUP_INVALID_REASONS, params.reason)
    case 'CONFLICT_REVISION':
      return (
        includesValue(REVISION_ENTITIES, params.entity) &&
        isNonNegativeInt(params.expected) &&
        isNonNegativeInt(params.actual)
      )
    case 'NODE_BUSY':
      return includesValue(BUSY_REASONS, params.reason)
    case 'NODE_UNHEALTHY':
      return isNodeHealth(params.health)
    case 'NODE_NOT_COMPLETED':
      return isNodePhase(params.phase)
    case 'NODE_LOCKED':
      return isUuid(params.nodeId) && includesValue(NODE_MUTATION_ACTIONS, params.action)
    case 'HANDOFF_INVALID':
      return includesValue(HANDOFF_INVALID_REASONS, params.reason)
    case 'DECISION_ANSWER_INVALID':
      return (
        isUuid(params.decisionId) && includesValue(DECISION_ANSWER_INVALID_REASONS, params.reason)
      )
    case 'UNRESOLVED_DECISIONS':
      return isNonNegativeInt(params.count) && params.count >= 1
    case 'DECISION_READONLY':
      return isUuid(params.decisionId)
    case 'GATE_STALE':
      return (
        (params.gate === 'implementation' || params.gate === 'acceptance') &&
        includesValue(GATE_STALE_REASONS, params.reason)
      )
    case 'CAPABILITY_UNAVAILABLE':
      return (
        includesValue(CAPABILITY_KEYS, params.capability) &&
        isHostOperation(params.operation) &&
        includesValue(CAPABILITY_UNAVAILABLE_REASONS, params.reason)
      )
    case 'PERMISSION_DENIED':
      return isHostOperation(params.operation)
    case 'MISSING_NATIVE_SESSION':
      return isHostOperation(params.operation) && isOpaqueText(params.sessionRef)
    case 'NATIVE_OUTCOME_UNKNOWN':
      return (
        isHostOperation(params.operation) &&
        (params.sessionRef === null || isOpaqueText(params.sessionRef))
      )
    case 'PERSISTENCE_BUSY':
      return includesValue(PERSISTENCE_BUSY_REASONS, params.reason)
    case 'OPERATION_IDEMPOTENCY_CONFLICT':
      return isUuid(params.existingOperationId)
    case 'OPERATION_STATE_INVALID':
      return (
        includesValue(OPERATION_STATUSES, params.from) &&
        includesValue(OPERATION_STATUSES, params.to)
      )
    case 'RECOVERY_REQUIRED':
      return isUuid(params.operationId) && includesValue(RECOVERY_REQUIRED_REASONS, params.reason)
    case 'SCHEMA_VERSION_UNSUPPORTED':
      return (
        includesValue(DATABASE_KINDS, params.databaseKind) &&
        isNonNegativeInt(params.found) &&
        isNonNegativeInt(params.supported) &&
        params.found > params.supported
      )
    case 'MIGRATION_FAILED':
      return (
        includesValue(DATABASE_KINDS, params.databaseKind) &&
        includesValue(MIGRATION_FAILURE_REASONS, params.reason)
      )
    case 'MIGRATION_CHECKSUM_MISMATCH':
      return (
        includesValue(DATABASE_KINDS, params.databaseKind) &&
        isNonNegativeInt(params.version) &&
        params.version >= 1
      )
    case 'MIGRATION_LOCK_TIMEOUT':
      return includesValue(DATABASE_KINDS, params.databaseKind)
    case 'DATABASE_MISSING':
      return includesValue(DATABASE_KINDS, params.databaseKind)
    case 'DATABASE_CORRUPT':
      return (
        includesValue(DATABASE_KINDS, params.databaseKind) &&
        includesValue(DATABASE_CORRUPT_REASONS, params.reason)
      )
    case 'NATIVE_SESSION_ALREADY_BOUND':
      return isOpaqueText(params.nativeSessionId)
    case 'BINDING_REGISTRY_INCOMPLETE':
      return isNonNegativeInt(params.missingRoots)
    case 'PATH_UNSAFE':
      return includesValue(PATH_UNSAFE_REASONS, params.reason)
    case 'FILE_LINK_UNSAFE':
      return includesValue(FILE_LINK_UNSAFE_REASONS, params.reason)
    case 'FILE_LIMIT_EXCEEDED':
      return (
        includesValue(FILE_LIMIT_NAMES, params.limit) &&
        isNonNegativeInt(params.actual) &&
        isPositiveInt(params.maximum) &&
        params.actual > params.maximum
      )
    case 'FILE_CHANGED':
      return includesValue(FILE_CHANGED_REASONS, params.reason)
    case 'FILE_INTEGRITY_MISMATCH':
      return includesValue(FILE_INTEGRITY_REASONS, params.reason)
    case 'FILE_LOCKED':
      return includesValue(FILE_LOCKED_REASONS, params.reason)
    case 'DESTINATION_EXISTS':
      return isPathKeyText(params.targetPathKey)
    case 'CROSS_VOLUME_UNSUPPORTED':
      return includesValue(CROSS_VOLUME_REASONS, params.reason)
    case 'STAGING_OWNERSHIP_INVALID':
      return includesValue(STAGING_OWNERSHIP_INVALID_REASONS, params.reason)
    case 'FILE_IO_FAILED':
      return (
        includesValue(FILE_IO_OPERATIONS, params.operation) &&
        includesValue(FILE_IO_FAILURE_REASONS, params.reason)
      )
    case 'WORKFLOW_NOT_FOUND':
      return isUuid(params.workflowId)
    case 'NODE_NOT_FOUND':
      return isUuid(params.nodeId)
    case 'ROOT_ALREADY_EXISTS':
      return isUuid(params.workflowId)
    case 'WORKSPACE_NOT_FOUND':
      return isText(params.workspaceId, 256)
    case 'WORKSPACE_NOT_EMPTY':
      return true
    case 'ROOT_PROVISIONING_FAILED':
      return (
        includesValue(ROOT_PROVISION_STAGES, params.stage) &&
        includesValue(ROOT_PROVISION_FAILURE_REASONS, params.reason)
      )
  }
}

function isNodePhase(value: unknown): value is NodePhase {
  return includesValue(NODE_PHASES, value)
}

function isNodeHealth(value: unknown): value is NodeHealth {
  return includesValue(NODE_HEALTHS, value)
}

function isEndpoint(value: unknown): value is TransitionEndpoint {
  return (
    isNodePhase(value) ||
    value === 'workflow:active' ||
    value === 'workflow:completed' ||
    includesValue(WORKFLOW_WRITE_ACTIONS, value)
  )
}
