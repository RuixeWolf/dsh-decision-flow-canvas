import { describe, expect, it } from 'vitest';
import {
  DECISION_ANSWER_KINDS,
  answerDecision,
  assertNoUnresolvedBlockingDecisions,
  decisionStatusForAnswer,
  isBlockingDecisionUnresolved,
  isDecisionResolved,
  unresolvedBlockingDecisionIds,
  validateDecisionAnswer,
  type DecisionAnswer,
  type DecisionRecord,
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

describe('structured decision answers', () => {
  const requiredBlocking = makeDecision();
  const optionalNonBlocking = makeDecision({
    id: testId.decision(2),
    requirement: 'optional',
    blocking: false,
  });
  const optionalBlocking = makeDecision({
    id: testId.decision(3),
    requirement: 'optional',
    blocking: true,
  });
  const customDisallowed = makeDecision({
    id: testId.decision(4),
    allowCustom: false,
  });

  it('accepts an existing option with optional note and a non-empty custom answer', () => {
    const option = validateDecisionAnswer(requiredBlocking, {
      kind: 'option',
      optionId: OPTION_B,
      note: 'prefer B',
    });
    expect(option).toEqual({
      ok: true,
      value: { kind: 'option', optionId: OPTION_B, note: 'prefer B' },
    });
    const withoutNote = validateDecisionAnswer(requiredBlocking, {
      kind: 'option',
      optionId: OPTION_A,
    });
    expect(withoutNote.ok).toBe(true);
    if (withoutNote.ok) expect(withoutNote.value.note).toBe('');
    expect(validateDecisionAnswer(requiredBlocking, { kind: 'option', optionId: OPTION_A, note: '' }).ok).toBe(
      true,
    );

    const custom = validateDecisionAnswer(requiredBlocking, {
      kind: 'custom',
      customText: '  用户自定义方案 Plan C  ',
      note: '保留原文',
    });
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.value).toEqual({
        kind: 'custom',
        customText: '  用户自定义方案 Plan C  ',
        note: '保留原文',
      });
    }
  });

  it('rejects missing, empty or disallowed custom answers', () => {
    for (const raw of [
      { kind: 'custom', customText: '' },
      { kind: 'custom', customText: '   ' },
      { kind: 'custom' },
      { kind: 'custom', customText: 42 },
    ]) {
      const result = validateDecisionAnswer(requiredBlocking, raw);
      expect(result.ok, JSON.stringify(raw)).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DECISION_ANSWER_INVALID');
        expect(result.error.params).toEqual({
          decisionId: requiredBlocking.id,
          reason: 'custom_text_empty',
        });
      }
    }
    const disallowed = validateDecisionAnswer(customDisallowed, {
      kind: 'custom',
      customText: 'Open text',
    });
    expect(disallowed.ok).toBe(false);
    if (!disallowed.ok) {
      expect(disallowed.error.params).toEqual({
        decisionId: customDisallowed.id,
        reason: 'custom_not_allowed',
      });
    }
  });

  it('rejects options that do not exist in the decision definition', () => {
    for (const raw of [
      { kind: 'option', optionId: testId.option(99) },
      { kind: 'option', optionId: 'not-an-option' },
      { kind: 'option' },
      { kind: 'option', optionId: 7 },
    ]) {
      const result = validateDecisionAnswer(requiredBlocking, raw);
      expect(result.ok, JSON.stringify(raw)).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DECISION_ANSWER_INVALID');
        expect(result.error.params).toEqual({
          decisionId: requiredBlocking.id,
          reason: 'option_not_found',
        });
      }
    }
  });

  it('allows only one primary selection and rejects malformed shapes', () => {
    const conflicts = [
      { kind: 'option', optionId: OPTION_A, customText: 'also custom' },
      { kind: 'custom', customText: 'custom answer', optionId: OPTION_A },
      { kind: 'skip', reason: 'later', optionId: OPTION_A },
      { kind: 'defer', reason: 'later', customText: 'custom' },
    ];
    for (const raw of conflicts) {
      const result = validateDecisionAnswer(optionalNonBlocking, raw);
      expect(result.ok, JSON.stringify(raw)).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DECISION_ANSWER_INVALID');
        expect(result.error.params).toEqual({
          decisionId: optionalNonBlocking.id,
          reason: 'multiple_primary_selections',
        });
      }
    }
    expect(DECISION_ANSWER_KINDS).toEqual(['option', 'custom', 'skip', 'defer']);

    for (const raw of [undefined, null, 'option', 7, [], {}]) {
      const result = validateDecisionAnswer(requiredBlocking, raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DECISION_ANSWER_INVALID');
        expect(result.error.params).toEqual({
          decisionId: requiredBlocking.id,
          reason: expect.stringMatching(/^(answer_missing|malformed|unknown_kind)$/),
        });
      }
    }
    const unknownKind = validateDecisionAnswer(requiredBlocking, { kind: 'multi', optionId: OPTION_A });
    expect(unknownKind.ok).toBe(false);
    if (!unknownKind.ok) {
      expect(unknownKind.error.params).toEqual({
        decisionId: requiredBlocking.id,
        reason: 'unknown_kind',
      });
    }
    const extraKey = validateDecisionAnswer(requiredBlocking, {
      kind: 'option',
      optionId: OPTION_A,
      extra: true,
    });
    expect(extraKey.ok).toBe(false);
    if (!extraKey.ok) {
      expect(extraKey.error.params).toEqual({
        decisionId: requiredBlocking.id,
        reason: 'malformed',
      });
    }
    const badNote = validateDecisionAnswer(requiredBlocking, {
      kind: 'option',
      optionId: OPTION_A,
      note: 5,
    });
    expect(badNote.ok).toBe(false);
    if (!badNote.ok) {
      expect(badNote.error.params).toEqual({
        decisionId: requiredBlocking.id,
        reason: 'note_not_string',
      });
    }
  });

  it('forbids skip and defer for required or blocking decisions', () => {
    for (const kind of ['skip', 'defer'] as const) {
      for (const decision of [requiredBlocking, optionalBlocking]) {
        const result = validateDecisionAnswer(decision, { kind, reason: 'I want to wait' });
        expect(result.ok, `${decision.id}:${kind}`).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe('DECISION_ANSWER_INVALID');
          expect(result.error.params).toEqual({
            decisionId: decision.id,
            reason: 'skip_or_defer_not_allowed',
          });
        }
      }
    }
    const requiredDecisionOptionalFlag = makeDecision({
      requirement: 'required',
      blocking: false,
    });
    const skip = validateDecisionAnswer(requiredDecisionOptionalFlag, {
      kind: 'skip',
      reason: 'not needed',
    });
    expect(skip.ok).toBe(false);
    if (!skip.ok) {
      expect(skip.error.params).toEqual({
        decisionId: requiredDecisionOptionalFlag.id,
        reason: 'skip_or_defer_not_allowed',
      });
    }
  });

  it('accepts skip/defer only for optional non-blocking decisions with a non-empty reason', () => {
    for (const kind of ['skip', 'defer'] as const) {
      const accepted = validateDecisionAnswer(optionalNonBlocking, {
        kind,
        reason: '  Need more data first  ',
        note: 'follow up later',
      });
      expect(accepted.ok).toBe(true);
      if (accepted.ok) {
        expect(accepted.value).toEqual({
          kind,
          reason: '  Need more data first  ',
          note: 'follow up later',
        });
      }
      for (const reason of ['', '   ', undefined, 7]) {
        const invalid = validateDecisionAnswer(optionalNonBlocking, { kind, reason });
        expect(invalid.ok).toBe(false);
        if (!invalid.ok) {
          expect(invalid.error.params).toEqual({
            decisionId: optionalNonBlocking.id,
            reason: 'reason_required',
          });
        }
      }
    }
  });
});

