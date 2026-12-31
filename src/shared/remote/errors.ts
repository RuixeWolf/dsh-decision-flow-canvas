/**
 * Namespaced error mapping of the foundation Remote boundary.
 *
 * Pure, browser-safe mapping from project errors to stable `decision-flow/*`
 * Remote failures. Raw host messages, stacks, SQL, absolute paths and user
 * content never enter the mapped descriptor; only closed enum-like values do.
 */
import type { ErrorParamsMap } from '../errors/error-codes.js'

/** Closed set of Remote error codes exposed by the foundation namespace. */
export const FOUNDATION_REMOTE_ERROR_CODES = [
  'decision-flow/capability-unavailable',
  'decision-flow/invalid-request',
  'decision-flow/host-unavailable',
  'decision-flow/host-error',
  'decision-flow/stale-response',
] as const
/** One namespaced Remote error code. */
export type FoundationRemoteErrorCode = (typeof FOUNDATION_REMOTE_ERROR_CODES)[number]

/** Safe params of `decision-flow/capability-unavailable`. */
export interface FoundationCapabilityUnavailableParams {
  readonly capability: string
  readonly operation: string
  readonly reason:
    | 'capability_not_verified'
    | 'service_unavailable'
    | 'host_version_unverified'
    | 'operation_not_supported'
}

/** Safe params of `decision-flow/invalid-request`. */
export interface FoundationInvalidRequestParams {
  readonly field: string
  readonly reason: string
}

/** Safe params of `decision-flow/host-unavailable`. */
export interface FoundationHostUnavailableParams {
  readonly reason: 'service-missing' | 'host-version-mismatch'
}

/** Safe params of `decision-flow/host-error`. */
export interface FoundationHostErrorParams {
  readonly operation: string
  readonly reason: 'permission-denied' | 'missing-session' | 'unknown-outcome' | 'unavailable'
}

/** Safe params of `decision-flow/stale-response`. */
export interface FoundationStaleResponseParams {
  readonly reason: 'generation-regressed'
}

/** Closed map of namespaced error code to safe params. */
export interface FoundationRemoteErrorParamsMap {
  'decision-flow/capability-unavailable': FoundationCapabilityUnavailableParams
  'decision-flow/invalid-request': FoundationInvalidRequestParams
  'decision-flow/host-unavailable': FoundationHostUnavailableParams
  'decision-flow/host-error': FoundationHostErrorParams
  'decision-flow/stale-response': FoundationStaleResponseParams
}

/** Closed wire descriptor of a foundation Remote failure. */
export type FoundationRemoteErrorDescriptor = {
  [C in FoundationRemoteErrorCode]: {
    readonly code: C
    readonly params: FoundationRemoteErrorParamsMap[C]
  }
}[FoundationRemoteErrorCode]

const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:/ -]{0,79}$/

function safeOperation(operation: string): string {
  return SAFE_TOKEN.test(operation) ? operation : 'unknown'
}

function safeField(field: string): string {
  return SAFE_TOKEN.test(field) ? field : '$'
}

/** Minimal structural view of an AppError for the pure mapper. */
export interface FoundationAppErrorLike {
  readonly code: string
  readonly params: Readonly<Record<string, unknown>>
}

/**
 * Maps a project error to its namespaced Remote descriptor. Unknown codes and
 * every raw host failure collapse to `decision-flow/host-error` with the
 * `unavailable` reason so no internal detail crosses the boundary.
 * @param error - project error raised by the Host foundation service.
 * @returns a closed Remote error descriptor with safe params only.
 */
