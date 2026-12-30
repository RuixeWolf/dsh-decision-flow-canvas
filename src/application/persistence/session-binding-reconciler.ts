import type { JsonValue } from '../../shared/canonical-json.js';
import type { AppResult } from '../../shared/errors/index.js';
import type { NativeSessionId, NodeId, WorkflowId } from '../../shared/ids.js';
import type { Clock } from '../ports/clock.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { AuditEventRecord, OperationRecord, SessionBindingRecord } from './models.js';
import type {
  OperationRepository,
  SessionBindingRepository,
  WorkflowRepository,
} from './repositories.js';

export interface NativeSessionAvailabilityPort {
  isMissing(nativeSessionId: NativeSessionId): Promise<boolean> | boolean;
}

export interface BindingFinding {
  readonly kind:
    | 'binding_committed'
    | 'binding_conflict'
    | 'reservation_without_node_binding'
    | 'missing_native_session'
    | 'unchanged';
  readonly nodeId: NodeId | null;
  readonly nativeSessionId: NativeSessionId;
  readonly operationId: OperationRecord['id'] | null;
  readonly detail: string;
}

export interface BindingReconciliationReport {
  readonly findings: readonly BindingFinding[];
  readonly changedCount: number;
}

export interface SessionBindingReconcilerOptions {
  readonly workflowId: WorkflowId;
  readonly workflow: WorkflowRepository;
  readonly operations: OperationRepository;
  readonly globalBindings: SessionBindingRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly availability?: NativeSessionAvailabilityPort;
}

const REBUILD_OPERATION_SENTINEL = '00000000-0000-4000-8000-000000000000';

/**
 * Reconciles global binding reservations against workflow nodes. Workflow
 * node bindings are authoritative: missing global commitments are recorded,
 * conflicts and missing native Sessions are reported without any blind rebind
 * or reservation takeover.
 */
export class SessionBindingReconciler {
  readonly #workflowId: WorkflowId;
  readonly #workflow: WorkflowRepository;
  readonly #operations: OperationRepository;
  readonly #globalBindings: SessionBindingRepository;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #availability: NativeSessionAvailabilityPort | undefined;

  constructor(options: SessionBindingReconcilerOptions) {
    this.#workflowId = options.workflowId;
    this.#workflow = options.workflow;
    this.#operations = options.operations;
    this.#globalBindings = options.globalBindings;
    this.#clock = options.clock;
    this.#ids = options.ids;
    this.#availability = options.availability;
  }

