import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DurableOperationExecutor,
  NodeOperationGuard,
  NodeStagingFilePort,
  OperationReconciler,
  OperationResourceCleaner,
  appError,
  canonicalJson,
  createFakeHostAdapter,
  sha256Digest,
  type AppError,
  type JsonValue,
  type NativeSessionRef,
  type NativeWorkspaceId,
  type HostAdapter,
  type OperationEvidence,
  type OperationRecoveryHandler,
  type OperationRecord,
  type OperationFilePort,
  type OperationResourceRef,
  type SqliteConnection,
  type WorkflowPersistence,
} from '../../../src/index.js';
import {
  createSequentialIdGenerator as makeIds,
  createTempDir,
  openTestWorkflow,
  removeTempDir,
  seedWorkflow,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { FIXED_TIMESTAMP, testId, testUuid, unwrap } from '../../helpers/fixtures.js';
import type { OperationId, WorkflowId } from '../../../src/shared/ids.js';

let tempDir = '';
const connections: SqliteConnection[] = [];

beforeEach(() => {
  tempDir = createTempDir();
  connections.length = 0;
});

afterEach(() => {
  for (const connection of connections.splice(0)) {
    try {
      connection.close();
    } catch {
      // Already closed.
    }
  }
  removeTempDir(tempDir);
});

function expectErrorCode(result: { readonly ok: boolean; readonly error?: AppError }, code: string): AppError {
  expect(result.ok).toBe(false);
  if (result.ok || result.error === undefined) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
  return result.error;
}

async function openWorkflow(clock: TestClock): Promise<WorkflowPersistence> {
  const persistence = await openTestWorkflow(tempDir, join(tempDir, 'workflow'), clock);
  connections.push(persistence.connection);
  return persistence;
}

let operationCounter = 800;

function nextOperationId(): OperationId {
  operationCounter += 1;
  return testUuid(operationCounter) as OperationId;
}

function newOperation(
  persistence: WorkflowPersistence,
  options: {
    readonly key: string;
    readonly kind?: string;
    readonly payload?: JsonValue;
    readonly nodeId?: OperationRecord['nodeId'];
    readonly workflowId?: WorkflowId;
    readonly id?: OperationId;
  },
): OperationRecord {
  const payload = options.payload ?? { request: options.key };
  const created = unwrap(
    persistence.operations.createOrGet({
      id: options.id ?? nextOperationId(),
      idempotencyKey: options.key,
      kind: options.kind ?? 'host_call',
      workflowId: options.workflowId ?? testId.workflow(1),
      nodeId: options.nodeId === undefined ? testId.node(4) : options.nodeId,
      requestDigest: sha256Digest.sha256Hex(canonicalJson(payload)),
      payload,
      callMarker: `dfc:${options.kind ?? 'host_call'}:${options.id ?? 'generated'}`,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  return created.operation;
}

function transition(
  persistence: WorkflowPersistence,
  operation: OperationRecord,
  to: OperationRecord['state'],
  patch: {
    readonly result?: JsonValue;
    readonly nativeRef?: string | null;
    readonly lastError?: OperationRecord['lastError'];
  } = {},
): OperationRecord {
  return unwrap(
    persistence.operations.transition({
      operationId: operation.id,
      expectedRevision: operation.revision,
      to,
      updatedAt: FIXED_TIMESTAMP,
      ...patch,
    }),
  );
}

function makeFailedOperation(
  persistence: WorkflowPersistence,
  key: string,
  resources: readonly OperationResourceRef[],
  finalState: 'failed' | 'recovery_required' = 'failed',
): OperationRecord {
  let operation = newOperation(persistence, { key, kind: 'staging_op', nodeId: null });
  operation = transition(persistence, operation, 'in_progress');
  operation = unwrap(
    persistence.operations.updateOwnedResources({
      operationId: operation.id,
      expectedRevision: operation.revision,
      ownedResources: resources,
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
  if (finalState === 'failed') {
    return transition(persistence, operation, 'failed');
  }
  return transition(persistence, operation, 'recovery_required', {
    lastError: {
      code: 'RECOVERY_REQUIRED',
      params: { operationId: operation.id, reason: 'unknown_outcome' },
    },
  });
}

describe('operation journal, idempotency, recovery and guards', () => {
  it('enforces idempotency, canonical digests, revision CAS and state transitions', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });

    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(canonicalJson({ a: 1, b: true })).not.toBe(canonicalJson({ a: 2, b: true }));
    expect(() => canonicalJson(Number.NaN as never)).toThrowError(TypeError);

    const payloadA: JsonValue = { action: 'copy', expectedRevision: 3, nested: { z: 1, a: 2 } };
    const payloadAReordered: JsonValue = { nested: { a: 2, z: 1 }, expectedRevision: 3, action: 'copy' };
    const digestA = sha256Digest.sha256Hex(canonicalJson(payloadA));
    expect(digestA).toBe(sha256Digest.sha256Hex(canonicalJson(payloadAReordered)));

    const opId = testUuid(810) as OperationId;
    const created = unwrap(
      persistence.operations.createOrGet({
        id: opId,
        idempotencyKey: 'idem-1',
        kind: 'copy_node',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        requestDigest: digestA,
        payload: payloadA,
        callMarker: `dfc:copy_node:${opId}`,
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    expect(created.created).toBe(true);
    expect(created.operation).toMatchObject({
      id: opId,
      state: 'pending',
      revision: 0,
      requestDigest: digestA,
      payload: payloadA,
      callMarker: `dfc:copy_node:${opId}`,
      result: null,
      ownedResources: [],
      lastErrorCode: null,
      lastError: null,
    });

    const duplicate = unwrap(
      persistence.operations.createOrGet({
        id: testUuid(811) as OperationId,
        idempotencyKey: 'idem-1',
        kind: 'copy_node',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        requestDigest: digestA,
        payload: payloadAReordered,
        callMarker: 'ignored',
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    expect(duplicate.created).toBe(false);
    expect(duplicate.operation.id).toBe(opId);
    expect(duplicate.operation.callMarker).toBe(`dfc:copy_node:${opId}`);

    const differentDigest = persistence.operations.createOrGet({
      id: testUuid(812) as OperationId,
      idempotencyKey: 'idem-1',
      kind: 'copy_node',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      requestDigest: sha256Digest.sha256Hex('different'),
      payload: { action: 'different' },
      callMarker: 'ignored',
      createdAt: FIXED_TIMESTAMP,
    });
    const conflict = expectErrorCode(differentDigest, 'OPERATION_IDEMPOTENCY_CONFLICT');
    expect(conflict.params).toEqual({ existingOperationId: opId });
    expect(unwrap(persistence.operations.get(opId))?.payload).toEqual(payloadA);

    for (const mismatch of [
      { kind: 'different_kind', workflowId: testId.workflow(1), nodeId: testId.node(4) },
      { kind: 'copy_node', workflowId: testId.workflow(2), nodeId: testId.node(4) },
      { kind: 'copy_node', workflowId: testId.workflow(1), nodeId: testId.node(5) },
    ]) {
      const targetConflict = persistence.operations.createOrGet({
        id: testUuid(815) as OperationId,
        idempotencyKey: 'idem-1',
        kind: mismatch.kind,
        workflowId: mismatch.workflowId,
        nodeId: mismatch.nodeId,
        requestDigest: digestA,
        payload: payloadA,
        callMarker: 'ignored',
        createdAt: FIXED_TIMESTAMP,
      });
      const targetError = expectErrorCode(targetConflict, 'OPERATION_IDEMPOTENCY_CONFLICT');
      expect(targetError.params).toEqual({ existingOperationId: opId });
    }

    // A second active operation on the same node is rejected.
    const activeConflict = persistence.operations.createOrGet({
      id: testUuid(813) as OperationId,
      idempotencyKey: 'idem-2',
      kind: 'copy_node',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      requestDigest: sha256Digest.sha256Hex(canonicalJson({ request: 'idem-2' })),
      payload: { request: 'idem-2' },
      callMarker: 'dfc:copy_node:813',
      createdAt: FIXED_TIMESTAMP,
    });
    expectErrorCode(activeConflict, 'NODE_BUSY');

    let current = created.operation;
    const stale = persistence.operations.transition({
      operationId: opId,
      expectedRevision: 99 as never,
      to: 'in_progress',
      updatedAt: FIXED_TIMESTAMP,
    });
    const staleError = expectErrorCode(stale, 'CONFLICT_REVISION');
    expect(staleError.params).toMatchObject({ entity: 'operation', expected: 99, actual: 0 });
    expect(unwrap(persistence.operations.get(opId))?.revision).toBe(0);

    const invalidFromPending = persistence.operations.transition({
      operationId: opId,
      expectedRevision: 0 as never,
      to: 'succeeded',
      updatedAt: FIXED_TIMESTAMP,
    });
    const stateError = expectErrorCode(invalidFromPending, 'OPERATION_STATE_INVALID');
    expect(stateError.params).toEqual({ from: 'pending', to: 'succeeded' });

    current = transition(persistence, current, 'in_progress');
    expect(current.revision).toBe(1);
    current = transition(persistence, current, 'recovery_required', {
      lastError: {
        code: 'RECOVERY_REQUIRED',
        params: { operationId: opId, reason: 'unknown_outcome' },
      },
    });
    expect(current.state).toBe('recovery_required');
    expect(current.lastErrorCode).toBe('RECOVERY_REQUIRED');
    current = transition(persistence, current, 'pending');
    expect(current.lastErrorCode).toBeNull();
    current = transition(persistence, current, 'in_progress');
    current = transition(persistence, current, 'succeeded', {
      result: { copied: true },
      nativeRef: 'session-copy',
    });
    expect(current).toMatchObject({
      state: 'succeeded',
      revision: 5,
      result: { copied: true },
      nativeRef: 'session-copy',
    });

    const terminal = persistence.operations.transition({
      operationId: opId,
      expectedRevision: current.revision,
      to: 'in_progress',
      updatedAt: FIXED_TIMESTAMP,
    });
    const terminalError = expectErrorCode(terminal, 'OPERATION_STATE_INVALID');
    expect(terminalError.params).toEqual({ from: 'succeeded', to: 'in_progress' });

    // Terminal state releases the node guard for a new operation.
    const next = unwrap(
      persistence.operations.createOrGet({
        id: testUuid(814) as OperationId,
        idempotencyKey: 'idem-3',
        kind: 'copy_node',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        requestDigest: sha256Digest.sha256Hex(canonicalJson({ request: 'idem-3' })),
        payload: { request: 'idem-3' },
        callMarker: 'dfc:copy_node:814',
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    expect(next.created).toBe(true);

    // Resources update uses revision CAS.
    const staleResources = persistence.operations.updateOwnedResources({
      operationId: next.operation.id,
      expectedRevision: 99 as never,
      ownedResources: [],
      updatedAt: FIXED_TIMESTAMP,
    });
    expectErrorCode(staleResources, 'CONFLICT_REVISION');
  });

  it('persists intent/marker before external work and never holds the DB lock across waits', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const ids = makeIds(900);
    const executor = new DurableOperationExecutor({
      operations: persistence.operations,
      clock,
      ids,
      digest: sha256Digest,
    });
    let executeCalls = 0;
    let persistedDuringCall: OperationRecord | null = null;
    let release!: () => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = executor.run({
      idempotencyKey: 'execute-blocked',
      kind: 'copy_like',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      request: { sourceNodeId: testId.node(4), mode: 'compact' },
      execute: async ({ operationId, callMarker }) => {
        executeCalls += 1;
        const persisted = unwrap(persistence.operations.get(operationId));
        persistedDuringCall = persisted;
        expect(persisted?.callMarker).toBe(callMarker);
        started();
        await gate;
        return { kind: 'succeeded', result: { copied: true }, nativeRef: 'session-copy' };
      },
    });
    await startedPromise;
    expect(persistedDuringCall).toMatchObject({
      state: 'in_progress',
      revision: 1,
    });
    expect((persistedDuringCall as OperationRecord | null)?.callMarker).toBeTruthy();

    // While external work is pending, an unrelated short write can commit.
    unwrap(
      persistence.workflow.createStage({
        id: testId.stage(90),
        workflowId: testId.workflow(1),
        name: 'Concurrent short write',
        orderIndex: 1,
        goal: null,
        suggestedTask: null,
        constraints: [],
      }),
    );
    expect(unwrap(persistence.workflow.getStage(testId.stage(90)))?.name).toBe('Concurrent short write');
    release();
    const completed = unwrap(await run);
    expect(completed.state).toBe('succeeded');
    expect(completed.result).toEqual({ copied: true });
    expect(completed.nativeRef).toBe('session-copy');

    // Same key/payload returns stored result without invoking external work again.
    const repeat = unwrap(
      await executor.run({
        idempotencyKey: 'execute-blocked',
        kind: 'copy_like',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: { mode: 'compact', sourceNodeId: testId.node(4) },
        execute: async () => {
          executeCalls += 1;
          return { kind: 'succeeded' };
        },
      }),
    );
    expect(repeat.id).toBe(completed.id);
    expect(executeCalls).toBe(1);

    const payloadConflict = await executor.run({
      idempotencyKey: 'execute-blocked',
      kind: 'copy_like',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      request: { mode: 'native_fork', sourceNodeId: testId.node(4) },
      execute: async () => {
        executeCalls += 1;
        return { kind: 'succeeded' };
      },
    });
    expectErrorCode(payloadConflict, 'OPERATION_IDEMPOTENCY_CONFLICT');
    expect(executeCalls).toBe(1);

    const kindConflict = await executor.run({
      idempotencyKey: 'execute-blocked',
      kind: 'different_kind',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      request: { mode: 'compact', sourceNodeId: testId.node(4) },
      execute: async () => {
        executeCalls += 1;
        return { kind: 'succeeded' };
      },
    });
    expectErrorCode(kindConflict, 'OPERATION_IDEMPOTENCY_CONFLICT');
    const targetConflict = await executor.run({
      idempotencyKey: 'execute-blocked',
      kind: 'copy_like',
      workflowId: testId.workflow(1),
      nodeId: testId.node(99),
      request: { mode: 'compact', sourceNodeId: testId.node(4) },
      execute: async () => {
        executeCalls += 1;
        return { kind: 'succeeded' };
      },
    });
    expectErrorCode(targetConflict, 'OPERATION_IDEMPOTENCY_CONFLICT');
    expect(executeCalls).toBe(1);

    // Confirmed failure never reports success.
    const failed = unwrap(
      await executor.run({
        idempotencyKey: 'execute-failed',
        kind: 'host_call',
        workflowId: testId.workflow(1),
        nodeId: null,
        request: { step: 1 },
        execute: async () => ({
          kind: 'failed',
          error: { code: 'PERMISSION_DENIED', params: { operation: 'followup' } },
        }),
      }),
    );
    expect(failed.state).toBe('failed');
    expect(failed.lastError).toEqual({
      code: 'PERMISSION_DENIED',
      params: { operation: 'followup' },
    });

    // Unknown outcomes (including a thrown host exception) become recovery_required.
    const unknown = unwrap(
      await executor.run({
        idempotencyKey: 'execute-unknown',
        kind: 'host_call',
        workflowId: testId.workflow(1),
        nodeId: null,
        request: { step: 2 },
        execute: async () => ({
          kind: 'recovery_required',
        }),
      }),
    );
    expect(unknown.state).toBe('recovery_required');
    expect(unknown.lastError?.code).toBe('RECOVERY_REQUIRED');

    let thrownCalls = 0;
    const thrown = unwrap(
      await executor.run({
        idempotencyKey: 'execute-thrown',
        kind: 'host_call',
        workflowId: testId.workflow(1),
        nodeId: null,
        request: { step: 3 },
        execute: async () => {
          thrownCalls += 1;
          throw new Error('connection dropped after send');
        },
      }),
    );
    expect(thrown.state).toBe('recovery_required');
    expect(thrown.lastError?.code).toBe('RECOVERY_REQUIRED');
    expect(thrownCalls).toBe(1);
  });

  it('rolls back operation/node state when audit append fails and retries atomically', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    const { rootNode } = seedWorkflow(persistence, {
      nativeSessionId: null,
      phase: 'provisioning',
    });
    const workflowId = testId.workflow(1) as WorkflowId;
    let operation = newOperation(persistence, {
      key: 'audit-atomic',
      kind: 'audit_atomic',
      nodeId: null,
    });
    operation = transition(persistence, operation, 'in_progress');
    const operationAudit = {
      id: testUuid(1800) as never,
      workflowId,
      nodeId: null,
      operationId: operation.id,
      actor: 'test:atomic',
      action: 'test_operation_audit',
      beforeRef: 'in_progress',
      afterRef: 'succeeded',
      details: { safe: true },
      timestamp: FIXED_TIMESTAMP,
    };
    const nodeAudit = {
      id: testUuid(1801) as never,
      workflowId,
      nodeId: rootNode.id,
      operationId: null,
      actor: 'test:atomic',
      action: 'test_node_audit',
      beforeRef: 'ok',
      afterRef: 'native_missing',
      details: { safe: true },
      timestamp: FIXED_TIMESTAMP,
    };
    persistence.connection.exec(
      "CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: injected audit failure'); END;",
    );
    const failedTransition = persistence.operations.transitionWithAudit(
      {
        operationId: operation.id,
        expectedRevision: operation.revision,
        to: 'succeeded',
        updatedAt: FIXED_TIMESTAMP,
      },
      operationAudit,
    );
    expect(failedTransition.ok).toBe(false);
    expect(unwrap(persistence.operations.get(operation.id))).toMatchObject({
      state: 'in_progress',
      revision: 1,
    });
    const failedNodeUpdate = persistence.workflow.updateNodeWithAudit(
      rootNode.id,
      rootNode.revision,
      { health: 'native_missing' },
      FIXED_TIMESTAMP,
      nodeAudit,
    );
    expect(failedNodeUpdate.ok).toBe(false);
    expect(unwrap(persistence.workflow.getNode(rootNode.id))).toMatchObject({
      health: 'ok',
      revision: rootNode.revision,
    });
    expect(unwrap(persistence.workflow.listAuditEvents(workflowId))).toHaveLength(0);

    persistence.connection.exec('DROP TRIGGER test_fail_audit');
    const retriedTransition = unwrap(
      persistence.operations.transitionWithAudit(
        {
          operationId: operation.id,
          expectedRevision: operation.revision,
          to: 'succeeded',
          updatedAt: FIXED_TIMESTAMP,
        },
        operationAudit,
      ),
    );
    expect(retriedTransition.operation.state).toBe('succeeded');
    expect(retriedTransition.audit.id).toBe(operationAudit.id);
    const retriedNode = unwrap(
      persistence.workflow.updateNodeWithAudit(
        rootNode.id,
        rootNode.revision,
        { health: 'native_missing' },
        FIXED_TIMESTAMP,
        nodeAudit,
      ),
    );
    expect(retriedNode.node).toMatchObject({ health: 'native_missing', revision: 1 });
    const audits = unwrap(persistence.workflow.listAuditEvents(workflowId));
    expect(audits.map((audit) => audit.id).sort()).toEqual(
      [operationAudit.id, nodeAudit.id].sort(),
    );
  });

  it('serializes concurrent duplicate requests to one operation and one external side effect', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const executor = new DurableOperationExecutor({
      operations: persistence.operations,
      clock,
      ids: makeIds(1700),
      digest: sha256Digest,
    });
    let release!: () => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let executeCalls = 0;
    const firstRun = executor.run({
      idempotencyKey: 'concurrent-duplicate',
      kind: 'copy_like',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      request: { action: 'copy', nested: { b: 2, a: 1 } },
      execute: async () => {
        executeCalls += 1;
        started();
        await gate;
        return { kind: 'succeeded', result: { copied: true } };
      },
    });
    await startedPromise;
    const duplicate = unwrap(
      await executor.run({
        idempotencyKey: 'concurrent-duplicate',
        kind: 'copy_like',
        workflowId: testId.workflow(1),
        nodeId: testId.node(4),
        request: { nested: { a: 1, b: 2 }, action: 'copy' },
        execute: async () => {
          executeCalls += 1;
          return { kind: 'succeeded', result: { duplicateRun: true } };
        },
      }),
    );
    const conflict = await executor.run({
      idempotencyKey: 'concurrent-duplicate',
      kind: 'copy_like',
      workflowId: testId.workflow(1),
      nodeId: testId.node(4),
      request: { action: 'different' },
      execute: async () => {
        executeCalls += 1;
        return { kind: 'succeeded' };
      },
    });
    expectErrorCode(conflict, 'OPERATION_IDEMPOTENCY_CONFLICT');
    expect(executeCalls).toBe(1);
    release();
    const first = unwrap(await firstRun);
    expect(duplicate.id).toBe(first.id);
    expect(duplicate.state).toBe('in_progress');
    expect(first.state).toBe('succeeded');
    const operations = unwrap(persistence.operations.list());
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      id: first.id,
      idempotencyKey: 'concurrent-duplicate',
      state: 'succeeded',
      result: { copied: true },
    });
  });

  it('reconciles evidence by kind without replaying work, and repeated runs are idempotent', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const workflowId = testId.workflow(1) as WorkflowId;

    const inProgress = (key: string, kind = 'host_call') => {
      let operation = newOperation(persistence, { key, kind, nodeId: null });
      operation = transition(persistence, operation, 'in_progress');
      return operation;
    };
    const recovery = (key: string, kind = 'host_call') => {
      const operation = inProgress(key, kind);
      return transition(persistence, operation, 'recovery_required', {
        lastError: {
          code: 'RECOVERY_REQUIRED',
          params: { operationId: operation.id, reason: 'unknown_outcome' },
        },
      });
    };
    const opPerformed = inProgress('reconcile-performed');
    const opNotPerformed = inProgress('reconcile-not-performed', 'file_stage');
    const opUnknown = inProgress('reconcile-unknown');
    const opRecoveryUnknown = recovery('reconcile-recovery-unknown');
    const opRecoveryNotPerformed = recovery('reconcile-recovery-not-performed');
    const opRecoveryPerformed = recovery('reconcile-recovery-performed');
    const opPendingPerformed = newOperation(persistence, { key: 'reconcile-pending-performed', nodeId: null });
    const opPendingUnknown = newOperation(persistence, { key: 'reconcile-pending-unknown', nodeId: null });
    const opUnhandled = inProgress('reconcile-unhandled', 'unknown_kind');

    const evidence = new Map<string, OperationEvidence>([
      [opPerformed.id, { status: 'performed', result: { confirmed: true }, nativeRef: 'native-1' }],
      [opNotPerformed.id, { status: 'not_performed' }],
      [opUnknown.id, { status: 'unknown' }],
      [opRecoveryUnknown.id, { status: 'unknown' }],
      [opRecoveryNotPerformed.id, { status: 'not_performed' }],
      [opRecoveryPerformed.id, { status: 'performed', result: { reconciled: true } }],
      [opPendingPerformed.id, { status: 'performed', result: { recoveredPending: true } }],
      [opPendingUnknown.id, { status: 'unknown' }],
      [opUnhandled.id, { status: 'performed' }],
    ]);
    const checks = new Map<string, number>();
    const handler = (kind: string): OperationRecoveryHandler => ({
      kind,
      async checkEvidence(operation) {
        checks.set(operation.id, (checks.get(operation.id) ?? 0) + 1);
        return evidence.get(operation.id) ?? { status: 'unknown' };
      },
    });
    const reconciler = new OperationReconciler({
      operations: persistence.operations,
      workflow: persistence.workflow,
      clock,
      ids: makeIds(1000),
      handlers: [handler('host_call'), handler('file_stage')],
    });
    const report = unwrap(await reconciler.reconcile());
    expect(report.scanned).toBe(9);
    expect(report.unhandled).toEqual([opUnhandled.id]);
    const byId = new Map(report.transitions.map((item) => [item.operationId, item]));
    expect(byId.get(opPerformed.id)).toMatchObject({ before: 'in_progress', after: 'succeeded' });
    expect(byId.get(opNotPerformed.id)).toMatchObject({ before: 'in_progress', after: 'failed' });
    expect(byId.get(opUnknown.id)).toMatchObject({
      before: 'in_progress',
      after: 'recovery_required',
    });
    expect(byId.get(opRecoveryNotPerformed.id)).toMatchObject({
      before: 'recovery_required',
      after: 'pending',
    });
    expect(byId.get(opRecoveryPerformed.id)).toMatchObject({
      before: 'recovery_required',
      after: 'succeeded',
    });
    expect(byId.get(opPendingPerformed.id)).toMatchObject({ before: 'pending', after: 'succeeded' });
    expect(byId.has(opRecoveryUnknown.id)).toBe(false);
    expect(byId.has(opPendingUnknown.id)).toBe(false);
    expect(report.transitions).toHaveLength(6);

    expect(unwrap(persistence.operations.get(opPerformed.id))).toMatchObject({
      state: 'succeeded',
      result: { confirmed: true },
      nativeRef: 'native-1',
    });
    expect(unwrap(persistence.operations.get(opUnknown.id))?.lastErrorCode).toBe('RECOVERY_REQUIRED');
    expect(unwrap(persistence.operations.get(opRecoveryNotPerformed.id))?.state).toBe('pending');
    expect(unwrap(persistence.operations.get(opUnhandled.id))?.state).toBe('in_progress');

    const audits = unwrap(persistence.workflow.listAuditEvents(workflowId)).filter(
      (audit) => audit.action === 'operation_reconciled',
    );
    expect(audits).toHaveLength(6);
    expect(audits.every((audit) => audit.actor === 'system:reconciliation')).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('confirmed');

    const auditCountBefore = unwrap(persistence.workflow.listAuditEvents(workflowId)).length;
    const second = unwrap(await reconciler.reconcile());
    expect(second.transitions).toHaveLength(0);
    expect(second.unhandled).toEqual([opUnhandled.id]);
    expect(unwrap(persistence.workflow.listAuditEvents(workflowId))).toHaveLength(auditCountBefore);
    expect(unwrap(persistence.operations.get(opPerformed.id))?.revision).toBe(2);
  });

  it('cleans only staging resources proven owned by a failed/recovery operation', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const workflowId = testId.workflow(1) as WorkflowId;
    const stagingRoot = join(tempDir, 'staging');
    mkdirSync(stagingRoot, { recursive: true });

    // Owned directory with matching marker and no extra content.
    const ownedDir = join(stagingRoot, 'owned-dir');
    mkdirSync(ownedDir, { recursive: true });
    writeFileSync(join(ownedDir, '.dfc-owner'), 'marker-dir');
    // Owned file with sidecar marker.
    writeFileSync(join(stagingRoot, 'owned.txt'), 'owned content');
    writeFileSync(join(stagingRoot, 'owned.txt.dfc-owner'), 'marker-file');
    // Unowned file.
    writeFileSync(join(stagingRoot, 'user.txt'), 'user content');
    // Directory with matching marker but extra content.
    const extraDir = join(stagingRoot, 'extra-dir');
    mkdirSync(extraDir, { recursive: true });
    writeFileSync(join(extraDir, '.dfc-owner'), 'marker-extra');
    writeFileSync(join(extraDir, 'keep.txt'), 'do not delete');
    // Marker mismatch.
    const wrongMarkerDir = join(stagingRoot, 'wrong-marker');
    mkdirSync(wrongMarkerDir, { recursive: true });
    writeFileSync(join(wrongMarkerDir, '.dfc-owner'), 'other-marker');
    // Outside file that must never be touched.
    const outsideFile = join(tempDir, 'outside.txt');
    writeFileSync(outsideFile, 'outside content');

    const resources: OperationResourceRef[] = [
      {
        kind: 'staging_path',
        pathKind: 'directory',
        rootId: 'staging',
        relativePath: 'owned-dir',
        marker: 'marker-dir',
      },
      {
        kind: 'staging_path',
        pathKind: 'file',
        rootId: 'staging',
        relativePath: 'owned.txt',
        marker: 'marker-file',
      },
      {
        kind: 'staging_path',
        pathKind: 'directory',
        rootId: 'staging',
        relativePath: 'extra-dir',
        marker: 'marker-extra',
      },
      {
        kind: 'staging_path',
        pathKind: 'directory',
        rootId: 'staging',
        relativePath: 'wrong-marker',
        marker: 'expected-marker',
      },
      {
        kind: 'staging_path',
        pathKind: 'file',
        rootId: 'staging',
        relativePath: '../outside.txt',
        marker: 'any',
      },
      {
        kind: 'staging_path',
        pathKind: 'file',
        rootId: 'unknown-root',
        relativePath: 'x',
        marker: 'any',
      },
      { kind: 'native_session', sessionRef: 'native-session-owned' },
    ];
    const operation = makeFailedOperation(persistence, 'cleanup-mixed', resources);
    const filePort = new NodeStagingFilePort({ staging: stagingRoot });
    const cleaner = new OperationResourceCleaner({
      operations: persistence.operations,
      workflow: persistence.workflow,
      filePort,
      clock,
      ids: makeIds(1100),
    });
    const report = unwrap(await cleaner.cleanup(operation));
    expect(report.removed).toHaveLength(2);
    expect(report.metadataUpdated).toBe(true);
    expect(report.auditAppended).toBe(true);
    expect(existsSync(ownedDir)).toBe(false);
    expect(existsSync(join(stagingRoot, 'owned.txt'))).toBe(false);
    expect(existsSync(join(stagingRoot, 'owned.txt.dfc-owner'))).toBe(false);
    expect(readFileSync(join(stagingRoot, 'user.txt'), 'utf8')).toBe('user content');
    expect(readFileSync(join(extraDir, 'keep.txt'), 'utf8')).toBe('do not delete');
    expect(existsSync(join(wrongMarkerDir, '.dfc-owner'))).toBe(true);
    expect(readFileSync(outsideFile, 'utf8')).toBe('outside content');
    const reasons = report.preserved.map((item) => item.reason);
    expect(reasons).toContain('unexpected_content');
    expect(reasons).toContain('ownership_marker_mismatch');
    expect(reasons).toContain('outside_authorized_root');
    expect(reasons).toContain('native_session_never_deleted');
    expect(report.unowned).toEqual([
      { rootId: 'staging', relativePath: 'user.txt', pathKind: 'file' },
    ]);

    const updatedOperation = unwrap(persistence.operations.get(operation.id));
    expect(updatedOperation?.ownedResources).toHaveLength(resources.length - 2);
    expect(updatedOperation?.revision).toBe(operation.revision + 1);
    const audits = unwrap(persistence.workflow.listAuditEvents(workflowId)).filter(
      (audit) => audit.action === 'operation_resources_cleaned',
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.operationId).toBe(operation.id);

    const repeat = unwrap(await cleaner.cleanup(updatedOperation as OperationRecord));
    expect(repeat.removed).toHaveLength(0);
    expect(repeat.metadataUpdated).toBe(false);
    expect(repeat.auditAppended).toBe(false);
    expect(unwrap(persistence.workflow.listAuditEvents(workflowId)).filter(
      (audit) => audit.action === 'operation_resources_cleaned',
    )).toHaveLength(1);
    expect(readFileSync(outsideFile, 'utf8')).toBe('outside content');

    // Succeeded operations are never auto-cleaned.
    let succeeded = newOperation(persistence, { key: 'cleanup-succeeded', kind: 'staging_op' });
    succeeded = transition(persistence, succeeded, 'in_progress');
    succeeded = unwrap(
      persistence.operations.updateOwnedResources({
        operationId: succeeded.id,
        expectedRevision: succeeded.revision,
        ownedResources: [
          {
            kind: 'staging_path',
            pathKind: 'file',
            rootId: 'staging',
            relativePath: 'user.txt',
            marker: 'not-owned',
          },
        ],
        updatedAt: FIXED_TIMESTAMP,
      }),
    );
    succeeded = transition(persistence, succeeded, 'succeeded');
    const succeededCleanup = unwrap(await cleaner.cleanup(succeeded));
    expect(succeededCleanup.removed).toHaveLength(0);
    expect(succeededCleanup.preserved.map((item) => item.reason)).toEqual([
      'operation_not_cleanable',
    ]);
    expect(existsSync(join(stagingRoot, 'user.txt'))).toBe(true);
  });

  it('guard rejects concurrent node operations until cancel is followed by confirmed idle and closed writes', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const workflowId = testId.workflow(1) as WorkflowId;
    const guard = new NodeOperationGuard({ operations: persistence.operations, clock });
    expect(guard.assertNodeAvailable(testId.node(4)).ok).toBe(true);

    let first = newOperation(persistence, { key: 'guard-first', kind: 'copy_node' });
    const secondConflict = persistence.operations.createOrGet({
      id: testUuid(1200) as OperationId,
      idempotencyKey: 'guard-second',
      kind: 'copy_node',
      workflowId,
      nodeId: testId.node(4),
      requestDigest: sha256Digest.sha256Hex(canonicalJson({ request: 'guard-second' })),
      payload: { request: 'guard-second' },
      callMarker: 'dfc:copy_node:1200',
      createdAt: FIXED_TIMESTAMP,
    });
    expectErrorCode(secondConflict, 'NODE_BUSY');
    expectErrorCode(guard.assertNodeAvailable(testId.node(4)), 'NODE_BUSY');
    first = transition(persistence, first, 'in_progress');

    const host = createFakeHostAdapter();
    const session = unwrap(
      await host.createSession({
        workspaceId: 'workspace-1' as NativeWorkspaceId,
        title: 'Guard test session',
        initialPrompt: null,
        scope: { workflowId, nodeId: testId.node(4) },
      }),
    ) as NativeSessionRef;
    const cancelAccepted = unwrap(
      await guard.requestHostCancel({
        operationId: first.id,
        host,
        sessionRef: session,
      }),
    );
    expect(cancelAccepted.accepted).toBe(true);
    // Accepted cancellation alone does not release the guard.
    expect(unwrap(persistence.operations.get(first.id))?.state).toBe('in_progress');
    expectErrorCode(guard.assertNodeAvailable(testId.node(4)), 'NODE_BUSY');

    const notIdle = guard.confirmIdleAndRelease({
      operationId: first.id,
      idle: {
        confirmed: true,
        writesClosed: false,
        runState: { status: 'idle', runId: null, reason: null },
      },
    });
    expectErrorCode(notIdle, 'NODE_BUSY');
    const unknownState = guard.confirmIdleAndRelease({
      operationId: first.id,
      idle: {
        confirmed: true,
        writesClosed: true,
        runState: { status: 'unknown', runId: null, reason: null },
      },
    });
    expectErrorCode(unknownState, 'NODE_BUSY');
    expect(unwrap(persistence.operations.get(first.id))?.state).toBe('in_progress');

    const released = unwrap(
      guard.confirmIdleAndRelease({
        operationId: first.id,
        idle: {
          confirmed: true,
          writesClosed: true,
          runState: { status: 'idle', runId: null, reason: null },
        },
      }),
    );
    expect(released.state).toBe('failed');
    expect(released.result).toEqual({ cancelled: true });
    expect(guard.assertNodeAvailable(testId.node(4)).ok).toBe(true);
    const next = unwrap(
      persistence.operations.createOrGet({
        id: testUuid(1201) as OperationId,
        idempotencyKey: 'guard-after-idle',
        kind: 'copy_node',
        workflowId,
        nodeId: testId.node(4),
        requestDigest: sha256Digest.sha256Hex(canonicalJson({ request: 'guard-after-idle' })),
        payload: { request: 'guard-after-idle' },
        callMarker: 'dfc:copy_node:1201',
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    expect(next.created).toBe(true);
  });

  it('takes conservative branches for guard errors, evidence throws, cleanup and resource inspection failures', async () => {
    const clock = new TestClock();
    const persistence = await openWorkflow(clock);
    seedWorkflow(persistence, { nativeSessionId: null, phase: 'provisioning' });
    const workflowId = testId.workflow(1) as WorkflowId;
    const guard = new NodeOperationGuard({ operations: persistence.operations, clock });
    const idle = {
      confirmed: true,
      writesClosed: true,
      runState: { status: 'idle' as const, runId: null, reason: null },
    };
    const sessionRef = {
      nativeSessionId: 'session-guard' as never,
    };
    const failingHost = {
      async cancel() {
        return {
          ok: false as const,
          error: appError('PERMISSION_DENIED', { operation: 'cancel' }),
        };
      },
    } as unknown as HostAdapter;

    expectErrorCode(
      await guard.requestHostCancel({
        operationId: testUuid(1300) as OperationId,
        host: failingHost,
        sessionRef,
      }),
      'INVALID_REQUEST',
    );
    let pending = newOperation(persistence, { key: 'guard-edge', kind: 'host_call' });
    expectErrorCode(
      await guard.requestHostCancel({
        operationId: pending.id,
        host: failingHost,
        sessionRef,
      }),
      'OPERATION_STATE_INVALID',
    );
    expectErrorCode(
      guard.confirmIdleAndRelease({
        operationId: testUuid(1301) as OperationId,
        idle,
      }),
      'INVALID_REQUEST',
    );

    pending = transition(persistence, pending, 'in_progress');
    const hostFailure = await guard.requestHostCancel({
      operationId: pending.id,
      host: failingHost,
      sessionRef,
    });
    expectErrorCode(hostFailure, 'PERMISSION_DENIED');
    const cancelled = unwrap(
      guard.confirmIdleAndRelease({ operationId: pending.id, idle }),
    );
    expect(cancelled.state).toBe('failed');
    const repeatedIdle = unwrap(
      guard.confirmIdleAndRelease({ operationId: cancelled.id, idle }),
    );
    expect(repeatedIdle).toEqual(cancelled);

    // Create a fresh recovery_required operation.
    let recovery = newOperation(persistence, { key: 'guard-recovery-edge', kind: 'host_call' });
    recovery = transition(persistence, recovery, 'in_progress');
    recovery = transition(persistence, recovery, 'recovery_required');
    expectErrorCode(
      guard.confirmIdleAndRelease({ operationId: recovery.id, idle }),
      'NODE_BUSY',
    );

    // Reconciler: throwing evidence handler becomes unknown and cleanup hook runs.
    let throwingOp = newOperation(persistence, {
      key: 'reconciler-throw',
      kind: 'throwing',
      nodeId: null,
    });
    throwingOp = transition(persistence, throwingOp, 'in_progress');
    let cleanupCandidate = newOperation(persistence, {
      key: 'reconciler-cleanup',
      kind: 'cleanup_kind',
      nodeId: null,
    });
    cleanupCandidate = transition(persistence, cleanupCandidate, 'in_progress');
    cleanupCandidate = transition(persistence, cleanupCandidate, 'failed');
    const stagingRoot = join(tempDir, 'staging');
    mkdirSync(stagingRoot, { recursive: true });
    const cleaner = new OperationResourceCleaner({
      operations: persistence.operations,
      workflow: persistence.workflow,
      filePort: new NodeStagingFilePort({ staging: stagingRoot }),
      clock,
      ids: makeIds(1400),
    });
    const reconciler = new OperationReconciler({
      operations: persistence.operations,
      workflow: persistence.workflow,
      clock,
      ids: makeIds(1450),
      handlers: [
        {
          kind: 'throwing',
          async checkEvidence() {
            throw new Error('evidence source unavailable');
          },
        },
        {
          kind: 'cleanup_kind',
          async checkEvidence() {
            return { status: 'unknown' };
          },
        },
      ],
      resourceCleaner: cleaner,
    });
    const report = unwrap(await reconciler.reconcile({ includeCleanup: true }));
    expect(report.transitions.some((item) => item.operationId === throwingOp.id)).toBe(true);
    expect(report.cleanups.length).toBeGreaterThanOrEqual(1);
    expect(unwrap(persistence.operations.get(throwingOp.id))?.state).toBe('recovery_required');
    expect(unwrap(persistence.operations.get(cleanupCandidate.id))?.state).toBe('failed');

    // Cleaner: inspection and removal failures preserve resources without metadata/audit.
    const failingPort: OperationFilePort = {
      async inspect(input) {
        if (input.relativePath === 'inspect-fail') throw new Error('inspect failed');
        return {
          withinRoot: true,
          exists: true,
          pathKind: 'file',
          marker: 'marker-ok',
          hasUnexpectedContent: false,
        };
      },
      async remove() {
        throw new Error('remove failed');
      },
    };
    const failingCleaner = new OperationResourceCleaner({
      operations: persistence.operations,
      workflow: persistence.workflow,
      filePort: failingPort,
      clock,
      ids: makeIds(1500),
    });
    const failedWithResources = makeFailedOperation(persistence, 'cleanup-port-fail', [
      {
        kind: 'staging_path',
        pathKind: 'file',
        rootId: 'staging',
        relativePath: 'inspect-fail',
        marker: 'marker-ok',
      },
      {
        kind: 'staging_path',
        pathKind: 'file',
        rootId: 'staging',
        relativePath: 'remove-fail',
        marker: 'marker-ok',
      },
    ]);
    const cleanupReport = unwrap(await failingCleaner.cleanup(failedWithResources));
    expect(cleanupReport.removed).toHaveLength(0);
    expect(cleanupReport.preserved.map((item) => item.reason)).toEqual([
      'inspection_failed',
      'remove_failed',
    ]);
    expect(cleanupReport.metadataUpdated).toBe(false);
    expect(cleanupReport.auditAppended).toBe(false);
    expect(unwrap(persistence.workflow.listAuditEvents(workflowId)).filter(
      (audit) => audit.action === 'operation_resources_cleaned',
    )).toHaveLength(0);
  });
});
