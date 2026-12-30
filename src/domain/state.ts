import { appError, type AppResult, type ErrorCode } from '../shared/errors/index.js';
import type { IsoTimestamp, Revision } from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import type {
  NodeHealth,
  NodePhase,
  PausablePhase,
  WorkflowLifecycle,
  WorkflowWriteAction,
} from '../shared/vocabulary.js';
import { INITIAL_REVISION, casMutate } from './revision.js';

/**
 * Node phase, health, archive timestamp and workflow lifecycle are
 * independent dimensions. Temporary origin fields are maintained only by the
 * transition functions below.
 */
export interface NodeStatus {
  readonly phase: NodePhase;
  readonly health: NodeHealth;
  readonly archivedAt: IsoTimestamp | null;
  readonly resumePhase: PausablePhase | null;
  readonly failedFrom: PausablePhase | null;
  readonly failedErrorCode: ErrorCode | null;
}

export function createInitialNodeStatus(): NodeStatus {
  return {
    phase: 'provisioning',
    health: 'ok',
    archivedAt: null,
    resumePhase: null,
    failedFrom: null,
    failedErrorCode: null,
  };
}

const ALLOWED_TRANSITIONS: Readonly<Partial<Record<PausablePhase, readonly NodePhase[]>>> = {
  provisioning: ['draft'],
  draft: ['analyzing'],
  analyzing: ['awaiting_decisions', 'awaiting_implementation'],
  awaiting_decisions: ['analyzing', 'implementing'],
  awaiting_implementation: ['implementing', 'analyzing'],
  implementing: ['awaiting_decisions', 'awaiting_acceptance'],
  awaiting_acceptance: ['completed', 'analyzing', 'implementing'],
};

export interface NodeTransitionFacts {
  /** Confirmed by the application layer: host idle, writes closed, no unfinished operation. */
  readonly quiescent?: boolean;
  /** Confirmed failure or interruption; unconfirmed guesses may not move a node to failed. */
  readonly failureConfirmed?: boolean;
  /** Required for awaiting_decisions -> implementing: a saved resume checkpoint exists. */
  readonly hasResumeCheckpoint?: boolean;
  readonly failedErrorCode?: ErrorCode | null;
}

export function transitionNodePhase(
  status: NodeStatus,
  target: NodePhase,
  facts: NodeTransitionFacts = {},
): AppResult<NodeStatus> {
  const from = status.phase;
  const invalid = () => err(appError('INVALID_TRANSITION', { from, to: target }));

  if (from === 'completed') {
    return invalid();
  }

  if (from === 'paused') {
    if (status.resumePhase === null || target !== status.resumePhase) return invalid();
    return ok({
      ...status,
      phase: target,
      resumePhase: null,
      failedFrom: null,
      failedErrorCode: null,
    });
  }

  if (from === 'failed') {
    if (status.failedFrom === null || target !== status.failedFrom) return invalid();
    return ok({
      ...status,
      phase: target,
      resumePhase: null,
      failedFrom: null,
      failedErrorCode: null,
    });
  }

  if (target === from) {
    return invalid();
  }

  if (target === 'paused') {
    if (facts.quiescent !== true) {
      return err(appError('NODE_BUSY', { reason: 'not_quiescent' }));
    }
    return ok({
      ...status,
      phase: 'paused',
      resumePhase: from,
      failedFrom: null,
      failedErrorCode: null,
    });
  }

  if (target === 'failed') {
    if (facts.failureConfirmed !== true) return invalid();
    return ok({
      ...status,
      phase: 'failed',
      resumePhase: null,
      failedFrom: from,
      failedErrorCode: facts.failedErrorCode ?? null,
    });
  }

  const allowed = ALLOWED_TRANSITIONS[from];
  if (allowed === undefined || !allowed.includes(target)) {
    return invalid();
  }
  if (from === 'awaiting_decisions' && target === 'implementing' && facts.hasResumeCheckpoint !== true) {
    return invalid();
  }
  return ok({
    ...status,
    phase: target,
    resumePhase: null,
    failedFrom: null,
    failedErrorCode: null,
  });
}

/** Archiving is an orthogonal timestamp; it never changes phase or health. */
export function archiveNodeStatus(status: NodeStatus, at: IsoTimestamp): NodeStatus {
  if (status.archivedAt !== null) return status;
  return { ...status, archivedAt: at };
}

export function restoreNodeStatus(status: NodeStatus): NodeStatus {
  if (status.archivedAt === null) return status;
  return { ...status, archivedAt: null };
}

export function assertNodeHealthy(status: Pick<NodeStatus, 'health'>): AppResult<void> {
  if (status.health !== 'ok') {
    return err(appError('NODE_UNHEALTHY', { health: status.health }));
  }
  return ok(undefined);
}

export function isTerminalNodePhase(phase: NodePhase): boolean {
  return phase === 'completed';
}

export interface WorkflowStatus {
  readonly lifecycle: WorkflowLifecycle;
  readonly archivedAt: IsoTimestamp | null;
  readonly revision: Revision;
}

export function createInitialWorkflowStatus(): WorkflowStatus {
  return { lifecycle: 'active', archivedAt: null, revision: INITIAL_REVISION };
}

/**
 * active -> completed (complete) and completed -> active (reopen). Reopening
 * only changes the workflow aggregate; completed nodes remain locked by their
 * own guards.
 */
export function transitionWorkflowLifecycle(
  status: WorkflowStatus,
  target: WorkflowLifecycle,
  expectedRevision: Revision,
): AppResult<WorkflowStatus> {
  return casMutate(status, expectedRevision, 'workflow', (current) => {
    if (current.lifecycle === target) {
      return err(
        appError('INVALID_TRANSITION', {
          from: `workflow:${current.lifecycle}`,
          to: `workflow:${target}`,
        }),
      );
    }
    return ok({ ...current, lifecycle: target });
  });
}

/** A completed workflow rejects new business writes until it is reopened. */
export function assertWorkflowAllowsNewWork(
  status: Pick<WorkflowStatus, 'lifecycle'>,
  action: WorkflowWriteAction,
): AppResult<void> {
  if (status.lifecycle === 'completed') {
    return err(appError('INVALID_TRANSITION', { from: 'workflow:completed', to: action }));
  }
  return ok(undefined);
}