  #auditRecord(
    nodeId: NodeId | null,
    operation: OperationRecord | null,
    action: string,
    nativeSessionId: NativeSessionId,
    beforeRef: string,
    afterRef: string,
  ): AuditEventRecord {
    return {
      id: this.#ids.next('auditEvent'),
      workflowId: this.#workflowId,
      nodeId,
      operationId: operation?.id ?? null,
      actor: 'system:binding-reconciliation',
      action,
      beforeRef,
      afterRef,
      details: { nativeSessionId } satisfies JsonValue,
      timestamp: this.#clock.now(),
    };
  }

  #appendAudit(audit: AuditEventRecord): AppResult<void> {
    const result = this.#workflow.appendAuditEvent(audit);
    return result.ok ? { ok: true, value: undefined } : result;
  }

  #hasCommittedAudit(nativeSessionId: NativeSessionId): boolean {
    const audits = this.#workflow.listAuditEvents(this.#workflowId);
    if (!audits.ok) return false;
    return audits.value.some((event) => {
      if (event.action !== 'binding_committed_from_node' && event.action !== 'native_session_bound') {
        return false;
      }
      const details = event.details;
      return (
        typeof details === 'object' &&
        details !== null &&
        (details as { readonly nativeSessionId?: JsonValue }).nativeSessionId === nativeSessionId
      );
    });
  }

  #operationForBinding(binding: SessionBindingRecord): OperationRecord | null {
    const result = this.#operations.get(binding.operationId);
    return result.ok ? result.value : null;
  }

  #operationForNode(nodeId: NodeId): OperationRecord | null {
    const operations = this.#operations.listByNode(nodeId);
    if (!operations.ok) return null;
    for (let index = operations.value.length - 1; index >= 0; index -= 1) {
      const candidate = operations.value[index];
      if (candidate !== undefined && candidate.kind === 'bind_native_session') return candidate;
    }
    return null;
  }

  #completeOperationWithAudit(
    operationId: OperationRecord['id'],
    nodeId: NodeId,
    nativeSessionId: NativeSessionId,
    binding: SessionBindingRecord,
    auditAction: string,
    beforeRef: string,
    afterRef: string,
  ): AppResult<{ readonly completed: OperationRecord | null; readonly auditWritten: boolean }> {
    const current = this.#operations.get(operationId);
    if (!current.ok) return current;
    if (current.value === null) {
      return { ok: true, value: { completed: null, auditWritten: false } };
    }
    if (
      current.value.nodeId !== nodeId ||
      current.value.kind !== 'bind_native_session' ||
      (current.value.state !== 'in_progress' && current.value.state !== 'recovery_required')
    ) {
      return { ok: true, value: { completed: null, auditWritten: false } };
    }
    const updated = this.#operations.transitionWithAudit(
      {
        operationId,
        expectedRevision: current.value.revision,
        to: 'succeeded',
        updatedAt: this.#clock.now(),
        result: {
          nodeId,
          nativeSessionId,
          bindingRevision: binding.revision,
          bindingState: binding.state,
        },
        nativeRef: nativeSessionId,
        lastError: null,
      },
      this.#auditRecord(nodeId, current.value, auditAction, nativeSessionId, beforeRef, afterRef),
    );
    if (!updated.ok) return updated;
    return {
      ok: true,
      value: { completed: updated.value.operation, auditWritten: true },
    };
  }

  async reconcile(): Promise<AppResult<BindingReconciliationReport>> {
    const nodesResult = this.#workflow.listNodes(this.#workflowId);
    if (!nodesResult.ok) return nodesResult;
    const bindingsResult = this.#globalBindings.list();
    if (!bindingsResult.ok) return bindingsResult;
    const bindings = bindingsResult.value.filter(
      (binding) => binding.workflowId === this.#workflowId,
    );
    const findings: BindingFinding[] = [];
    let changedCount = 0;

    for (const node of nodesResult.value) {
      if (node.nativeSessionId === null) continue;
      const nativeSessionId = node.nativeSessionId;
      const binding = this.#globalBindings.get(nativeSessionId);
      if (!binding.ok) return binding;
      let operation = binding.value === null ? this.#operationForNode(node.id) : this.#operationForBinding(binding.value);
      if (binding.value === null) {
        const reserved = this.#globalBindings.reserve({
          nativeSessionId,
          workflowId: this.#workflowId,
          nodeId: node.id,
          operationId: (operation?.id ??
            REBUILD_OPERATION_SENTINEL) as OperationRecord['id'],
          createdAt: this.#clock.now(),
        });
        if (!reserved.ok) {
          findings.push({
            kind: 'binding_conflict',
            nodeId: node.id,
            nativeSessionId,
            operationId: operation?.id ?? null,
            detail: reserved.error.code,
          });
          continue;
        }
        const committed = this.#globalBindings.commit({
          nativeSessionId,
          operationId: reserved.value.operationId,
          expectedRevision: reserved.value.revision,
          updatedAt: this.#clock.now(),
        });
        if (!committed.ok) {
          findings.push({
            kind: 'binding_conflict',
            nodeId: node.id,
            nativeSessionId,
            operationId: operation?.id ?? null,
            detail: committed.error.code,
          });
          continue;
        }
        const completion = this.#completeOperationWithAudit(
          committed.value.operationId,
          node.id,
          nativeSessionId,
          committed.value,
          'binding_committed_from_node',
          'missing',
          committed.value.state,
        );
        if (!completion.ok) return { ok: false, error: completion.error };
        if (completion.value.completed !== null) {
          operation = completion.value.completed;
        }
        if (!completion.value.auditWritten) {
          const audit = this.#appendAudit(
            this.#auditRecord(
              node.id,
              operation,
              'binding_committed_from_node',
              nativeSessionId,
              'missing',
              committed.value.state,
            ),
          );
          if (!audit.ok) return audit;
        }
        changedCount += 1;
        findings.push({
          kind: 'binding_committed',
          nodeId: node.id,
          nativeSessionId,
          operationId: operation?.id ?? null,
          detail: 'global_binding_missing',
        });
        continue;
      }
      const globalBinding = binding.value;
      if (globalBinding.nodeId !== node.id) {
        findings.push({
          kind: 'binding_conflict',
          nodeId: node.id,
          nativeSessionId,
          operationId: globalBinding.operationId,
          detail: 'global_binding_owned_by_other_node',
        });
        continue;
      }
      if (globalBinding.state === 'reserved') {
        const committed = this.#globalBindings.commit({
          nativeSessionId,
          operationId: globalBinding.operationId,
          expectedRevision: globalBinding.revision,
          updatedAt: this.#clock.now(),
        });
        if (!committed.ok) {
          findings.push({
            kind: 'binding_conflict',
            nodeId: node.id,
            nativeSessionId,
            operationId: operation?.id ?? globalBinding.operationId,
            detail: committed.error.code,
          });
          continue;
        }
        operation = this.#operationForBinding(globalBinding);
        const completion = this.#completeOperationWithAudit(
          committed.value.operationId,
          node.id,
          nativeSessionId,
          committed.value,
          'binding_committed_from_node',
          'reserved',
          committed.value.state,
        );
        if (!completion.ok) return { ok: false, error: completion.error };
        if (completion.value.completed !== null) {
          operation = completion.value.completed;
        }
        if (!completion.value.auditWritten) {
          const audit = this.#appendAudit(
            this.#auditRecord(
              node.id,
              operation,
              'binding_committed_from_node',
              nativeSessionId,
              'reserved',
              committed.value.state,
            ),
          );
          if (!audit.ok) return audit;
        }
        changedCount += 1;
        findings.push({
          kind: 'binding_committed',
          nodeId: node.id,
          nativeSessionId,
          operationId: operation?.id ?? null,
          detail: 'reserved_committed_from_node',
        });
      } else {
        let repaired = false;
        if (!this.#hasCommittedAudit(nativeSessionId)) {
          const audit = this.#appendAudit(
            this.#auditRecord(
              node.id,
              operation,
              'binding_committed_from_node',
              nativeSessionId,
              'unknown',
              globalBinding.state,
            ),
          );
          if (!audit.ok) return audit;
          repaired = true;
        }
        const completion = this.#completeOperationWithAudit(
          globalBinding.operationId,
          node.id,
          nativeSessionId,
          globalBinding,
          'binding_operation_completed',
          'nonterminal',
          'succeeded',
        );
        if (!completion.ok) return { ok: false, error: completion.error };
        if (completion.value.completed !== null) {
          operation = completion.value.completed;
        }
        if (repaired || completion.value.auditWritten) changedCount += 1;
        findings.push({
          kind: repaired || completion.value.auditWritten ? 'binding_committed' : 'unchanged',
          nodeId: node.id,
          nativeSessionId,
          operationId: operation?.id ?? globalBinding.operationId,
          detail:
            repaired || completion.value.auditWritten
              ? 'binding_recorded_from_node_authority'
              : 'binding_already_consistent',
        });
      }
      if (this.#availability !== undefined) {
        const missing = await this.#availability.isMissing(nativeSessionId);
        if (missing && node.health !== 'native_missing') {
          const updated = this.#workflow.updateNodeWithAudit(
            node.id,
            node.revision,
            { health: 'native_missing' },
            this.#clock.now(),
            this.#auditRecord(
              node.id,
              operation,
              'native_session_marked_missing',
              nativeSessionId,
              node.health,
              'native_missing',
            ),
          );
          if (!updated.ok) return { ok: false, error: updated.error };
          changedCount += 1;
          findings.push({
            kind: 'missing_native_session',
            nodeId: node.id,
            nativeSessionId,
            operationId: operation?.id ?? null,
            detail: 'reservation_retained',
          });
        }
      }
    }

    for (const binding of bindings) {
      const nodeResult = this.#workflow.getNode(binding.nodeId);
      if (!nodeResult.ok) return nodeResult;
      const node = nodeResult.value;
      if (node !== null && node.nativeSessionId === binding.nativeSessionId) continue;
      findings.push({
        kind:
          node !== null && node.nativeSessionId === null
            ? 'reservation_without_node_binding'
            : 'binding_conflict',
        nodeId: binding.nodeId,
        nativeSessionId: binding.nativeSessionId,
        operationId: binding.operationId,
        detail:
          node !== null && node.nativeSessionId === null
            ? 'reservation_retained'
            : 'node_binding_differs',
      });
    }
    return { ok: true, value: { findings, changedCount } };
  }
}
