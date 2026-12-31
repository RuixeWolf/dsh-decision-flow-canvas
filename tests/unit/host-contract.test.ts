import { describe, expect, it } from 'vitest'
import {
  CAPABILITY_KEYS,
  createP0CapabilityReport,
  createP1HostDriverSkeleton,
  findCapability,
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
  NATIVE_RUN_STATUSES,
  nativeSessionRef,
  requireHostCapability,
  type AppResult,
  type CapabilityReport,
  type ConsistentForkInput,
  type ForkCutPoint,
  type NativeRunId,
  type NativeRunState,
  type NativeSessionId,
  type NativeSessionRef,
  type NativeWorkspaceId,
  type ResumeEnvelope,
  type ScopedSessionInput,
} from '../../src/index.js'
import { FIXED_TIMESTAMP, testId, testUuid } from '../helpers/fixtures.js'

const SCOPE = { workflowId: testId.workflow(1), nodeId: testId.node(1) }
const SESSION_REF: NativeSessionRef = nativeSessionRef('session-1' as NativeSessionId)

const CREATE_INPUT: ScopedSessionInput = {
  workspaceId: 'workspace-1' as NativeWorkspaceId,
  title: 'New node session',
  initialPrompt: null,
  scope: SCOPE,
}

function forkInput(cutPoint: ForkCutPoint): ConsistentForkInput {
  return { source: SESSION_REF, cutPoint, scope: SCOPE, title: 'Forked node' }
}

function expectCapabilityUnavailable(
  result: AppResult<unknown>,
  expected: { capability: string; operation: string; reason: string }
): void {
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error.code).toBe('CAPABILITY_UNAVAILABLE')
  expect(result.error.params).toEqual(expected)
}

describe('real driver skeleton (P1)', () => {
  it('reports the static P0 capability matrix and nothing beyond it', async () => {
    const adapter = createP1HostDriverSkeleton()
    const report = await adapter.capabilities()
    expect(report).toEqual(createP0CapabilityReport())
    expect(report).toBe(createP0CapabilityReport())
    expect(report.hostVersion).toBe('0.4.0-rc.1')
    expect(Object.isFrozen(report)).toBe(true)
  })

  it('rejects every unwired host operation explicitly without creating a Session', async () => {
    const adapter = createP1HostDriverSkeleton()
    const payload: ResumeEnvelope = {
      operationId: testId.operation(1),
      kind: 'decision_resume',
      content: 'Resume with answers',
      requestId: 'request-1',
    }
    const calls = [
      ['createSession', adapter.createSession(CREATE_INPUT)],
      ['readSession', adapter.readSession(SESSION_REF)],
      ['getRunState', adapter.getRunState(SESSION_REF)],
      ['followup', adapter.followup(SESSION_REF, payload)],
      ['cancel', adapter.cancel(SESSION_REF)],
      ['awaitIdle', adapter.awaitIdle(SESSION_REF)],
    ] as const
    for (const [operation, promise] of calls) {
      const first = await promise
      expectCapabilityUnavailable(first, {
        capability: 'host.sessions',
        operation,
        reason: 'not_wired_in_p1',
      })
    }
    expectCapabilityUnavailable(await adapter.navigate(SESSION_REF), {
      capability: 'host.nativeJump',
      operation: 'navigate',
      reason: 'not_wired_in_p1',
    })
    let handlerCalls = 0
    expectCapabilityUnavailable(
      adapter.subscribe(SESSION_REF, () => {
        handlerCalls += 1
      }),
      {
        capability: 'host.sessions',
        operation: 'subscribe',
        reason: 'not_wired_in_p1',
      }
    )
    expect(handlerCalls).toBe(0)
    const repeat = await adapter.createSession(CREATE_INPUT)
    expect(repeat).toEqual(await adapter.createSession(CREATE_INPUT))
    expectCapabilityUnavailable(repeat, {
      capability: 'host.sessions',
      operation: 'createSession',
      reason: 'not_wired_in_p1',
    })
  })

  it('rejects Fork cut points outside the verified quiet committed boundary before attempting anything', async () => {
    const adapter = createP1HostDriverSkeleton()
    for (const cutPoint of [
      { kind: 'open_turn', atEventSeq: 3 },
      { kind: 'streaming', atEventSeq: 3 },
      { kind: 'cancelling', atEventSeq: 3 },
      { kind: 'unknown' },
      { kind: 'quiescent_committed_boundary', atEventSeq: -1 },
      { kind: 'quiescent_committed_boundary', atEventSeq: 1.5 },
    ] satisfies ForkCutPoint[]) {
      const result = await adapter.forkSession(forkInput(cutPoint))
      expectCapabilityUnavailable(result, {
        capability: 'host.safeBoundaryFork',
        operation: 'forkSession',
        reason: 'cut_point_outside_verified_boundary',
      })
      expect(isVerifiedForkCutPoint(cutPoint)).toBe(false)
    }
    const verified = await adapter.forkSession(
      forkInput({ kind: 'quiescent_committed_boundary', atEventSeq: 0 })
    )
    expectCapabilityUnavailable(verified, {
      capability: 'host.safeBoundaryFork',
      operation: 'forkSession',
      reason: 'not_wired_in_p1',
    })
  })
})

