import { describe, expect, it } from 'vitest'
import {
  assertCopySourceEligible,
  assertDispatchSourceEligible,
  assertHandoffValid,
  NATIVE_RUN_STATUSES,
  NODE_HEALTHS,
  NODE_PHASES,
  type CopySourceFacts,
  type DispatchSourceFacts,
  type HandoffFacts,
  type Revision,
} from '../../src/index.js'
import { deepFreeze } from '../helpers/fixtures.js'

const CURRENT_DECISION_REVISION = 3 as Revision

function copyFacts(overrides: Partial<CopySourceFacts> = {}): CopySourceFacts {
  return {
    phase: 'analyzing',
    health: 'ok',
    runState: 'idle',
    fileWriteOpen: false,
    pendingOperations: 0,
    hostIdleConfirmed: true,
    ...overrides,
  }
}

const VALID_HANDOFF: HandoffFacts = deepFreeze({
  state: 'valid',
  manifestValid: true,
  boundDecisionRevision: CURRENT_DECISION_REVISION,
})

function dispatchFacts(overrides: Partial<DispatchSourceFacts> = {}): DispatchSourceFacts {
  return {
    phase: 'completed',
    health: 'ok',
    currentDecisionRevision: CURRENT_DECISION_REVISION,
    handoff: VALID_HANDOFF,
    ...overrides,
  }
}

describe('quiescent copy eligibility', () => {
  it('allows quiescent sources in unfinished, paused, failed and completed phases', () => {
    for (const phase of NODE_PHASES) {
      const result = assertCopySourceEligible(copyFacts({ phase }))
      expect(result.ok, phase).toBe(true)
    }
    for (const runState of ['idle', 'settled', 'error', 'interrupted'] as const) {
      expect(assertCopySourceEligible(copyFacts({ runState })).ok, runState).toBe(true)
    }
  })

  it('rejects every non-ok health with NODE_UNHEALTHY before checking busy facts', () => {
    expect(assertCopySourceEligible(copyFacts({ health: 'ok' })).ok).toBe(true)
    for (const health of NODE_HEALTHS) {
      if (health === 'ok') continue
      const result = assertCopySourceEligible(
        copyFacts({ health, runState: 'running', fileWriteOpen: true, hostIdleConfirmed: false })
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_UNHEALTHY')
        expect(result.error.params).toEqual({ health })
      }
    }
  })

  it('rejects active or unknown runs, open writes, pending operations and unconfirmed idle with NODE_BUSY', () => {
    for (const runState of ['queued', 'running', 'stopping'] as const) {
      const result = assertCopySourceEligible(copyFacts({ runState }))
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_BUSY')
        expect(result.error.params).toEqual({ reason: 'active_run' })
      }
    }
    expect(NATIVE_RUN_STATUSES).toContain('unknown')
    const unknown = assertCopySourceEligible(copyFacts({ runState: 'unknown' }))
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.error.code).toBe('NODE_BUSY')
      expect(unknown.error.params).toEqual({ reason: 'run_state_unknown' })
    }
    const writeOpen = assertCopySourceEligible(copyFacts({ fileWriteOpen: true }))
    expect(writeOpen.ok).toBe(false)
    if (!writeOpen.ok) expect(writeOpen.error.params).toEqual({ reason: 'write_transaction_open' })

    const pending = assertCopySourceEligible(copyFacts({ pendingOperations: 1 }))
    expect(pending.ok).toBe(false)
    if (!pending.ok) expect(pending.error.params).toEqual({ reason: 'pending_operations' })

    const invalidPending = assertCopySourceEligible(copyFacts({ pendingOperations: -1 }))
    expect(invalidPending.ok).toBe(false)
    if (!invalidPending.ok) {
      expect(invalidPending.error.code).toBe('INVALID_REQUEST')
      expect(invalidPending.error.params).toEqual({
        field: 'pendingOperations',
        reason: 'schema_invalid',
      })
    }

    const notIdle = assertCopySourceEligible(copyFacts({ hostIdleConfirmed: false }))
    expect(notIdle.ok).toBe(false)
    if (!notIdle.ok) expect(notIdle.error.params).toEqual({ reason: 'host_not_idle' })
  })

  it('does not mutate the supplied facts', () => {
    const facts = deepFreeze(copyFacts())
    expect(assertCopySourceEligible(facts).ok).toBe(true)
    expect(facts).toEqual(copyFacts())
  })
})

