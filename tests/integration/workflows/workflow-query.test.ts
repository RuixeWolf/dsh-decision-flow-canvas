import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabasePathService } from '../../../src/infrastructure/db/paths.js'
import {
  openWorkflowPersistence,
  type WorkflowPersistence,
} from '../../../src/infrastructure/db/persistence.js'
import { appError, type AppError } from '../../../src/shared/errors/index.js'
import type {
  CandidateGroupId,
  IsoTimestamp,
  NativeSessionId,
  NodeId,
  StageId,
  WorkflowId,
} from '../../../src/shared/ids.js'
import { err } from '../../../src/shared/result.js'
import { testUuid, unwrap } from '../../helpers/fixtures.js'
import {
  cleanupWorkflowEnv,
  createWorkflowEnv,
  createWorkflowInEnv,
  MAIN_WORKSPACE_ID,
  type WorkflowTestEnv,
} from '../../helpers/workflow-env.js'

let env: WorkflowTestEnv
let workflowId: WorkflowId
let workRoot: string

const R = testUuid(301) as NodeId
const A = testUuid(302) as NodeId
const B = testUuid(303) as NodeId
const C = testUuid(304) as NodeId
const D = testUuid(305) as NodeId
const E = testUuid(306) as NodeId
const S1 = testUuid(201)
const S2 = testUuid(202)
const G_ROOT = testUuid(401)
const G_DISPATCH = testUuid(402)
const G_E = testUuid(405)
const LATER = '2027-01-01T00:00:00.000Z'

function expectErrorCode(
  result: { readonly ok: boolean; readonly error?: AppError },
  code: string
): AppError {
  expect(result.ok).toBe(false)
  if (result.ok || result.error === undefined) throw new Error('expected failure')
  expect(result.error.code).toBe(code)
  return result.error
}

async function withWorkflowDb<T>(
  work: (persistence: WorkflowPersistence) => Promise<T> | T
): Promise<T> {
  const pathsService = new DatabasePathService({ dshHome: env.dshHome, env: {} })
  const opened = await openWorkflowPersistence({
    clock: env.clock,
    pathsService,
    rootPath: workRoot,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  })
  const persistence = unwrap(opened)
  try {
    return await work(persistence)
  } finally {
    persistence.connection.close()
  }
}

async function bindGlobal(
  nodeId: NodeId,
  sessionId: string,
  operationId = testUuid(500)
): Promise<void> {
  const now = env.clock.now()
  const reserved = unwrap(
    env.global.sessionBindings.reserve({
      nativeSessionId: sessionId as NativeSessionId,
      workflowId,
      nodeId,
      operationId: operationId as never,
      createdAt: now,
    })
  )
  unwrap(
    env.global.sessionBindings.commit({
      nativeSessionId: sessionId as NativeSessionId,
      operationId: operationId as never,
      expectedRevision: reserved.revision,
      updatedAt: now,
    })
  )
}

function nodeInput(
  id: NodeId,
  input: {
    groupId: string
    parentNodeId: NodeId | null
    sourceNodeId: NodeId | null
    stageId: string | null
    title: string
    copyMode: 'root' | 'dispatch' | 'compact'
    nativeSessionId: string | null
    updatedAt?: string
  },
  forWorkflow: WorkflowId = workflowId
) {
  return {
    id,
    workflowId: forWorkflow,
    groupId: input.groupId as CandidateGroupId,
    stageId: input.stageId as StageId | null,
    parentNodeId: input.parentNodeId,
    sourceNodeId: input.sourceNodeId,
    nativeSessionId: input.nativeSessionId as NativeSessionId | null,
    nativeForkRef: null,
    title: input.title,
    goal: `Goal of ${input.title}`,
    constraints: [`constraint-${input.title}`],
    copyMode: input.copyMode,
    phase: 'draft' as const,
    health: 'ok' as const,
    archivedAt: null,
    resumePhase: null,
    failedFrom: null,
    implementationModeOverride: null,
    acceptanceModeOverride: null,
    createdAt: (input.updatedAt ?? env.clock.now()) as IsoTimestamp,
  }
}

