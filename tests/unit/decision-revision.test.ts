import { describe, expect, it } from 'vitest';
import {
  answerDecision,
  evaluateGate,
  reviseLocalDecision,
  type AcceptanceGateRequest,
  type DependentArtifact,
  type ImplementationGateRequest,
  type Revision,
} from '../../src/index.js';
import {
  FIXED_TIMESTAMP,
  deepFreeze,
  makeDecision,
  testId,
  unwrap,
} from '../helpers/fixtures.js';

const OPTION_A = testId.option(1);
const OPTION_B = testId.option(2);
const NODE_ID = testId.node(1);

function dependents(): readonly DependentArtifact[] {
  return [
    { kind: 'implementation_gate', id: 'gate-impl-1', decisionRevision: 0 as Revision },
    { kind: 'acceptance_gate', id: 'gate-acc-1', decisionRevision: 0 as Revision },
    { kind: 'manifest', id: 'manifest-1', decisionRevision: 0 as Revision },
    { kind: 'handoff', id: 'handoff-1', decisionRevision: 0 as Revision },
  ];
}

describe('inherited decisions are read-only', () => {
  it('rejects modification attempts without touching the source snapshot or inherited record', () => {
    const sourceSnapshot = deepFreeze({ id: testId.snapshot(1), payloadHash: 'abc123' });
    const inherited = deepFreeze(
      makeDecision({
        id: testId.decision(8),
        inherited: true,
        sourceSnapshotId: sourceSnapshot.id,
      }),
    );
    const revise = reviseLocalDecision(
      inherited,
      0 as Revision,
      { title: 'Try to rewrite inherited text' },
      { at: FIXED_TIMESTAMP, dependents: dependents() },
    );
    expect(revise.ok).toBe(false);
    if (!revise.ok) {
      expect(revise.error.code).toBe('DECISION_READONLY');
      expect(revise.error.params).toEqual({ decisionId: inherited.id });
    }
    const answer = answerDecision(
      inherited,
      { kind: 'option', optionId: OPTION_B },
      0 as Revision,
      FIXED_TIMESTAMP,
    );
    expect(answer.ok).toBe(false);
    if (!answer.ok) expect(answer.error.code).toBe('DECISION_READONLY');
    expect(sourceSnapshot).toEqual({ id: testId.snapshot(1), payloadHash: 'abc123' });
    expect(inherited.title).toBe('Choose an approach');
    expect(inherited.revision).toBe(0);
    expect(inherited.answer).toBeNull();
    expect(inherited.history).toEqual([]);
  });
});

