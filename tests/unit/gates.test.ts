import { describe, expect, it } from 'vitest'
import {
  defaultGateModes,
  evaluateGate,
  resolveGateModes,
  setGateMode,
  type AcceptanceGateRequest,
  type GateDecisionFact,
  type GateMode,
  type GateRequest,
  type ImplementationGateRequest,
  type ManifestFact,
  type Revision,
} from '../../src/index.js'
import { deepFreeze, FIXED_TIMESTAMP, makeDecision, testId } from '../helpers/fixtures.js'

const NODE_ID = testId.node(1)
const RESOLVED_DECISION: GateDecisionFact = {
  id: testId.decision(1),
  blocking: true,
  status: 'answered',
}
const UNRESOLVED_BLOCKING: GateDecisionFact = {
  id: testId.decision(2),
  blocking: true,
  status: 'pending',
}
const NON_BLOCKING_PENDING: GateDecisionFact = {
  id: testId.decision(3),
  blocking: false,
  status: 'pending',
}

function implementationRequest(
  overrides: Partial<ImplementationGateRequest> = {}
): ImplementationGateRequest {
  return {
    kind: 'implementation',
    mode: 'manual',
    nodeId: NODE_ID,
    nodePhase: 'awaiting_implementation',
    expectedRevision: 4 as Revision,
    currentRevision: 4 as Revision,
    currentDecisionRevision: 2 as Revision,
    decisions: [RESOLVED_DECISION],
    plan: { summary: 'Implement the chosen plan', decisionRevision: 2 as Revision },
    ...overrides,
  }
}

function acceptanceRequest(overrides: Partial<AcceptanceGateRequest> = {}): AcceptanceGateRequest {
  return {
    kind: 'acceptance',
    mode: 'manual',
    nodeId: NODE_ID,
    nodePhase: 'awaiting_acceptance',
    expectedRevision: 7 as Revision,
    currentRevision: 7 as Revision,
    currentDecisionRevision: 5 as Revision,
    decisions: [RESOLVED_DECISION],
    manifest: {
      state: 'current',
      valid: true,
      decisionRevision: 5 as Revision,
    } satisfies ManifestFact,
    handoff: {
      state: 'valid',
      manifestValid: true,
      boundDecisionRevision: 5 as Revision,
    },
    evidence: {
      present: true,
      passed: true,
      decisionRevision: 5 as Revision,
    },
    ...overrides,
  }
}

describe('independent implementation and acceptance modes', () => {
  it('defaults both modes to manual and switches them independently', () => {
    const defaults = defaultGateModes()
    expect(defaults).toEqual({ implementation: 'manual', acceptance: 'manual' })
    const autoAcceptance = setGateMode(defaults, 'acceptance', 'automatic')
    expect(autoAcceptance).toEqual({ implementation: 'manual', acceptance: 'automatic' })
    expect(defaults).toEqual({ implementation: 'manual', acceptance: 'manual' })
    const both = setGateMode(autoAcceptance, 'implementation', 'automatic')
    expect(both).toEqual({ implementation: 'automatic', acceptance: 'automatic' })
    const autoImplementationOnly = setGateMode(defaults, 'implementation', 'automatic')
    expect(autoImplementationOnly).toEqual({ implementation: 'automatic', acceptance: 'manual' })
  })

  it('resolves workflow modes with node-level overrides independently', () => {
    const workflowModes = {
      implementation: 'automatic' as GateMode,
      acceptance: 'manual' as GateMode,
    }
    expect(resolveGateModes(workflowModes)).toEqual(workflowModes)
    expect(resolveGateModes(workflowModes, { acceptance: 'automatic' })).toEqual({
      implementation: 'automatic',
      acceptance: 'automatic',
    })
    expect(resolveGateModes(workflowModes, { implementation: 'manual' })).toEqual({
      implementation: 'manual',
      acceptance: 'manual',
    })
  })

  it('accepts manual implementation with automatic acceptance as independent node settings', () => {
    const modes = setGateMode(defaultGateModes(), 'acceptance', 'automatic')
    const resolved = resolveGateModes(modes, {})
    expect(resolved).toEqual({ implementation: 'manual', acceptance: 'automatic' })
    expect(evaluateGate(implementationRequest({ mode: resolved.implementation })).ok).toBe(true)
    expect(evaluateGate(acceptanceRequest({ mode: resolved.acceptance })).ok).toBe(true)
    const missingEvidence = evaluateGate(acceptanceRequest({ mode: 'automatic', evidence: null }))
    expect(missingEvidence.ok).toBe(false)
    if (!missingEvidence.ok) {
      expect(missingEvidence.error.code).toBe('GATE_STALE')
      expect(missingEvidence.error.params).toEqual({
        gate: 'acceptance',
        reason: 'acceptance_evidence_missing',
      })
    }
  })
})

