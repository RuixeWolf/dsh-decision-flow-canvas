import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CreateRootIntentInput } from '../../../src/application/persistence/repositories.js'
import { openGlobalPersistence, openWorkflowPersistence } from '../../../src/index.js'
import { sha256Digest } from '../../../src/infrastructure/crypto/sha256-digest.js'
import { SqliteOperationRepository } from '../../../src/infrastructure/db/repositories/operation-repository.js'
import { SqliteRootRepository } from '../../../src/infrastructure/db/repositories/root-repository.js'
import { SqliteSessionBindingRepository } from '../../../src/infrastructure/db/repositories/session-binding-repository.js'
import { SqliteWorkflowRepository } from '../../../src/infrastructure/db/repositories/workflow-repository.js'
import type { AppError } from '../../../src/shared/errors/index.js'
import type { NativeSessionId, NodeId } from '../../../src/shared/ids.js'
import { createTempDir, removeTempDir, TestClock, testPaths } from '../../helpers/db-fixtures.js'
import { testId, testUuid, unwrap } from '../../helpers/fixtures.js'

let tempDir = ''
let clock: TestClock

beforeEach(() => {
  tempDir = createTempDir('dfc-p2-repos-')
  clock = new TestClock()
})

afterEach(() => {
  removeTempDir(tempDir)
})

function expectErrorCode(
  result: { readonly ok: boolean; readonly error?: AppError },
  code: string
): AppError {
  expect(result.ok).toBe(false)
  if (result.ok || result.error === undefined) throw new Error('expected failure')
  expect(result.error.code).toBe(code)
  return result.error
}

const DIGEST = sha256Digest.sha256Hex('root-request')

function rootIntentInput(
  overrides: {
    groupId?: string
    nodeId?: string
    operationId?: string
    idempotencyKey?: string
    digest?: string
  } = {}
): CreateRootIntentInput {
  const workflowId = testId.workflow(1)
  const groupId = (overrides.groupId ?? testId.group(2)) as never
  const nodeId = (overrides.nodeId ?? testId.node(3)) as NodeId
  const operationId = (overrides.operationId ?? testId.operation(4)) as never
  return {
    workflowId,
    group: {
      id: groupId,
      workflowId,
      parentNodeId: null,
      stageId: null,
      taskTitle: 'Root task',
      createdAt: clock.now(),
    },
    node: {
      id: nodeId,
      workflowId,
      groupId,
      stageId: null,
      parentNodeId: null,
      sourceNodeId: null,
      nativeSessionId: null,
      nativeForkRef: null,
      title: 'Root node',
      goal: 'Goal',
      constraints: [],
      copyMode: 'root',
      phase: 'provisioning',
      health: 'ok',
      archivedAt: null,
      resumePhase: null,
      failedFrom: null,
      implementationModeOverride: null,
      acceptanceModeOverride: null,
      createdAt: clock.now(),
    },
    operation: {
      id: operationId,
      idempotencyKey: overrides.idempotencyKey ?? 'root-key',
      kind: 'provision_root',
      workflowId,
      nodeId: null,
      requestDigest: overrides.digest ?? DIGEST,
      payload: { rootNodeId: nodeId, groupId },
      callMarker: `dfc:provision_root:${operationId}`,
      createdAt: clock.now(),
    },
  }
}

