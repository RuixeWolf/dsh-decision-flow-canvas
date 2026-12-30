import { describe, expect, it } from 'vitest';
import {
  NODE_HEALTHS,
  NODE_PHASES,
  PAUSABLE_PHASES,
  archiveNodeStatus,
  assertNodeActionAllowed,
  assertNodeHealthy,
  assertWorkflowAllowsNewWork,
  createInitialNodeStatus,
  createInitialWorkflowStatus,
  isTerminalNodePhase,
  restoreNodeStatus,
  transitionNodePhase,
  transitionWorkflowLifecycle,
  type NodePhase,
  type NodeStatus,
  type PausablePhase,
  type Revision,
} from '../../src/index.js';
import { FIXED_TIMESTAMP, deepFreeze, testId } from '../helpers/fixtures.js';

const ALLOWED_ACTIVE_TARGETS: Readonly<Record<PausablePhase, readonly NodePhase[]>> = {
  provisioning: ['draft'],
  draft: ['analyzing'],
  analyzing: ['awaiting_decisions', 'awaiting_implementation'],
  awaiting_decisions: ['analyzing', 'implementing'],
  awaiting_implementation: ['implementing', 'analyzing'],
  implementing: ['awaiting_decisions', 'awaiting_acceptance'],
  awaiting_acceptance: ['completed', 'analyzing', 'implementing'],
};

function statusAt(phase: NodePhase): NodeStatus {
  if (phase === 'paused') {
    return {
      ...createInitialNodeStatus(),
      phase,
      resumePhase: 'analyzing',
      failedFrom: null,
      failedErrorCode: null,
    };
  }
  if (phase === 'failed') {
    return {
      ...createInitialNodeStatus(),
      phase,
      resumePhase: null,
      failedFrom: 'analyzing',
      failedErrorCode: 'NODE_BUSY',
    };
  }
  return { ...createInitialNodeStatus(), phase };
}