describe('local decision revision invalidation', () => {
  it('increments revision, retains history and reports every stale dependent artifact', () => {
    const decision = deepFreeze(makeDecision());
    // Build a decision that already carries a human answer at revision 1.
    const answered = unwrap(
      answerDecision(
        decision,
        { kind: 'option', optionId: OPTION_A, note: 'first choice' },
        0 as Revision,
        FIXED_TIMESTAMP,
      ),
    );
    const frozen = deepFreeze(answered);
    const frozenDependents = deepFreeze([
      ...dependents().map((item) => ({ ...item, decisionRevision: 1 as Revision })),
    ]);
    const result = reviseLocalDecision(
      frozen,
      1 as Revision,
      {
        title: 'Choose an updated approach',
        note: 'revised after review',
        answer: { kind: 'option', optionId: OPTION_B, note: 'second choice' },
      },
      { at: FIXED_TIMESTAMP, dependents: frozenDependents },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { decision: updated, staleArtifacts, retainedHistory } = result.value;

    expect(updated.revision).toBe(2);
    expect(updated.title).toBe('Choose an updated approach');
    expect(updated.note).toBe('revised after review');
    expect(updated.answer).toEqual({ kind: 'option', optionId: OPTION_B, note: 'second choice' });
    expect(updated.status).toBe('answered');
    expect(updated.history).toHaveLength(2);
    expect(updated.history[0]).toMatchObject({
      revision: 0,
      status: 'pending',
      answer: null,
      title: 'Choose an approach',
      recordedAt: FIXED_TIMESTAMP,
    });
    expect(updated.history[1]).toMatchObject({
      revision: 1,
      status: 'answered',
      answer: { kind: 'option', optionId: OPTION_A, note: 'first choice' },
      title: 'Choose an approach',
      recordedAt: FIXED_TIMESTAMP,
    });
    expect(retainedHistory).toBe(updated.history);
    expect(staleArtifacts).toEqual([
      {
        kind: 'implementation_gate',
        id: 'gate-impl-1',
        previousDecisionRevision: 1,
        currentDecisionRevision: 2,
      },
      {
        kind: 'acceptance_gate',
        id: 'gate-acc-1',
        previousDecisionRevision: 1,
        currentDecisionRevision: 2,
      },
      {
        kind: 'manifest',
        id: 'manifest-1',
        previousDecisionRevision: 1,
        currentDecisionRevision: 2,
      },
      {
        kind: 'handoff',
        id: 'handoff-1',
        previousDecisionRevision: 1,
        currentDecisionRevision: 2,
      },
    ]);
    // Previous decision versions and the original objects remain readable and unchanged.
    expect(frozen.revision).toBe(1);
    expect(frozen.title).toBe('Choose an approach');
    expect(frozen.answer).toEqual({
      kind: 'option',
      optionId: OPTION_A,
      note: 'first choice',
    });
    expect(frozenDependents.every((item) => item.decisionRevision === 1)).toBe(true);
  });

  it('only marks dependents bound to an older revision as stale', () => {
    const decision = makeDecision();
    const result = reviseLocalDecision(
      decision,
      0 as Revision,
      { note: 'tweak' },
      {
        at: FIXED_TIMESTAMP,
        dependents: [
          { kind: 'manifest', id: 'old-manifest', decisionRevision: 0 as Revision },
          { kind: 'manifest', id: 'current-manifest', decisionRevision: 1 as Revision },
          { kind: 'handoff', id: 'future-handoff', decisionRevision: 5 as Revision },
        ],
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.staleArtifacts.map((item) => item.id)).toEqual(['old-manifest']);
    expect(result.value.staleArtifacts.every((item) => item.currentDecisionRevision === 1)).toBe(true);
    expect(result.value.staleArtifacts.some((item) => item.id === 'future-handoff')).toBe(false);
    expect(result.value.staleArtifacts.some((item) => item.id === 'current-manifest')).toBe(false);
  });

  it('keeps old gates, manifest and handoff invalid until they bind the new decision revision', () => {
    const decision = deepFreeze(makeDecision({ requirement: 'optional', blocking: false }));
    const revised = unwrap(
      reviseLocalDecision(
        decision,
        0 as Revision,
        { answer: { kind: 'option', optionId: OPTION_B } },
        { at: FIXED_TIMESTAMP, dependents: dependents() },
      ),
    );
    expect(revised.decision.revision).toBe(1);
    expect(revised.decision.status).toBe('answered');

    const baseImplementation: ImplementationGateRequest = {
      kind: 'implementation',
      mode: 'automatic',
      nodeId: NODE_ID,
      nodePhase: 'awaiting_implementation',
      expectedRevision: 3 as Revision,
      currentRevision: 3 as Revision,
      currentDecisionRevision: 1 as Revision,
      decisions: [{ id: decision.id, blocking: true, status: 'answered' }],
      plan: { summary: 'Plan', decisionRevision: 1 as Revision },
    };
    const oldPlan = evaluateGate({
      ...baseImplementation,
      plan: { summary: 'Plan', decisionRevision: 0 as Revision },
    });
    expect(oldPlan.ok).toBe(false);
    if (!oldPlan.ok) {
      expect(oldPlan.error.code).toBe('GATE_STALE');
      expect(oldPlan.error.params).toEqual({
        gate: 'implementation',
        reason: 'decision_revision_stale',
      });
    }
    expect(evaluateGate(baseImplementation).ok).toBe(true);

    const baseAcceptance: AcceptanceGateRequest = {
      kind: 'acceptance',
      mode: 'automatic',
      nodeId: NODE_ID,
      nodePhase: 'awaiting_acceptance',
      expectedRevision: 3 as Revision,
      currentRevision: 3 as Revision,
      currentDecisionRevision: 1 as Revision,
      decisions: [{ id: decision.id, blocking: true, status: 'answered' }],
      manifest: { state: 'current', valid: true, decisionRevision: 1 as Revision },
      handoff: { state: 'valid', manifestValid: true, boundDecisionRevision: 1 as Revision },
      evidence: { present: true, passed: true, decisionRevision: 1 as Revision },
    };
    const oldManifest = evaluateGate({
      ...baseAcceptance,
      manifest: { state: 'current', valid: true, decisionRevision: 0 as Revision },
    });
    expect(oldManifest.ok).toBe(false);
    if (!oldManifest.ok) {
      expect(oldManifest.error.code).toBe('GATE_STALE');
      expect(oldManifest.error.params).toEqual({
        gate: 'acceptance',
        reason: 'manifest_decision_revision_stale',
      });
    }
    const oldEvidence = evaluateGate({
      ...baseAcceptance,
      evidence: { present: true, passed: true, decisionRevision: 0 as Revision },
    });
    expect(oldEvidence.ok).toBe(false);
    if (!oldEvidence.ok) {
      expect(oldEvidence.error.code).toBe('GATE_STALE');
      expect(oldEvidence.error.params).toEqual({
        gate: 'acceptance',
        reason: 'acceptance_evidence_stale',
      });
    }
    const oldHandoff = evaluateGate({
      ...baseAcceptance,
      handoff: { state: 'valid', manifestValid: true, boundDecisionRevision: 0 as Revision },
    });
    expect(oldHandoff.ok).toBe(false);
    if (!oldHandoff.ok) {
      expect(oldHandoff.error.code).toBe('HANDOFF_INVALID');
      expect(oldHandoff.error.params).toEqual({ reason: 'stale_revision' });
    }
    expect(evaluateGate(baseAcceptance).ok).toBe(true);
  });

  it('re-validates the existing answer when the definition changes and rejects invalid combinations', () => {
    const deferred = deepFreeze(
      makeDecision({ requirement: 'optional', blocking: false }),
    );
    const withDefer = unwrap(
      answerDecision(
        deferred,
        { kind: 'defer', reason: 'waiting for data' },
        0 as Revision,
        FIXED_TIMESTAMP,
      ),
    );
    const frozen = deepFreeze(withDefer);
    const tightened = reviseLocalDecision(
      frozen,
      1 as Revision,
      { requirement: 'required', blocking: true },
      { at: FIXED_TIMESTAMP },
    );
    expect(tightened.ok).toBe(false);
    if (!tightened.ok) {
      expect(tightened.error.code).toBe('DECISION_ANSWER_INVALID');
      expect(tightened.error.params).toEqual({
        decisionId: frozen.id,
        reason: 'skip_or_defer_not_allowed',
      });
    }
    const removedOption = reviseLocalDecision(
      frozen,
      1 as Revision,
      { answer: { kind: 'option', optionId: OPTION_A } },
      { at: FIXED_TIMESTAMP },
    );
    expect(removedOption.ok).toBe(true);
    const withoutFirstOption = reviseLocalDecision(
      removedOption.ok ? deepFreeze(removedOption.value.decision) : frozen,
      2 as Revision,
      { options: [{ id: OPTION_B, label: 'Only B', description: null }] },
      { at: FIXED_TIMESTAMP },
    );
    expect(withoutFirstOption.ok).toBe(false);
    if (!withoutFirstOption.ok) {
      expect(withoutFirstOption.error.code).toBe('DECISION_ANSWER_INVALID');
      expect(withoutFirstOption.error.params).toEqual({
        decisionId: frozen.id,
        reason: 'option_not_found',
      });
    }
  });

  it('rejects stale revisions, empty titles and never auto-selects a recommendation', () => {
    const decision = deepFreeze(makeDecision());
    const stale = reviseLocalDecision(
      decision,
      3 as Revision,
      { note: 'stale edit' },
      { at: FIXED_TIMESTAMP },
    );
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONFLICT_REVISION');
      expect(stale.error.params).toEqual({ entity: 'decision', expected: 3, actual: 0 });
    }
    const emptyTitle = reviseLocalDecision(
      decision,
      0 as Revision,
      { title: '   ' },
      { at: FIXED_TIMESTAMP },
    );
    expect(emptyTitle.ok).toBe(false);
    if (!emptyTitle.ok) {
      expect(emptyTitle.error.code).toBe('INVALID_REQUEST');
      expect(emptyTitle.error.params).toEqual({ field: 'title', reason: 'empty_value' });
    }
    const noteOnly = reviseLocalDecision(
      decision,
      0 as Revision,
      { note: 'clarify context' },
      { at: FIXED_TIMESTAMP },
    );
    expect(noteOnly.ok).toBe(true);
    if (noteOnly.ok) {
      expect(noteOnly.value.decision.answer).toBeNull();
      expect(noteOnly.value.decision.status).toBe('pending');
      expect(noteOnly.value.decision.recommendedOptionId).toBe(OPTION_A);
      expect(noteOnly.value.decision.revision).toBe(1);
    }
    const gate = evaluateGate({
      kind: 'implementation',
      mode: 'automatic',
      nodeId: NODE_ID,
      nodePhase: 'awaiting_implementation',
      expectedRevision: 2 as Revision,
      currentRevision: 2 as Revision,
      currentDecisionRevision: 1 as Revision,
      decisions: [
        {
          id: decision.id,
          blocking: decision.blocking,
          status: noteOnly.ok ? noteOnly.value.decision.status : 'pending',
        },
      ],
      plan: { summary: 'Try auto', decisionRevision: 1 as Revision },
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.error.code).toBe('UNRESOLVED_DECISIONS');
  });
});