describe('strict dispatch eligibility', () => {
  it('requires a completed healthy source with a valid, current handoff', () => {
    expect(assertDispatchSourceEligible(dispatchFacts()).ok).toBe(true)
    expect(
      assertDispatchSourceEligible(
        dispatchFacts({ handoff: { ...VALID_HANDOFF, state: 'frozen' } })
      ).ok
    ).toBe(true)
  })

  it('rejects every non-completed phase with NODE_NOT_COMPLETED', () => {
    for (const phase of NODE_PHASES) {
      if (phase === 'completed') continue
      const result = assertDispatchSourceEligible(dispatchFacts({ phase }))
      expect(result.ok, phase).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_NOT_COMPLETED')
        expect(result.error.params).toEqual({ phase })
      }
    }
  })

  it('rejects an unhealthy completed source with NODE_UNHEALTHY', () => {
    for (const health of NODE_HEALTHS) {
      if (health === 'ok') continue
      const result = assertDispatchSourceEligible(dispatchFacts({ health }))
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_UNHEALTHY')
        expect(result.error.params).toEqual({ health })
      }
    }
  })

  it('rejects missing, draft, stale, manifest-invalid and old-revision handoffs with HANDOFF_INVALID', () => {
    const cases: readonly [HandoffFacts, string][] = [
      [
        { state: 'missing', manifestValid: true, boundDecisionRevision: CURRENT_DECISION_REVISION },
        'missing',
      ],
      [
        { state: 'draft', manifestValid: true, boundDecisionRevision: CURRENT_DECISION_REVISION },
        'not_finalized',
      ],
      [
        { state: 'stale', manifestValid: true, boundDecisionRevision: CURRENT_DECISION_REVISION },
        'stale',
      ],
      [
        { state: 'valid', manifestValid: false, boundDecisionRevision: CURRENT_DECISION_REVISION },
        'manifest_invalid',
      ],
      [
        { state: 'valid', manifestValid: true, boundDecisionRevision: 2 as Revision },
        'stale_revision',
      ],
      [
        { state: 'frozen', manifestValid: true, boundDecisionRevision: 1 as Revision },
        'stale_revision',
      ],
    ]
    for (const [handoff, reason] of cases) {
      const result = assertDispatchSourceEligible(dispatchFacts({ handoff }))
      expect(result.ok, reason).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('HANDOFF_INVALID')
        expect(result.error.params).toEqual({ reason })
      }
      const direct = assertHandoffValid(handoff, CURRENT_DECISION_REVISION)
      expect(direct.ok).toBe(false)
    }
  })

  it('permits a completed non-preferred candidate to dispatch', () => {
    const nonPreferred = assertDispatchSourceEligible(dispatchFacts({ isPreferred: false }))
    expect(nonPreferred.ok).toBe(true)
    const preferred = assertDispatchSourceEligible(dispatchFacts({ isPreferred: true }))
    expect(preferred.ok).toBe(true)
    const invalid = assertDispatchSourceEligible(
      dispatchFacts({ isPreferred: false, handoff: { ...VALID_HANDOFF, manifestValid: false } })
    )
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.error.code).toBe('HANDOFF_INVALID')
  })

  it('keeps valid handoff checks pure and order-independent of preferred facts', () => {
    const facts = deepFreeze(dispatchFacts({ isPreferred: false }))
    expect(assertDispatchSourceEligible(facts).ok).toBe(true)
    expect(facts.phase).toBe('completed')
    expect(facts.isPreferred).toBe(false)
  })
})