export function mapFoundationErrorToRemote(
  error: FoundationAppErrorLike
): FoundationRemoteErrorDescriptor {
  const code: string = error.code
  if (code === 'CAPABILITY_UNAVAILABLE') {
    const params = error.params as ErrorParamsMap['CAPABILITY_UNAVAILABLE']
    const reason =
      params.reason === 'capability_not_verified' ||
      params.reason === 'service_unavailable' ||
      params.reason === 'host_version_unverified'
        ? params.reason
        : 'operation_not_supported'
    return {
      code: 'decision-flow/capability-unavailable',
      params: {
        capability: params.capability,
        operation: safeOperation(params.operation),
        reason,
      },
    }
  }
  if (code === 'PERMISSION_DENIED') {
    const params = error.params as ErrorParamsMap['PERMISSION_DENIED']
    return {
      code: 'decision-flow/host-error',
      params: { operation: safeOperation(params.operation), reason: 'permission-denied' },
    }
  }
  if (code === 'MISSING_NATIVE_SESSION') {
    const params = error.params as ErrorParamsMap['MISSING_NATIVE_SESSION']
    // The native session reference itself is not copied into the Remote error.
    return {
      code: 'decision-flow/host-error',
      params: { operation: safeOperation(params.operation), reason: 'missing-session' },
    }
  }
  if (code === 'NATIVE_OUTCOME_UNKNOWN') {
    const params = error.params as ErrorParamsMap['NATIVE_OUTCOME_UNKNOWN']
    return {
      code: 'decision-flow/host-error',
      params: { operation: safeOperation(params.operation), reason: 'unknown-outcome' },
    }
  }
  return {
    code: 'decision-flow/host-error',
    params: { operation: 'unknown', reason: 'unavailable' },
  }
}

/**
 * Builds the invalid-request descriptor from validated rejection facts.
 * @param field - safe field name reported by the validator.
 * @param reason - closed rejection reason.
 * @returns the namespaced invalid-request descriptor.
 */
export function invalidRequestDescriptor(
  field: string,
  reason: FoundationInvalidRequestParams['reason']
): FoundationRemoteErrorDescriptor {
  return {
    code: 'decision-flow/invalid-request',
    params: { field: safeField(field), reason },
  }
}

/** Closed P2 namespaced Remote error codes for workflow, root and query operations. */
export const WORKFLOW_REMOTE_ERROR_CODES = [
  'decision-flow/workflow-not-found',
  'decision-flow/node-not-found',
  'decision-flow/root-already-exists',
  'decision-flow/workspace-not-found',
  'decision-flow/workspace-not-empty',
  'decision-flow/operation-conflict',
  'decision-flow/recovery-required',
  'decision-flow/binding-registry-incomplete',
  'decision-flow/native-session-already-bound',
  'decision-flow/root-provisioning-failed',
  'decision-flow/storage-error',
  'decision-flow/unsafe-path',
  'decision-flow/destination-exists',
  'decision-flow/conflict',
  'decision-flow/persistence-busy',
] as const
/** One P2 namespaced Remote error code. */
export type WorkflowRemoteErrorCode = (typeof WORKFLOW_REMOTE_ERROR_CODES)[number]

/** Closed map of P2 namespaced error code to safe params. */
export interface WorkflowRemoteErrorParamsMap {
  'decision-flow/workflow-not-found': { readonly workflowId: string }
  'decision-flow/node-not-found': { readonly nodeId: string }
  'decision-flow/root-already-exists': { readonly workflowId: string }
  'decision-flow/workspace-not-found': { readonly workspaceId: string }
  'decision-flow/workspace-not-empty': Record<string, never>
  'decision-flow/operation-conflict': { readonly existingOperationId: string }
  'decision-flow/recovery-required': {
    readonly reason: 'unknown_outcome' | 'confirmation_required' | 'operation_in_progress'
  }
  'decision-flow/binding-registry-incomplete': { readonly missingRoots: number }
  'decision-flow/native-session-already-bound': Record<string, never>
  'decision-flow/root-provisioning-failed': { readonly stage: string; readonly reason: string }
  'decision-flow/storage-error': { readonly reason: string }
  'decision-flow/unsafe-path': { readonly reason: string }
  'decision-flow/destination-exists': Record<string, never>
  'decision-flow/conflict': { readonly reason: string }
  'decision-flow/persistence-busy': { readonly reason: string }
}

/** Closed wire descriptor of a P2 Remote failure. */
export type WorkflowRemoteErrorDescriptor = {
  [C in WorkflowRemoteErrorCode]: {
    readonly code: C
    readonly params: WorkflowRemoteErrorParamsMap[C]
  }
}[WorkflowRemoteErrorCode]

/** Descriptor union accepted by the Host RemoteError builder. */
export type AnyRemoteErrorDescriptor =
  FoundationRemoteErrorDescriptor | WorkflowRemoteErrorDescriptor

function safeToken(value: unknown, fallback: string): string {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : fallback
}

