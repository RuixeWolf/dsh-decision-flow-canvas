import { appError, type AppResult } from '../../shared/errors/index.js';
import type { NodeId } from '../../shared/ids.js';
import type { HostAdapter } from '../ports/host-adapter.js';
import type { Clock } from '../ports/clock.js';
import {
  isConfirmedIdleRunState,
  type IdleConfirmation,
  type NativeSessionRef,
} from '../ports/host-contract.js';
import type { OperationRecord } from './models.js';
import type { OperationRepository } from './repositories.js';

export interface NodeOperationGuardOptions {
  readonly operations: OperationRepository;
  readonly clock: Clock;
}

/**
 * Per-node active-operation guard. Cancellation acceptance is deliberately not
 * treated as idle: the guard is released only by a terminal operation state
 * after host idle and closed-write confirmation.
 */
export class NodeOperationGuard {
  readonly #operations: OperationRepository;
  readonly #clock: Clock;

  constructor(options: NodeOperationGuardOptions) {
    this.#operations = options.operations;
    this.#clock = options.clock;
  }

  assertNodeAvailable(nodeId: NodeId): AppResult<void> {
    const active = this.#operations.listActiveByNode(nodeId);
    if (!active.ok) return active;
    if (active.value.length > 0) {
      return { ok: false, error: appError('NODE_BUSY', { reason: 'pending_operations' }) };
    }
    return { ok: true, value: undefined };
  }

  async requestHostCancel(input: {
    readonly operationId: OperationRecord['id'];
    readonly host: HostAdapter;
    readonly sessionRef: NativeSessionRef;
  }): Promise<AppResult<{ readonly accepted: true; readonly operation: OperationRecord }>> {
    const current = this.#operations.get(input.operationId);
    if (!current.ok) return current;
    if (current.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' }),
      };
    }
    if (current.value.state !== 'in_progress') {
      return {
        ok: false,
        error: appError('OPERATION_STATE_INVALID', {
          from: current.value.state,
          to: 'failed',
        }),
      };
    }
    const cancelled = await input.host.cancel(input.sessionRef);
    if (!cancelled.ok) return cancelled;
    return { ok: true, value: { accepted: true, operation: current.value } };
  }

  confirmIdleAndRelease(input: {
    readonly operationId: OperationRecord['id'];
    readonly idle: IdleConfirmation;
  }): AppResult<OperationRecord> {
    if (
      !input.idle.confirmed ||
      !input.idle.writesClosed ||
      !isConfirmedIdleRunState(input.idle.runState)
    ) {
      return { ok: false, error: appError('NODE_BUSY', { reason: 'host_not_idle' }) };
    }
    const current = this.#operations.get(input.operationId);
    if (!current.ok) return current;
    if (current.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' }),
      };
    }
    if (current.value.state === 'failed' || current.value.state === 'succeeded') {
      return { ok: true, value: current.value };
    }
    if (current.value.state === 'recovery_required') {
      return { ok: false, error: appError('NODE_BUSY', { reason: 'pending_operations' }) };
    }
    return this.#operations.transition({
      operationId: current.value.id,
      expectedRevision: current.value.revision,
      to: 'failed',
      updatedAt: this.#clock.now(),
      result: { cancelled: true },
      lastError: null,
    });
  }
}
