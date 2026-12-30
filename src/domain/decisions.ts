import { appError, type AppError, type AppResult } from '../shared/errors/index.js';
import type {
  DecisionId,
  IsoTimestamp,
  OptionId,
  Revision,
  SnapshotId,
} from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import {
  DECISION_ANSWER_KINDS,
  includesValue,
  type DecisionAnswerInvalidReason,
  type DecisionRequirement,
  type DecisionStatus,
  type DependentArtifactKind,
} from '../shared/vocabulary.js';
import { INITIAL_REVISION, nextRevision } from './revision.js';

export interface DecisionOption {
  readonly id: OptionId;
  readonly label: string;
  readonly description: string | null;
}

/**
 * Exactly one primary selection is representable: option, custom, skip or
 * defer. `note` is independent from the answer and may be empty.
 */
export type DecisionAnswer =
  | { readonly kind: 'option'; readonly optionId: OptionId; readonly note: string }
  | { readonly kind: 'custom'; readonly customText: string; readonly note: string }
  | { readonly kind: 'skip'; readonly reason: string; readonly note: string }
  | { readonly kind: 'defer'; readonly reason: string; readonly note: string };

export interface DecisionVersion {
  readonly revision: Revision;
  readonly title: string;
  readonly requirement: DecisionRequirement;
  readonly blocking: boolean;
  readonly options: readonly DecisionOption[];
  readonly allowCustom: boolean;
  readonly recommendedOptionId: OptionId | null;
  readonly status: DecisionStatus;
  readonly answer: DecisionAnswer | null;
  readonly note: string;
  readonly recordedAt: IsoTimestamp;
}

export interface DecisionRecord {
  readonly id: DecisionId;
  readonly logicalKey: string;
  readonly title: string;
  readonly requirement: DecisionRequirement;
  readonly blocking: boolean;
  readonly options: readonly DecisionOption[];
  readonly recommendedOptionId: OptionId | null;
  readonly allowCustom: boolean;
  readonly inherited: boolean;
  readonly sourceSnapshotId: SnapshotId | null;
  readonly revision: Revision;
  readonly status: DecisionStatus;
  readonly answer: DecisionAnswer | null;
  readonly note: string;
  readonly history: readonly DecisionVersion[];
}

export interface CreateDecisionInput {
  readonly id: DecisionId;
  readonly logicalKey: string;
  readonly title: string;
  readonly requirement: DecisionRequirement;
  readonly blocking: boolean;
  readonly options: readonly DecisionOption[];
  readonly recommendedOptionId?: OptionId | null;
  readonly allowCustom: boolean;
  readonly inherited?: boolean;
  readonly sourceSnapshotId?: SnapshotId | null;
}

export function createDecision(input: CreateDecisionInput): DecisionRecord {
  return {
    id: input.id,
    logicalKey: input.logicalKey,
    title: input.title,
    requirement: input.requirement,
    blocking: input.blocking,
    options: Object.freeze([...input.options]) as readonly DecisionOption[],
    recommendedOptionId: input.recommendedOptionId ?? null,
    allowCustom: input.allowCustom,
    inherited: input.inherited ?? false,
    sourceSnapshotId: input.sourceSnapshotId ?? null,
    revision: INITIAL_REVISION,
    status: 'pending',
    answer: null,
    note: '',
    history: Object.freeze([]) as readonly DecisionVersion[],
  };
}

export type DecisionAnswerSubject = Pick<
  DecisionRecord,
  'id' | 'requirement' | 'blocking' | 'options' | 'allowCustom'
>;