async function seedBranchFixture(): Promise<void> {
  await withWorkflowDb((persistence) => {
    unwrap(
      persistence.workflow.createStage({
        id: S1 as never,
        workflowId,
        name: 'Discovery',
        orderIndex: 0,
        goal: null,
        suggestedTask: null,
        constraints: [],
      })
    )
    unwrap(
      persistence.workflow.createStage({
        id: S2 as never,
        workflowId,
        name: 'Decision',
        orderIndex: 1,
        goal: null,
        suggestedTask: null,
        constraints: [],
      })
    )
    unwrap(
      persistence.workflow.createCandidateGroup({
        id: G_ROOT as never,
        workflowId,
        parentNodeId: null,
        stageId: S1 as never,
        taskTitle: 'Root group',
        createdAt: env.clock.now(),
      })
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(R, {
          groupId: G_ROOT,
          parentNodeId: null,
          sourceNodeId: null,
          stageId: S1,
          title: 'Root R',
          copyMode: 'root',
          nativeSessionId: 'sess-root',
        })
      )
    )
    unwrap(
      persistence.workflow.createCandidateGroup({
        id: G_DISPATCH as never,
        workflowId,
        parentNodeId: R,
        stageId: S1 as never,
        taskTitle: 'Dispatch group',
        createdAt: env.clock.now(),
      })
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(A, {
          groupId: G_DISPATCH,
          parentNodeId: R,
          sourceNodeId: null,
          stageId: S1,
          title: 'Dispatch A',
          copyMode: 'dispatch',
          nativeSessionId: 'sess-a',
        })
      )
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(D, {
          groupId: G_DISPATCH,
          parentNodeId: R,
          sourceNodeId: null,
          stageId: S1,
          title: 'Dispatch D',
          copyMode: 'dispatch',
          nativeSessionId: 'sess-d',
          updatedAt: LATER,
        })
      )
    )
    unwrap(
      persistence.workflow.setPreferredNode(G_DISPATCH as never, A, 0 as never, env.clock.now())
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(B, {
          groupId: G_DISPATCH,
          parentNodeId: R,
          sourceNodeId: A,
          stageId: S1,
          title: 'Copy B',
          copyMode: 'compact',
          nativeSessionId: 'sess-b',
        })
      )
    )
    unwrap(
      persistence.workflow.createCandidateGroup({
        id: G_E as never,
        workflowId,
        parentNodeId: B,
        stageId: S2 as never,
        taskTitle: 'E group',
        createdAt: env.clock.now(),
      })
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(C, {
          groupId: G_DISPATCH,
          parentNodeId: R,
          sourceNodeId: B,
          stageId: S1,
          title: 'Copy C',
          copyMode: 'compact',
          nativeSessionId: 'sess-ghost',
        })
      )
    )
    unwrap(
      persistence.workflow.createNode(
        nodeInput(E, {
          groupId: G_E,
          parentNodeId: B,
          sourceNodeId: null,
          stageId: S2,
          title: 'Dispatch E',
          copyMode: 'dispatch',
          nativeSessionId: 'sess-e',
        })
      )
    )
  })
}

beforeEach(async () => {
  env = await createWorkflowEnv()
  const created = await createWorkflowInEnv(env, {
    idempotencyKey: 'query-fixture',
    title: 'AT-02 fixture workflow',
    stages: [],
  })
  workflowId = created.workflowId as WorkflowId
  workRoot = created.workRoot
  await seedBranchFixture()
  await bindGlobal(R, 'sess-root')
  await bindGlobal(A, 'sess-a')
  await bindGlobal(B, 'sess-b')
  await bindGlobal(D, 'sess-d')
  await bindGlobal(E, 'sess-e')
})

afterEach(() => {
  cleanupWorkflowEnv(env)
})