describe('node phase transition table', () => {
  it('accepts every allowed active-phase transition and rejects every other target', () => {
    const facts = { quiescent: true, failureConfirmed: true, hasResumeCheckpoint: true };
    for (const from of PAUSABLE_PHASES) {
      const allowed = [...ALLOWED_ACTIVE_TARGETS[from], 'paused', 'failed'];
      for (const target of NODE_PHASES) {
        const result = transitionNodePhase(statusAt(from), target, facts);
        if (allowed.includes(target)) {
          expect(result.ok, `${from} -> ${target}`).toBe(true);
          if (result.ok) {
            expect(result.value.phase).toBe(target);
            expect(result.value.health).toBe('ok');
            expect(result.value.archivedAt).toBeNull();
            if (target === 'paused') {
              expect(result.value.resumePhase).toBe(from);
              expect(result.value.failedFrom).toBeNull();
            } else if (target === 'failed') {
              expect(result.value.failedFrom).toBe(from);
              expect(result.value.resumePhase).toBeNull();
            } else {
              expect(result.value.resumePhase).toBeNull();
              expect(result.value.failedFrom).toBeNull();
            }
          }
        } else {
          expect(result.ok, `${from} -> ${target}`).toBe(false);
          if (!result.ok) {
            expect(result.error.code).toBe('INVALID_TRANSITION');
            expect(result.error.params).toEqual({ from, to: target });
          }
        }
      }
    }
  });

  it('requires a saved resume checkpoint only for awaiting_decisions -> implementing', () => {
    const waiting = statusAt('awaiting_decisions');
    const denied = transitionNodePhase(waiting, 'implementing');
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.code).toBe('INVALID_TRANSITION');
      expect(denied.error.params).toEqual({ from: 'awaiting_decisions', to: 'implementing' });
    }
    const allowed = transitionNodePhase(waiting, 'implementing', { hasResumeCheckpoint: true });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.value.phase).toBe('implementing');
    expect(transitionNodePhase(waiting, 'analyzing').ok).toBe(true);
  });

  it('paused records resumePhase and only resumes that phase after quiescence was confirmed', () => {
    const analyzing: NodeStatus = deepFreeze({ ...statusAt('analyzing'), health: 'files_missing' });
    const busy = transitionNodePhase(analyzing, 'paused');
    expect(busy.ok).toBe(false);
    if (!busy.ok) {
      expect(busy.error.code).toBe('NODE_BUSY');
      expect(busy.error.params).toEqual({ reason: 'not_quiescent' });
    }
    const paused = transitionNodePhase(analyzing, 'paused', { quiescent: true });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.value.phase).toBe('paused');
    expect(paused.value.resumePhase).toBe('analyzing');
    expect(paused.value.health).toBe('files_missing');

    for (const target of NODE_PHASES) {
      if (target === 'analyzing') continue;
      const rejected = transitionNodePhase(paused.value, target, {
        quiescent: true,
        failureConfirmed: true,
        hasResumeCheckpoint: true,
      });
      expect(rejected.ok, `paused -> ${target}`).toBe(false);
      if (!rejected.ok) expect(rejected.error.code).toBe('INVALID_TRANSITION');
    }

    const resumed = transitionNodePhase(paused.value, 'analyzing');
    expect(resumed.ok).toBe(true);
    if (resumed.ok) {
      expect(resumed.value.phase).toBe('analyzing');
      expect(resumed.value.resumePhase).toBeNull();
      expect(resumed.value.health).toBe('files_missing');
    }
  });

  it('failed records failedFrom and error code, requires confirmed failure, and resumes only that phase', () => {
    const implementing = statusAt('implementing');
    const unconfirmed = transitionNodePhase(implementing, 'failed');
    expect(unconfirmed.ok).toBe(false);
    if (!unconfirmed.ok) expect(unconfirmed.error.code).toBe('INVALID_TRANSITION');

    const failed = transitionNodePhase(implementing, 'failed', {
      failureConfirmed: true,
      failedErrorCode: 'NATIVE_OUTCOME_UNKNOWN',
    });
    expect(failed.ok).toBe(true);
    if (!failed.ok) return;
    expect(failed.value.phase).toBe('failed');
    expect(failed.value.failedFrom).toBe('implementing');
    expect(failed.value.failedErrorCode).toBe('NATIVE_OUTCOME_UNKNOWN');

    const failedWithoutCode = transitionNodePhase(statusAt('draft'), 'failed', {
      failureConfirmed: true,
    });
    expect(failedWithoutCode.ok).toBe(true);
    if (failedWithoutCode.ok) expect(failedWithoutCode.value.failedErrorCode).toBeNull();

    for (const target of NODE_PHASES) {
      if (target === 'implementing') continue;
      const rejected = transitionNodePhase(failed.value, target, {
        quiescent: true,
        failureConfirmed: true,
        hasResumeCheckpoint: true,
      });
      expect(rejected.ok, `failed -> ${target}`).toBe(false);
      if (!rejected.ok) expect(rejected.error.code).toBe('INVALID_TRANSITION');
    }

    const resumed = transitionNodePhase(failed.value, 'implementing');
    expect(resumed.ok).toBe(true);
    if (resumed.ok) {
      expect(resumed.value.phase).toBe('implementing');
      expect(resumed.value.failedFrom).toBeNull();
      expect(resumed.value.failedErrorCode).toBeNull();
    }
  });

  it('completed never transitions in place to any phase', () => {
    const completed = statusAt('completed');
    for (const target of NODE_PHASES) {
      const result = transitionNodePhase(completed, target, {
        quiescent: true,
        failureConfirmed: true,
        hasResumeCheckpoint: true,
      });
      expect(result.ok, `completed -> ${target}`).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_TRANSITION');
        expect(result.error.params).toEqual({ from: 'completed', to: target });
      }
    }
    expect(isTerminalNodePhase('completed')).toBe(true);
    for (const phase of PAUSABLE_PHASES) expect(isTerminalNodePhase(phase)).toBe(false);
    expect(isTerminalNodePhase('paused')).toBe(false);
    expect(isTerminalNodePhase('failed')).toBe(false);
  });

  it('starts in provisioning and keeps health and archive orthogonal', () => {
    expect(createInitialNodeStatus()).toEqual({
      phase: 'provisioning',
      health: 'ok',
      archivedAt: null,
      resumePhase: null,
      failedFrom: null,
      failedErrorCode: null,
    });
    for (const health of NODE_HEALTHS) {
      const status: NodeStatus = { ...statusAt('analyzing'), health };
      const transitioned = transitionNodePhase(status, 'awaiting_decisions');
      expect(transitioned.ok).toBe(true);
      if (transitioned.ok) expect(transitioned.value.health).toBe(health);
    }
  });
});

