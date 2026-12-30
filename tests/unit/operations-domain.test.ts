import { describe, expect, it } from 'vitest';

import {
  ACTIVE_OPERATION_STATUSES,
  OPERATION_STATUSES,
  assertOperationTransition,
  canTransitionOperation,
  isActiveOperationStatus,
  isTerminalOperationStatus,
  type OperationStatus,
} from '../../src/index.js';

const EXPECTED: Readonly<Record<OperationStatus, readonly OperationStatus[]>> = {
  pending: ['in_progress'],
  in_progress: ['succeeded', 'failed', 'recovery_required'],
  recovery_required: ['succeeded', 'failed', 'pending'],
  succeeded: [],
  failed: [],
};

describe('operation state machine', () => {
  it('allows only the declared transitions and rejects all others', () => {
    for (const from of OPERATION_STATUSES) {
      for (const to of OPERATION_STATUSES) {
        const allowed = EXPECTED[from].includes(to);
        expect(canTransitionOperation(from, to), `${from}->${to}`).toBe(allowed);
        const result = assertOperationTransition(from, to);
        expect(result.ok, `${from}->${to}`).toBe(allowed);
        if (!result.ok) {
          expect(result.error.code).toBe('OPERATION_STATE_INVALID');
          expect(result.error.params).toEqual({ from, to });
        }
      }
      expect(isTerminalOperationStatus(from)).toBe(from === 'succeeded' || from === 'failed');
      expect(isActiveOperationStatus(from)).toBe(ACTIVE_OPERATION_STATUSES.includes(from));
    }
    expect(ACTIVE_OPERATION_STATUSES).toEqual(['pending', 'in_progress', 'recovery_required']);
  });
});
