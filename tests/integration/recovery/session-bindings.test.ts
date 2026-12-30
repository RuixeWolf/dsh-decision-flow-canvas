import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BindingRegistryRebuilder,
  SessionBindingCoordinator,
  SessionBindingReconciler,
  SqliteAuthorizedWorkflowReader,
  appError,
  canonicalJson,
  normalizePathKey,
  sha256Digest,
  type AppError,
  type GlobalPersistence,
  type NativeSessionId,
  type OperationRecord,
  type SqliteConnection,
  type WorkflowPersistence,
  type WorkflowRepository,
} from '../../../src/index.js';
import {
  createTempDir,
  createSequentialIdGenerator,
  openTestGlobal,
  removeTempDir,
  seedWorkflow,
  testPaths,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { FIXED_TIMESTAMP, testId, testUuid, unwrap } from '../../helpers/fixtures.js';
import type { CandidateGroupId, NodeId, WorkflowId } from '../../../src/shared/ids.js';

let tempDir = '';
const openConnections: SqliteConnection[] = [];

beforeEach(() => {
  tempDir = createTempDir();
  openConnections.length = 0;
});

afterEach(() => {
  for (const connection of openConnections.splice(0)) {
    try {
      connection.close();
    } catch {
      // Already closed by the test.
    }
  }
  removeTempDir(tempDir);
});

function track(persistence: GlobalPersistence | WorkflowPersistence): void {
  openConnections.push(persistence.connection);
}

function expectErrorCode(result: { readonly ok: boolean; readonly error?: AppError }, code: string): AppError {
  expect(result.ok).toBe(false);
  if (result.ok || result.error === undefined) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
  return result.error;
}

async function openGlobal(clock: TestClock): Promise<GlobalPersistence> {
  const global = await openTestGlobal(tempDir, clock);
  track(global.persistence);
  return global.persistence;
}

async function openWorkflow(
  clock: TestClock,
  root: string,
  mode: 'create' | 'existing_only' = 'create',
): Promise<WorkflowPersistence> {
  const pathsService = testPaths(join(tempDir, 'dsh-home'));
  const { openWorkflowPersistence } = await import('../../../src/index.js');
  const opened = unwrap(
    await openWorkflowPersistence({
      clock,
      pathsService,
      rootPath: root,
      mode,
      busyTimeoutMs: 100,
    }),
  );
  track(opened);
  return opened;
}

function makeCoordinator(
  global: GlobalPersistence,
  workflow: WorkflowPersistence,
  clock: TestClock,
  workflowId: WorkflowId = testId.workflow(1),
): SessionBindingCoordinator {
  return new SessionBindingCoordinator({
    workflowId,
    workflow: workflow.workflow,
    operations: workflow.operations,
    globalBindings: global.sessionBindings,
    clock,
    ids: createSequentialIdGenerator(300),
    digest: sha256Digest,
  });
}

async function bootstrapEmptyRegistry(
  global: GlobalPersistence,
  clock: TestClock,
): Promise<Awaited<ReturnType<BindingRegistryRebuilder['rebuild']>>> {
  const rebuilder = new BindingRegistryRebuilder({
    globalBindings: global.sessionBindings,
    workflowIndex: global.workflowIndex,
    workflowReader: {
      async readRoot() {
        return { ok: true, value: [] };
      },
    },
    clock,
    pathKeyFor: normalizePathKey,
  });
  return rebuilder.rebuild({ authorizedRoots: [] });
}

function addProvisioningWorkflow(
  repository: WorkflowRepository,
  ids: { readonly workflow: WorkflowId; readonly groupId: CandidateGroupId; readonly nodeId: NodeId },
) {
  unwrap(
    repository.createWorkflow({
      id: ids.workflow,
      workspaceId: 'workspace-extra',
      title: 'Extra provisioning workflow',
      description: '',
      templateSnapshot: {},
      implementationMode: 'manual',
      acceptanceMode: 'manual',
      lifecycle: 'active',
      archivedAt: null,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  unwrap(
    repository.createCandidateGroup({
      id: ids.groupId,
      workflowId: ids.workflow,
      parentNodeId: null,
      stageId: null,
      taskTitle: 'Provisioning task',
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  unwrap(
    repository.createNode({
      id: ids.nodeId,
      workflowId: ids.workflow,
      groupId: ids.groupId,
      stageId: null,
      parentNodeId: null,
      sourceNodeId: null,
      nativeSessionId: null,
      nativeForkRef: null,
      title: 'Provisioning node',
      goal: '',
      constraints: [],
      copyMode: 'root',
      phase: 'provisioning',
      health: 'ok',
      archivedAt: null,
      resumePhase: null,
      failedFrom: null,
      implementationModeOverride: null,
      acceptanceModeOverride: null,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
}

function startBindingOperation(
  workflow: WorkflowPersistence,
  input: {
    readonly id: string;
    readonly key: string;
    readonly workflowId: WorkflowId;
    readonly nodeId: NodeId;
    readonly nativeSessionId: NativeSessionId;
  },
): OperationRecord {
  const payload = { nodeId: input.nodeId, nativeSessionId: input.nativeSessionId };
  const created = unwrap(
    workflow.operations.createOrGet({
      id: input.id as never,
      idempotencyKey: input.key,
      kind: 'bind_native_session',
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      requestDigest: sha256Digest.sha256Hex(canonicalJson(payload)),
      payload,
      callMarker: `dfc:bind_native_session:${input.id}`,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  return unwrap(
    workflow.operations.transition({
      operationId: created.operation.id,
      expectedRevision: 0 as never,
      to: 'in_progress',
      updatedAt: FIXED_TIMESTAMP,
    }),
  );
}

describe('cross-workflow native Session binding coordination', () => {
  it('marks the operation recovery_required when the final global commit cannot be confirmed', async () => {
    const clock = new TestClock();
    const global = await openGlobal(clock);
    expect(unwrap(await bootstrapEmptyRegistry(global, clock))).toMatchObject({
      complete: true,
      indexedBindings: 0,
    });
    const wf = await openWorkflow(clock, join(tempDir, 'wf-commit-failure'));
    const { rootNode } = seedWorkflow(wf, { nativeSessionId: null, phase: 'provisioning' });
    const faultyBindings = new Proxy(global.sessionBindings, {
      get(target, property) {
        if (property === 'commit') {
          return () => ({
            ok: false as const,
            error: appError('RECOVERY_REQUIRED', {
              operationId: testUuid(999) as never,
              reason: 'unknown_outcome',
            }),
          });
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const coordinator = new SessionBindingCoordinator({
      workflowId: testId.workflow(1),
      workflow: wf.workflow,
      operations: wf.operations,
      globalBindings: faultyBindings,
      clock,
      ids: createSequentialIdGenerator(350),
      digest: sha256Digest,
    });
    const result = await coordinator.bindNativeSession({
      nodeId: rootNode.id,
      nativeSessionId: 'native-uncommitted' as NativeSessionId,
      idempotencyKey: 'bind-commit-failure',
    });
    expectErrorCode(result, 'RECOVERY_REQUIRED');
    const operation = unwrap(wf.operations.getByIdempotencyKey('bind-commit-failure'));
    expect(operation).toMatchObject({
      state: 'recovery_required',
      lastErrorCode: 'RECOVERY_REQUIRED',
    });
    expect(unwrap(wf.workflow.getNode(rootNode.id))?.nativeSessionId).toBe('native-uncommitted');
    expect(unwrap(global.sessionBindings.get('native-uncommitted' as NativeSessionId))).toMatchObject({
      state: 'reserved',
      nodeId: rootNode.id,
      operationId: operation?.id,
    });
  });

  it('reserves globally, binds the node, commits, and remains idempotent on repeat', async () => {
    const clock = new TestClock();
    const global = await openGlobal(clock);
    expect(unwrap(await bootstrapEmptyRegistry(global, clock)).complete).toBe(true);
    const wfA = await openWorkflow(clock, join(tempDir, 'wf-a'));
    const { rootNode } = seedWorkflow(wfA, { nativeSessionId: null, phase: 'provisioning' });
    const coordinator = makeCoordinator(global, wfA, clock);

    const first = unwrap(
      await coordinator.bindNativeSession({
        nodeId: rootNode.id,
        nativeSessionId: 'native-a' as NativeSessionId,
        idempotencyKey: 'bind-a',
      }),
    );
    expect(first.operation.state).toBe('succeeded');
    expect(first.operation.revision).toBe(2);
    expect(first.operation.result).toEqual({
      nodeId: rootNode.id,
      nativeSessionId: 'native-a',
      bindingRevision: 1,
      bindingState: 'committed',
    });
    expect(first.node.nativeSessionId).toBe('native-a');
    expect(first.node.revision).toBe(1);
    expect(first.binding).toMatchObject({
      nativeSessionId: 'native-a',
      workflowId: testId.workflow(1),
      nodeId: rootNode.id,
      operationId: first.operation.id,
      state: 'committed',
      revision: 1,
    });
    const audits = unwrap(wfA.workflow.listAuditEvents(testId.workflow(1)));
    expect(audits.filter((audit) => audit.action === 'native_session_bound')).toHaveLength(1);

    const repeat = unwrap(
      await coordinator.bindNativeSession({
        nodeId: rootNode.id,
        nativeSessionId: 'native-a' as NativeSessionId,
        idempotencyKey: 'bind-a',
      }),
    );
    expect(repeat.operation.id).toBe(first.operation.id);
    expect(repeat.operation.revision).toBe(first.operation.revision);
    expect(repeat.node.revision).toBe(1);
    expect(unwrap(wfA.operations.list())).toHaveLength(1);
    expect(unwrap(global.sessionBindings.list())).toHaveLength(1);
    expect(unwrap(wfA.workflow.listAuditEvents(testId.workflow(1)))).toHaveLength(1);

    const sameNodeAgain = await coordinator.bindNativeSession({
      nodeId: rootNode.id,
      nativeSessionId: 'native-a' as NativeSessionId,
      idempotencyKey: 'bind-a-second',
    });
    expectErrorCode(sameNodeAgain, 'NATIVE_SESSION_ALREADY_BOUND');
    expect(unwrap(wfA.operations.list())).toHaveLength(1);

    // Same idempotency key with different payload conflicts.
    const differentPayload = await coordinator.bindNativeSession({
      nodeId: rootNode.id,
      nativeSessionId: 'native-other' as NativeSessionId,
      idempotencyKey: 'bind-a',
    });
    expectErrorCode(differentPayload, 'OPERATION_IDEMPOTENCY_CONFLICT');

    // Another workflow cannot reuse the reserved native Session ID.
    const wfB = await openWorkflow(clock, join(tempDir, 'wf-b'));
    const workflowB = testId.workflow(10) as WorkflowId;
    const { rootNode: nodeB } = seedWorkflow(wfB, {
      workflowId: workflowB,
      rootNodeId: testId.node(40),
      nativeSessionId: null,
      phase: 'provisioning',
    });
    const coordinatorB = makeCoordinator(global, wfB, clock, workflowB);
    const duplicate = await coordinatorB.bindNativeSession({
      nodeId: nodeB.id,
      nativeSessionId: 'native-a' as NativeSessionId,
      idempotencyKey: 'bind-b',
    });
    const conflict = expectErrorCode(duplicate, 'NATIVE_SESSION_ALREADY_BOUND');
    expect(conflict.params).toEqual({ nativeSessionId: 'native-a' });
    expect(unwrap(wfB.workflow.getNode(nodeB.id))?.nativeSessionId).toBeNull();
    const globalBinding = unwrap(global.sessionBindings.get('native-a' as NativeSessionId));
    expect(globalBinding).toMatchObject({
      workflowId: testId.workflow(1),
      nodeId: rootNode.id,
      state: 'committed',
    });
    const operationsB = unwrap(wfB.operations.list());
    expect(operationsB).toHaveLength(1);
    expect(operationsB[0]).toMatchObject({
      state: 'failed',
      lastErrorCode: 'NATIVE_SESSION_ALREADY_BOUND',
      revision: 2,
    });
  });

  it('reconciles reserved, bound-reserved, missing-global, conflict and missing-session cases idempotently', async () => {
    const clock = new TestClock();
    const global = await openGlobal(clock);
    expect(unwrap(await bootstrapEmptyRegistry(global, clock)).complete).toBe(true);
    const wfA = await openWorkflow(clock, join(tempDir, 'wf-a'));
    const { rootNode } = seedWorkflow(wfA, { nativeSessionId: null, phase: 'provisioning' });
    const workflowId = testId.workflow(1) as WorkflowId;
    const reconciler = new SessionBindingReconciler({
      workflowId,
      workflow: wfA.workflow,
      operations: wfA.operations,
      globalBindings: global.sessionBindings,
      clock,
      ids: createSequentialIdGenerator(400),
    });

    // Reserved global binding but no node binding: preserve and report only.
    const operation = startBindingOperation(wfA, {
      id: testUuid(700),
      key: 'reserved-only',
      workflowId,
      nodeId: rootNode.id,
      nativeSessionId: 'native-reserved' as NativeSessionId,
    });
    const reserved = unwrap(
      global.sessionBindings.reserve({
        nativeSessionId: 'native-reserved' as NativeSessionId,
        workflowId,
        nodeId: rootNode.id,
        operationId: operation.id,
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    expect(reserved.state).toBe('reserved');
    const firstRun = unwrap(await reconciler.reconcile());
    expect(firstRun.changedCount).toBe(0);
    expect(firstRun.findings.some((finding) => finding.kind === 'reservation_without_node_binding')).toBe(true);
    expect(unwrap(global.sessionBindings.get('native-reserved' as NativeSessionId))?.state).toBe('reserved');
    expect(unwrap(wfA.workflow.getNode(rootNode.id))?.nativeSessionId).toBeNull();
    expect(unwrap(wfA.workflow.listAuditEvents(workflowId))).toHaveLength(0);

    // Node becomes bound while the global reservation is still reserved.
    const boundNode = unwrap(
      wfA.workflow.bindNodeNativeSession(
        rootNode.id,
        'native-reserved' as NativeSessionId,
        0 as never,
        FIXED_TIMESTAMP,
      ),
    );
    expect(boundNode.revision).toBe(1);
    const secondRun = unwrap(await reconciler.reconcile());
    expect(secondRun.changedCount).toBeGreaterThanOrEqual(1);
    expect(unwrap(global.sessionBindings.get('native-reserved' as NativeSessionId))?.state).toBe('committed');
    expect(unwrap(wfA.operations.get(operation.id))?.state).toBe('succeeded');
    const auditCountAfterReconcile = unwrap(wfA.workflow.listAuditEvents(workflowId)).length;
    expect(auditCountAfterReconcile).toBeGreaterThanOrEqual(1);
    const thirdRun = unwrap(await reconciler.reconcile());
    expect(thirdRun.changedCount).toBe(0);
    expect(unwrap(wfA.workflow.listAuditEvents(workflowId))).toHaveLength(auditCountAfterReconcile);

    // Missing global binding is recorded from the authoritative node binding.
    const extra = {
      workflow: testId.workflow(11) as WorkflowId,
      groupId: testId.group(51),
      nodeId: testId.node(52),
    };
    addProvisioningWorkflow(wfA.workflow, extra);
    unwrap(
      wfA.workflow.bindNodeNativeSession(
        extra.nodeId,
        'native-node-only' as NativeSessionId,
        0 as never,
        FIXED_TIMESTAMP,
      ),
    );
    const reconcilerExtra = new SessionBindingReconciler({
      workflowId: extra.workflow,
      workflow: wfA.workflow,
      operations: wfA.operations,
      globalBindings: global.sessionBindings,
      clock,
      ids: createSequentialIdGenerator(450),
    });
    const missingGlobalRun = unwrap(await reconcilerExtra.reconcile());
    expect(missingGlobalRun.findings.some((finding) => finding.kind === 'binding_committed')).toBe(true);
    expect(unwrap(global.sessionBindings.get('native-node-only' as NativeSessionId))?.state).toBe('committed');
    const missingGlobalAudits = unwrap(wfA.workflow.listAuditEvents(extra.workflow)).length;
    expect(missingGlobalAudits).toBeGreaterThanOrEqual(1);
    const missingGlobalRepeat = unwrap(await reconcilerExtra.reconcile());
    expect(missingGlobalRepeat.changedCount).toBe(0);
    expect(unwrap(wfA.workflow.listAuditEvents(extra.workflow))).toHaveLength(missingGlobalAudits);

    // Missing native Session marks node health but retains ID and reservation.
    const missingReconciler = new SessionBindingReconciler({
      workflowId,
      workflow: wfA.workflow,
      operations: wfA.operations,
      globalBindings: global.sessionBindings,
      clock,
      ids: createSequentialIdGenerator(500),
      availability: { isMissing: () => true },
    });
    const missingRun = unwrap(await missingReconciler.reconcile());
    expect(missingRun.findings.some((finding) => finding.kind === 'missing_native_session')).toBe(true);
    const missingNode = unwrap(wfA.workflow.getNode(rootNode.id));
    expect(missingNode).toMatchObject({ health: 'native_missing', nativeSessionId: 'native-reserved' });
    expect(unwrap(global.sessionBindings.get('native-reserved' as NativeSessionId))?.state).toBe('committed');
    const missingAudits = unwrap(wfA.workflow.listAuditEvents(workflowId)).filter(
      (audit) => audit.action === 'native_session_marked_missing',
    );
    expect(missingAudits).toHaveLength(1);
    const missingRepeat = unwrap(await missingReconciler.reconcile());
    expect(missingRepeat.changedCount).toBe(0);

    // Conflict: global reservation is owned by another workflow/node.
    const conflictWorkflow = testId.workflow(12) as WorkflowId;
    const conflictIds = {
      workflow: conflictWorkflow,
      groupId: testId.group(54),
      nodeId: testId.node(55),
    };
    addProvisioningWorkflow(wfA.workflow, conflictIds);
    unwrap(
      wfA.workflow.bindNodeNativeSession(
        conflictIds.nodeId,
        'native-conflict' as NativeSessionId,
        0 as never,
        FIXED_TIMESTAMP,
      ),
    );
    unwrap(
      global.sessionBindings.reserve({
        nativeSessionId: 'native-conflict' as NativeSessionId,
        workflowId: testId.workflow(99) as WorkflowId,
        nodeId: testId.node(99),
        operationId: testUuid(799) as never,
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    const conflictReconciler = new SessionBindingReconciler({
      workflowId: conflictWorkflow,
      workflow: wfA.workflow,
      operations: wfA.operations,
      globalBindings: global.sessionBindings,
      clock,
      ids: createSequentialIdGenerator(550),
    });
    const conflictRun = unwrap(await conflictReconciler.reconcile());
    expect(conflictRun.findings.some((finding) => finding.kind === 'binding_conflict')).toBe(true);
    expect(unwrap(global.sessionBindings.get('native-conflict' as NativeSessionId))?.workflowId).toBe(
      testId.workflow(99),
    );
    expect(unwrap(wfA.workflow.getNode(conflictIds.nodeId))?.nativeSessionId).toBe('native-conflict');
    expect(unwrap(wfA.workflow.listAuditEvents(conflictWorkflow))).toHaveLength(0);
  });

  it('rebuilds locator and binding registry explicitly, refuses partial coverage, and reports conflicts', async () => {
    const clock = new TestClock();
    const global = await openGlobal(clock);
    const rootA = join(tempDir, 'wf-a');
    const rootB = join(tempDir, 'wf-b');
    const wfA = await openWorkflow(clock, rootA);
    const wfB = await openWorkflow(clock, rootB);
    seedWorkflow(wfA, {
      workflowId: testId.workflow(1),
      nativeSessionId: 'session-a' as NativeSessionId,
    });
    seedWorkflow(wfB, {
      workflowId: testId.workflow(2),
      rootNodeId: testId.node(41),
      nativeSessionId: 'session-b' as NativeSessionId,
    });
    // Simulate loss of the global index database.
    wfA.connection.close();
    wfB.connection.close();
    global.connection.close();
    rmSync(join(tempDir, 'dsh-home', 'data', 'dsh-decision-flow-canvas', 'global.sqlite'), {
      force: true,
    });
    expect(
      existsSync(join(tempDir, 'dsh-home', 'data', 'dsh-decision-flow-canvas', 'global.sqlite')),
    ).toBe(false);
    const reopenedGlobal = await openGlobal(clock);
    expect(unwrap(reopenedGlobal.sessionBindings.getRegistryState())).toEqual({
      complete: false,
      missingRoots: 0,
    });
    // Workflow business data remains readable without the global index.
    const reopenedA = await openWorkflow(clock, rootA, 'existing_only');
    expect(unwrap(reopenedA.workflow.getWorkflow(testId.workflow(1)))?.title).toBe('Test workflow');
    expect(unwrap(reopenedA.workflow.listNodes(testId.workflow(1)))).toHaveLength(1);

    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const reader = new SqliteAuthorizedWorkflowReader({ paths: pathsService, clock });
    const rebuilder = new BindingRegistryRebuilder({
      globalBindings: reopenedGlobal.sessionBindings,
      workflowIndex: reopenedGlobal.workflowIndex,
      workflowReader: reader,
      clock,
      pathKeyFor: normalizePathKey,
    });

    // A recreated global index requires an explicit rebuild before any binding.
    const newIds = {
      workflow: testId.workflow(20) as WorkflowId,
      groupId: testId.group(60),
      nodeId: testId.node(61),
    };
    const wfNew = await openWorkflow(clock, join(tempDir, 'wf-new'));
    addProvisioningWorkflow(wfNew.workflow, newIds);
    const refusedCoordinator = makeCoordinator(reopenedGlobal, wfNew, clock, newIds.workflow);
    const refusedBeforeRebuild = await refusedCoordinator.bindNativeSession({
      nodeId: newIds.nodeId,
      nativeSessionId: 'session-new' as NativeSessionId,
      idempotencyKey: 'bind-new',
    });
    const beforeRebuildError = expectErrorCode(refusedBeforeRebuild, 'BINDING_REGISTRY_INCOMPLETE');
    expect(beforeRebuildError.params).toEqual({ missingRoots: 0 });
    expect(unwrap(wfNew.workflow.getNode(newIds.nodeId))?.nativeSessionId).toBeNull();

    const partial = await rebuilder.rebuild({
      authorizedRoots: [rootA],
      knownRoots: [rootA, rootB],
    });
    const partialError = expectErrorCode(partial, 'BINDING_REGISTRY_INCOMPLETE');
    expect(partialError.params).toEqual({ missingRoots: 1 });
    expect(unwrap(reopenedGlobal.sessionBindings.getRegistryState())).toEqual({
      complete: false,
      missingRoots: 1,
    });
    // New bindings are refused while the registry is incomplete.
    const refused = await refusedCoordinator.bindNativeSession({
      nodeId: newIds.nodeId,
      nativeSessionId: 'session-new' as NativeSessionId,
      idempotencyKey: 'bind-new',
    });
    const refusedError = expectErrorCode(refused, 'BINDING_REGISTRY_INCOMPLETE');
    expect(refusedError.params).toEqual({ missingRoots: 1 });
    expect(unwrap(wfNew.workflow.getNode(newIds.nodeId))?.nativeSessionId).toBeNull();
    expect(unwrap(wfNew.operations.list())).toHaveLength(0);

    const complete = unwrap(
      await rebuilder.rebuild({
        authorizedRoots: [rootA, rootB],
        knownRoots: [rootA, rootB],
      }),
    );
    expect(complete).toMatchObject({
      complete: true,
      scannedRoots: 2,
      indexedWorkflows: 2,
      conflicts: [],
    });
    expect(complete.indexedBindings).toBe(2);
    expect(unwrap(reopenedGlobal.sessionBindings.getRegistryState())).toEqual({
      complete: true,
      missingRoots: 0,
    });
    expect(unwrap(reopenedGlobal.workflowIndex.list()).map((entry) => entry.workflowId).sort()).toEqual(
      [testId.workflow(1), testId.workflow(2)].sort(),
    );
    const rebuiltBindings = unwrap(reopenedGlobal.sessionBindings.list());
    expect(rebuiltBindings).toHaveLength(2);
    expect(rebuiltBindings.every((binding) => binding.state === 'committed')).toBe(true);

    const allowed = unwrap(
      await refusedCoordinator.bindNativeSession({
        nodeId: newIds.nodeId,
        nativeSessionId: 'session-new' as NativeSessionId,
        idempotencyKey: 'bind-new',
      }),
    );
    expect(allowed.binding?.state).toBe('committed');

    // Duplicate native Session IDs across two workflow roots are listed as conflicts.
    const rootC = join(tempDir, 'wf-c');
    const rootD = join(tempDir, 'wf-d');
    const wfC = await openWorkflow(clock, rootC);
    const wfD = await openWorkflow(clock, rootD);
    seedWorkflow(wfC, {
      workflowId: testId.workflow(30),
      rootNodeId: testId.node(70),
      nativeSessionId: 'session-dup' as NativeSessionId,
    });
    seedWorkflow(wfD, {
      workflowId: testId.workflow(31),
      rootNodeId: testId.node(71),
      nativeSessionId: 'session-dup' as NativeSessionId,
    });
    const duplicateReport = unwrap(
      await rebuilder.rebuild({
        authorizedRoots: [rootA, rootB, rootC, rootD],
      }),
    );
    expect(duplicateReport.complete).toBe(false);
    expect(duplicateReport.conflicts).toHaveLength(1);
    expect(duplicateReport.conflicts[0]?.nativeSessionId).toBe('session-dup');
    expect(duplicateReport.conflicts[0]?.occurrences.map((item) => item.workflowId).sort()).toEqual(
      [testId.workflow(30), testId.workflow(31)].sort(),
    );
    expect(unwrap(reopenedGlobal.sessionBindings.getRegistryState())).toEqual({
      complete: false,
      missingRoots: 0,
    });
    const conflictBlockedIds = {
      workflow: testId.workflow(21) as WorkflowId,
      groupId: testId.group(62),
      nodeId: testId.node(63),
    };
    addProvisioningWorkflow(wfNew.workflow, conflictBlockedIds);
    const blockedAfterConflict = makeCoordinator(
      reopenedGlobal,
      wfNew,
      clock,
      conflictBlockedIds.workflow,
    );
    const refusedAfterConflict = await blockedAfterConflict.bindNativeSession({
      nodeId: conflictBlockedIds.nodeId,
      nativeSessionId: 'session-another' as NativeSessionId,
      idempotencyKey: 'bind-another',
    });
    expectErrorCode(refusedAfterConflict, 'BINDING_REGISTRY_INCOMPLETE');
    // Clean rebuild over authorized roots restores uniqueness.
    const clean = unwrap(
      await rebuilder.rebuild({ authorizedRoots: [rootA, rootB, rootC] }),
    );
    expect(clean.complete).toBe(true);
    expect(unwrap(reopenedGlobal.sessionBindings.getRegistryState())).toEqual({
      complete: true,
      missingRoots: 0,
    });
    const finalBindings = unwrap(reopenedGlobal.sessionBindings.list());
    expect(finalBindings.some((binding) => binding.nativeSessionId === ('session-dup' as NativeSessionId))).toBe(
      true,
    );
  });
});
