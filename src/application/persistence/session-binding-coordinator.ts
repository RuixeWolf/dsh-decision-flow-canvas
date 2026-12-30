import type { JsonObject } from '../../shared/canonical-json.js';
import {
  appError,
  toErrorDto,
  type AppResult,
  type ErrorDto,
} from '../../shared/errors/index.js';
import type { NativeSessionId, NodeId, WorkflowId } from '../../shared/ids.js';
import { bindNativeSession } from '../../domain/lineage.js';
import type { Clock } from '../ports/clock.js';
import type { DigestPort } from '../ports/digest.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { NodeRecord, OperationRecord, SessionBindingRecord } from './models.js';
import { operationCallMarker, operationRequestDigest } from './operation-markers.js';
import type {
  OperationRepository,
  SessionBindingRepository,
  WorkflowRepository,
} from './repositories.js';

export interface SessionBindingCoordinatorOptions {
  readonly workflowId: WorkflowId;
  readonly workflow: WorkflowRepository;
  readonly operations: OperationRepository;
  readonly globalBindings: SessionBindingRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly digest: DigestPort;
}

export interface BindNativeSessionInput {
  readonly nodeId: NodeId;
  readonly nativeSessionId: NativeSessionId;
  readonly idempotencyKey: string;
}

export interface SessionBindingResult {
  readonly operation: OperationRecord;
  readonly node: NodeRecord;
  readonly binding: SessionBindingRecord | null;
}

function recoveryRequired(operationId: OperationRecord['id']): ErrorDto {
  return {
    code: 'RECOVERY_REQUIRED',
    params: { operationId, reason: 'unknown_outcome' },
  };
}

/**
 * Coordinates the cross-database native Session binding protocol:
 * workflow operation intent -> global unique reservation -> workflow node
 * binding -> global committed marker -> workflow operation success.
 * Workflow nodes remain the authority during reconciliation.
 */
export class SessionBindingCoordinator {
  readonly #workflowId: WorkflowId;
  readonly #workflow: WorkflowRepository;
  readonly #operations: OperationRepository;
  readonly #globalBindings: SessionBindingRepository;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #digest: DigestPort;

  constructor(options: SessionBindingCoordinatorOptions) {
    this.#workflowId = options.workflowId;
    this.#workflow = options.workflow;
    this.#operations = options.operations;
    this.#globalBindings = options.globalBindings;
    this.#clock = options.clock;
    this.#ids = options.ids;
    this.#digest = options.digest;
  }

