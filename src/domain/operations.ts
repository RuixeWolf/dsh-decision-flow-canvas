import { appError, type AppResult } from '../shared/errors/index.js';
import { err, ok } from '../shared/result.js';
import type { OperationStatus } from '../shared/vocabulary.js';

const TRANSITIONS: Readonly<Record<OperationStatus, readonly OperationStatus[]>> = {
  pending: ['in_progress'],
  in_progress: ['succeeded', 'failed', 'recovery_required'],
  recovery_required: ['succeeded', 'failed', 'pending'],
  succeeded: [],
  failed: [],
};

export const ACTIVE_OPERATION_STATUSES: readonly OperationStatus[] = [
  'pending',
  'in_progress',
  'recovery_required',
];

export function canTransitionOperation(from: OperationStatus, to: OperationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertOperationTransition(from: OperationStatus, to: OperationStatus): AppResult<void> {
  if (!canTransitionOperation(from, to)) {
    return err(appError('OPERATION_STATE_INVALID', { from, to }));
  }
  return ok(undefined);
}

export function isTerminalOperationStatus(status: OperationStatus): boolean {
  return status === 'succeeded' || status === 'failed';
}

export function isActiveOperationStatus(status: OperationStatus): boolean {
  return ACTIVE_OPERATION_STATUSES.includes(status);
}