describe('unified gate guards', () => {
  it('approves valid implementation requests in manual and automatic modes', () => {
    for (const mode of ['manual', 'automatic'] as const) {
      const result = evaluateGate(implementationRequest({ mode }))
      expect(result).toEqual({
        ok: true,
        value: {
          kind: 'implementation',
          mode,
          nodeId: NODE_ID,
          nodeRevision: 4,
          decisionRevision: 2,
        },
      })
    }
  })

  it('approves valid acceptance requests in manual and automatic modes', () => {
    for (const mode of ['manual', 'automatic'] as const) {
      const result = evaluateGate(acceptanceRequest({ mode }))
      expect(result).toEqual({
        ok: true,
        value: {
          kind: 'acceptance',
          mode,
          nodeId: NODE_ID,
          nodeRevision: 7,
          decisionRevision: 5,
        },
      })
    }
    const frozen = acceptanceRequest({
      manifest: { state: 'frozen', valid: true, decisionRevision: 5 as Revision },
      handoff: { state: 'frozen', manifestValid: true, boundDecisionRevision: 5 as Revision },
    })
    expect(evaluateGate(frozen).ok).toBe(true)
  })

  it('rejects node revision CAS conflicts before any gate work', () => {
    const result = evaluateGate(implementationRequest({ expectedRevision: 3 as Revision }))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('CONFLICT_REVISION')
      expect(result.error.params).toEqual({ entity: 'node', expected: 3, actual: 4 })
    }
    const acceptanceConflict = evaluateGate(
      acceptanceRequest({ expectedRevision: 6 as Revision, evidence: null })
    )
    expect(acceptanceConflict.ok).toBe(false)
    if (!acceptanceConflict.ok) expect(acceptanceConflict.error.code).toBe('CONFLICT_REVISION')
  })

  it('rejects both gates with UNRESOLVED_DECISIONS when blocking decisions remain', () => {
    const cases: readonly [GateRequest, number][] = [
      [implementationRequest({ decisions: [RESOLVED_DECISION, UNRESOLVED_BLOCKING] }), 1],
      [implementationRequest({ mode: 'automatic', decisions: [UNRESOLVED_BLOCKING] }), 1],
      [
        implementationRequest({
          decisions: [UNRESOLVED_BLOCKING, { ...UNRESOLVED_BLOCKING, id: testId.decision(9) }],
        }),
        2,
      ],
      [acceptanceRequest({ decisions: [UNRESOLVED_BLOCKING] }), 1],
      [acceptanceRequest({ mode: 'automatic', decisions: [UNRESOLVED_BLOCKING] }), 1],
    ]
    for (const [request, count] of cases) {
      const result = evaluateGate(request)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('UNRESOLVED_DECISIONS')
        expect(result.error.params).toEqual({ count })
      }
    }
    expect(
      evaluateGate(implementationRequest({ decisions: [RESOLVED_DECISION, NON_BLOCKING_PENDING] }))
        .ok
    ).toBe(true)
  })

  it('automatic implementation never selects a recommendation or bypasses an unresolved blocking decision', () => {
    const blockingDecision = deepFreeze(makeDecision())
    const decisionFact: GateDecisionFact = {
      id: blockingDecision.id,
      blocking: blockingDecision.blocking,
      status: blockingDecision.status,
    }
    const result = evaluateGate(
      implementationRequest({ mode: 'automatic', decisions: [decisionFact] })
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('UNRESOLVED_DECISIONS')
    expect(blockingDecision.status).toBe('pending')
    expect(blockingDecision.answer).toBeNull()
    expect(blockingDecision.recommendedOptionId).toBe(testId.option(1))
  })

  it('rejects completed nodes from recording new gate approvals with NODE_LOCKED', () => {
    const implementation = evaluateGate(implementationRequest({ nodePhase: 'completed' }))
    expect(implementation.ok).toBe(false)
    if (!implementation.ok) {
      expect(implementation.error.code).toBe('NODE_LOCKED')
      expect(implementation.error.params).toEqual({
        nodeId: NODE_ID,
        action: 'request_implementation',
      })
    }
    const acceptance = evaluateGate(acceptanceRequest({ nodePhase: 'completed' }))
    expect(acceptance.ok).toBe(false)
    if (!acceptance.ok) {
      expect(acceptance.error.code).toBe('NODE_LOCKED')
      expect(acceptance.error.params).toEqual({
        nodeId: NODE_ID,
        action: 'record_acceptance',
      })
    }
  })

  it('rejects an empty implementation plan summary', () => {
    for (const summary of ['', '   ']) {
      const result = evaluateGate(
        implementationRequest({ plan: { summary, decisionRevision: 2 as Revision } })
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_REQUEST')
        expect(result.error.params).toEqual({ field: 'plan.summary', reason: 'empty_value' })
      }
    }
  })

  it('rejects a plan bound to an older decision revision with GATE_STALE', () => {
    for (const mode of ['manual', 'automatic'] as const) {
      const result = evaluateGate(
        implementationRequest({
          mode,
          plan: { summary: 'Plan from before edit', decisionRevision: 1 as Revision },
        })
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('GATE_STALE')
        expect(result.error.params).toEqual({
          gate: 'implementation',
          reason: 'decision_revision_stale',
        })
      }
    }
  })

  it('requires current acceptance evidence in both modes and never produces approval without it', () => {
    const evidenceCases: readonly [AcceptanceGateRequest['evidence'], string, GateMode][] = [
      [null, 'acceptance_evidence_missing', 'manual'],
      [null, 'acceptance_evidence_missing', 'automatic'],
      [
        { present: false, passed: true, decisionRevision: 5 as Revision },
        'acceptance_evidence_missing',
        'automatic',
      ],
      [
        { present: true, passed: false, decisionRevision: 5 as Revision },
        'acceptance_evidence_rejected',
        'automatic',
      ],
      [
        { present: true, passed: true, decisionRevision: 4 as Revision },
        'acceptance_evidence_stale',
        'automatic',
      ],
    ]
    for (const [evidence, reason, mode] of evidenceCases) {
      const result = evaluateGate(acceptanceRequest({ mode, evidence }))
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('GATE_STALE')
        expect(result.error.params).toEqual({ gate: 'acceptance', reason })
      }
    }
  })

  it('requires a current valid manifest for acceptance', () => {
    const manifestCases: readonly [AcceptanceGateRequest['manifest'], string][] = [
      [null, 'manifest_missing'],
      [{ state: 'missing', valid: true, decisionRevision: 5 as Revision }, 'manifest_missing'],
      [{ state: 'draft', valid: true, decisionRevision: 5 as Revision }, 'manifest_stale'],
      [{ state: 'stale', valid: true, decisionRevision: 5 as Revision }, 'manifest_stale'],
      [{ state: 'current', valid: false, decisionRevision: 5 as Revision }, 'manifest_stale'],
      [
        { state: 'current', valid: true, decisionRevision: 4 as Revision },
        'manifest_decision_revision_stale',
      ],
      [
        { state: 'frozen', valid: true, decisionRevision: 4 as Revision },
        'manifest_decision_revision_stale',
      ],
    ]
    for (const [manifest, reason] of manifestCases) {
      const result = evaluateGate(acceptanceRequest({ mode: 'automatic', manifest }))
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('GATE_STALE')
        expect(result.error.params).toEqual({ gate: 'acceptance', reason })
      }
    }
  })

  it('requires a valid, non-stale handoff for acceptance', () => {
    const handoffCases: readonly [AcceptanceGateRequest['handoff'], string][] = [
      [null, 'missing'],
      [
        { state: 'draft', manifestValid: true, boundDecisionRevision: 5 as Revision },
        'not_finalized',
      ],
      [{ state: 'stale', manifestValid: true, boundDecisionRevision: 5 as Revision }, 'stale'],
      [
        { state: 'valid', manifestValid: false, boundDecisionRevision: 5 as Revision },
        'manifest_invalid',
      ],
      [
        { state: 'valid', manifestValid: true, boundDecisionRevision: 4 as Revision },
        'stale_revision',
      ],
    ]
    for (const [handoff, reason] of handoffCases) {
      const result = evaluateGate(acceptanceRequest({ mode: 'automatic', handoff }))
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('HANDOFF_INVALID')
        expect(result.error.params).toEqual({ reason })
      }
    }
  })

  it('is pure: frozen requests are accepted and never mutated', () => {
    const request = deepFreeze(implementationRequest())
    expect(evaluateGate(request).ok).toBe(true)
    expect(request.plan.summary).toBe('Implement the chosen plan')
    expect(request.expectedRevision).toBe(4)
    const acceptance = deepFreeze(acceptanceRequest())
    expect(evaluateGate(acceptance).ok).toBe(true)
    expect(acceptance.expectedRevision).toBe(7)
    expect(acceptance.decisions).toEqual([RESOLVED_DECISION])
  })

  it('does not consult wall-clock time or fabricate snapshots in P1', () => {
    const result = evaluateGate(acceptanceRequest())
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(Object.keys(result.value).sort()).toEqual([
        'decisionRevision',
        'kind',
        'mode',
        'nodeId',
        'nodeRevision',
      ])
    }
    expect(FIXED_TIMESTAMP).toBe('2026-12-29T03:19:28.910Z')
  })
})