describe('node health and archive dimensions', () => {
  it('rejects every non-ok health with NODE_UNHEALTHY and accepts ok', () => {
    expect(assertNodeHealthy({ health: 'ok' }).ok).toBe(true);
    for (const health of NODE_HEALTHS) {
      if (health === 'ok') continue;
      const result = assertNodeHealthy({ health });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_UNHEALTHY');
        expect(result.error.params).toEqual({ health });
      }
    }
  });

  it('archiving completed or failed nodes preserves phase, health and origin fields', () => {
    const completed: NodeStatus = deepFreeze({ ...statusAt('completed'), health: 'ok' });
    const archived = archiveNodeStatus(completed, FIXED_TIMESTAMP);
    expect(archived.archivedAt).toBe(FIXED_TIMESTAMP);
    expect(archived.phase).toBe('completed');
    expect(archived.health).toBe('ok');
    expect(completed.archivedAt).toBeNull();

    const again = archiveNodeStatus(archived, '2027-01-01T00:00:00.000Z' as typeof FIXED_TIMESTAMP);
    expect(again.archivedAt).toBe(FIXED_TIMESTAMP);
    expect(again).toEqual(archived);

    const failed: NodeStatus = { ...statusAt('failed'), health: 'integrity_mismatch' };
    const archivedFailed = archiveNodeStatus(failed, FIXED_TIMESTAMP);
    expect(archivedFailed).toMatchObject({
      phase: 'failed',
      health: 'integrity_mismatch',
      failedFrom: 'analyzing',
      failedErrorCode: 'NODE_BUSY',
      archivedAt: FIXED_TIMESTAMP,
    });
    const restored = restoreNodeStatus(archivedFailed);
    expect(restored.archivedAt).toBeNull();
    expect(restored).toMatchObject({
      phase: 'failed',
      health: 'integrity_mismatch',
      failedFrom: 'analyzing',
    });
    expect(restoreNodeStatus(restored)).toBe(restored);
  });
});

describe('workflow lifecycle', () => {
  it('completes and reopens with revision CAS without unlocking completed nodes', () => {
    const initial = createInitialWorkflowStatus();
    expect(initial).toEqual({ lifecycle: 'active', archivedAt: null, revision: 0 });
    expect(assertWorkflowAllowsNewWork(initial, 'create_node').ok).toBe(true);

    const stale = transitionWorkflowLifecycle(initial, 'completed', 1 as Revision);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONFLICT_REVISION');
      expect(stale.error.params).toEqual({ entity: 'workflow', expected: 1, actual: 0 });
    }

    const completed = transitionWorkflowLifecycle(initial, 'completed', 0 as Revision);
    expect(completed.ok).toBe(true);
    if (!completed.ok) return;
    expect(completed.value).toMatchObject({ lifecycle: 'completed', revision: 1 });
    const blocked = assertWorkflowAllowsNewWork(completed.value, 'dispatch_child');
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe('INVALID_TRANSITION');
      expect(blocked.error.params).toEqual({ from: 'workflow:completed', to: 'dispatch_child' });
    }
    for (const action of ['create_node', 'copy_node', 'modify_node', 'revise_decision'] as const) {
      expect(assertWorkflowAllowsNewWork(completed.value, action).ok).toBe(false);
    }

    const same = transitionWorkflowLifecycle(completed.value, 'completed', 1 as Revision);
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.error.code).toBe('INVALID_TRANSITION');

    const reopened = transitionWorkflowLifecycle(completed.value, 'active', 1 as Revision);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value).toMatchObject({ lifecycle: 'active', revision: 2 });
    expect(assertWorkflowAllowsNewWork(reopened.value, 'create_node').ok).toBe(true);
    expect(completed.value.lifecycle).toBe('completed');

    const completedNode = { id: testId.node(1), phase: 'completed' as const };
    const locked = assertNodeActionAllowed(completedNode, 'revise_decision');
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error.code).toBe('NODE_LOCKED');
  });
});
