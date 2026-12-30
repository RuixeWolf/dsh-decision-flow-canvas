import { describe, expect, it } from 'vitest';
import {
  assertCopySourceEligible,
  createFakeHostAdapter,
  createP0CapabilityReport,
  isConfirmedIdleRunState,
  isUnknownRunState,
  nativeSessionRef,
  toErrorDto,
  translateError,
  type AppError,
  type CapabilityKey,
  type CapabilityReport,
  type CapabilityStatus,
  type ConsistentForkInput,
  type ForkCutPoint,
  type HostEvent,
  type HostResult,
  type NativeIdPort,
  type NativeRunId,
  type NativeRunState,
  type NativeSessionId,
  type NativeSessionRef,
  type NativeWorkspaceId,
  type ResumeEnvelope,
  type ScopedSessionInput,
  type SessionView,
} from '../../src/index.js';
import { FIXED_TIMESTAMP, fixedClock, testId } from '../helpers/fixtures.js';

const WORKSPACE = 'workspace-1' as NativeWorkspaceId;
const SCOPE = { workflowId: testId.workflow(1), nodeId: testId.node(1) };
const SESSION_INPUT: ScopedSessionInput = {
  workspaceId: WORKSPACE,
  title: 'Test session',
  initialPrompt: 'Initial prompt',
  scope: SCOPE,
};
const RESUME: ResumeEnvelope = {
  operationId: testId.operation(1),
  kind: 'decision_resume',
  content: 'Resume with answers',
  requestId: 'request-1',
};

function injectedNativeIds(): NativeIdPort {
  let sessions = 0;
  let runs = 0;
  return {
    session: () => {
      sessions += 1;
      return `session-injected-${sessions}` as NativeSessionId;
    },
    run: () => {
      runs += 1;
      return `run-injected-${runs}` as NativeRunId;
    },
  };
}

function withCapabilityStatus(
  report: CapabilityReport,
  key: CapabilityKey,
  status: CapabilityStatus,
): CapabilityReport {
  return {
    ...report,
    capabilities: report.capabilities.map((item) =>
      item.key === key ? { ...item, status } : item,
    ),
  };
}

async function expectOk<T>(promise: Promise<HostResult<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) {
    throw new Error(`expected ok but got ${result.error.code}: ${JSON.stringify(result.error.params)}`);
  }
  return result.value;
}

function expectError<T>(result: HostResult<T>): AppError {
  if (result.ok) throw new Error('expected a failure result');
  return result.error;
}

function validFork(source: NativeSessionRef, cutPoint: ForkCutPoint): ConsistentForkInput {
  return { source, cutPoint, scope: SCOPE, title: 'Forked session' };
}

