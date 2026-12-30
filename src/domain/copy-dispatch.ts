import { appError, type AppResult } from '../shared/errors/index.js';
import type { Revision } from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import type {
  HandoffState,
  NativeRunStatus,
  NodeHealth,
  NodePhase,
} from '../shared/vocabulary.js';

export interface CopySourceFacts {
  readonly phase: NodePhase;
  readonly health: NodeHealth;
  readonly runState: NativeRunStatus;
  readonly fileWriteOpen: boolean;
  readonly pendingOperations: number;
  readonly hostIdleConfirmed: boolean;
}

const ACTIVE_RUN_STATES: readonly NativeRunStatus[] = ['queued', 'running', 'stopping'];

/**
 * Copy is allowed only from a quiescent source: healthy, no active or unknown
 * run, closed file write transaction, no unfinished operation and confirmed
 * host idle. Source phase may be unfinished, paused, failed or completed.
 */
export function assertCopySourceEligible(facts: CopySourceFacts): AppResult<void> {
  if (facts.health !== 'ok') {
    return err(appError('NODE_UNHEALTHY', { health: facts.health }));
  }
  if (ACTIVE_RUN_STATES.includes(facts.runState)) {
    return err(appError('NODE_BUSY', { reason: 'active_run' }));
  }
  if (facts.runState === 'unknown') {
    return err(appError('NODE_BUSY', { reason: 'run_state_unknown' }));
  }
  if (facts.fileWriteOpen) {
    return err(appError('NODE_BUSY', { reason: 'write_transaction_open' }));
  }
  if (!Number.isSafeInteger(facts.pendingOperations) || facts.pendingOperations < 0) {
    return err(appError('INVALID_REQUEST', { field: 'pendingOperations', reason: 'schema_invalid' }));
  }
  if (facts.pendingOperations > 0) {
    return err(appError('NODE_BUSY', { reason: 'pending_operations' }));
  }
  if (!facts.hostIdleConfirmed) {
    return err(appError('NODE_BUSY', { reason: 'host_not_idle' }));
  }
  return ok(undefined);
}

export interface HandoffFacts {
  readonly state: HandoffState;
  readonly manifestValid: boolean;
  readonly boundDecisionRevision: Revision;
}

/** Shared by dispatch eligibility and the acceptance gate. */
export function assertHandoffValid(
  handoff: HandoffFacts,
  currentDecisionRevision: Revision,
): AppResult<void> {
  switch (handoff.state) {
    case 'valid':
    case 'frozen':
      break;
    case 'missing':
      return err(appError('HANDOFF_INVALID', { reason: 'missing' }));
    case 'draft':
      return err(appError('HANDOFF_INVALID', { reason: 'not_finalized' }));
    case 'stale':
      return err(appError('HANDOFF_INVALID', { reason: 'stale' }));
  }
  if (!handoff.manifestValid) {
    return err(appError('HANDOFF_INVALID', { reason: 'manifest_invalid' }));
  }
  if (handoff.boundDecisionRevision !== currentDecisionRevision) {
    return err(appError('HANDOFF_INVALID', { reason: 'stale_revision' }));
  }
  return ok(undefined);
}

export interface DispatchSourceFacts {
  readonly phase: NodePhase;
  readonly health: NodeHealth;
  readonly currentDecisionRevision: Revision;
  readonly handoff: HandoffFacts;
  /**
   * Preferred-flag membership never gates dispatch. The field exists so
   * callers can pass the real fact and tests can prove it is ignored.
   */
  readonly isPreferred?: boolean;
}

/**
 * Child dispatch requires a completed, healthy source with a valid,
 * non-stale handoff and intact manifest. A non-preferred completed candidate
 * can dispatch.
 */
export function assertDispatchSourceEligible(facts: DispatchSourceFacts): AppResult<void> {
  if (facts.phase !== 'completed') {
    return err(appError('NODE_NOT_COMPLETED', { phase: facts.phase }));
  }
  if (facts.health !== 'ok') {
    return err(appError('NODE_UNHEALTHY', { health: facts.health }));
  }
  return assertHandoffValid(facts.handoff, facts.currentDecisionRevision);
}
