import { appError, type AppError, type AppResult } from '../shared/errors/index.js';
import type { Revision } from '../shared/ids.js';
import type { RevisionEntity } from '../shared/vocabulary.js';
import { err, ok, type Result } from '../shared/result.js';

export const INITIAL_REVISION = 0 as Revision;

export function nextRevision(revision: Revision): Revision {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError('revision is outside the safe integer range');
  }
  return (revision + 1) as Revision;
}

/** Compare-and-swap precondition check; never mutates anything. */
export function assertExpectedRevision(
  entity: RevisionEntity,
  actual: Revision,
  expected: Revision,
): AppResult<void> {
  if (actual !== expected) {
    return err(appError('CONFLICT_REVISION', { entity, expected, actual }));
  }
  return ok(undefined);
}

export interface Revisioned {
  readonly revision: Revision;
}

/**
 * Pure optimistic mutation: the callback runs only when expectedRevision
 * matches, and a successful result advances the revision by exactly one.
 * Any failure leaves the original aggregate untouched.
 */
export function casMutate<T extends Revisioned>(
  aggregate: T,
  expected: Revision,
  entity: RevisionEntity,
  mutate: (current: T) => Result<T, AppError>,
): AppResult<T> {
  const precondition = assertExpectedRevision(entity, aggregate.revision, expected);
  if (!precondition.ok) return err(precondition.error);
  const mutated = mutate(aggregate);
  if (!mutated.ok) return err(mutated.error);
  return ok({
    ...mutated.value,
    revision: nextRevision(aggregate.revision),
  } as T);
}
