import type { CapabilityReport } from '../../shared/capability.js';
import type {
  CancelAcceptance,
  ConsistentForkInput,
  HostEvent,
  HostResult,
  IdleConfirmation,
  NativeRunRef,
  NativeRunState,
  NativeSessionRef,
  NavigationOutcome,
  ResumeEnvelope,
  ScopedSessionInput,
  SessionView,
  Unsubscribe,
} from './host-contract.js';

/**
 * Project-owned host boundary. Every operation returns HostResult; cancel
 * acceptance is not idle, unknown run state is not idle, and subscribe
 * returns a repeatable idempotent disposer.
 */
export interface HostAdapter {
  capabilities(): Promise<CapabilityReport>;
  createSession(input: ScopedSessionInput): Promise<HostResult<NativeSessionRef>>;
  forkSession(input: ConsistentForkInput): Promise<HostResult<NativeSessionRef>>;
  readSession(ref: NativeSessionRef): Promise<HostResult<SessionView | null>>;
  getRunState(ref: NativeSessionRef): Promise<HostResult<NativeRunState>>;
  subscribe(ref: NativeSessionRef, handler: (event: HostEvent) => void): HostResult<Unsubscribe>;
  followup(ref: NativeSessionRef, payload: ResumeEnvelope): Promise<HostResult<NativeRunRef>>;
  cancel(ref: NativeSessionRef): Promise<HostResult<CancelAcceptance>>;
  awaitIdle(ref: NativeSessionRef): Promise<HostResult<IdleConfirmation>>;
  navigate(ref: NativeSessionRef): Promise<HostResult<NavigationOutcome>>;
}