describe('project-owned host contract helpers', () => {
  it('wraps results as HostResult values', () => {
    expect(hostOk(7)).toEqual({ ok: true, value: 7 })
    const failed = hostFail('PERMISSION_DENIED', { operation: 'cancel' })
    expect(failed.ok).toBe(false)
    if (!failed.ok) {
      expect(failed.error.code).toBe('PERMISSION_DENIED')
      expect(failed.error.params).toEqual({ operation: 'cancel' })
    }
  })

  it('never treats unknown run state or non-idle statuses as idle', () => {
    const states: NativeRunState[] = NATIVE_RUN_STATUSES.map((status) => ({
      status,
      runId: status === 'idle' ? null : ('run-1' as NativeRunId),
      reason: status === 'unknown' ? 'not recognized' : null,
    }))
    for (const state of states) {
      expect(isConfirmedIdleRunState(state)).toBe(state.status === 'idle')
      expect(isUnknownRunState(state)).toBe(state.status === 'unknown')
    }
    expect(isConfirmedIdleRunState({ status: 'unknown' })).toBe(false)
    expect(isConfirmedIdleRunState({ status: 'settled' })).toBe(false)
    expect(isUnknownRunState({ status: 'idle' })).toBe(false)
  })

  it('validates opaque native references, enums and verified cut points', () => {
    expect(SESSION_REF).toEqual({ nativeSessionId: 'session-1' })
    expect(isNativeSessionRef(SESSION_REF)).toBe(true)
    expect(isNativeSessionRef({ nativeSessionId: 'bad id' })).toBe(false)
    expect(isNativeSessionRef({ nativeSessionId: 'session-1', extra: true })).toBe(true)
    expect(isNativeSessionRef(null)).toBe(false)
    expect(isNativeSessionRef('session-1')).toBe(false)

    expect(isVerifiedForkCutPoint({ kind: 'quiescent_committed_boundary', atEventSeq: 0 })).toBe(
      true
    )
    expect(isVerifiedForkCutPoint({ kind: 'quiescent_committed_boundary', atEventSeq: 68 })).toBe(
      true
    )
    expect(isVerifiedForkCutPoint({ kind: 'open_turn' })).toBe(false)
    expect(isVerifiedForkCutPoint({ kind: 'streaming', atEventSeq: 2 })).toBe(false)
    expect(isVerifiedForkCutPoint({ kind: 'quiescent_committed_boundary', atEventSeq: -1 })).toBe(
      false
    )
    expect(isVerifiedForkCutPoint({ kind: 'quiescent_committed_boundary', atEventSeq: 2.5 })).toBe(
      false
    )
    expect(
      isVerifiedForkCutPoint({ kind: 'quiescent_committed_boundary', atEventSeq: Number.NaN })
    ).toBe(false)

    expect(isHostEventType('run_state_changed')).toBe(true)
    expect(isHostEventType('idle_confirmed')).toBe(true)
    expect(isHostEventType('session_missing')).toBe(true)
    expect(isHostEventType('assistant_delta')).toBe(false)
    expect(isForkCutPointKind('quiescent_committed_boundary')).toBe(true)
    expect(isForkCutPointKind('unknown')).toBe(true)
    expect(isForkCutPointKind('mid_turn')).toBe(false)
    expect(isResumeEnvelopeKind('decision_resume')).toBe(true)
    expect(isResumeEnvelopeKind('other')).toBe(false)
    for (const status of NATIVE_RUN_STATUSES) expect(isNativeRunStatus(status)).toBe(true)
    expect(isNativeRunStatus('completed')).toBe(false)
    expect(isId(testUuid(1))).toBe(true)
    expect(isId('run-1')).toBe(true)
    expect(isId('bad id')).toBe(false)
  })

  it('gates operations on the capability report and fails closed for partial/unknown/missing entries', () => {
    const report = createP0CapabilityReport()
    expect(findCapability(report, 'host.sessions')?.status).toBe('yes')
    expect(findCapability(report, 'host.embeddedConversation')?.status).toBe('unknown')
    expect(findCapability(report, 'host.nativeDelete')?.status).toBe('partial')
    expect(requireHostCapability(report, 'host.sessions', 'createSession').ok).toBe(true)

    const partialDenied = requireHostCapability(report, 'host.safeBoundaryFork', 'forkSession')
    expect(partialDenied.ok).toBe(false)
    if (!partialDenied.ok) {
      expect(partialDenied.error.code).toBe('CAPABILITY_UNAVAILABLE')
      expect(partialDenied.error.params).toEqual({
        capability: 'host.safeBoundaryFork',
        operation: 'forkSession',
        reason: 'capability_not_verified',
      })
    }
    expect(
      requireHostCapability(report, 'host.safeBoundaryFork', 'forkSession', { acceptPartial: true })
        .ok
    ).toBe(true)

    for (const key of [
      'host.embeddedConversation',
      'host.nativeDelete',
      'host.installUpdate',
    ] as const) {
      const result = requireHostCapability(report, key, 'navigate')
      expect(result.ok, key).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('CAPABILITY_UNAVAILABLE')
        expect(result.error.params).toMatchObject({ reason: 'capability_not_verified' })
      }
    }

    const withoutSessions: CapabilityReport = {
      ...report,
      capabilities: report.capabilities.filter((item) => item.key !== 'host.sessions'),
    }
    expect(findCapability(withoutSessions, 'host.sessions')).toBeNull()
    expect(requireHostCapability(withoutSessions, 'host.sessions', 'readSession').ok).toBe(false)

    const markedNo: CapabilityReport = {
      ...report,
      capabilities: report.capabilities.map((item) =>
        item.key === 'host.nativeJump' ? { ...item, status: 'no' as const } : item
      ),
    }
    expect(requireHostCapability(markedNo, 'host.nativeJump', 'navigate').ok).toBe(false)
    expect(CAPABILITY_KEYS).toContain('host.nativeJump')
    expect(FIXED_TIMESTAMP).toBe('2026-12-29T03:19:28.910Z')
  })
})
