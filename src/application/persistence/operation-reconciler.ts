import type { JsonValue } from '../../shared/canonical-json.js';
import type { AppResult } from '../../shared/errors/index.js';
import type { Clock } from '../ports/clock.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { AuditEventRecord, OperationRecord } from './models.js';
import type { OperationRepository, WorkflowRepository } from './repositories.js';
import type { OperationResourceCleaner, ResourceCleanupReport } from './operation-resource-cleaner.js';

export type OperationEvidence =
  | {
      readonly status: 'performed';
      readonly result?: JsonValue;
      readonly nativeRef?: string | null;
    }
  | { readonly status: 'not_performed' }
  | { readonly status: 'unknown' };

export interface OperationRecoveryHandler {
  readonly kind: string;
  checkEvidence(operation: OperationRecord): Promise<OperationEvidence>;
}

export interface OperationReconciliationTransition {
  readonly operationId: OperationRecord['id'];
  readonly before: OperationRecord['state'];
  readonly after: OperationRecord['state'];
  readonly evidence: OperationEvidence['status'];
}

export interface OperationReconciliationReport {
  readonly scanned: number;
  readonly transitions: readonly OperationReconciliationTransition[];
  readonly unchanged: readonly OperationRecord['id'][];
  readonly unhandled: readonly OperationRecord['id'][];
  readonly cleanups: readonly ResourceCleanupReport[];
}

export interface OperationReconcilerOptions {
  readonly operations: OperationRepository;
  readonly workflow: WorkflowRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly handlers: readonly OperationRecoveryHandler[];
  readonly resourceCleaner?: OperationResourceCleaner;
}

export interface ReconcileOptions {
  readonly includeCleanup?: boolean;
}

function recoveryError(operation: OperationRecord) {
  return {
    code: 'RECOVERY_REQUIRED' as const,
    params: { operationId: operation.id, reason: 'unknown_outcome' as const },
  };
}

/**
 * Reconciles non-terminal operations using injected kind-specific evidence.
 * It never replays an external call; only evidence-confirmed state changes are
 * persisted, and each actual transition appends one audit event.
 */
export class OperationReconciler {
  readonly #operations: OperationRepository;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #handlers: ReadonlyMap<string, OperationRecoveryHandler>;
  readonly #resourceCleaner: OperationResourceCleaner | undefined;

  constructor(options: OperationReconcilerOptions) {
    this.#operations = options.operations;
    this.#clock = options.clock;
    this.#ids = options.ids;
    this.#handlers = new Map(options.handlers.map((handler) => [handler.kind, handler]));
    this.#resourceCleaner = options.resourceCleaner;
  }

  #auditRecord(
    operation: OperationRecord,
    before: OperationRecord['state'],
    after: OperationRecord['state'],
    evidence: OperationEvidence['status'],
  ): AuditEventRecord {
    return {
      id: this.#ids.next('auditEvent'),
      workflowId: operation.workflowId,
      nodeId: operation.nodeId,
      operationId: operation.id,
      actor: 'system:reconciliation',
      action: 'operation_reconciled',
      beforeRef: before,
      afterRef: after,
      details: { evidence } satisfies JsonValue,
      timestamp: this.#clock.now(),
    };
  }

  async reconcile(options: ReconcileOptions = {}): Promise<AppResult<OperationReconciliationReport>> {
    const active = this.#operations.listNonTerminal();
    if (!active.ok) return active;
    const transitions: OperationReconciliationTransition[] = [];
    const unchanged: OperationRecord['id'][] = [];
    const unhandled: OperationRecord['id'][] = [];
    const cleanups: ResourceCleanupReport[] = [];
    for (const operation of active.value) {
      const handler = this.#handlers.get(operation.kind);
      if (handler === undefined) {
        unhandled.push(operation.id);
        continue;
      }
      let evidence: OperationEvidence;
      try {
        evidence = await handler.checkEvidence(operation);
      } catch {
        evidence = { status: 'unknown' };
      }
      const before = operation.state;
      let after = before;
      let current = operation;
      if (before === 'pending') {
        if (evidence.status === 'performed') {
          const started = this.#operations.transition({
            operationId: operation.id,
            expectedRevision: operation.revision,
            to: 'in_progress',
            updatedAt: this.#clock.now(),
          });
          if (!started.ok) return { ok: false, error: started.error };
          current = started.value;
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: current.revision,
              to: 'succeeded',
              updatedAt: this.#clock.now(),
              ...(evidence.result === undefined ? {} : { result: evidence.result }),
              ...(evidence.nativeRef === undefined ? {} : { nativeRef: evidence.nativeRef }),
              lastError: null,
            },
            this.#auditRecord(operation, before, 'succeeded', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'succeeded';
        }
      } else if (before === 'in_progress') {
        if (evidence.status === 'performed') {
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: operation.revision,
              to: 'succeeded',
              updatedAt: this.#clock.now(),
              ...(evidence.result === undefined ? {} : { result: evidence.result }),
              ...(evidence.nativeRef === undefined ? {} : { nativeRef: evidence.nativeRef }),
              lastError: null,
            },
            this.#auditRecord(operation, before, 'succeeded', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'succeeded';
        } else if (evidence.status === 'not_performed') {
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: operation.revision,
              to: 'failed',
              updatedAt: this.#clock.now(),
              lastError: null,
            },
            this.#auditRecord(operation, before, 'failed', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'failed';
        } else {
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: operation.revision,
              to: 'recovery_required',
              updatedAt: this.#clock.now(),
              lastError: recoveryError(operation),
            },
            this.#auditRecord(operation, before, 'recovery_required', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'recovery_required';
        }
      } else if (before === 'recovery_required') {
        if (evidence.status === 'performed') {
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: operation.revision,
              to: 'succeeded',
              updatedAt: this.#clock.now(),
              ...(evidence.result === undefined ? {} : { result: evidence.result }),
              ...(evidence.nativeRef === undefined ? {} : { nativeRef: evidence.nativeRef }),
              lastError: null,
            },
            this.#auditRecord(operation, before, 'succeeded', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'succeeded';
        } else if (evidence.status === 'not_performed') {
          const done = this.#operations.transitionWithAudit(
            {
              operationId: operation.id,
              expectedRevision: operation.revision,
              to: 'pending',
              updatedAt: this.#clock.now(),
              lastError: null,
            },
            this.#auditRecord(operation, before, 'pending', evidence.status),
          );
          if (!done.ok) return { ok: false, error: done.error };
          current = done.value.operation;
          after = 'pending';
        }
      }
      if (after !== before) {
        transitions.push({ operationId: operation.id, before, after, evidence: evidence.status });
      } else {
        unchanged.push(operation.id);
      }
      if (
        options.includeCleanup === true &&
        this.#resourceCleaner !== undefined &&
        (current.state === 'failed' || current.state === 'recovery_required')
      ) {
        const cleanup = await this.#resourceCleaner.cleanup(current);
        if (!cleanup.ok) {
          return { ok: false, error: cleanup.error };
        }
        cleanups.push(cleanup.value);
      }
    }
    return {
      ok: true,
      value: {
        scanned: active.value.length,
        transitions,
        unchanged,
        unhandled,
        cleanups,
      },
    };
  }
}