describe('decision records, blocking and recommendations', () => {
  it('starts pending with no automatic answer even when a recommendation exists', () => {
    const decision = deepFreeze(makeDecision());
    expect(decision.revision).toBe(0);
    expect(decision.status).toBe('pending');
    expect(decision.answer).toBeNull();
    expect(decision.recommendedOptionId).toBe(OPTION_A);
    expect(decision.history).toEqual([]);
    expect(isDecisionResolved(decision)).toBe(false);
    expect(isBlockingDecisionUnresolved(decision)).toBe(true);
    expect(unresolvedBlockingDecisionIds([decision])).toEqual([decision.id]);

    const unresolved = assertNoUnresolvedBlockingDecisions([decision]);
    expect(unresolved.ok).toBe(false);
    if (!unresolved.ok) {
      expect(unresolved.error.code).toBe('UNRESOLVED_DECISIONS');
      expect(unresolved.error.params).toEqual({ count: 1 });
    }
    const multiple = assertNoUnresolvedBlockingDecisions([
      decision,
      makeDecision({ id: testId.decision(2) }),
    ]);
    expect(multiple.ok).toBe(false);
    if (!multiple.ok) expect(multiple.error.params).toEqual({ count: 2 });
    expect(decision.answer).toBeNull();
    expect(decision.status).toBe('pending');

    const resolvedBlocking = { ...decision, status: 'answered' as const };
    expect(isDecisionResolved(resolvedBlocking)).toBe(true);
    expect(isBlockingDecisionUnresolved(resolvedBlocking)).toBe(false);
    expect(unresolvedBlockingDecisionIds([resolvedBlocking])).toEqual([]);
    expect(assertNoUnresolvedBlockingDecisions([resolvedBlocking]).ok).toBe(true);
    const nonBlockingPending = { ...decision, blocking: false };
    expect(isBlockingDecisionUnresolved(nonBlockingPending)).toBe(false);
    expect(assertNoUnresolvedBlockingDecisions([nonBlockingPending]).ok).toBe(true);
  });

  it('maps answers to answered, skipped and deferred statuses', () => {
    const answers: readonly [DecisionAnswer, string][] = [
      [{ kind: 'option', optionId: OPTION_A, note: '' }, 'answered'],
      [{ kind: 'custom', customText: 'x', note: '' }, 'answered'],
      [{ kind: 'skip', reason: 'later', note: '' }, 'skipped'],
      [{ kind: 'defer', reason: 'later', note: '' }, 'deferred'],
    ];
    for (const [answer, status] of answers) {
      expect(decisionStatusForAnswer(answer)).toBe(status);
    }
  });

  it('records an answer with revision CAS and immutable history', () => {
    const decision = deepFreeze(makeDecision());
    const result = answerDecision(
      decision,
      { kind: 'option', optionId: OPTION_B, note: 'human choice' },
      0 as Revision,
      FIXED_TIMESTAMP,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const updated = result.value;
    expect(updated.revision).toBe(1);
    expect(updated.status).toBe('answered');
    expect(updated.answer).toEqual({ kind: 'option', optionId: OPTION_B, note: 'human choice' });
    expect(updated.history).toHaveLength(1);
    expect(updated.history[0]).toMatchObject({
      revision: 0,
      status: 'pending',
      answer: null,
      recordedAt: FIXED_TIMESTAMP,
    });
    expect(decision.revision).toBe(0);
    expect(decision.answer).toBeNull();

    const stale = answerDecision(updated, { kind: 'option', optionId: OPTION_A }, 0 as Revision, FIXED_TIMESTAMP);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONFLICT_REVISION');
      expect(stale.error.params).toEqual({ entity: 'decision', expected: 0, actual: 1 });
    }
    const invalid = answerDecision(updated, { kind: 'option', optionId: testId.option(99) }, 1 as Revision, FIXED_TIMESTAMP);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.code).toBe('DECISION_ANSWER_INVALID');
      expect(invalid.error.params).toEqual({
        decisionId: decision.id,
        reason: 'option_not_found',
      });
    }
  });

  it('accepts skip and defer through answerDecision for optional non-blocking decisions and retains reasons', () => {
    const decision = deepFreeze(
      makeDecision({ requirement: 'optional', blocking: false }),
    ) as DecisionRecord;
    const deferred = unwrap(
      answerDecision(
        decision,
        { kind: 'defer', reason: '等待预算确认', note: 'Q2' },
        0 as Revision,
        FIXED_TIMESTAMP,
      ),
    );
    expect(deferred.status).toBe('deferred');
    expect(deferred.answer).toEqual({ kind: 'defer', reason: '等待预算确认', note: 'Q2' });
    expect(deferred.revision).toBe(1);
    const skipped = unwrap(
      answerDecision(
        deepFreeze(makeDecision({ id: testId.decision(2), requirement: 'optional', blocking: false })),
        { kind: 'skip', reason: 'not applicable' },
        0 as Revision,
        FIXED_TIMESTAMP,
      ),
    );
    expect(skipped.status).toBe('skipped');
    expect(skipped.answer).toEqual({ kind: 'skip', reason: 'not applicable', note: '' });
  });

  it('rejects any attempt to answer an inherited decision as read-only', () => {
    const inherited = deepFreeze(
      makeDecision({
        id: testId.decision(8),
        inherited: true,
        sourceSnapshotId: testId.snapshot(1),
      }),
    );
    const result = answerDecision(
      inherited,
      { kind: 'option', optionId: OPTION_A },
      0 as Revision,
      FIXED_TIMESTAMP,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('DECISION_READONLY');
      expect(result.error.params).toEqual({ decisionId: inherited.id });
    }
    expect(inherited.answer).toBeNull();
    expect(inherited.sourceSnapshotId).toBe(testId.snapshot(1));
  });
});
