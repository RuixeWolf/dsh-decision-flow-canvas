import type { JsonValue } from '../../shared/canonical-json.js';
import { jsonValueSchema } from '../../shared/dto/index.js';
import { appError, type AppResult, type ErrorDto } from '../../shared/errors/index.js';
import type { NodeId, OperationId, WorkflowId } from '../../shared/ids.js';
import type { Clock } from '../ports/clock.js';
import type { DigestPort } from '../ports/digest.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { OperationRecord } from './models.js';
import { operationCallMarker, operationRequestDigest } from './operation-markers.js';
import type { OperationRepository } from './repositories.js';

export type OperationExternalOutcome =
  | {
      readonly kind: 'succeeded';
      readonly result?: JsonValue;
      readonly nativeRef?: string | null;
    }
  | {
      readonly kind: 'failed';
      readonly error?: ErrorDto | null;
      readonly result?: JsonValue;
    }
  | {
      readonly kind: 'recovery_required';
      readonly error?: ErrorDto | null;
      readonly result?: JsonValue;
      readonly nativeRef?: string | null;
    };

export interface DurableOperationRequest {
  readonly idempotencyKey: string;
  readonly kind: string;
  readonly workflowId: WorkflowId;
  readonly nodeId: NodeId | null;
  readonly request: JsonValue;
  readonly execute: (context: {
    readonly operationId: OperationId;
    readonly callMarker: string;
  }) => Promise<OperationExternalOutcome>;
}

export interface DurableOperationExecutorOptions {
  readonly operations: OperationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly digest: DigestPort;
}

/**
 * Persists intent and a correlation marker before invoking external work, and
 * persists the confirmed outcome after the call returns. No database
 * transaction is held while execute() awaits.
 */
export class DurableOperationExecutor {
  readonly #operations: OperationRepository;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #digest: DigestPort;

  constructor(options: DurableOperationExecutorOptions) {
    this.#operations = options.operations;
    this.#clock = options.clock;
    this.#ids = options.ids;
    this.#digest = options.digest;
  }

  async run(request: DurableOperationRequest): Promise<AppResult<OperationRecord>> {
    const parsedRequest = jsonValueSchema.safeParse(request.request);
    if (!parsedRequest.success) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'request', reason: 'schema_invalid' }),
      };
    }
    const requestDigest = operationRequestDigest(this.#digest, {
      kind: request.kind,
      workflowId: request.workflowId,
      nodeId: request.nodeId,
      request: parsedRequest.data,
    });
    const operationId = this.#ids.next('operation');
    const callMarker = operationCallMarker(request.kind, operationId);
    const createdAt = this.#clock.now();
    const created = this.#operations.createOrGet({
      id: operationId,
      idempotencyKey: request.idempotencyKey,
      kind: request.kind,
      workflowId: request.workflowId,
      nodeId: request.nodeId,
      requestDigest,
      payload: parsedRequest.data,
      callMarker,
      createdAt,
    });
    if (!created.ok) return created;
    if (!created.value.created) {
      return { ok: true, value: created.value.operation };
    }
    const started = this.#operations.transition({
      operationId: created.value.operation.id,
      expectedRevision: created.value.operation.revision,
      to: 'in_progress',
      updatedAt: this.#clock.now(),
    });
    if (!started.ok) return started;

    let outcome: OperationExternalOutcome;
    try {
      outcome = await request.execute({
        operationId: created.value.operation.id,
        callMarker,
      });
    } catch (error) {
      outcome = {
        kind: 'recovery_required',
        error: {
          code: 'RECOVERY_REQUIRED',
          params: { operationId: created.value.operation.id, reason: 'unknown_outcome' },
        },
      };
      void error;
    }

    const updatedAt = this.#clock.now();
    // The execute callback may legitimately record durable progress on the
    // operation (for example file ownership and publish intent). Persist the
    // final outcome against the latest revision, never a stale pre-call one.
    const latest = this.#operations.get(started.value.id);
    if (!latest.ok) return latest;
    if (latest.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', {
          field: 'operationId',
          reason: 'schema_invalid',
        }),
      };
    }
    const latestRevision = latest.value.revision;
    if (outcome.kind === 'succeeded') {
      return this.#operations.transition({
        operationId: started.value.id,
        expectedRevision: latestRevision,
        to: 'succeeded',
        updatedAt,
        ...(outcome.result === undefined ? {} : { result: outcome.result }),
        ...(outcome.nativeRef === undefined ? {} : { nativeRef: outcome.nativeRef }),
        lastError: null,
      });
    }
    if (outcome.kind === 'failed') {
      return this.#operations.transition({
        operationId: started.value.id,
        expectedRevision: latestRevision,
        to: 'failed',
        updatedAt,
        ...(outcome.result === undefined ? {} : { result: outcome.result }),
        lastError: outcome.error ?? null,
      });
    }
    return this.#operations.transition({
      operationId: started.value.id,
      expectedRevision: latestRevision,
      to: 'recovery_required',
      updatedAt,
      ...(outcome.result === undefined ? {} : { result: outcome.result }),
      ...(outcome.nativeRef === undefined ? {} : { nativeRef: outcome.nativeRef }),
      lastError:
        outcome.error ??
        ({
          code: 'RECOVERY_REQUIRED',
          params: { operationId: started.value.id, reason: 'unknown_outcome' },
        } as const),
    });
  }
}
