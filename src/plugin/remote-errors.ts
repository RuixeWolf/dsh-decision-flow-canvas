/**
 * Namespaced RemoteError construction for the foundation Host service.
 *
 * The augmentation below registers the closed `decision-flow/*` codes with the
 * Typert protocol so the generated contract accepts them. Only namespaced,
 * safe-parameter failures ever cross the Remote boundary; raw host values are
 * never wrapped into a RemoteError.
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AnyRemoteErrorDescriptor,
  FoundationCapabilityUnavailableParams,
  FoundationHostErrorParams,
  FoundationHostUnavailableParams,
  FoundationInvalidRequestParams,
  FoundationRemoteErrorCode,
  FoundationRemoteErrorDescriptor,
  FoundationStaleResponseParams,
  WorkflowRemoteErrorParamsMap,
} from '../shared/remote/errors.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'decision-flow/capability-unavailable': FoundationCapabilityUnavailableParams
    'decision-flow/invalid-request': FoundationInvalidRequestParams
    'decision-flow/host-unavailable': FoundationHostUnavailableParams
    'decision-flow/host-error': FoundationHostErrorParams
    'decision-flow/stale-response': FoundationStaleResponseParams
    'decision-flow/workflow-not-found': WorkflowRemoteErrorParamsMap['decision-flow/workflow-not-found']
    'decision-flow/node-not-found': WorkflowRemoteErrorParamsMap['decision-flow/node-not-found']
    'decision-flow/root-already-exists': WorkflowRemoteErrorParamsMap['decision-flow/root-already-exists']
    'decision-flow/workspace-not-found': WorkflowRemoteErrorParamsMap['decision-flow/workspace-not-found']
    'decision-flow/workspace-not-empty': WorkflowRemoteErrorParamsMap['decision-flow/workspace-not-empty']
    'decision-flow/operation-conflict': WorkflowRemoteErrorParamsMap['decision-flow/operation-conflict']
    'decision-flow/recovery-required': WorkflowRemoteErrorParamsMap['decision-flow/recovery-required']
    'decision-flow/binding-registry-incomplete': WorkflowRemoteErrorParamsMap['decision-flow/binding-registry-incomplete']
    'decision-flow/native-session-already-bound': WorkflowRemoteErrorParamsMap['decision-flow/native-session-already-bound']
    'decision-flow/root-provisioning-failed': WorkflowRemoteErrorParamsMap['decision-flow/root-provisioning-failed']
    'decision-flow/storage-error': WorkflowRemoteErrorParamsMap['decision-flow/storage-error']
    'decision-flow/unsafe-path': WorkflowRemoteErrorParamsMap['decision-flow/unsafe-path']
    'decision-flow/destination-exists': WorkflowRemoteErrorParamsMap['decision-flow/destination-exists']
    'decision-flow/conflict': WorkflowRemoteErrorParamsMap['decision-flow/conflict']
    'decision-flow/persistence-busy': WorkflowRemoteErrorParamsMap['decision-flow/persistence-busy']
  }
}

const REMOTE_ERROR_MESSAGES: Readonly<Record<FoundationRemoteErrorCode, string>> = Object.freeze({
  'decision-flow/capability-unavailable':
    'decision flow: a required host capability is unavailable',
  'decision-flow/invalid-request': 'decision flow: the request was rejected',
  'decision-flow/host-unavailable': 'decision flow: a required host service is unavailable',
  'decision-flow/host-error': 'decision flow: the host operation failed',
  'decision-flow/stale-response': 'decision flow: the host response is stale',
})

/**
 * Builds a protocol RemoteError with a stable message and safe params.
 * @param descriptor - closed namespaced error descriptor.
 * @returns a RemoteError carrying only the namespaced code and closed params.
 */
export function toRemoteError(descriptor: FoundationRemoteErrorDescriptor): RemoteError {
  return new RemoteError(descriptor.code, REMOTE_ERROR_MESSAGES[descriptor.code], descriptor.params)
}

/** Builds a protocol RemoteError for any namespaced decision-flow descriptor. */
export function toAnyRemoteError(descriptor: AnyRemoteErrorDescriptor): RemoteError {
  const known = (REMOTE_ERROR_MESSAGES as Readonly<Record<string, string>>)[descriptor.code]
  const message = known ?? 'decision flow: the request could not be completed'
  return new RemoteError(descriptor.code as never, message, descriptor.params as never)
}
