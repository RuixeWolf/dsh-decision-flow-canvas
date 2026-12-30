import type { Clock } from '../../application/ports/clock.js';
import { requireHostCapability } from '../../application/capability-gate.js';
import type { HostAdapter } from '../../application/ports/host-adapter.js';
import {
  hostFail,
  hostOk,
  isVerifiedForkCutPoint,
  nativeSessionRef,
  type CancelAcceptance,
  type ConsistentForkInput,
  type HostEvent,
  type HostResult,
  type IdleConfirmation,
  type NativeIdPort,
  type NativeRunRef,
  type NativeRunState,
  type NativeSessionRef,
  type NavigationOutcome,
  type ResumeEnvelope,
  type ScopedSessionInput,
  type SessionScope,
  type SessionView,
  type Unsubscribe,
} from '../../application/ports/host-contract.js';
import type { AppError } from '../../shared/errors/index.js';
import type { CapabilityKey, CapabilityReport } from '../../shared/capability.js';
import { createP0CapabilityReport } from '../../shared/capability-report.js';
import type {
  IsoTimestamp,
  NativeRunId,
  NativeSessionId,
  NativeWorkspaceId,
} from '../../shared/ids.js';
import { err } from '../../shared/result.js';
import type { HostOperation } from '../../shared/vocabulary.js';
import { HostOperationError, mapHostError } from './host-error-mapping.js';

const DEFAULT_FIXED_NOW = '2026-01-01T00:00:00.000Z' as IsoTimestamp;

type ScriptableOperation =
  | 'createSession'
  | 'forkSession'
  | 'readSession'
  | 'getRunState'
  | 'followup'
  | 'cancel'
  | 'awaitIdle'
  | 'navigate';

export type FakeHostOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'permission_denied' }
  | { readonly kind: 'missing_session' }
  | { readonly kind: 'unknown_outcome' }
  | { readonly kind: 'raw_error'; readonly message?: string }
  | { readonly kind: 'state'; readonly state: NativeRunState };

export interface FakeHostScript {
  readonly createSession?: readonly FakeHostOutcome[];
  readonly forkSession?: readonly FakeHostOutcome[];
  readonly readSession?: readonly FakeHostOutcome[];
  readonly getRunState?: readonly FakeHostOutcome[];
  readonly followup?: readonly FakeHostOutcome[];
  readonly cancel?: readonly FakeHostOutcome[];
  readonly awaitIdle?: readonly FakeHostOutcome[];
  readonly navigate?: readonly FakeHostOutcome[];
}

export interface FakeHostAdapterOptions {
  readonly capabilities?: CapabilityReport;
  readonly clock?: Clock;
  readonly nativeIds?: NativeIdPort;
  /** Per-operation FIFO script steps; each call consumes at most one step. */
  readonly script?: FakeHostScript;
  /** Events emitted to subscribers of the affected session after a successful operation. */
  readonly eventsAfter?: Partial<Record<HostOperation, readonly HostEvent[]>>;
}

export interface FakeHostCall {
  readonly operation: HostOperation;
  readonly sessionId: NativeSessionId | null;
  readonly at: IsoTimestamp;
}

interface SubscriptionEntry {
  readonly handler: (event: HostEvent) => void;
  active: boolean;
}

interface FakeSessionState {
  readonly ref: NativeSessionRef;
  readonly workspaceId: NativeWorkspaceId;
  readonly title: string;
  readonly scope: SessionScope;
  readonly createdAt: IsoTimestamp;
  runState: NativeRunState;
  writesClosed: boolean;
  historyLength: number;
  missing: boolean;
}

function createDefaultNativeIds(): NativeIdPort {
  let sessionCounter = 0;
  let runCounter = 0;
  return {
    session(): NativeSessionId {
      sessionCounter += 1;
      return `session-${sessionCounter}` as NativeSessionId;
    },
    run(): NativeRunId {
      runCounter += 1;
      return `run-${runCounter}` as NativeRunId;
    },
  };
}

function idleRunState(): NativeRunState {
  return Object.freeze({ status: 'idle', runId: null, reason: null });
}

function copyRunState(state: NativeRunState): NativeRunState {
  return Object.freeze({ status: state.status, runId: state.runId, reason: state.reason });
}

/**
 * Deterministic in-memory HostAdapter test double. It touches no real host,
 * file system or network: every session/run/event exists only in this
 * instance. Capability gates, cut-point restrictions and error mapping are the
 * same production contracts used by the real driver skeleton.
 */