  #existingResult(operation: OperationRecord): AppResult<SessionBindingResult> {
    const node = this.#workflow.getNode(operation.nodeId as NodeId);
    if (!node.ok) return node;
    if (node.value === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      };
    }
    const binding = this.#globalBindings.findByNode(this.#workflowId, node.value.id);
    if (!binding.ok) return binding;
    return {
      ok: true,
      value: { operation, node: node.value, binding: binding.value },
    };
  }

  async bindNativeSession(input: BindNativeSessionInput): Promise<AppResult<SessionBindingResult>> {
    const payload: JsonObject = {
      nodeId: input.nodeId,
      nativeSessionId: input.nativeSessionId,
    };
    const requestDigest = operationRequestDigest(this.#digest, {
      kind: 'bind_native_session',
      workflowId: this.#workflowId,
      nodeId: input.nodeId,
      request: payload,
    });
    const prior = this.#operations.getByIdempotencyKey(input.idempotencyKey);
    if (!prior.ok) return prior;
    if (prior.value !== null) {
      if (prior.value.requestDigest !== requestDigest) {
        return {
          ok: false,
          error: appError('OPERATION_IDEMPOTENCY_CONFLICT', {
            existingOperationId: prior.value.id,
          }),
        };
      }
      return this.#existingResult(prior.value);
    }

    const nodeResult = this.#workflow.getNode(input.nodeId);
    if (!nodeResult.ok) return nodeResult;
    if (nodeResult.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'schema_invalid' }),
      };
    }
    const node = nodeResult.value;
    if (node.nativeSessionId !== null) {
      return {
        ok: false,
        error: appError('NATIVE_SESSION_ALREADY_BOUND', {
          nativeSessionId: input.nativeSessionId,
        }),
      };
    }
    const domain = bindNativeSession(node, input.nativeSessionId);
    if (!domain.ok) return domain;

    const registry = this.#globalBindings.getRegistryState();
    if (!registry.ok) return registry;
    if (!registry.value.complete) {
      return {
        ok: false,
        error: appError('BINDING_REGISTRY_INCOMPLETE', {
          missingRoots: registry.value.missingRoots,
        }),
      };
    }

    const operationId = this.#ids.next('operation');
    const created = this.#operations.createOrGet({
      id: operationId,
      idempotencyKey: input.idempotencyKey,
      kind: 'bind_native_session',
      workflowId: this.#workflowId,
      nodeId: input.nodeId,
      requestDigest,
      payload,
      callMarker: operationCallMarker('bind_native_session', operationId),
      createdAt: this.#clock.now(),
    });
    if (!created.ok) return created;
    if (!created.value.created) return this.#existingResult(created.value.operation);

    const started = this.#operations.transition({
      operationId: created.value.operation.id,
      expectedRevision: created.value.operation.revision,
      to: 'in_progress',
      updatedAt: this.#clock.now(),
    });
    if (!started.ok) return started;

    const reserved = this.#globalBindings.reserve({
      nativeSessionId: input.nativeSessionId,
      workflowId: this.#workflowId,
      nodeId: input.nodeId,
      operationId: created.value.operation.id,
      createdAt: this.#clock.now(),
    });
    if (!reserved.ok) {
      this.#operations.transition({
        operationId: started.value.id,
        expectedRevision: started.value.revision,
        to: 'failed',
        updatedAt: this.#clock.now(),
        lastError: toErrorDto(reserved.error),
      });
      return reserved;
    }

    const bound = this.#workflow.bindNodeNativeSession(
      input.nodeId,
      input.nativeSessionId,
      node.revision,
      this.#clock.now(),
    );
    if (!bound.ok) {
      this.#operations.transition({
        operationId: started.value.id,
        expectedRevision: started.value.revision,
        to: 'failed',
        updatedAt: this.#clock.now(),
        lastError: toErrorDto(bound.error),
      });
      return bound;
    }

    const committed = this.#globalBindings.commit({
      nativeSessionId: input.nativeSessionId,
      operationId: created.value.operation.id,
      expectedRevision: reserved.value.revision,
      updatedAt: this.#clock.now(),
    });
    if (!committed.ok) {
      const recovery = recoveryRequired(created.value.operation.id);
      this.#operations.transition({
        operationId: started.value.id,
        expectedRevision: started.value.revision,
        to: 'recovery_required',
        updatedAt: this.#clock.now(),
        lastError: recovery,
      });
      return {
        ok: false,
        error: appError('RECOVERY_REQUIRED', {
          operationId: created.value.operation.id,
          reason: 'unknown_outcome',
        }, committed.error),
      };
    }

    const completed = this.#operations.transitionWithAudit(
      {
        operationId: started.value.id,
        expectedRevision: started.value.revision,
        to: 'succeeded',
        updatedAt: this.#clock.now(),
        result: {
          nodeId: input.nodeId,
          nativeSessionId: input.nativeSessionId,
          bindingRevision: committed.value.revision,
          bindingState: committed.value.state,
        },
        nativeRef: input.nativeSessionId,
        lastError: null,
      },
      {
        id: this.#ids.next('auditEvent'),
        workflowId: this.#workflowId,
        nodeId: input.nodeId,
        operationId: started.value.id,
        actor: 'system:binding',
        action: 'native_session_bound',
        beforeRef: `node-revision:${node.revision}`,
        afterRef: committed.value.state,
        details: {
          nativeSessionId: input.nativeSessionId,
          operationId: started.value.id,
        },
        timestamp: this.#clock.now(),
      },
    );
    if (!completed.ok) return { ok: false, error: completed.error };
    return {
      ok: true,
      value: { operation: completed.value.operation, node: bound.value, binding: committed.value },
    };
  }
}