describe('workflow board projection (AT-02 fixture)', () => {
  it('derives solid dispatch and dashed copy edges only from lineage, with no sibling or parent solid edges for copies', async () => {
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.workflow).toMatchObject({
      workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
      title: 'AT-02 fixture workflow',
      workRoot,
      lifecycle: 'active',
    })
    expect(board.stages.map((stage) => stage.name)).toEqual(['Discovery', 'Decision'])
    expect(board.rootNodeId).toBe(R)
    expect(board.nodes).toHaveLength(6)
    const edgeKeys = board.edges.map((edge) => `${edge.from}->${edge.to}:${edge.kind}`)
    expect(edgeKeys).toContain(`${R}->${A}:solid`)
    expect(edgeKeys).toContain(`${R}->${D}:solid`)
    expect(edgeKeys).toContain(`${B}->${E}:solid`)
    expect(edgeKeys).toContain(`${A}->${B}:dashed`)
    expect(edgeKeys).toContain(`${B}->${C}:dashed`)
    // Copies never draw an extra solid edge from their parent; unrelated siblings never connect.
    expect(edgeKeys).not.toContain(`${R}->${B}:solid`)
    expect(edgeKeys).not.toContain(`${R}->${C}:solid`)
    expect(edgeKeys).not.toContain(`${A}->${D}:solid`)
    expect(edgeKeys).not.toContain(`${A}->${D}:dashed`)
    expect(edgeKeys).toHaveLength(5)
    // Every edge references existing endpoints; no edge is persisted as input data.
    for (const edge of board.edges) {
      expect(board.nodes.some((node) => node.nodeId === edge.from)).toBe(true)
      expect(board.nodes.some((node) => node.nodeId === edge.to)).toBe(true)
    }

    const preferred = board.nodes.filter((node) => node.preferred).map((node) => node.nodeId)
    expect(preferred).toEqual([A])
    expect(board.nodes.find((node) => node.nodeId === B)).toMatchObject({
      parentNodeId: R,
      sourceNodeId: A,
      copyMode: 'compact',
    })
    expect(board.nodes.find((node) => node.nodeId === C)).toMatchObject({
      parentNodeId: R,
      sourceNodeId: B,
    })
    // Binding states are derived read-only: bound, verified-committed, unbound, unknown.
    expect(board.nodes.find((node) => node.nodeId === R)?.nativeBinding).toBe('bound')
    expect(board.nodes.find((node) => node.nodeId === C)?.nativeBinding).toBe('unverified')
  })

  it('refreshes the modified-time cache from authoritative rows when opening the workflow', async () => {
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.workflow.modifiedAt).toBe(LATER)
    const index = unwrap(env.global.workflowIndex.get(workflowId))
    expect(index?.modifiedAtCache).toBe(LATER)
    expect(index?.labelCache).toBe('AT-02 fixture workflow')
    expect(index?.lifecycleCache).toBe('active')
    expect(index?.lastOpenedAt).toBe(env.clock.now())
  })

  it('rejects unknown nodes and cross-workspace access without side effects', async () => {
    expectErrorCode(
      await env.queries.getNodeDetail({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: testUuid(9999),
      }),
      'NODE_NOT_FOUND'
    )
    expectErrorCode(
      await env.queries.openWorkflow({ workflowId, workspaceId: 'other-workspace' }),
      'WORKFLOW_NOT_FOUND'
    )
    expectErrorCode(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: 'other-workspace',
        nodeIds: [R],
      }),
      'WORKFLOW_NOT_FOUND'
    )
    expectErrorCode(
      await env.queries.getNodeDetail({ workflowId, workspaceId: 'other-workspace', nodeId: R }),
      'WORKFLOW_NOT_FOUND'
    )
  })
})