describe('SqliteRootRepository atomic intent rules and validation', () => {
  it('records one root intent atomically, returns it idempotently for the same key and rejects conflicting or additional roots', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const rootPath = join(tempDir, 'workflow')
    const persistence = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      unwrap(
        persistence.workflow.createWorkflow({
          id: testId.workflow(1),
          workspaceId: 'ws-1',
          title: 'Root repo workflow',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: clock.now(),
        })
      )
      const repo = new SqliteRootRepository(persistence.connection)
      expect(unwrap(repo.findRoot(testId.workflow(1)))).toBeNull()
      const input = rootIntentInput()
      const first = unwrap(repo.createRootIntent(input))
      expect(first.created).toBe(true)
      expect(first.node).toMatchObject({
        id: testId.node(3),
        phase: 'provisioning',
        health: 'ok',
        copyMode: 'root',
      })
      expect(first.group).toMatchObject({
        id: testId.group(2),
        parentNodeId: null,
        taskTitle: 'Root task',
      })
      expect(first.operation).toMatchObject({
        id: testId.operation(4),
        kind: 'provision_root',
        nodeId: null,
        state: 'pending',
      })
      expect(unwrap(repo.findRoot(testId.workflow(1)))?.id).toBe(testId.node(3))
      // Same key + same digest returns the durable intent and creates nothing new.
      const repeated = unwrap(repo.createRootIntent(input))
      expect(repeated.created).toBe(false)
      expect(repeated.operation.id).toBe(testId.operation(4))
      expect(unwrap(persistence.workflow.listNodes(testId.workflow(1)))).toHaveLength(1)
      // Same key with a different digest conflicts.
      expectErrorCode(
        repo.createRootIntent(rootIntentInput({ digest: sha256Digest.sha256Hex('other') })),
        'OPERATION_IDEMPOTENCY_CONFLICT'
      )
      // Another key/root is rejected because the workflow already has its single initial root.
      expectErrorCode(
        repo.createRootIntent(
          rootIntentInput({
            groupId: testUuid(41),
            nodeId: testUuid(42),
            operationId: testUuid(43),
            idempotencyKey: 'other-key',
          })
        ),
        'ROOT_ALREADY_EXISTS'
      )
      expect(unwrap(persistence.workflow.listNodes(testId.workflow(1)))).toHaveLength(1)
      // Invalid findRoot id is rejected as a request error.
      expectErrorCode(repo.findRoot('not-a-uuid' as never), 'INVALID_REQUEST')
    } finally {
      persistence.connection.close()
    }
  }, 20_000)

  it('rejects each malformed intent field before touching the workflow database and reports unreadable stored evidence', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const rootPath = join(tempDir, 'workflow')
    const persistence = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      unwrap(
        persistence.workflow.createWorkflow({
          id: testId.workflow(1),
          workspaceId: 'ws-1',
          title: 'Root repo validation',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: clock.now(),
        })
      )
      const repo = new SqliteRootRepository(persistence.connection)
      expectErrorCode(
        repo.createRootIntent({ ...rootIntentInput(), workflowId: 'bad' as never }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          operation: { ...rootIntentInput().operation, kind: 'create_workflow' },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          operation: { ...rootIntentInput().operation, nodeId: testId.node(9) },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          node: { ...rootIntentInput().node, workflowId: testId.workflow(2) },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          group: { ...rootIntentInput().group, workflowId: testId.workflow(2) },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          node: { ...rootIntentInput().node, groupId: testId.group(99) },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          node: { ...rootIntentInput().node, parentNodeId: testId.node(98) },
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.createRootIntent({
          ...rootIntentInput(),
          operation: { ...rootIntentInput().operation, workflowId: testId.workflow(2) },
        }),
        'INVALID_REQUEST'
      )
      expect(unwrap(persistence.workflow.listNodes(testId.workflow(1)))).toEqual([])
      expect(unwrap(persistence.operations.list())).toEqual([])
      expect(unwrap(persistence.workflow.listCandidateGroups(testId.workflow(1)))).toEqual([])

      // Corrupt stored operation evidence for the same key: missing rootNodeId or dangling node reference.
      const input = rootIntentInput()
      unwrap(repo.createRootIntent(input))
      persistence.connection.run(
        'UPDATE operations SET payload_json = ? WHERE id = ?',
        JSON.stringify({ request: { groupId: testId.group(2) }, callMarker: 'x' }),
        testId.operation(4)
      )
      expectErrorCode(repo.createRootIntent(input), 'DATABASE_CORRUPT')
      persistence.connection.run(
        'UPDATE operations SET payload_json = ? WHERE id = ?',
        JSON.stringify({
          request: { rootNodeId: testUuid(500), groupId: testId.group(2) },
          callMarker: 'x',
        }),
        testId.operation(4)
      )
      expectErrorCode(repo.createRootIntent(input), 'DATABASE_CORRUPT')
    } finally {
      persistence.connection.close()
    }
  }, 20_000)
})