function safeUuid(value: unknown): string {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)
    ? value
    : '00000000-0000-4000-8000-000000000000'
}

/**
 * Maps any project error raised by the Host workflow service to a namespaced
 * Remote descriptor. Only closed codes and safe primitive params cross the
 * boundary; raw host errors collapse to `host-error/unavailable`.
 * @param error - project error raised by a Host handler.
 * @returns a closed Remote error descriptor.
 */
export function mapAppErrorToRemote(error: FoundationAppErrorLike): AnyRemoteErrorDescriptor {
  const code: string = error.code
  const params = error.params
  switch (code) {
    case 'WORKFLOW_NOT_FOUND':
      return {
        code: 'decision-flow/workflow-not-found',
        params: { workflowId: safeUuid(params['workflowId']) },
      }
    case 'NODE_NOT_FOUND':
      return {
        code: 'decision-flow/node-not-found',
        params: { nodeId: safeUuid(params['nodeId']) },
      }
    case 'ROOT_ALREADY_EXISTS':
      return {
        code: 'decision-flow/root-already-exists',
        params: { workflowId: safeUuid(params['workflowId']) },
      }
    case 'WORKSPACE_NOT_FOUND':
      return {
        code: 'decision-flow/workspace-not-found',
        params: { workspaceId: safeToken(params['workspaceId'], 'unknown') },
      }
    case 'WORKSPACE_NOT_EMPTY':
      return { code: 'decision-flow/workspace-not-empty', params: {} }
    case 'OPERATION_IDEMPOTENCY_CONFLICT':
      return {
        code: 'decision-flow/operation-conflict',
        params: { existingOperationId: safeUuid(params['existingOperationId']) },
      }
    case 'RECOVERY_REQUIRED':
      return { code: 'decision-flow/recovery-required', params: { reason: 'unknown_outcome' } }
    case 'BINDING_REGISTRY_INCOMPLETE':
      return {
        code: 'decision-flow/binding-registry-incomplete',
        params: {
          missingRoots: typeof params['missingRoots'] === 'number' ? params['missingRoots'] : 0,
        },
      }
    case 'NATIVE_SESSION_ALREADY_BOUND':
      return { code: 'decision-flow/native-session-already-bound', params: {} }
    case 'ROOT_PROVISIONING_FAILED':
      return {
        code: 'decision-flow/root-provisioning-failed',
        params: {
          stage: safeToken(params['stage'], 'finalize'),
          reason: safeToken(params['reason'], 'host-error'),
        },
      }
    case 'PATH_UNSAFE':
    case 'FILE_LINK_UNSAFE':
    case 'STAGING_OWNERSHIP_INVALID':
      return {
        code: 'decision-flow/unsafe-path',
        params: { reason: safeToken(params['reason'], 'invalid') },
      }
    case 'DESTINATION_EXISTS':
      return { code: 'decision-flow/destination-exists', params: {} }
    case 'CONFLICT_REVISION':
      return { code: 'decision-flow/conflict', params: { reason: 'revision_conflict' } }
    case 'PERSISTENCE_BUSY':
      return {
        code: 'decision-flow/persistence-busy',
        params: { reason: safeToken(params['reason'], 'writer_busy') },
      }
    case 'INVALID_REQUEST':
      return invalidRequestDescriptor(
        String(params['field'] ?? '$'),
        safeToken(params['reason'], 'schema_invalid')
      )
    case 'INVALID_TRANSITION':
      return invalidRequestDescriptor('transition', 'invalid_transition')
    case 'FILE_CHANGED':
    case 'FILE_INTEGRITY_MISMATCH':
    case 'FILE_LIMIT_EXCEEDED':
    case 'FILE_LOCKED':
    case 'CROSS_VOLUME_UNSUPPORTED':
    case 'FILE_IO_FAILED':
    case 'SCHEMA_VERSION_UNSUPPORTED':
    case 'MIGRATION_FAILED':
    case 'MIGRATION_CHECKSUM_MISMATCH':
    case 'MIGRATION_LOCK_TIMEOUT':
    case 'DATABASE_MISSING':
    case 'DATABASE_CORRUPT':
      return { code: 'decision-flow/storage-error', params: { reason: code.toLowerCase() } }
    default:
      return mapFoundationErrorToRemote(error)
  }
}
