export type { Clock } from './ports/clock.js'
export type { DigestPort } from './ports/digest.js'
export type { IdGenerator } from './ports/id-generator.js'
export type {
  OperationFilePort,
  StagingRootEntry,
  StagingPathInspection,
} from './ports/operation-file.js'
export type { HostAdapter } from './ports/host-adapter.js'
export {
  hostFail,
  hostOk,
  isConfirmedIdleRunState,
  isForkCutPointKind,
  isHostEventType,
  isId,
  isNativeRunStatus,
  isNativeSessionRef,
  isResumeEnvelopeKind,
  isUnknownRunState,
  isVerifiedForkCutPoint,
  nativeSessionRef,
  type CancelAcceptance,
  type ConsistentForkInput,
  type ForkCutPoint,
  type HostEvent,
  type HostResult,
  type IdleConfirmation,
  type NativeIdPort,
  type NativeRunRef,
  type NativeRunState,
  type NativeSessionRef,
  type NavigationOutcome,
  type QuiescentCommittedCutPoint,
  type ResumeEnvelope,
  type ScopedSessionInput,
  type SessionScope,
  type SessionView,
  type Unsubscribe,
  type UnverifiedForkCutPoint,
} from './ports/host-contract.js'
export type { LogRecord, LogSink, Logger, StructuredLogFields } from './ports/logger.js'
export type {
  FoundationCreateSessionRequest,
  FoundationCreateSessionResult,
  FoundationHostPort,
  FoundationPreparationFailureReason,
  FoundationPreparationNotReady,
  FoundationPreparationReady,
  FoundationPreparationRequest,
  FoundationPreparationResult,
  FoundationProvisionOutcome,
  FoundationRegisteredWorkspace,
  FoundationSessionCreated,
  FoundationSessionCreatedWithError,
  FoundationSessionFailed,
  FoundationSessionStateView,
  FoundationSessionSummary,
  FoundationSessionUnknown,
  FoundationWorkspaceSummary,
} from './ports/foundation-host.js'
export { findCapability, requireHostCapability } from './capability-gate.js'
export * from './persistence/index.js'