describe('deterministic fake HostAdapter', () => {
  it('produces identical IDs, timestamps, states and errors across repeated runs with injected inputs', async () => {
    const run = async (): Promise<unknown> => {
      const fake = createFakeHostAdapter({
        capabilities: createP0CapabilityReport(),
        clock: fixedClock(),
        nativeIds: injectedNativeIds(),
        script: { followup: [{ kind: 'unknown_outcome' }] },
      });
      const created = await fake.createSession(SESSION_INPUT);
      const read = created.ok ? await fake.readSession(created.value) : null;
      const followup = created.ok ? await fake.followup(created.value, RESUME) : null;
      const state = created.ok ? await fake.getRunState(created.value) : null;
      return {
        created,
        read,
        followup,
        state,
        calls: fake.calls(),
        snapshot: fake.sessionsSnapshot(),
        callCount: fake.callCount('followup'),
        sessionCount: fake.sessionCount(),
      };
    };
    const first = await run();
    const second = await run();
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      created: { ok: true, value: { nativeSessionId: 'session-injected-1' } },
      callCount: 1,
      sessionCount: 1,
    });
    const read = first as {
      read: HostResult<SessionView | null>;
      followup: HostResult<unknown>;
      state: HostResult<NativeRunState>;
    };
    expect(read.read).toMatchObject({
      ok: true,
      value: {
        workspaceId: WORKSPACE,
        title: 'Test session',
        createdAt: FIXED_TIMESTAMP,
        eventCount: 0,
        runState: { status: 'idle', runId: null, reason: null },
      },
    });
    const followupError = expectError(read.followup as HostResult<unknown>);
    expect(followupError.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(followupError.params).toEqual({
      operation: 'followup',
      sessionRef: 'session-injected-1',
    });
    expect(read.state).toEqual({
      ok: true,
      value: { status: 'idle', runId: null, reason: null },
    });
  });

  it('creates, reads and lists sessions only in its own memory', async () => {
    const fake = createFakeHostAdapter({ clock: fixedClock(), nativeIds: injectedNativeIds() });
    const other = createFakeHostAdapter({ nativeIds: injectedNativeIds() });
    const firstRef = await expectOk(fake.createSession(SESSION_INPUT));
    const secondRef = await expectOk(fake.createSession({ ...SESSION_INPUT, title: 'Second' }));
    expect(firstRef.nativeSessionId).toBe('session-injected-1');
    expect(secondRef.nativeSessionId).toBe('session-injected-2');
    expect(fake.sessionCount()).toBe(2);
    expect(other.sessionCount()).toBe(0);
    expect(await expectOk(other.readSession(firstRef))).toBeNull();

    const view = await expectOk(fake.readSession(firstRef));
    expect(view).toMatchObject({
      ref: firstRef,
      workspaceId: WORKSPACE,
      title: 'Test session',
      scope: SCOPE,
      createdAt: FIXED_TIMESTAMP,
      eventCount: 0,
    });
    expect(fake.sessionsSnapshot().map((session) => session.ref)).toEqual([firstRef, secondRef]);
    expect(await expectOk(fake.readSession(nativeSessionRef('session-missing' as NativeSessionId)))).toBeNull();
    expect(fake.callCount('createSession')).toBe(2);
    expect(fake.callCount('readSession')).toBe(2);
    expect(fake.calls().map((call) => call.operation)).toEqual([
      'createSession',
      'createSession',
      'readSession',
      'readSession',
    ]);
  });

  it('checks injected capabilities before recording a host call or changing state', async () => {
    for (const status of ['partial', 'no', 'unknown'] as const) {
      const report = withCapabilityStatus(createP0CapabilityReport(), 'host.sessions', status);
      const fake = createFakeHostAdapter({
        capabilities: report,
        nativeIds: injectedNativeIds(),
        script: { createSession: [{ kind: 'ok' }] },
      });
      const error = expectError(await fake.createSession(SESSION_INPUT));
      expect(error.code).toBe('CAPABILITY_UNAVAILABLE');
      expect(error.params).toEqual({
        capability: 'host.sessions',
        operation: 'createSession',
        reason: 'capability_not_verified',
      });
      expect(fake.sessionCount()).toBe(0);
      expect(fake.callCount('createSession')).toBe(0);
      expect(fake.calls()).toEqual([]);
    }
    const report = withCapabilityStatus(createP0CapabilityReport(), 'host.nativeJump', 'partial');
    const fake = createFakeHostAdapter({ capabilities: report, nativeIds: injectedNativeIds() });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const navigateError = expectError(await fake.navigate(ref));
    expect(navigateError.code).toBe('CAPABILITY_UNAVAILABLE');
    expect(navigateError.params).toEqual({
      capability: 'host.nativeJump',
      operation: 'navigate',
      reason: 'capability_not_verified',
    });
    expect(fake.callCount('navigate')).toBe(0);
    const reportUnknown = withCapabilityStatus(
      createP0CapabilityReport(),
      'host.safeBoundaryFork',
      'unknown',
    );
    const forkFake = createFakeHostAdapter({ capabilities: reportUnknown, nativeIds: injectedNativeIds() });
    const forkRef = await expectOk(forkFake.createSession(SESSION_INPUT));
    const forkError = expectError(
      await forkFake.forkSession(validFork(forkRef, { kind: 'quiescent_committed_boundary', atEventSeq: 0 })),
    );
    expect(forkError.code).toBe('CAPABILITY_UNAVAILABLE');
    expect(forkError.params).toMatchObject({ reason: 'capability_not_verified' });
  });

  it('forks only at verified quiet committed boundaries and leaves the source unchanged', async () => {
    const fake = createFakeHostAdapter({ clock: fixedClock(), nativeIds: injectedNativeIds() });
    const source = await expectOk(fake.createSession(SESSION_INPUT));
    const sourceBefore = await expectOk(fake.readSession(source));

    const child = await expectOk(
      fake.forkSession(validFork(source, { kind: 'quiescent_committed_boundary', atEventSeq: 0 })),
    );
    expect(child.nativeSessionId).toBe('session-injected-2');
    expect(child).not.toEqual(source);
    expect(fake.sessionCount()).toBe(2);
    expect(await expectOk(fake.readSession(child))).toMatchObject({
      ref: child,
      workspaceId: WORKSPACE,
      title: 'Forked session',
      scope: SCOPE,
      eventCount: 0,
    });
    expect(await expectOk(fake.readSession(source))).toEqual(sourceBefore);

    for (const cutPoint of [
      { kind: 'open_turn', atEventSeq: 0 },
      { kind: 'streaming', atEventSeq: 0 },
      { kind: 'cancelling', atEventSeq: 0 },
      { kind: 'unknown' },
      { kind: 'quiescent_committed_boundary', atEventSeq: -1 },
      { kind: 'quiescent_committed_boundary', atEventSeq: 0.5 },
      { kind: 'quiescent_committed_boundary', atEventSeq: 5 },
    ] satisfies ForkCutPoint[]) {
      const error = expectError(await fake.forkSession(validFork(source, cutPoint)));
      expect(error.code).toBe('CAPABILITY_UNAVAILABLE');
      expect(error.params).toEqual({
        capability: 'host.safeBoundaryFork',
        operation: 'forkSession',
        reason: 'cut_point_outside_verified_boundary',
      });
    }
    expect(fake.sessionCount()).toBe(2);
    expect(fake.callCount('forkSession')).toBe(2);

    const missingError = expectError(
      await fake.forkSession(
        validFork(nativeSessionRef('session-absent' as NativeSessionId), {
          kind: 'quiescent_committed_boundary',
          atEventSeq: 0,
        }),
      ),
    );
    expect(missingError.code).toBe('MISSING_NATIVE_SESSION');
    expect(missingError.params).toEqual({
      operation: 'forkSession',
      sessionRef: 'session-absent',
    });

    await expectOk(fake.followup(source, RESUME));
    const busy = expectError(
      await fake.forkSession(validFork(source, { kind: 'quiescent_committed_boundary', atEventSeq: 0 })),
    );
    expect(busy.code).toBe('NODE_BUSY');
    expect(busy.params).toEqual({ reason: 'active_run' });
  });

  it('treats unknown run state as unknown rather than idle', async () => {
    const fake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      script: {
        getRunState: [
          { kind: 'state', state: { status: 'unknown', runId: null, reason: 'unrecognized state' } },
        ],
      },
    });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const state = await expectOk(fake.getRunState(ref));
    expect(state.status).toBe('unknown');
    expect(isConfirmedIdleRunState(state)).toBe(false);
    expect(isUnknownRunState(state)).toBe(true);
    const idle = await expectOk(fake.awaitIdle(ref));
    expect(idle.confirmed).toBe(false);
    expect(expectError(await fake.getRunState(nativeSessionRef('missing' as NativeSessionId))).code).toBe(
      'MISSING_NATIVE_SESSION',
    );
  });

  it('keeps cancel acceptance separate from idle and confirms idle only when the host says so', async () => {
    const events: HostEvent[] = [];
    const fake = createFakeHostAdapter({ clock: fixedClock(), nativeIds: injectedNativeIds() });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const subscribeResult = fake.subscribe(ref, (event) => events.push(event));
    if (!subscribeResult.ok) throw new Error('subscribe should succeed');
    const unsubscribe = subscribeResult.value;

    const initialIdle = await expectOk(fake.awaitIdle(ref));
    expect(initialIdle).toEqual({
      confirmed: true,
      writesClosed: true,
      runState: { status: 'idle', runId: null, reason: null },
    });
    expect(await expectOk(fake.getRunState(ref))).toMatchObject({ status: 'idle', runId: null });

    const run = await expectOk(fake.followup(ref, RESUME));
    expect(run).toEqual({ sessionRef: ref, runId: 'run-injected-1' });
    expect(await expectOk(fake.getRunState(ref))).toEqual({
      status: 'running',
      runId: 'run-injected-1',
      reason: null,
    });
    expect(await expectOk(fake.awaitIdle(ref))).toMatchObject({
      confirmed: false,
      writesClosed: false,
    });

    const accepted = await expectOk(fake.cancel(ref));
    expect(accepted).toEqual({ accepted: true });
    const afterCancel = await expectOk(fake.getRunState(ref));
    expect(afterCancel.status).toBe('running');
    expect(isConfirmedIdleRunState(afterCancel)).toBe(false);
    const idleAfterCancel = await expectOk(fake.awaitIdle(ref));
    expect(idleAfterCancel).toMatchObject({ confirmed: false, writesClosed: false });
    const copyGuard = assertCopySourceEligible({
      phase: 'implementing',
      health: 'ok',
      runState: afterCancel.status,
      fileWriteOpen: !idleAfterCancel.writesClosed,
      pendingOperations: 0,
      hostIdleConfirmed: idleAfterCancel.confirmed,
    });
    expect(copyGuard.ok).toBe(false);
    if (!copyGuard.ok) expect(copyGuard.error.code).toBe('NODE_BUSY');

    const confirmed = fake.confirmIdle(ref);
    expect(confirmed).toEqual({
      ok: true,
      value: {
        confirmed: true,
        writesClosed: true,
        runState: { status: 'idle', runId: null, reason: null },
      },
    });
    expect(events).toEqual([
      { type: 'idle_confirmed', writesClosed: true, at: FIXED_TIMESTAMP },
    ]);
    const finalIdle = await expectOk(fake.awaitIdle(ref));
    expect(finalIdle).toMatchObject({ confirmed: true, writesClosed: true });
    expect(
      assertCopySourceEligible({
        phase: 'implementing',
        health: 'ok',
        runState: finalIdle.runState.status,
        fileWriteOpen: !finalIdle.writesClosed,
        pendingOperations: 0,
        hostIdleConfirmed: finalIdle.confirmed,
      }).ok,
    ).toBe(true);
    unsubscribe();
  });

  it('never automatically resends or recreates a Session after an unknown follow-up outcome', async () => {
    const fake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      script: { followup: [{ kind: 'unknown_outcome' }, { kind: 'ok' }] },
    });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const before = await expectOk(fake.readSession(ref));
    const first = await fake.followup(ref, RESUME);
    const error = expectError(first);
    expect(error.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(error.params).toEqual({ operation: 'followup', sessionRef: ref.nativeSessionId });
    expect(fake.callCount('followup')).toBe(1);
    expect(fake.sessionCount()).toBe(1);
    expect(await expectOk(fake.readSession(ref))).toEqual(before);
    expect(await expectOk(fake.getRunState(ref))).toMatchObject({ status: 'idle', runId: null });
    expect(await expectOk(fake.awaitIdle(ref))).toMatchObject({ confirmed: true, writesClosed: true });

    // The next scripted step is still queued: only an explicit caller retry consumes it.
    const explicitRetry = await expectOk(fake.followup(ref, RESUME));
    expect(explicitRetry.runId).toBe('run-injected-1');
    expect(fake.callCount('followup')).toBe(2);
    expect(fake.sessionCount()).toBe(1);
  });

  it('maps scripted permission, missing-session and raw failures to stable safe errors', async () => {
    const secret = 'SECRET_HOST_TOKEN at C:\\Users\\alice\\private.txt';
    const createFake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      script: { createSession: [{ kind: 'permission_denied' }] },
    });
    const denied = expectError(await createFake.createSession(SESSION_INPUT));
    expect(denied.code).toBe('PERMISSION_DENIED');
    expect(denied.params).toEqual({ operation: 'createSession' });
    expect(createFake.sessionCount()).toBe(0);
    expect(createFake.callCount('createSession')).toBe(1);

    const fake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      script: {
        followup: [
          { kind: 'missing_session' },
          { kind: 'raw_error', message: secret },
          { kind: 'permission_denied' },
        ],
        cancel: [{ kind: 'permission_denied' }],
        awaitIdle: [{ kind: 'unknown_outcome' }],
        navigate: [{ kind: 'raw_error', message: secret }],
        readSession: [{ kind: 'raw_error', message: secret }],
      },
    });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));

    const missing = expectError(await fake.followup(ref, RESUME));
    expect(missing.code).toBe('MISSING_NATIVE_SESSION');
    expect(missing.params).toEqual({ operation: 'followup', sessionRef: ref.nativeSessionId });

    const raw = expectError(await fake.followup(ref, RESUME));
    expect(raw.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(raw.params).toEqual({ operation: 'followup', sessionRef: ref.nativeSessionId });
    expect(raw.getInternalCause()).toBeInstanceOf(Error);
    expect((raw.getInternalCause() as Error).message).toBe(secret);
    expect(JSON.stringify(raw)).not.toContain('SECRET');
    expect(JSON.stringify(toErrorDto(raw))).not.toContain('SECRET');
    expect(translateError('en', raw)).not.toContain('SECRET');

    const followupDenied = expectError(await fake.followup(ref, RESUME));
    expect(followupDenied.code).toBe('PERMISSION_DENIED');
    expect(followupDenied.params).toEqual({ operation: 'followup' });

    const cancelDenied = expectError(await fake.cancel(ref));
    expect(cancelDenied.code).toBe('PERMISSION_DENIED');
    const idleUnknown = expectError(await fake.awaitIdle(ref));
    expect(idleUnknown.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(idleUnknown.params).toEqual({ operation: 'awaitIdle', sessionRef: ref.nativeSessionId });
    const navigateRaw = expectError(await fake.navigate(ref));
    expect(navigateRaw.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(navigateRaw.params).toEqual({ operation: 'navigate', sessionRef: ref.nativeSessionId });
    expect(JSON.stringify(toErrorDto(navigateRaw))).not.toContain('SECRET');
    const readRaw = expectError(await fake.readSession(ref));
    expect(readRaw.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(readRaw.params).toEqual({ operation: 'readSession', sessionRef: ref.nativeSessionId });

    expect(expectError(await fake.followup(nativeSessionRef('missing' as NativeSessionId), RESUME)).code).toBe(
      'MISSING_NATIVE_SESSION',
    );
    expect(expectError(await fake.navigate(nativeSessionRef('missing' as NativeSessionId))).code).toBe(
      'MISSING_NATIVE_SESSION',
    );
  });

  it('delivers scripted subscription events once and disposes idempotently', async () => {
    const scriptedEvent: HostEvent = {
      type: 'run_state_changed',
      state: { status: 'running', runId: 'run-injected-1' as NativeRunId, reason: null },
      at: FIXED_TIMESTAMP,
    };
    const fake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      eventsAfter: { followup: [scriptedEvent] },
    });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const firstEvents: HostEvent[] = [];
    const secondEvents: HostEvent[] = [];
    const firstSub = fake.subscribe(ref, (event) => firstEvents.push(event));
    if (!firstSub.ok) throw new Error('first subscribe failed');
    const secondSub = fake.subscribe(ref, (event) => secondEvents.push(event));
    if (!secondSub.ok) throw new Error('second subscribe failed');

    await expectOk(fake.followup(ref, RESUME));
    expect(firstEvents).toEqual([scriptedEvent]);
    expect(secondEvents).toEqual([scriptedEvent]);

    firstSub.value();
    expect(() => firstSub.value()).not.toThrow();
    expect(() => firstSub.value()).not.toThrow();
    const deliveredAfterDispose = fake.emitEvent(ref, {
      type: 'idle_confirmed',
      writesClosed: true,
      at: FIXED_TIMESTAMP,
    });
    expect(deliveredAfterDispose).toBe(1);
    expect(firstEvents).toEqual([scriptedEvent]);
    expect(secondEvents).toEqual([scriptedEvent, {
      type: 'idle_confirmed',
      writesClosed: true,
      at: FIXED_TIMESTAMP,
    }]);

    secondSub.value();
    secondSub.value();
    expect(fake.emitEvent(ref, scriptedEvent)).toBe(0);
    expect(secondEvents).toHaveLength(2);

    expect(expectError(fake.subscribe(nativeSessionRef('missing' as NativeSessionId), () => undefined)).code).toBe(
      'MISSING_NATIVE_SESSION',
    );
    const deniedReport = withCapabilityStatus(createP0CapabilityReport(), 'host.sessions', 'unknown');
    const deniedFake = createFakeHostAdapter({ capabilities: deniedReport, nativeIds: injectedNativeIds() });
    expect(expectError(deniedFake.subscribe(ref, () => undefined)).code).toBe('CAPABILITY_UNAVAILABLE');
  });

  it('does not emit eventsAfter for a failed scripted operation', async () => {
    const fake = createFakeHostAdapter({
      nativeIds: injectedNativeIds(),
      script: { followup: [{ kind: 'unknown_outcome' }] },
      eventsAfter: {
        followup: [{ type: 'idle_confirmed', writesClosed: true, at: FIXED_TIMESTAMP }],
      },
    });
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    const events: HostEvent[] = [];
    const subscription = fake.subscribe(ref, (event) => events.push(event));
    if (!subscription.ok) throw new Error('subscribe failed');
    expectError(await fake.followup(ref, RESUME));
    expect(events).toEqual([]);
  });

  it('supports navigation, missing-session marking, run-state controls and default determinism', async () => {
    const fake = createFakeHostAdapter();
    const defaultRef = await expectOk(fake.createSession(SESSION_INPUT));
    expect(defaultRef.nativeSessionId).toBe('session-1');
    expect(await expectOk(fake.readSession(defaultRef))).toMatchObject({
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(await expectOk(fake.navigate(defaultRef))).toEqual({ navigated: true });
    expect(await expectOk(fake.getRunState(defaultRef))).toEqual({
      status: 'idle',
      runId: null,
      reason: null,
    });
    const scripted = fake.setRunState(defaultRef, {
      status: 'settled',
      runId: 'run-9' as NativeRunId,
      reason: 'settled',
    });
    expect(scripted).toEqual({
      ok: true,
      value: { status: 'settled', runId: 'run-9', reason: 'settled' },
    });
    expect((await expectOk(fake.awaitIdle(defaultRef))).confirmed).toBe(false);

    const events: HostEvent[] = [];
    const subscription = fake.subscribe(defaultRef, (event) => events.push(event));
    if (!subscription.ok) throw new Error('subscribe failed');
    fake.markSessionMissing(defaultRef);
    expect(events).toEqual([{ type: 'session_missing', at: '2026-01-01T00:00:00.000Z' }]);
    fake.markSessionMissing(defaultRef);
    expect(events).toHaveLength(1);
    expect(await expectOk(fake.readSession(defaultRef))).toBeNull();
    expect(fake.sessionsSnapshot()).toEqual([]);
    expect(fake.sessionCount()).toBe(1);
    expect(expectError(await fake.getRunState(defaultRef)).code).toBe('MISSING_NATIVE_SESSION');
    expect(expectError(await fake.awaitIdle(defaultRef)).code).toBe('MISSING_NATIVE_SESSION');
    expect(expectError(fake.confirmIdle(defaultRef)).code).toBe('MISSING_NATIVE_SESSION');
    expect(expectError(fake.setRunState(defaultRef, { status: 'idle', runId: null, reason: null })).code).toBe(
      'MISSING_NATIVE_SESSION',
    );
    expect(expectError(fake.subscribe(defaultRef, () => undefined)).code).toBe('MISSING_NATIVE_SESSION');
  });

  it('supports injected custom capabilities and ID streams in sequence', async () => {
    const report = createP0CapabilityReport();
    const fake = createFakeHostAdapter({ capabilities: report, nativeIds: injectedNativeIds() });
    expect(await fake.capabilities()).toBe(report);
    const ref = await expectOk(fake.createSession(SESSION_INPUT));
    expect(ref.nativeSessionId).toBe('session-injected-1');
    const second = await expectOk(fake.createSession(SESSION_INPUT));
    expect(second.nativeSessionId).toBe('session-injected-2');
    await expectOk(fake.followup(ref, RESUME));
    const next = await expectOk(fake.followup(second, RESUME));
    expect(next.runId).toBe('run-injected-2');
  });
});