describe('SqliteSessionBindingRepository branch rules', () => {
  const WORKFLOW = testId.workflow(50)
  const NODE_A = testId.node(51) as NodeId
  const NODE_B = testId.node(52) as NodeId
  const OP_A = testId.operation(53)
  const OP_B = testId.operation(54)

  it('reserves uniquely, is idempotent for identical ownership, commits once and reports conflicts and corrupt state', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const persistence = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    try {
      const repo = new SqliteSessionBindingRepository(persistence.connection)
      const input = {
        nativeSessionId: 'session-one' as NativeSessionId,
        workflowId: WORKFLOW,
        nodeId: NODE_A,
        operationId: OP_A,
        createdAt: clock.now(),
      }
      const reserved = unwrap(repo.reserve(input))
      expect(reserved).toMatchObject({ state: 'reserved', revision: 0, nodeId: NODE_A })
      const repeated = unwrap(repo.reserve(input))
      expect(repeated).toEqual(reserved)
      // Same native Session for another node is rejected.
      expectErrorCode(repo.reserve({ ...input, nodeId: NODE_B }), 'NATIVE_SESSION_ALREADY_BOUND')
      // Another native Session for the same node is rejected.
      expectErrorCode(
        repo.reserve({ ...input, nativeSessionId: 'session-two' as NativeSessionId }),
        'NATIVE_SESSION_ALREADY_BOUND'
      )
      expect(unwrap(repo.get('session-one' as NativeSessionId))?.workflowId).toBe(WORKFLOW)
      expect(unwrap(repo.findByNode(WORKFLOW, NODE_A))?.nativeSessionId).toBe('session-one')
      expect(unwrap(repo.list())).toHaveLength(1)
      expectErrorCode(repo.get('bad id' as NativeSessionId), 'INVALID_REQUEST')
      expectErrorCode(repo.findByNode('bad' as never, NODE_A), 'INVALID_REQUEST')
      expect(unwrap(repo.get('session-absent' as NativeSessionId as never))).toBeNull()

      // Commit validates operation ownership and CAS revision.
      expectErrorCode(
        repo.commit({
          nativeSessionId: 'session-one' as NativeSessionId,
          operationId: OP_B,
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.commit({
          nativeSessionId: 'session-absent' as NativeSessionId,
          operationId: OP_A,
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.commit({
          nativeSessionId: 'session-one' as NativeSessionId,
          operationId: OP_A,
          expectedRevision: 5 as never,
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )
      const committed = unwrap(
        repo.commit({
          nativeSessionId: 'session-one' as NativeSessionId,
          operationId: OP_A,
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        })
      )
      expect(committed).toMatchObject({ state: 'committed', revision: 1 })
      // Committing again with the current revision is a no-op returning the committed record.
      expect(
        unwrap(
          repo.commit({
            nativeSessionId: 'session-one' as NativeSessionId,
            operationId: OP_A,
            expectedRevision: 1 as never,
            updatedAt: clock.now(),
          })
        )
      ).toEqual(committed)
      expectErrorCode(
        repo.commit({
          nativeSessionId: 'session-one' as NativeSessionId,
          operationId: OP_A,
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )

      // replaceAll validates duplicates and replaces the registry atomically.
      expectErrorCode(
        repo.replaceAll({
          bindings: [
            {
              nativeSessionId: 's-a' as NativeSessionId,
              workflowId: WORKFLOW,
              nodeId: NODE_A,
              operationId: OP_A,
              createdAt: clock.now(),
            },
            {
              nativeSessionId: 's-a' as NativeSessionId,
              workflowId: WORKFLOW,
              nodeId: NODE_B,
              operationId: OP_A,
              createdAt: clock.now(),
            },
          ],
          updatedAt: clock.now(),
        }),
        'NATIVE_SESSION_ALREADY_BOUND'
      )
      unwrap(
        repo.replaceAll({
          bindings: [
            {
              nativeSessionId: 's-a' as NativeSessionId,
              workflowId: WORKFLOW,
              nodeId: NODE_A,
              operationId: OP_A,
              createdAt: clock.now(),
            },
            {
              nativeSessionId: 's-b' as NativeSessionId,
              workflowId: WORKFLOW,
              nodeId: NODE_B,
              operationId: OP_A,
              createdAt: clock.now(),
            },
          ],
          updatedAt: clock.now(),
        })
      )
      expect(unwrap(repo.list()).map((record) => record.state)).toEqual(['committed', 'committed'])

      // Registry state validation and corruption reporting.
      expect(unwrap(repo.getRegistryState())).toEqual({ complete: false, missingRoots: 0 })
      expectErrorCode(
        repo.setRegistryState({ complete: 'yes' as never, missingRoots: 0 }, clock.now()),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.setRegistryState({ complete: true, missingRoots: -1 }, clock.now()),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.setRegistryState({ complete: true, missingRoots: 0 }, 'not-a-time' as never),
        'INVALID_REQUEST'
      )
      expect(
        unwrap(repo.setRegistryState({ complete: true, missingRoots: 0 }, clock.now()))
      ).toEqual({ complete: true, missingRoots: 0 })
      persistence.connection.run('DELETE FROM binding_registry_state')
      expectErrorCode(repo.getRegistryState(), 'DATABASE_CORRUPT')
      expectErrorCode(
        repo.setRegistryState({ complete: true, missingRoots: 0 }, clock.now()),
        'DATABASE_CORRUPT'
      )
    } finally {
      persistence.connection.close()
    }
  })
})

describe('SqliteOperationRepository validation, idempotency and evidence branches', () => {
  it('rejects malformed creation fields, distinguishes idempotency conflicts and guards active node slots', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const rootPath = join(tempDir, 'workflow')
    const persistence = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      const workflows = new SqliteWorkflowRepository(persistence.connection)
      const repo = new SqliteOperationRepository(persistence.connection)
      const workflowId = testId.workflow(70)
      unwrap(
        workflows.createWorkflow({
          id: workflowId,
          workspaceId: 'ws-1',
          title: 'Operation repo workflow',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: clock.now(),
        })
      )
      const groupId = testId.group(71)
      unwrap(
        workflows.createCandidateGroup({
          id: groupId,
          workflowId,
          parentNodeId: null,
          stageId: null,
          taskTitle: 'Group',
          createdAt: clock.now(),
        })
      )
      const nodeId = testId.node(72)
      unwrap(
        workflows.createNode({
          id: nodeId,
          workflowId,
          groupId,
          stageId: null,
          parentNodeId: null,
          sourceNodeId: null,
          nativeSessionId: null,
          nativeForkRef: null,
          title: 'Node',
          goal: 'Goal',
          constraints: [],
          copyMode: 'root',
          phase: 'provisioning',
          health: 'ok',
          archivedAt: null,
          resumePhase: null,
          failedFrom: null,
          implementationModeOverride: null,
          acceptanceModeOverride: null,
          createdAt: clock.now(),
        })
      )
      const digest = sha256Digest.sha256Hex('operation-request')
      const base = {
        id: testId.operation(80),
        idempotencyKey: 'op-key-1',
        kind: 'provision_root',
        workflowId,
        nodeId: null as never,
        requestDigest: digest,
        payload: { a: 1 },
        callMarker: 'dfc:provision_root:op',
        createdAt: clock.now(),
      }
      // Each malformed field is rejected with INVALID_REQUEST before insertion.
      const bad: Record<string, unknown>[] = [
        { ...base, id: 'bad' },
        { ...base, idempotencyKey: '' },
        { ...base, kind: 'Bad Kind' },
        { ...base, workflowId: 'bad' },
        { ...base, nodeId: 'bad' },
        { ...base, requestDigest: 'short' },
        { ...base, requestDigest: 'g'.repeat(64) },
        { ...base, callMarker: '' },
        { ...base, createdAt: 'not-a-time' },
      ]
      for (const candidate of bad) {
        expectErrorCode(repo.createOrGet(candidate as never), 'INVALID_REQUEST')
      }
      const created = unwrap(repo.createOrGet(base))
      expect(created.created).toBe(true)
      expect(created.operation).toMatchObject({
        state: 'pending',
        revision: 0,
        kind: 'provision_root',
      })
      expect(unwrap(repo.createOrGet({ ...base, id: testId.operation(81) })).created).toBe(false)
      // Same key with a different digest/kind/workflow/node is an idempotency conflict.
      for (const differing of [
        { ...base, requestDigest: sha256Digest.sha256Hex('other') },
        { ...base, kind: 'other_kind' },
        { ...base, workflowId: testId.workflow(73) },
        { ...base, nodeId: nodeId },
      ]) {
        expectErrorCode(
          repo.createOrGet({ ...differing, id: testId.operation(82) } as never),
          'OPERATION_IDEMPOTENCY_CONFLICT'
        )
      }
      // A different key cannot start another active operation on the same node.
      const nodeOp = unwrap(
        repo.createOrGet({
          ...base,
          id: testId.operation(83),
          idempotencyKey: 'op-key-node',
          nodeId,
        })
      )
      expect(nodeOp.created).toBe(true)
      expectErrorCode(
        repo.createOrGet({
          ...base,
          id: testId.operation(84),
          idempotencyKey: 'op-key-node-2',
          nodeId,
        }),
        'NODE_BUSY'
      )
      expectErrorCode(repo.get('bad' as never), 'INVALID_REQUEST')
      expectErrorCode(repo.getByIdempotencyKey(''), 'INVALID_REQUEST')
      expectErrorCode(repo.listActiveByNode('bad' as never), 'INVALID_REQUEST')
      expect(unwrap(repo.listActiveByNode(null))).toEqual([])
      expect(unwrap(repo.listByNode(null))).toEqual([])
      expectErrorCode(repo.listByNode('bad' as never), 'INVALID_REQUEST')
      expect(unwrap(repo.listNonTerminal()).map((operation) => operation.id)).toEqual([
        base.id,
        testId.operation(83),
      ])

      // Transition validation: missing operation, CAS conflict, illegal state change and malformed outcome fields.
      expectErrorCode(
        repo.transition({
          operationId: testUuid(9001) as never,
          expectedRevision: 0 as never,
          to: 'in_progress',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.transition({
          operationId: base.id,
          expectedRevision: 5 as never,
          to: 'in_progress',
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )
      expectErrorCode(
        repo.transition({
          operationId: base.id,
          expectedRevision: 0 as never,
          to: 'succeeded',
          updatedAt: clock.now(),
        }),
        'OPERATION_STATE_INVALID'
      )
      expectErrorCode(
        repo.transition({
          operationId: base.id,
          expectedRevision: 0 as never,
          to: 'in_progress',
          updatedAt: clock.now(),
          nativeRef: 'x'.repeat(501),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.transition({
          operationId: base.id,
          expectedRevision: 0 as never,
          to: 'in_progress',
          updatedAt: clock.now(),
          lastError: { code: 'NOPE', params: {} } as never,
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.transition({
          operationId: base.id,
          expectedRevision: 0 as never,
          to: 'in_progress',
          updatedAt: 'bad' as never,
        }),
        'INVALID_REQUEST'
      )
      const started = unwrap(
        repo.transition({
          operationId: base.id,
          expectedRevision: 0 as never,
          to: 'in_progress',
          updatedAt: clock.now(),
          nativeRef: 'native-ref-1',
        })
      )
      expect(started).toMatchObject({
        state: 'in_progress',
        revision: 1,
        nativeRef: 'native-ref-1',
      })

      // Owned resource updates validate ids/revisions and persist.
      expectErrorCode(
        repo.updateOwnedResources({
          operationId: testUuid(9002) as never,
          expectedRevision: 1 as never,
          ownedResources: [],
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateOwnedResources({
          operationId: base.id,
          expectedRevision: 0 as never,
          ownedResources: [],
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )
      const resourcesUpdated = unwrap(
        repo.updateOwnedResources({
          operationId: base.id,
          expectedRevision: started.revision,
          ownedResources: [{ kind: 'native_session', sessionRef: 'native-ref-1' }],
          updatedAt: clock.now(),
        })
      )
      expect(resourcesUpdated.ownedResources).toEqual([
        { kind: 'native_session', sessionRef: 'native-ref-1' },
      ])
      // Native evidence is persisted once and cannot be replaced by another id.
      expectErrorCode(
        repo.recordNativeEvidence({
          operationId: base.id,
          expectedRevision: 0 as never,
          nativeRef: 'other',
          ownedResources: [],
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )
      expectErrorCode(
        repo.recordNativeEvidence({
          operationId: base.id,
          expectedRevision: resourcesUpdated.revision,
          nativeRef: 'native-ref-2',
          ownedResources: [],
          updatedAt: clock.now(),
        }),
        'RELATION_IMMUTABLE'
      )
      const evidenced = unwrap(
        repo.recordNativeEvidence({
          operationId: base.id,
          expectedRevision: resourcesUpdated.revision,
          nativeRef: 'native-ref-1',
          ownedResources: [{ kind: 'native_session', sessionRef: 'native-ref-1' }],
          updatedAt: clock.now(),
        })
      )
      expect(evidenced.nativeRef).toBe('native-ref-1')
      const failed = unwrap(
        repo.transition({
          operationId: base.id,
          expectedRevision: evidenced.revision,
          to: 'failed',
          updatedAt: clock.now(),
          lastError: { code: 'NODE_BUSY', params: { reason: 'active_run' } },
        })
      )
      expect(failed).toMatchObject({ state: 'failed', lastErrorCode: 'NODE_BUSY' })
      expect(unwrap(repo.listNonTerminal()).map((operation) => operation.id)).toEqual([
        testId.operation(83),
      ])
    } finally {
      persistence.connection.close()
    }
  }, 20_000)
})

describe('SqliteWorkflowRepository validation and CAS branches', () => {
  it('rejects malformed workflow/stage/group/node/snapshot/audit inputs and enforces revisions', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const rootPath = join(tempDir, 'workflow')
    const persistence = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService: paths,
        rootPath,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      const repo = new SqliteWorkflowRepository(persistence.connection)
      const workflowId = testId.workflow(90)
      const workflowInput = {
        id: workflowId,
        workspaceId: 'ws-1',
        title: 'Workflow repo validation',
        description: '',
        templateSnapshot: {},
        implementationMode: 'manual' as const,
        acceptanceMode: 'manual' as const,
        lifecycle: 'active' as const,
        archivedAt: null,
        createdAt: clock.now(),
      }
      // createWorkflow field validation.
      for (const candidate of [
        { ...workflowInput, id: 'bad' },
        { ...workflowInput, workspaceId: '' },
        { ...workflowInput, title: '' },
        { ...workflowInput, description: 'x'.repeat(20001) },
        { ...workflowInput, implementationMode: 'auto' },
        { ...workflowInput, acceptanceMode: 'auto' },
        { ...workflowInput, lifecycle: 'archived' },
        { ...workflowInput, archivedAt: 'not-a-time' },
        { ...workflowInput, createdAt: 'not-a-time' },
      ]) {
        expect(repo.createWorkflow(candidate as never).ok).toBe(false)
      }
      unwrap(repo.createWorkflow(workflowInput))
      expect(unwrap(repo.getWorkflow(workflowId))?.title).toBe('Workflow repo validation')
      expect(unwrap(repo.getWorkflow(testUuid(9101) as never))).toBeNull()
      expect(unwrap(repo.listWorkflows()).map((item) => item.id)).toEqual([workflowId])
      expect(repo.getWorkflow('bad' as never).ok).toBe(false)
      expect(
        repo.updateWorkflow(workflowId, 0 as never, { title: 'Renamed' }, clock.now()).ok
      ).toBe(true)
      expectErrorCode(
        repo.updateWorkflow(workflowId, 0 as never, { title: 'Stale' }, clock.now()),
        'CONFLICT_REVISION'
      )
      expectErrorCode(
        repo.updateWorkflow(testUuid(9102) as never, 0 as never, { title: 'Missing' }, clock.now()),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateWorkflow(workflowId, 1 as never, { title: '' }, clock.now()),
        'INVALID_REQUEST'
      )

      // Stage validation.
      const stageInput = {
        id: testId.stage(91),
        workflowId,
        name: 'Stage',
        orderIndex: 0,
        goal: null,
        suggestedTask: null,
        constraints: [] as string[],
      }
      for (const candidate of [
        { ...stageInput, id: 'bad' },
        { ...stageInput, workflowId: 'bad' },
        { ...stageInput, name: '' },
        { ...stageInput, orderIndex: -1 },
        { ...stageInput, goal: 'x'.repeat(20001) },
        { ...stageInput, suggestedTask: 'x'.repeat(20001) },
      ]) {
        expect(repo.createStage(candidate as never).ok).toBe(false)
      }
      const stage = unwrap(repo.createStage(stageInput))
      expect(unwrap(repo.getStage(stage.id))?.name).toBe('Stage')
      expect(unwrap(repo.getStage(testUuid(9103) as never))).toBeNull()
      expect(repo.getStage('bad' as never).ok).toBe(false)
      expect(unwrap(repo.listStages(workflowId))).toHaveLength(1)
      expect(repo.listStages('bad' as never).ok).toBe(false)

      // Candidate group validation and preferred-node updates.
      const groupInput = {
        id: testId.group(92),
        workflowId,
        parentNodeId: null,
        stageId: stage.id,
        taskTitle: 'Group',
        createdAt: clock.now(),
      }
      for (const candidate of [
        { ...groupInput, id: 'bad' },
        { ...groupInput, workflowId: 'bad' },
        { ...groupInput, parentNodeId: 'bad' },
        { ...groupInput, stageId: 'bad' },
        { ...groupInput, taskTitle: '' },
        { ...groupInput, createdAt: 'bad' },
      ]) {
        expect(repo.createCandidateGroup(candidate as never).ok).toBe(false)
      }
      unwrap(repo.createCandidateGroup(groupInput))
      expect(unwrap(repo.getCandidateGroup(groupInput.id))?.taskTitle).toBe('Group')
      expect(unwrap(repo.getCandidateGroup(testUuid(9104) as never))).toBeNull()
      expect(repo.getCandidateGroup('bad' as never).ok).toBe(false)
      expect(unwrap(repo.listCandidateGroups(workflowId))).toHaveLength(1)
      expect(repo.listCandidateGroups('bad' as never).ok).toBe(false)
      expectErrorCode(
        repo.setPreferredNode(groupInput.id, null, 5 as never, clock.now()),
        'CONFLICT_REVISION'
      )
      expectErrorCode(
        repo.setPreferredNode(testUuid(9105) as never, null, 0 as never, clock.now()),
        'INVALID_REQUEST'
      )
      expect(repo.setPreferredNode(groupInput.id, null, 0 as never, 'bad' as never).ok).toBe(false)
      expect(
        unwrap(repo.setPreferredNode(groupInput.id, null, 0 as never, clock.now())).revision
      ).toBe(1)

      // Node validation and unique-session mapping.
      const nodeInput = {
        id: testId.node(93),
        workflowId,
        groupId: groupInput.id,
        stageId: stage.id,
        parentNodeId: null,
        sourceNodeId: null,
        nativeSessionId: 'session-node-1' as NativeSessionId,
        nativeForkRef: null,
        title: 'Node',
        goal: 'Goal',
        constraints: [] as string[],
        copyMode: 'root' as const,
        phase: 'provisioning' as const,
        health: 'ok' as const,
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: clock.now(),
      }
      for (const candidate of [
        { ...nodeInput, id: 'bad' },
        { ...nodeInput, workflowId: 'bad' },
        { ...nodeInput, groupId: 'bad' },
        { ...nodeInput, stageId: 'bad' },
        { ...nodeInput, parentNodeId: 'bad' },
        { ...nodeInput, sourceNodeId: 'bad' },
        { ...nodeInput, nativeSessionId: 'bad id!' },
        { ...nodeInput, title: '' },
        { ...nodeInput, goal: 'x'.repeat(20001) },
        { ...nodeInput, copyMode: 'other' },
        { ...nodeInput, phase: 'bogus' },
        { ...nodeInput, health: 'bogus' },
        { ...nodeInput, archivedAt: 'bad' },
        { ...nodeInput, resumePhase: 'bogus' },
        { ...nodeInput, failedFrom: 'bogus' },
        { ...nodeInput, implementationModeOverride: 'auto' },
        { ...nodeInput, acceptanceModeOverride: 'auto' },
      ]) {
        expect(repo.createNode(candidate as never).ok).toBe(false)
      }
      const node = unwrap(repo.createNode(nodeInput))
      expect(unwrap(repo.getNode(node.id))?.nativeSessionId).toBe('session-node-1')
      expect(unwrap(repo.getNode(testUuid(9106) as never))).toBeNull()
      expect(repo.getNode('bad' as never).ok).toBe(false)
      expect(unwrap(repo.listNodes(workflowId))).toHaveLength(1)
      expect(repo.listNodes('bad' as never).ok).toBe(false)
      // Another node cannot reuse the same native Session id.
      const secondGroup = testId.group(94)
      unwrap(repo.createCandidateGroup({ ...groupInput, id: secondGroup, taskTitle: 'Group 2' }))
      expectErrorCode(
        repo.createNode({ ...nodeInput, id: testId.node(95), groupId: secondGroup }),
        'NATIVE_SESSION_ALREADY_BOUND'
      )
      expectErrorCode(
        repo.updateNode(node.id, 9 as never, { title: 'Stale' }, clock.now()),
        'CONFLICT_REVISION'
      )
      expectErrorCode(
        repo.updateNode(testUuid(9107) as never, 0 as never, { title: 'Missing' }, clock.now()),
        'INVALID_REQUEST'
      )
      expect(
        repo.updateNode(node.id, 0 as never, { phase: 'bogus' as never }, clock.now()).ok
      ).toBe(false)
      expect(
        unwrap(repo.updateNode(node.id, 0 as never, { title: 'Node renamed' }, clock.now()))
          .revision
      ).toBe(1)
      // bindNodeNativeSession idempotent and conflict branches.
      expect(
        unwrap(
          repo.bindNodeNativeSession(
            node.id,
            'session-node-1' as NativeSessionId,
            1 as never,
            clock.now()
          )
        ).nativeSessionId
      ).toBe('session-node-1')
      expectErrorCode(
        repo.bindNodeNativeSession(
          node.id,
          'session-other' as NativeSessionId,
          1 as never,
          clock.now()
        ),
        'RELATION_IMMUTABLE'
      )

      // Snapshot and audit validation.
      const snapshotInput = {
        id: testId.snapshot(96),
        nodeId: node.id,
        type: 'checkpoint' as const,
        nodeRevision: 1 as never,
        payload: { ok: true },
        hash: 'a'.repeat(64),
        createdAt: clock.now(),
      }
      expect(repo.appendSnapshot({ ...snapshotInput, id: 'bad' as never }).ok).toBe(false)
      expect(repo.appendSnapshot({ ...snapshotInput, nodeId: 'bad' as never }).ok).toBe(false)
      expect(repo.appendSnapshot({ ...snapshotInput, type: 'bogus' as never }).ok).toBe(false)
      expect(repo.appendSnapshot({ ...snapshotInput, nodeRevision: -1 as never }).ok).toBe(false)
      expect(repo.appendSnapshot({ ...snapshotInput, hash: 'zz' }).ok).toBe(false)
      expect(repo.appendSnapshot({ ...snapshotInput, createdAt: 'bad' as never }).ok).toBe(false)
      expect(unwrap(repo.appendSnapshot(snapshotInput)).hash).toBe('a'.repeat(64))
      expect(unwrap(repo.getSnapshot(snapshotInput.id))?.type).toBe('checkpoint')
      expect(unwrap(repo.getSnapshot(testUuid(9108) as never))).toBeNull()
      expect(repo.getSnapshot('bad' as never).ok).toBe(false)
      expect(unwrap(repo.listSnapshotsByNode(node.id))).toHaveLength(1)
      expect(repo.listSnapshotsByNode('bad' as never).ok).toBe(false)
      const auditInput = {
        id: testUuid(97) as never,
        workflowId,
        nodeId: node.id,
        operationId: null,
        actor: 'system:test',
        action: 'test_action',
        beforeRef: null,
        afterRef: null,
        details: {},
        timestamp: clock.now(),
      }
      expect(repo.appendAuditEvent({ ...auditInput, id: 'bad' as never }).ok).toBe(false)
      expect(repo.appendAuditEvent({ ...auditInput, workflowId: 'bad' as never }).ok).toBe(false)
      expect(repo.appendAuditEvent({ ...auditInput, nodeId: 'bad' as never }).ok).toBe(false)
      expect(repo.appendAuditEvent({ ...auditInput, actor: '' }).ok).toBe(false)
      expect(repo.appendAuditEvent({ ...auditInput, action: '' }).ok).toBe(false)
      expect(repo.appendAuditEvent({ ...auditInput, timestamp: 'bad' as never }).ok).toBe(false)
      expect(unwrap(repo.appendAuditEvent(auditInput)).action).toBe('test_action')
      expect(unwrap(repo.listAuditEvents(workflowId)).map((event) => event.action)).toEqual([
        'test_action',
      ])
      expect(repo.listAuditEvents('bad' as never).ok).toBe(false)
    } finally {
      persistence.connection.close()
    }
  }, 20_000)
})