export class FakeHostAdapter implements HostAdapter {
  readonly #report: CapabilityReport;
  readonly #clock: Clock;
  readonly #nativeIds: NativeIdPort;
  readonly #script: Record<ScriptableOperation, FakeHostOutcome[]>;
  readonly #eventsAfter: Partial<Record<HostOperation, readonly HostEvent[]>>;
  readonly #sessions = new Map<NativeSessionId, FakeSessionState>();
  readonly #subscribers = new Map<NativeSessionId, Set<SubscriptionEntry>>();
  readonly #calls: FakeHostCall[] = [];

  constructor(options: FakeHostAdapterOptions = {}) {
    this.#report = options.capabilities ?? createP0CapabilityReport();
    this.#clock = options.clock ?? { now: () => DEFAULT_FIXED_NOW };
    this.#nativeIds = options.nativeIds ?? createDefaultNativeIds();
    this.#script = {
      createSession: [...(options.script?.createSession ?? [])],
      forkSession: [...(options.script?.forkSession ?? [])],
      readSession: [...(options.script?.readSession ?? [])],
      getRunState: [...(options.script?.getRunState ?? [])],
      followup: [...(options.script?.followup ?? [])],
      cancel: [...(options.script?.cancel ?? [])],
      awaitIdle: [...(options.script?.awaitIdle ?? [])],
      navigate: [...(options.script?.navigate ?? [])],
    };
    this.#eventsAfter = options.eventsAfter ?? {};
  }

  async capabilities(): Promise<CapabilityReport> {
    return this.#report;
  }

  async createSession(input: ScopedSessionInput): Promise<HostResult<NativeSessionRef>> {
    const operation: HostOperation = 'createSession';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, null);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, null);
    if (fault !== null) return fault;
    const ref = nativeSessionRef(this.#nativeIds.session());
    const state: FakeSessionState = {
      ref,
      workspaceId: input.workspaceId,
      title: input.title,
      scope: Object.freeze({ ...input.scope }),
      createdAt: this.#clock.now(),
      runState: idleRunState(),
      writesClosed: true,
      historyLength: 0,
      missing: false,
    };
    this.#sessions.set(ref.nativeSessionId, state);
    this.#emitAfter(operation, ref);
    return hostOk(ref);
  }

  async forkSession(input: ConsistentForkInput): Promise<HostResult<NativeSessionRef>> {
    const operation: HostOperation = 'forkSession';
    if (!isVerifiedForkCutPoint(input.cutPoint)) {
      return hostFail('CAPABILITY_UNAVAILABLE', {
        capability: 'host.safeBoundaryFork',
        operation,
        reason: 'cut_point_outside_verified_boundary',
      });
    }
    const capability = this.#requireCapability('host.safeBoundaryFork', operation, true);
    if (capability !== null) return err(capability);
    this.#record(operation, input.source);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, input.source);
    if (fault !== null) return fault;
    const sourceResult = this.#requireSession(input.source, operation);
    if (!sourceResult.ok) return err(sourceResult.error);
    const source = sourceResult.value;
    if (source.runState.status !== 'idle' || !source.writesClosed) {
      return hostFail('NODE_BUSY', { reason: 'active_run' });
    }
    if (input.cutPoint.atEventSeq > source.historyLength) {
      return hostFail('CAPABILITY_UNAVAILABLE', {
        capability: 'host.safeBoundaryFork',
        operation,
        reason: 'cut_point_outside_verified_boundary',
      });
    }
    const ref = nativeSessionRef(this.#nativeIds.session());
    const child: FakeSessionState = {
      ref,
      workspaceId: source.workspaceId,
      title: input.title,
      scope: Object.freeze({ ...input.scope }),
      createdAt: this.#clock.now(),
      runState: idleRunState(),
      writesClosed: true,
      historyLength: input.cutPoint.atEventSeq,
      missing: false,
    };
    this.#sessions.set(ref.nativeSessionId, child);
    this.#emitAfter(operation, ref);
    return hostOk(ref);
  }

  async readSession(ref: NativeSessionRef): Promise<HostResult<SessionView | null>> {
    const operation: HostOperation = 'readSession';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, ref);
    if (fault !== null) return fault;
    const state = this.#sessions.get(ref.nativeSessionId);
    if (state === undefined || state.missing) return hostOk(null);
    return hostOk(this.#viewOf(state));
  }

  async getRunState(ref: NativeSessionRef): Promise<HostResult<NativeRunState>> {
    const operation: HostOperation = 'getRunState';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const outcome = this.#nextOutcome(operation);
    if (outcome?.kind === 'state') {
      const stateResult = this.#requireSession(ref, operation);
      if (!stateResult.ok) return err(stateResult.error);
      stateResult.value.runState = copyRunState(outcome.state);
      this.#emitAfter(operation, ref);
      return hostOk(copyRunState(outcome.state));
    }
    const fault = this.#faultForOutcome(outcome, operation, ref);
    if (fault !== null) return fault;
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    return hostOk(copyRunState(stateResult.value.runState));
  }

  subscribe(
    ref: NativeSessionRef,
    handler: (event: HostEvent) => void,
  ): HostResult<Unsubscribe> {
    const operation: HostOperation = 'subscribe';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    const entry: SubscriptionEntry = { handler, active: true };
    let subscribers = this.#subscribers.get(ref.nativeSessionId);
    if (subscribers === undefined) {
      subscribers = new Set<SubscriptionEntry>();
      this.#subscribers.set(ref.nativeSessionId, subscribers);
    }
    subscribers.add(entry);
    const owningSet = subscribers;
    const dispose: Unsubscribe = () => {
      if (!entry.active) return;
      entry.active = false;
      owningSet.delete(entry);
    };
    return hostOk(dispose);
  }

  async followup(
    ref: NativeSessionRef,
    payload: ResumeEnvelope,
  ): Promise<HostResult<NativeRunRef>> {
    const operation: HostOperation = 'followup';
    void payload;
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, ref);
    if (fault !== null) return fault;
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    const state = stateResult.value;
    const runId = this.#nativeIds.run();
    state.runState = copyRunState({ status: 'running', runId, reason: null });
    state.writesClosed = false;
    state.historyLength += 1;
    this.#emitAfter(operation, ref);
    return hostOk(Object.freeze({ sessionRef: ref, runId }));
  }

  async cancel(ref: NativeSessionRef): Promise<HostResult<CancelAcceptance>> {
    const operation: HostOperation = 'cancel';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, ref);
    if (fault !== null) return fault;
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    // Acceptance never implies idle: run state and write closure stay untouched.
    this.#emitAfter(operation, ref);
    return hostOk({ accepted: true });
  }

  async awaitIdle(ref: NativeSessionRef): Promise<HostResult<IdleConfirmation>> {
    const operation: HostOperation = 'awaitIdle';
    const capability = this.#requireCapability('host.sessions', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, ref);
    if (fault !== null) return fault;
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    const state = stateResult.value;
    const confirmed = state.runState.status === 'idle' && state.writesClosed;
    const confirmation: IdleConfirmation = Object.freeze({
      confirmed,
      writesClosed: state.writesClosed,
      runState: copyRunState(state.runState),
    });
    this.#emitAfter(operation, ref);
    return hostOk(confirmation);
  }

  async navigate(ref: NativeSessionRef): Promise<HostResult<NavigationOutcome>> {
    const operation: HostOperation = 'navigate';
    const capability = this.#requireCapability('host.nativeJump', operation);
    if (capability !== null) return err(capability);
    this.#record(operation, ref);
    const fault = this.#faultForOutcome(this.#nextOutcome(operation), operation, ref);
    if (fault !== null) return fault;
    const stateResult = this.#requireSession(ref, operation);
    if (!stateResult.ok) return err(stateResult.error);
    this.#emitAfter(operation, ref);
    return hostOk(Object.freeze({ navigated: true }));
  }

  // ---------------------------------------------------------------------
  // Test controls. These are not part of the HostAdapter contract.
  // ---------------------------------------------------------------------

  /** Delivers a scripted event to current subscribers; returns delivery count. */
  emitEvent(ref: NativeSessionRef, event: HostEvent): number {
    const subscribers = this.#subscribers.get(ref.nativeSessionId);
    if (subscribers === undefined) return 0;
    let delivered = 0;
    for (const entry of [...subscribers]) {
      if (!entry.active) continue;
      entry.handler(event);
      delivered += 1;
    }
    return delivered;
  }

  /** Simulates the host confirming idle and closing all writes. */
  confirmIdle(ref: NativeSessionRef): HostResult<IdleConfirmation> {
    const state = this.#sessions.get(ref.nativeSessionId);
    if (state === undefined || state.missing) {
      return hostFail('MISSING_NATIVE_SESSION', {
        operation: 'awaitIdle',
        sessionRef: ref.nativeSessionId,
      });
    }
    state.runState = idleRunState();
    state.writesClosed = true;
    const confirmation: IdleConfirmation = Object.freeze({
      confirmed: true,
      writesClosed: true,
      runState: copyRunState(state.runState),
    });
    this.emitEvent(ref, {
      type: 'idle_confirmed',
      writesClosed: true,
      at: this.#clock.now(),
    });
    return hostOk(confirmation);
  }

  setRunState(ref: NativeSessionRef, state: NativeRunState): HostResult<NativeRunState> {
    const session = this.#sessions.get(ref.nativeSessionId);
    if (session === undefined || session.missing) {
      return hostFail('MISSING_NATIVE_SESSION', {
        operation: 'getRunState',
        sessionRef: ref.nativeSessionId,
      });
    }
    session.runState = copyRunState(state);
    return hostOk(copyRunState(session.runState));
  }

  markSessionMissing(ref: NativeSessionRef): void {
    const state = this.#sessions.get(ref.nativeSessionId);
    if (state === undefined || state.missing) return;
    state.missing = true;
    this.emitEvent(ref, { type: 'session_missing', at: this.#clock.now() });
  }

  calls(): readonly FakeHostCall[] {
    return Object.freeze(this.#calls.map((call) => Object.freeze({ ...call })));
  }

  callCount(operation: HostOperation): number {
    return this.#calls.filter((call) => call.operation === operation).length;
  }

  sessionCount(): number {
    return this.#sessions.size;
  }

  sessionsSnapshot(): readonly SessionView[] {
    return Object.freeze(
      [...this.#sessions.values()].filter((state) => !state.missing).map((state) => this.#viewOf(state)),
    );
  }

  // ---------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------

  #requireCapability(
    key: CapabilityKey,
    operation: HostOperation,
    acceptPartial = false,
  ): AppError | null {
    const capability = requireHostCapability(this.#report, key, operation, { acceptPartial });
    return capability.ok ? null : capability.error;
  }

  #record(operation: HostOperation, ref: NativeSessionRef | null): void {
    this.#calls.push(
      Object.freeze({
        operation,
        sessionId: ref?.nativeSessionId ?? null,
        at: this.#clock.now(),
      }),
    );
  }

  #nextOutcome(operation: ScriptableOperation): FakeHostOutcome | undefined {
    return this.#script[operation].shift();
  }

  #faultForOutcome(
    outcome: FakeHostOutcome | undefined,
    operation: HostOperation,
    ref: NativeSessionRef | null,
  ): HostResult<never> | null {
    if (outcome === undefined || outcome.kind === 'ok' || outcome.kind === 'state') return null;
    const refId = ref?.nativeSessionId ?? null;
    let hostError: HostOperationError;
    switch (outcome.kind) {
      case 'permission_denied':
        hostError = HostOperationError.permissionDenied(operation);
        break;
      case 'missing_session':
        hostError = HostOperationError.missingSession(operation, refId ?? 'unknown');
        break;
      case 'unknown_outcome':
        hostError = HostOperationError.unknownOutcome(operation, refId);
        break;
      case 'raw_error':
        hostError = HostOperationError.unknownOutcome(
          operation,
          refId,
          new Error(outcome.message ?? 'raw host failure'),
        );
        break;
    }
    return err(mapHostError(hostError, { operation, sessionRef: ref }));
  }

  #requireSession(
    ref: NativeSessionRef,
    operation: HostOperation,
  ): HostResult<FakeSessionState> {
    const state = this.#sessions.get(ref.nativeSessionId);
    if (state === undefined || state.missing) {
      return hostFail('MISSING_NATIVE_SESSION', {
        operation,
        sessionRef: ref.nativeSessionId,
      });
    }
    return hostOk(state);
  }

  #emitAfter(operation: HostOperation, ref: NativeSessionRef): void {
    const events = this.#eventsAfter[operation];
    if (events === undefined) return;
    for (const event of events) this.emitEvent(ref, event);
  }

  #viewOf(state: FakeSessionState): SessionView {
    return Object.freeze({
      ref: state.ref,
      workspaceId: state.workspaceId,
      title: state.title,
      scope: Object.freeze({ ...state.scope }),
      runState: copyRunState(state.runState),
      createdAt: state.createdAt,
      eventCount: state.historyLength,
    });
  }
}

export function createFakeHostAdapter(options: FakeHostAdapterOptions = {}): FakeHostAdapter {
  return new FakeHostAdapter(options);
}