describe('native Session status mapping, missing persistence and node detail', () => {
  function installSessions(): void {
    env.host.addSession({ sessionId: 'sess-root', agentAvailable: false, running: false })
    env.host.addSession({ sessionId: 'sess-a', agentAvailable: true, running: false })
    env.host.addSession({ sessionId: 'sess-b', agentAvailable: true, running: true })
    env.host.addSession({ sessionId: 'sess-d', agentAvailable: true, running: false })
    env.host.addSession({ sessionId: 'sess-e', agentAvailable: true, running: false })
    env.host.stateOverrides.set('sess-a', {
      active: true,
      running: false,
      pendingInput: [],
      queueSize: null,
    })
    env.host.stateOverrides.set('sess-b', {
      active: true,
      running: true,
      pendingInput: [],
      queueSize: null,
    })
    env.host.stateOverrides.set('sess-d', {
      active: true,
      running: false,
      pendingInput: ['question'],
      queueSize: null,
    })
    env.host.stateOverrides.set('sess-e', {
      active: false,
      running: false,
      pendingInput: [],
      queueSize: null,
    })
    env.host.postureOverrides.set('sess-a', 'read_only')
    env.host.postureOverrides.set('sess-b', 'not_read_only')
    env.host.postureOverrides.set('sess-d', 'read_only')
  }

  it('maps cold, idle, running, waiting_input, unknown and missing distinctly; persists native_missing only on authoritative absence', async () => {
    installSessions()
    const result = unwrap(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [R, A, B, D, E, C, R],
      })
    )
    const byId = new Map(result.statuses.map((status) => [status.nodeId, status]))
    expect(result.statuses).toHaveLength(6)
    expect(byId.get(R)).toMatchObject({
      nativeSessionId: 'sess-root',
      binding: 'bound',
      status: 'cold',
      available: true,
      readOnly: 'unverified',
      drift: false,
    })
    expect(byId.get(A)).toMatchObject({
      nativeSessionId: 'sess-a',
      status: 'idle',
      available: true,
      readOnly: 'read_only',
      drift: false,
    })
    expect(byId.get(B)).toMatchObject({
      status: 'running',
      available: true,
      readOnly: 'not_read_only',
      drift: true,
    })
    expect(byId.get(D)).toMatchObject({
      status: 'waiting_input',
      available: true,
      readOnly: 'read_only',
      drift: false,
    })
    expect(byId.get(E)).toMatchObject({
      status: 'unknown',
      available: false,
      readOnly: 'unverified',
      drift: false,
    })
    expect(byId.get(C)).toMatchObject({
      nativeSessionId: 'sess-ghost',
      binding: 'unverified',
      status: 'missing',
      available: false,
      readOnly: 'unverified',
      drift: false,
    })
    // Cold storage never reads posture or reports drift; live states read posture.
    expect(env.host.calls.readSessionPosture).toBe(3)
    // A failed posture query is reported as unconfirmed (never drift and never write-protected).
    const originalPosture = env.host.readSessionPosture.bind(env.host)
    env.host.readSessionPosture = async () =>
      err(appError('PERMISSION_DENIED', { operation: 'readSessionState' }))
    const postureFailed = unwrap(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [A],
      })
    )
    expect(postureFailed.statuses[0]).toMatchObject({
      status: 'idle',
      available: true,
      readOnly: 'unverified',
      drift: false,
    })
    env.host.readSessionPosture = originalPosture

    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    const nodeC = board.nodes.find((node) => node.nodeId === C)
    expect(nodeC).toMatchObject({
      health: 'native_missing',
      nativeSessionId: 'sess-ghost',
      nativeBinding: 'unverified',
    })
    const boardAfter = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(boardAfter.nodes.find((node) => node.nodeId === C)?.nativeSessionId).toBe('sess-ghost')
    await withWorkflowDb((persistence) => {
      const audits = unwrap(persistence.workflow.listAuditEvents(workflowId))
      expect(
        audits.filter((audit) => audit.action === 'native_session_marked_missing')
      ).toHaveLength(1)
    })
  })

  it('reports unknown (not missing or idle) when the host list or state query fails, without persisting native_missing', async () => {
    installSessions()
    env.host.listSessionsError = appError('PERMISSION_DENIED', { operation: 'listSessions' })
    const listFailed = unwrap(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [R, A, C],
      })
    )
    for (const status of listFailed.statuses) {
      expect(status).toMatchObject({
        status: 'unknown',
        available: false,
        readOnly: 'unverified',
        drift: false,
      })
    }
    env.host.listSessionsError = null
    await withWorkflowDb((persistence) => {
      const audits = unwrap(persistence.workflow.listAuditEvents(workflowId))
      expect(
        audits.filter((audit) => audit.action === 'native_session_marked_missing')
      ).toHaveLength(0)
      expect(unwrap(persistence.workflow.getNode(C))?.health).toBe('ok')
    })
    env.host.readStateError = appError('NATIVE_OUTCOME_UNKNOWN', {
      operation: 'readSessionState',
      sessionRef: 'sess-a',
    })
    const stateFailed = unwrap(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [A],
      })
    )
    expect(stateFailed.statuses[0]).toMatchObject({
      nativeSessionId: 'sess-a',
      status: 'unknown',
      available: false,
      readOnly: 'unverified',
      drift: false,
    })
    // Unknown query failure is not written as idle or missing.
    await withWorkflowDb((persistence) => {
      expect(unwrap(persistence.workflow.getNode(A))?.health).toBe('ok')
    })
  })

  it('node detail returns real fields, optional stage and independent Session state with timestamps', async () => {
    installSessions()
    const detail = unwrap(
      await env.queries.getNodeDetail({ workflowId, workspaceId: MAIN_WORKSPACE_ID, nodeId: A })
    )
    expect(detail.node).toMatchObject({
      nodeId: A,
      title: 'Dispatch A',
      goal: 'Goal of Dispatch A',
      constraints: ['constraint-Dispatch A'],
      stageId: S1,
      phase: 'draft',
      health: 'ok',
      preferred: true,
      nativeBinding: 'bound',
    })
    expect(detail.stageName).toBe('Discovery')
    expect(detail.guardNotice).toBe('p2_not_p4_guard')
    expect(detail.session).toMatchObject({
      nativeSessionId: 'sess-a',
      binding: 'bound',
      status: 'idle',
      available: true,
      readOnly: 'read_only',
      drift: false,
    })
    expect(typeof detail.createdAt).toBe('string')
    expect(typeof detail.updatedAt).toBe('string')
    const cold = unwrap(
      await env.queries.getNodeDetail({ workflowId, workspaceId: MAIN_WORKSPACE_ID, nodeId: R })
    )
    expect(cold.stageName).toBe('Discovery')
    expect(cold.session.status).toBe('cold')
    const unbound = unwrap(
      await env.queries.getNodeDetail({ workflowId, workspaceId: MAIN_WORKSPACE_ID, nodeId: C })
    )
    expect(unbound.session).toMatchObject({
      nativeSessionId: 'sess-ghost',
      binding: 'unverified',
      status: 'missing',
      available: false,
    })
  })

  it('returns unbound status for nodes without any native Session', async () => {
    const fresh = await createWorkflowInEnv(env, { idempotencyKey: 'fresh-query', stages: [] })
    const rootState = unwrap(
      await env.roots.createRoot({
        workflowId: fresh.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        idempotencyKey: 'fresh-root',
        title: 'Fresh root',
        goal: 'Fresh goal',
        constraints: [],
        stageId: null,
      })
    )
    const board = unwrap(
      await env.queries.openWorkflow({
        workflowId: fresh.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    const rootId = rootState.root?.nodeId ?? ''
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]).toMatchObject({
      nodeId: rootId,
      stageId: null,
      nativeBinding: 'bound',
      nativeSessionId: 'session-real-1',
    })
    // Unbind-like fixture: a node created with no native Session reports the unbound state.
    const second = await createWorkflowInEnv(env, { idempotencyKey: 'unbound-query', stages: [] })
    await withWorkflowDbFor(second.workRoot, (persistence) => {
      unwrap(
        persistence.workflow.createCandidateGroup({
          id: testUuid(910) as never,
          workflowId: second.workflowId as WorkflowId,
          parentNodeId: null,
          stageId: null,
          taskTitle: 'Lonely',
          createdAt: env.clock.now(),
        })
      )
      unwrap(
        persistence.workflow.createNode(
          nodeInput(
            testUuid(911) as NodeId,
            {
              groupId: testUuid(910),
              parentNodeId: null,
              sourceNodeId: null,
              stageId: null,
              title: 'No session yet',
              copyMode: 'root',
              nativeSessionId: null,
            },
            second.workflowId as WorkflowId
          ) as never
        )
      )
    })
    const status = unwrap(
      await env.queries.getSessionStatuses({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [testUuid(911)],
      })
    )
    expect(status.statuses).toEqual([
      {
        nodeId: testUuid(911),
        nativeSessionId: null,
        binding: 'unbound',
        status: 'unbound',
        available: false,
        readOnly: 'unverified',
        drift: false,
      },
    ])
  })

  it('reports missing or workspace-mismatched authoritative workflow rows and cache refresh failures explicitly', async () => {
    const missingRow = await createWorkflowInEnv(env, { idempotencyKey: 'missing-row', stages: [] })
    await withWorkflowDbFor(missingRow.workRoot, (persistence) => {
      persistence.connection.run('DELETE FROM workflows WHERE id = ?', missingRow.workflowId)
    })
    expectErrorCode(
      await env.queries.openWorkflow({
        workflowId: missingRow.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      }),
      'DATABASE_CORRUPT'
    )
    const mismatchedRow = await createWorkflowInEnv(env, {
      idempotencyKey: 'mismatched-row',
      stages: [],
    })
    await withWorkflowDbFor(mismatchedRow.workRoot, (persistence) => {
      persistence.connection.run(
        "UPDATE workflows SET workspace_id = 'other-workspace' WHERE id = ?",
        mismatchedRow.workflowId
      )
    })
    expectErrorCode(
      await env.queries.openWorkflow({
        workflowId: mismatchedRow.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      }),
      'DATABASE_CORRUPT'
    )
    const originalUpdateCache = env.global.workflowIndex.updateCache.bind(env.global.workflowIndex)
    env.global.workflowIndex.updateCache = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    try {
      expectErrorCode(
        await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
    } finally {
      env.global.workflowIndex.updateCache = originalUpdateCache
    }
    expect(
      unwrap(await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
        .workflow.title
    ).toBe('AT-02 fixture workflow')
  })
})

async function withWorkflowDbFor<T>(
  rootPath: string,
  work: (persistence: WorkflowPersistence) => T
): Promise<T> {
  const pathsService = new DatabasePathService({ dshHome: env.dshHome, env: {} })
  const opened = await openWorkflowPersistence({
    clock: env.clock,
    pathsService,
    rootPath,
    mode: 'existing_only',
    busyTimeoutMs: 100,
  })
  const persistence = unwrap(opened)
  try {
    return work(persistence)
  } finally {
    persistence.connection.close()
  }
}
