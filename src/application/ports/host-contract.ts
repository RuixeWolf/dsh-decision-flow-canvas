import type { ErrorCode, ErrorParamsMap, AppError } from '../../shared/errors/index.js';
import { appError } from '../../shared/errors/index.js';
import {
  isNativeRunId,
  isNativeSessionId,
  isUuid,
  type IsoTimestamp,
  type NativeRunId,
  type NativeSessionId,
  type NativeWorkspaceId,
  type NodeId,
  type OperationId,
  type WorkflowId,
} from '../../shared/ids.js';
import { err, ok, type Result } from '../../shared/result.js';
import type {
  ForkCutPointKind,
  HostEventType,
  NativeRunStatus,
  ResumeEnvelopeKind,
} from '../../shared/vocabulary.js';
import { FORK_CUT_POINT_KINDS, HOST_EVENT_TYPES, NATIVE_RUN_STATUSES, RESUME_ENVELOPE_KINDS, includesValue } from '../../shared/vocabulary.js';

/** Project-owned result type: host adapters never leak raw host exceptions. */
export type HostResult<T> = Result<T, AppError>;

export function hostOk<T>(value: T): HostResult<T> {
  return ok(value);
}

export function hostFail<C extends ErrorCode>(
  code: C,
  params: ErrorParamsMap[C],
  cause?: unknown,
): HostResult<never> {
  return err(appError(code, params, cause));
}

export type Unsubscribe = () => void;

export interface NativeSessionRef {
  readonly nativeSessionId: NativeSessionId;
}

export function nativeSessionRef(nativeSessionId: NativeSessionId): NativeSessionRef {
  return { nativeSessionId };
}

export function isNativeSessionRef(value: unknown): value is NativeSessionRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    isNativeSessionId((value as { nativeSessionId?: unknown }).nativeSessionId)
  );
}

export interface SessionScope {
  readonly workflowId: WorkflowId;
  readonly nodeId: NodeId;
}

export interface ScopedSessionInput {
  readonly workspaceId: NativeWorkspaceId;
  readonly title: string;
  readonly initialPrompt: string | null;
  readonly scope: SessionScope;
}

export interface QuiescentCommittedCutPoint {
  readonly kind: 'quiescent_committed_boundary';
  readonly atEventSeq: number;
}

export interface UnverifiedForkCutPoint {
  readonly kind: Exclude<ForkCutPointKind, 'quiescent_committed_boundary'>;
  readonly atEventSeq?: number;
}

/**
 * Only quiescent, committed boundaries inside already-settled turns were
 * verified in P0. Other cut points are represented so they can be rejected
 * explicitly instead of attempted best-effort.
 */
export type ForkCutPoint = QuiescentCommittedCutPoint | UnverifiedForkCutPoint;

export function isVerifiedForkCutPoint(
  cutPoint: ForkCutPoint,
): cutPoint is QuiescentCommittedCutPoint {
  return (
    cutPoint.kind === 'quiescent_committed_boundary' &&
    Number.isSafeInteger(cutPoint.atEventSeq) &&
    cutPoint.atEventSeq >= 0
  );
}

export interface ConsistentForkInput {
  readonly source: NativeSessionRef;
  readonly cutPoint: ForkCutPoint;
  readonly scope: SessionScope;
  readonly title: string;
}

export interface NativeRunState {
  readonly status: NativeRunStatus;
  readonly runId: NativeRunId | null;
  readonly reason: string | null;
}

/** Only a confirmed idle status is idle; unknown never maps to idle. */
export function isConfirmedIdleRunState(state: Pick<NativeRunState, 'status'>): boolean {
  return state.status === 'idle';
}

export function isUnknownRunState(state: Pick<NativeRunState, 'status'>): boolean {
  return state.status === 'unknown';
}

export interface SessionView {
  readonly ref: NativeSessionRef;
  readonly workspaceId: NativeWorkspaceId;
  readonly title: string;
  readonly scope: SessionScope;
  readonly runState: NativeRunState;
  readonly createdAt: IsoTimestamp;
  readonly eventCount: number;
}

export type HostEvent =
  | {
      readonly type: 'run_state_changed';
      readonly state: NativeRunState;
      readonly at: IsoTimestamp;
    }
  | {
      readonly type: 'idle_confirmed';
      readonly writesClosed: boolean;
      readonly at: IsoTimestamp;
    }
  | {
      readonly type: 'session_missing';
      readonly at: IsoTimestamp;
    };

export interface ResumeEnvelope {
  readonly operationId: OperationId;
  readonly kind: ResumeEnvelopeKind;
  readonly content: string;
  readonly requestId: string | null;
}

export interface NativeRunRef {
  readonly sessionRef: NativeSessionRef;
  readonly runId: NativeRunId;
}

export interface CancelAcceptance {
  readonly accepted: true;
}

export interface IdleConfirmation {
  readonly confirmed: boolean;
  readonly writesClosed: boolean;
  readonly runState: NativeRunState;
}

export interface NavigationOutcome {
  readonly navigated: true;
}

export interface NativeIdPort {
  session(): NativeSessionId;
  run(): NativeRunId;
}

export function isHostEventType(value: unknown): value is HostEventType {
  return includesValue(HOST_EVENT_TYPES, value);
}

export function isForkCutPointKind(value: unknown): value is ForkCutPointKind {
  return includesValue(FORK_CUT_POINT_KINDS, value);
}

export function isResumeEnvelopeKind(value: unknown): value is ResumeEnvelopeKind {
  return includesValue(RESUME_ENVELOPE_KINDS, value);
}

export function isNativeRunStatus(value: unknown): value is NativeRunStatus {
  return includesValue(NATIVE_RUN_STATUSES, value);
}

export function isId(value: unknown): value is string {
  return isUuid(value) || isNativeRunId(value);
}