function answerInvalid(
  decisionId: DecisionId,
  reason: DecisionAnswerInvalidReason,
): AppError {
  return appError('DECISION_ANSWER_INVALID', { decisionId, reason });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ANSWER_KEYS: Readonly<Record<string, readonly string[]>> = {
  option: ['kind', 'optionId', 'note'],
  custom: ['kind', 'customText', 'note'],
  skip: ['kind', 'reason', 'note'],
  defer: ['kind', 'reason', 'note'],
};

/**
 * Validates an untrusted structured answer against the decision definition.
 * - option must reference an existing option;
 * - custom must be allowed and non-empty;
 * - only one primary selection is accepted;
 * - skip/defer only for optional, non-blocking decisions and with a reason;
 * - required blocking decisions can never be skipped or deferred;
 * - note is optional but must be a string (empty note is valid).
 */
export function validateDecisionAnswer(
  decision: DecisionAnswerSubject,
  raw: unknown,
): AppResult<DecisionAnswer> {
  if (raw === null || raw === undefined) {
    return err(answerInvalid(decision.id, 'answer_missing'));
  }
  if (!isPlainRecord(raw)) {
    return err(answerInvalid(decision.id, 'malformed'));
  }
  const kind = raw.kind;
  if (!includesValue(DECISION_ANSWER_KINDS, kind)) {
    return err(answerInvalid(decision.id, 'unknown_kind'));
  }
  if ('note' in raw && raw.note !== undefined && typeof raw.note !== 'string') {
    return err(answerInvalid(decision.id, 'note_not_string'));
  }
  const note = typeof raw.note === 'string' ? raw.note : '';

  const hasOptionSelection = typeof raw.optionId === 'string' && raw.optionId.length > 0;
  const hasCustomSelection = typeof raw.customText === 'string' && raw.customText.trim().length > 0;
  if (hasOptionSelection && hasCustomSelection) {
    return err(answerInvalid(decision.id, 'multiple_primary_selections'));
  }

  const allowedKeys = ANSWER_KEYS[kind] ?? [];
  for (const key of Object.keys(raw)) {
    if (allowedKeys.includes(key)) continue;
    if (
      (key === 'optionId' && hasOptionSelection) ||
      (key === 'customText' && hasCustomSelection)
    ) {
      return err(answerInvalid(decision.id, 'multiple_primary_selections'));
    }
    return err(answerInvalid(decision.id, 'malformed'));
  }

  switch (kind) {
    case 'option': {
      const optionId = raw.optionId;
      if (
        typeof optionId !== 'string' ||
        !decision.options.some((option) => option.id === optionId)
      ) {
        return err(answerInvalid(decision.id, 'option_not_found'));
      }
      return ok({ kind: 'option', optionId: optionId as OptionId, note });
    }
    case 'custom': {
      if (!decision.allowCustom) {
        return err(answerInvalid(decision.id, 'custom_not_allowed'));
      }
      const customText = raw.customText;
      if (typeof customText !== 'string' || customText.trim().length === 0) {
        return err(answerInvalid(decision.id, 'custom_text_empty'));
      }
      return ok({ kind: 'custom', customText, note });
    }
    case 'skip':
    case 'defer': {
      if (decision.requirement !== 'optional' || decision.blocking) {
        return err(answerInvalid(decision.id, 'skip_or_defer_not_allowed'));
      }
      const reason = raw.reason;
      if (typeof reason !== 'string' || reason.trim().length === 0) {
        return err(answerInvalid(decision.id, 'reason_required'));
      }
      return kind === 'skip'
        ? ok({ kind: 'skip', reason, note })
        : ok({ kind: 'defer', reason, note });
    }
  }
}

export function decisionStatusForAnswer(answer: DecisionAnswer): DecisionStatus {
  switch (answer.kind) {
    case 'option':
    case 'custom':
      return 'answered';
    case 'skip':
      return 'skipped';
    case 'defer':
      return 'deferred';
  }
}

/** Recommendation is never an answer: an unanswered decision stays pending. */
export function isDecisionResolved(decision: Pick<DecisionRecord, 'status'>): boolean {
  return decision.status !== 'pending';
}

export function isBlockingDecisionUnresolved(
  decision: Pick<DecisionRecord, 'blocking' | 'status'>,
): boolean {
  return decision.blocking && decision.status === 'pending';
}

export function unresolvedBlockingDecisionIds(
  decisions: readonly (Pick<DecisionRecord, 'id' | 'blocking' | 'status'>)[],
): readonly DecisionId[] {
  return decisions.filter(isBlockingDecisionUnresolved).map((decision) => decision.id);
}

export function assertNoUnresolvedBlockingDecisions(
  decisions: readonly Pick<DecisionRecord, 'id' | 'blocking' | 'status'>[],
): AppResult<void> {
  const unresolved = unresolvedBlockingDecisionIds(decisions);
  if (unresolved.length > 0) {
    return err(appError('UNRESOLVED_DECISIONS', { count: unresolved.length }));
  }
  return ok(undefined);
}

function snapshotDecisionVersion(decision: DecisionRecord, recordedAt: IsoTimestamp): DecisionVersion {
  return {
    revision: decision.revision,
    title: decision.title,
    requirement: decision.requirement,
    blocking: decision.blocking,
    options: decision.options,
    allowCustom: decision.allowCustom,
    recommendedOptionId: decision.recommendedOptionId,
    status: decision.status,
    answer: decision.answer,
    note: decision.note,
    recordedAt,
  };
}

/**
 * Records a validated human answer on a local decision. Inherited decisions
 * are read-only; answering increments the decision revision and preserves
 * the previous version in append-only history.
 */
export function answerDecision(
  decision: DecisionRecord,
  rawAnswer: unknown,
  expectedRevision: Revision,
  at: IsoTimestamp,
): AppResult<DecisionRecord> {
  if (decision.inherited) {
    return err(appError('DECISION_READONLY', { decisionId: decision.id }));
  }
  if (decision.revision !== expectedRevision) {
    return err(
      appError('CONFLICT_REVISION', {
        entity: 'decision',
        expected: expectedRevision,
        actual: decision.revision,
      }),
    );
  }
  const validated = validateDecisionAnswer(decision, rawAnswer);
  if (!validated.ok) return err(validated.error);
  const previous = snapshotDecisionVersion(decision, at);
  return ok({
    ...decision,
    revision: nextRevision(decision.revision),
    status: decisionStatusForAnswer(validated.value),
    answer: validated.value,
    history: Object.freeze([...decision.history, previous]) as readonly DecisionVersion[],
  });
}

export interface DecisionPatch {
  readonly title?: string;
  readonly requirement?: DecisionRequirement;
  readonly blocking?: boolean;
  readonly options?: readonly DecisionOption[];
  readonly recommendedOptionId?: OptionId | null;
  readonly allowCustom?: boolean;
  /** When omitted the current answer is re-validated unchanged. */
  readonly answer?: unknown;
  readonly note?: string;
}

export interface DependentArtifact {
  readonly kind: DependentArtifactKind;
  readonly id: string;
  readonly decisionRevision: Revision;
}

export interface StaleArtifact {
  readonly kind: DependentArtifactKind;
  readonly id: string;
  readonly previousDecisionRevision: Revision;
  readonly currentDecisionRevision: Revision;
}

export interface DecisionRevisionResult {
  readonly decision: DecisionRecord;
  readonly staleArtifacts: readonly StaleArtifact[];
  readonly retainedHistory: readonly DecisionVersion[];
}

export interface ReviseDecisionContext {
  readonly at: IsoTimestamp;
  readonly dependents?: readonly DependentArtifact[];
}

/**
 * Revises a local decision before completion. A successful revision:
 * - increments the decision revision exactly once;
 * - preserves the old version in append-only history;
 * - re-validates the answer against the revised definition;
 * - returns dependent gates/manifest/handoff artifacts bound to an older
 *   revision as stale without deleting or mutating completed snapshots.
 * Inherited decisions fail with DECISION_READONLY.
 */
export function reviseLocalDecision(
  decision: DecisionRecord,
  expectedRevision: Revision,
  patch: DecisionPatch,
  context: ReviseDecisionContext,
): AppResult<DecisionRevisionResult> {
  if (decision.inherited) {
    return err(appError('DECISION_READONLY', { decisionId: decision.id }));
  }
  if (decision.revision !== expectedRevision) {
    return err(
      appError('CONFLICT_REVISION', {
        entity: 'decision',
        expected: expectedRevision,
        actual: decision.revision,
      }),
    );
  }

  const title = patch.title ?? decision.title;
  if (title.trim().length === 0) {
    return err(appError('INVALID_REQUEST', { field: 'title', reason: 'empty_value' }));
  }
  const requirement = patch.requirement ?? decision.requirement;
  const blocking = patch.blocking ?? decision.blocking;
  const options = patch.options ?? decision.options;
  const allowCustom = patch.allowCustom ?? decision.allowCustom;
  const subject: DecisionAnswerSubject = {
    id: decision.id,
    requirement,
    blocking,
    options,
    allowCustom,
  };

  let answer: DecisionAnswer | null = decision.answer;
  let status: DecisionStatus = decision.status;
  if (patch.answer !== undefined) {
    const validated = validateDecisionAnswer(subject, patch.answer);
    if (!validated.ok) return err(validated.error);
    answer = validated.value;
    status = decisionStatusForAnswer(answer);
  } else if (decision.answer !== null) {
    const revalidated = validateDecisionAnswer(subject, decision.answer);
    if (!revalidated.ok) return err(revalidated.error);
    answer = revalidated.value;
    status = decisionStatusForAnswer(answer);
  } else if (decision.status !== 'removed') {
    status = 'pending';
  }

  const previous = snapshotDecisionVersion(decision, context.at);
  const newRevision = nextRevision(decision.revision);
  const updated: DecisionRecord = {
    ...decision,
    title,
    requirement,
    blocking,
    options: Object.freeze([...options]) as readonly DecisionOption[],
    recommendedOptionId:
      patch.recommendedOptionId === undefined
        ? decision.recommendedOptionId
        : patch.recommendedOptionId,
    allowCustom,
    note: patch.note ?? decision.note,
    revision: newRevision,
    status,
    answer,
    history: Object.freeze([...decision.history, previous]) as readonly DecisionVersion[],
  };

  const staleArtifacts: StaleArtifact[] = [];
  for (const dependent of context.dependents ?? []) {
    // Only artifacts bound to an older decision revision become stale.
    // Artifacts already bound to the new revision stay valid; a revision
    // beyond the new one is not produced by this revision step and is not
    // declared stale here.
    if (dependent.decisionRevision < newRevision) {
      staleArtifacts.push({
        kind: dependent.kind,
        id: dependent.id,
        previousDecisionRevision: dependent.decisionRevision,
        currentDecisionRevision: newRevision,
      });
    }
  }
  return ok({
    decision: updated,
    staleArtifacts: Object.freeze(staleArtifacts) as readonly StaleArtifact[],
    retainedHistory: updated.history,
  });
}
