import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabasePathService } from '../../../src/infrastructure/db/paths.js'
import {
  openWorkflowPersistence,
  type WorkflowPersistence,
} from '../../../src/infrastructure/db/persistence.js'
import { appError, type AppError } from '../../../src/shared/errors/index.js'
import type { NativeSessionId } from '../../../src/shared/ids.js'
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
let workflowId: string
let workRoot: string
let stageIds: readonly string[]

beforeEach(async () => {
  env = await createWorkflowEnv()
  const created = await createWorkflowInEnv(env, {
    idempotencyKey: `create-${Math.random()}`,
    stages: ['Discovery', 'Decision'],
  })
  workflowId = created.workflowId
  workRoot = created.workRoot
  const board = unwrap(
    await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
  )
  stageIds = board.stages.map((stage) => stage.stageId)
})

afterEach(() => {
  cleanupWorkflowEnv(env)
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

function rootInput(overrides: Record<string, unknown> = {}) {
  return {
    workflowId,
    workspaceId: MAIN_WORKSPACE_ID,
    idempotencyKey: 'root-key-1',
    title: 'Root node',
    goal: 'Design the system',
    constraints: ['Keep it simple', 'Stay offline'],
    stageId: stageIds[0] ?? null,
    ...overrides,
  }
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

describe('root provisioning: single root transaction and verified success path', () => {
  it('creates exactly one root, publishes the directory layout, prepares/reads-only and uniquely binds the real host Session', async () => {
    env.clock.advance(5000)
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(true)
    expect(state.root).not.toBeNull()
    const root = state.root
    if (root === null) throw new Error('missing root')
    expect(root).toMatchObject({
      title: 'Root node',
      goal: 'Design the system',
      constraints: ['Keep it simple', 'Stay offline'],
      stageId: stageIds[0],
      phase: 'draft',
      health: 'ok',
      nativeSessionId: 'session-real-1',
    })
    expect(state.operation).toMatchObject({
      state: 'succeeded',
      stage: 'finalize',
      lastErrorCode: null,
      nativeRefKnown: true,
    })
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'none',
      resumeKnownSession: false,
      adoptable: false,
    })

    // Native Session creation uses no suggested id/preset, is called once, and no prompt path exists.
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.createRequests).toEqual([
      { workspaceId: MAIN_WORKSPACE_ID, suggestedSessionId: null, agentPreset: null },
    ])
    expect(env.host.calls.prepareExistingSession).toBe(1)
    expect(env.host.prepareRequests).toEqual([
      {
        sessionId: 'session-real-1',
        authorizedRoot: workRoot,
        enclosureSegments: ['nodes', root.nodeId, 'agent'],
      },
    ])
    expect(env.host.calls.applyReadOnly).toBe(0)

    // Verified enclosure layout below nodes/<node-id>; staging was published and its sidecar finalized.
    const nodeDir = join(workRoot, 'nodes', root.nodeId)
    expect(readdirSync(nodeDir).sort()).toEqual(['agent', 'handoff', 'inputs'])
    expect(readdirSync(join(nodeDir, 'agent')).sort()).toEqual(['artifacts', 'work'])
    expect(readdirSync(join(nodeDir, 'agent', 'artifacts'))).toEqual([])
    expect(readdirSync(join(nodeDir, 'agent', 'work'))).toEqual([])
    expect(readdirSync(join(nodeDir, 'inputs'))).toEqual([])
    expect(readdirSync(join(nodeDir, 'handoff'))).toEqual([])
    expect(readdirSync(join(workRoot, 'nodes'))).toEqual([root.nodeId])
    expect(existsSync(join(workRoot, '.decision-flow'))).toBe(false)
    const stagingRoot = join(workRoot, '.staging')
    expect(readdirSync(stagingRoot).filter((name) => name !== '.meta')).toEqual([])
    expect(readdirSync(join(stagingRoot, '.meta'))).toEqual([])

    // Atomic intent: one root candidate group, one node, one workflow-level provision_root operation, no node-slot operation.
    await withWorkflowDb((persistence) => {
      const nodes = unwrap(persistence.workflow.listNodes(workflowId as never))
      expect(nodes).toHaveLength(1)
      const groups = unwrap(persistence.workflow.listCandidateGroups(workflowId as never))
      expect(groups).toHaveLength(1)
      expect(groups[0]).toMatchObject({
        parentNodeId: null,
        stageId: stageIds[0],
        taskTitle: 'Root node',
        preferredNodeId: null,
      })
      const operations = unwrap(persistence.operations.list())
      expect(operations).toHaveLength(2)
      const provision = operations.find((operation) => operation.kind === 'provision_root')
      const bindingOp = operations.find((operation) => operation.kind === 'bind_native_session')
      expect(provision).toMatchObject({
        kind: 'provision_root',
        nodeId: null,
        state: 'succeeded',
        nativeRef: 'session-real-1',
      })
      // The workflow-level operation stays off the single-node active-operation slot;
      // P1's coordinator owns the separate node-level bind_native_session operation.
      expect(bindingOp).toMatchObject({
        kind: 'bind_native_session',
        nodeId: root.nodeId,
        state: 'succeeded',
      })
      expect(provision?.ownedResources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'native_session', sessionRef: 'session-real-1' }),
          expect.objectContaining({ kind: 'staging_path', pathKind: 'directory' }),
        ])
      )
      const audits = unwrap(persistence.workflow.listAuditEvents(workflowId as never))
      expect(audits.map((audit) => audit.action)).toEqual(
        expect.arrayContaining(['root_provisioned', 'native_session_bound'])
      )
    })

    // Global unique binding is committed; the board projection reflects the ready root.
    const binding = unwrap(env.global.sessionBindings.get('session-real-1' as NativeSessionId))
    expect(binding).toMatchObject({
      nativeSessionId: 'session-real-1',
      workflowId,
      nodeId: root.nodeId,
      state: 'committed',
    })
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.rootNodeId).toBe(root.nodeId)
    expect(board.nodes).toMatchObject([
      {
        nodeId: root.nodeId,
        phase: 'draft',
        health: 'ok',
        nativeSessionId: 'session-real-1',
        nativeBinding: 'bound',
        preferred: false,
        parentNodeId: null,
        sourceNodeId: null,
      },
    ])
    expect(board.edges).toEqual([])
    expect(
      unwrap(await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
    ).toEqual([])
    const index = unwrap(env.global.workflowIndex.get(workflowId as never))
    expect(index?.modifiedAtCache).toBe(env.clock.now())

    // Node detail returns real fields and the explicit P2 notice.
    const detail = unwrap(
      await env.queries.getNodeDetail({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: root.nodeId,
      })
    )
    expect(detail).toMatchObject({
      node: { nodeId: root.nodeId, title: 'Root node', goal: 'Design the system' },
      stageName: 'Discovery',
      guardNotice: 'p2_not_p4_guard',
      session: {
        nativeSessionId: 'session-real-1',
        binding: 'bound',
        status: 'idle',
        available: true,
      },
    })
  })

  it('repeating the same create-root key and payload is idempotent and never creates a second root or Session', async () => {
    const first = unwrap(await env.roots.createRoot(rootInput()))
    const second = unwrap(await env.roots.createRoot(rootInput()))
    expect(second.ready).toBe(true)
    expect(second.root?.nodeId).toBe(first.root?.nodeId)
    expect(second.operation?.operationId).toBe(first.operation?.operationId)
    expect(env.host.calls.createSession).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.rootNodeId).toBe(first.root?.nodeId)
    const conflict = expectErrorCode(
      await env.roots.createRoot(rootInput({ title: 'Different root title' })),
      'OPERATION_IDEMPOTENCY_CONFLICT'
    )
    expect(conflict.params).toEqual({ existingOperationId: first.operation?.operationId })
    expect(env.host.calls.createSession).toBe(1)
  })

  it('concurrent root creation commits at most one root, and any additional root is rejected', async () => {
    const [a, b] = await Promise.all([
      env.roots.createRoot(rootInput({ idempotencyKey: 'concurrent-a' })),
      env.roots.createRoot(rootInput({ idempotencyKey: 'concurrent-b' })),
    ])
    const successes = [a, b].filter((result) => result.ok)
    const failures = [a, b].filter((result) => !result.ok)
    expect(successes).toHaveLength(1)
    expect(failures).toHaveLength(1)
    if (!failures[0]?.ok) expect(failures[0]?.error.code).toBe('ROOT_ALREADY_EXISTS')
    expect(env.host.calls.createSession).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.rootNodeId).toBe(board.nodes[0]?.nodeId)
    const extra = expectErrorCode(
      await env.roots.createRoot(rootInput({ idempotencyKey: 'additional-root' })),
      'ROOT_ALREADY_EXISTS'
    )
    expect(extra.params).toEqual({ workflowId })
    expect(env.host.calls.createSession).toBe(1)
  })

  it('rejects unknown workflows, wrong workspace ownership, completed workflows and invalid stage/root inputs before side effects', async () => {
    const otherWorkspace = join(env.tempDir, 'other-ws')
    env.host.addWorkspace({
      workspaceId: 'ws-other',
      title: 'Other',
      mainDirectory: otherWorkspace,
    })
    expectErrorCode(
      await env.roots.createRoot(rootInput({ workspaceId: 'ws-other' })),
      'WORKFLOW_NOT_FOUND'
    )
    const missing = expectErrorCode(
      await env.roots.createRoot(rootInput({ workflowId: testUuid(9001) })),
      'WORKFLOW_NOT_FOUND'
    )
    expect(missing.params).toEqual({ workflowId: testUuid(9001) })
    const badStage = expectErrorCode(
      await env.roots.createRoot(rootInput({ stageId: testUuid(9002) })),
      'INVALID_REQUEST'
    )
    expect(badStage.params).toMatchObject({ field: 'stageId' })
    expect(env.host.calls.createSession).toBe(0)
    expect(existsSync(join(workRoot, 'nodes'))).toBe(false)

    await withWorkflowDb((persistence) => {
      const workflow = unwrap(persistence.workflow.getWorkflow(workflowId as never))
      if (workflow === null) throw new Error('missing workflow')
      unwrap(
        persistence.workflow.updateWorkflow(
          workflow.id,
          workflow.revision,
          { lifecycle: 'completed' },
          env.clock.now()
        )
      )
    })
    const lifecycle = expectErrorCode(await env.roots.createRoot(rootInput()), 'INVALID_TRANSITION')
    expect(lifecycle.params).toEqual({ from: 'workflow:completed', to: 'create_node' })
    expect(env.host.calls.createSession).toBe(0)
    // Creating with no stage is accepted on fresh workflows.
    const fresh = await createWorkflowInEnv(env, {
      idempotencyKey: 'no-stage-workflow',
      stages: [],
    })
    const state = unwrap(
      await env.roots.createRoot(
        rootInput({
          workflowId: fresh.workflowId,
          stageId: null,
          idempotencyKey: 'stage-less-root',
        })
      )
    )
    expect(state.ready).toBe(true)
    expect(state.root?.stageId).toBeNull()
  })

  it('rejects root creation with BINDING_REGISTRY_INCOMPLETE before any node, file or host side effect', async () => {
    unwrap(
      env.global.sessionBindings.setRegistryState(
        { complete: false, missingRoots: 3 },
        env.clock.now()
      )
    )
    const error = expectErrorCode(
      await env.roots.createRoot(rootInput()),
      'BINDING_REGISTRY_INCOMPLETE'
    )
    expect(error.params).toEqual({ missingRoots: 3 })
    expect(env.host.calls.createSession).toBe(0)
    expect(env.host.calls.prepareExistingSession).toBe(0)
    expect(existsSync(join(workRoot, 'nodes'))).toBe(false)
    expect(existsSync(join(workRoot, '.staging'))).toBe(false)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toEqual([])
    expect(board.rootNodeId).toBeNull()
    await withWorkflowDb((persistence) => {
      expect(unwrap(persistence.workflow.listNodes(workflowId as never))).toEqual([])
      expect(unwrap(persistence.operations.list())).toEqual([])
      expect(unwrap(persistence.workflow.listCandidateGroups(workflowId as never))).toEqual([])
    })
  })
})

describe('root provisioning: unknown outcomes, candidate adoption and explicit retry', () => {
  it('keeps unknown creation recovery_required, never auto-retries, and permits retry only after explicit not-created confirmation', async () => {
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'provisioning',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation).toMatchObject({
      state: 'recovery_required',
      lastErrorCode: 'RECOVERY_REQUIRED',
      nativeRefKnown: false,
    })
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'confirm_not_created',
      resumeKnownSession: false,
      adoptable: true,
    })
    expect(env.host.calls.createSession).toBe(1)
    // Repeating the same create request returns the same durable state without another host call.
    const repeated = unwrap(await env.roots.createRoot(rootInput()))
    expect(repeated.operation?.state).toBe('recovery_required')
    expect(env.host.calls.createSession).toBe(1)

    const denied = expectErrorCode(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-without-confirm',
        confirmNotCreated: false,
      }),
      'RECOVERY_REQUIRED'
    )
    expect(denied.params).toMatchObject({
      operationId: state.operation?.operationId,
      reason: 'unknown_outcome',
    })
    expect(env.host.calls.createSession).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]).toMatchObject({
      phase: 'provisioning',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(board.rootNodeId).toBe(state.root?.nodeId)

    // Explicit confirmation after checking the native list permits exactly one new create on the same root node.
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-confirmed',
        confirmNotCreated: true,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(retried.root?.nativeSessionId).toBe('session-real-1')
    expect(env.host.calls.createSession).toBe(2)
    const after = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(after.nodes).toHaveLength(1)
    expect(after.rootNodeId).toBe(state.root?.nodeId)
    // Retrying again with the same key returns the existing durable state (no second Session).
    const again = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-confirmed',
        confirmNotCreated: true,
      })
    )
    expect(again.ready).toBe(true)
    expect(env.host.calls.createSession).toBe(2)
  })

  it('lists only unbound same-workspace Sessions created after the intent, and adopts only an explicitly chosen candidate', async () => {
    env.clock.advance(1000)
    const intentTime = Date.parse(env.clock.now())
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    const nodeId = state.root?.nodeId ?? ''
    const branchWorkspace = join(env.tempDir, 'other-workspace')
    env.host.addWorkspace({
      workspaceId: 'ws-other',
      title: 'Other',
      mainDirectory: branchWorkspace,
    })
    env.host.addSession({
      sessionId: 'candidate-cold',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: intentTime + 1000,
      agentAvailable: false,
      blank: false,
      running: false,
    })
    env.host.addSession({
      sessionId: 'candidate-live',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: join(env.workspaceDir, 'sub'),
      updatedAt: intentTime + 2000,
      agentAvailable: true,
      blank: true,
      running: true,
    })
    env.host.addSession({
      sessionId: 'candidate-other-workspace',
      workspaceId: 'ws-other',
      cwd: branchWorkspace,
      updatedAt: intentTime + 3000,
    })
    env.host.addSession({
      sessionId: 'candidate-before-intent',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: intentTime - 5000,
    })
    env.host.addSession({
      sessionId: 'candidate-bound',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: intentTime + 4000,
    })
    env.host.addSession({
      sessionId: 'candidate-no-cwd',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: null,
      updatedAt: intentTime + 1500,
    })
    const secondsUpdatedAt = Math.ceil((intentTime + 3000) / 1000)
    env.host.addSession({
      sessionId: 'candidate-seconds',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: secondsUpdatedAt,
      agentAvailable: false,
      blank: true,
    })
    unwrap(
      env.global.sessionBindings.reserve({
        nativeSessionId: 'candidate-bound' as NativeSessionId,
        workflowId: testUuid(800) as never,
        nodeId: testUuid(801) as never,
        operationId: testUuid(802) as never,
        createdAt: env.clock.now(),
      })
    )

    const candidates = unwrap(
      await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(candidates).toEqual([
      {
        sessionId: 'candidate-cold',
        running: false,
        blank: false,
        agentAvailable: false,
        updatedAt: intentTime + 1000,
      },
      {
        sessionId: 'candidate-live',
        running: true,
        blank: true,
        agentAvailable: true,
        updatedAt: intentTime + 2000,
      },
      {
        sessionId: 'candidate-seconds',
        running: false,
        blank: true,
        agentAvailable: false,
        updatedAt: secondsUpdatedAt * 1000,
      },
    ])
    expect(Object.keys(candidates[0] ?? {}).sort()).toEqual([
      'agentAvailable',
      'blank',
      'running',
      'sessionId',
      'updatedAt',
    ])

    const invalid = expectErrorCode(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId,
        candidateSessionId: 'candidate-other-workspace',
        idempotencyKey: 'adopt-invalid',
      }),
      'INVALID_REQUEST'
    )
    expect(invalid.params).toMatchObject({ field: 'candidateSessionId' })
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(0)

    // Registry incompleteness blocks adoption before any host preparation.
    unwrap(
      env.global.sessionBindings.setRegistryState(
        { complete: false, missingRoots: 1 },
        env.clock.now()
      )
    )
    expectErrorCode(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId,
        candidateSessionId: 'candidate-live',
        idempotencyKey: 'adopt-incomplete',
      }),
      'BINDING_REGISTRY_INCOMPLETE'
    )
    expect(env.host.calls.prepareExistingSession).toBe(0)
    unwrap(
      env.global.sessionBindings.setRegistryState(
        { complete: true, missingRoots: 0 },
        env.clock.now()
      )
    )

    const adopted = unwrap(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId,
        candidateSessionId: 'candidate-live',
        idempotencyKey: 'adopt-live',
      })
    )
    expect(adopted.ready).toBe(true)
    expect(adopted.root?.nodeId).toBe(nodeId)
    expect(adopted.root?.nativeSessionId).toBe('candidate-live')
    // Adoption never creates a Session; it prepares and binds the chosen actual ID.
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    expect(env.host.prepareRequests[0]?.sessionId).toBe('candidate-live')
    const binding = unwrap(env.global.sessionBindings.get('candidate-live' as NativeSessionId))
    expect(binding).toMatchObject({ workflowId, nodeId, state: 'committed' })
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]?.nativeSessionId).toBe('candidate-live')
    // Repeating the same adoption key is idempotent.
    const again = unwrap(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId,
        candidateSessionId: 'candidate-live',
        idempotencyKey: 'adopt-live',
      })
    )
    expect(again.ready).toBe(true)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    expect(env.host.calls.createSession).toBe(1)
  })

  it('adopts only the explicit candidate even when a single identical-shape candidate exists', async () => {
    env.clock.advance(1000)
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    env.host.addSession({
      sessionId: 'only-candidate',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: Date.parse(env.clock.now()) + 100,
    })
    const candidates = unwrap(
      await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(candidates.map((candidate) => candidate.sessionId)).toEqual(['only-candidate'])
    // Listing alone performs no adoption or preparation.
    const still = unwrap(
      await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(still.ready).toBe(false)
    expect(still.operation?.state).toBe('recovery_required')
    expect(still.root?.phase).toBe('provisioning')
    expect(env.host.calls.prepareExistingSession).toBe(0)
    expect(state.root?.nativeSessionId).toBeNull()
  })

  it('reconciles an in-progress unknown operation to recovery_required without retrying native creation', async () => {
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    const operationId = state.operation?.operationId ?? ''
    await withWorkflowDb((persistence) => {
      const operation = unwrap(persistence.operations.get(operationId as never))
      if (operation === null) throw new Error('missing operation')
      // Simulate a crash that left the durable operation 'in_progress'.
      persistence.connection.transaction(() => {
        persistence.connection.run(
          "UPDATE operations SET state = 'in_progress' WHERE id = ?",
          operationId
        )
      })
    })
    expect(
      unwrap(await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
    ).toEqual([])
    const reconciled = unwrap(
      await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(reconciled.ready).toBe(false)
    expect(reconciled.operation?.state).toBe('recovery_required')
    expect(reconciled.root?.phase).toBe('provisioning')
    expect(reconciled.recovery.retry).toBe('confirm_not_created')
    expect(env.host.calls.createSession).toBe(1)
  })
})

describe('root provisioning: failure states, evidence-based resume and binding conflicts', () => {
  it('persists an error-attached host Session ID and continues preparation/binding on that same ID', async () => {
    env.host.createOutcomes.push({
      status: 'created-with-error',
      sessionId: 'session-attached-9',
      reason: 'workspace-attach-failed',
    })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(true)
    expect(state.root?.nativeSessionId).toBe('session-attached-9')
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    expect(env.host.prepareRequests[0]?.sessionId).toBe('session-attached-9')
  })

  it('keeps the node failed when preparation is not ready, then retries the same Session without creating another', async () => {
    env.host.prepareOutcomes.push({
      ready: false,
      sessionId: 'session-real-1',
      enclosureLabel: `nodes/${'x'}/agent`,
      readOnlyApplied: true,
      reason: 'read-only-not-applied',
    })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'failed',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation).toMatchObject({
      state: 'failed',
      lastErrorCode: 'ROOT_PROVISIONING_FAILED',
      lastErrorParams: { stage: 'prepare', reason: 'read-only-not-applied' },
      nativeRefKnown: true,
    })
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'direct',
      resumeKnownSession: true,
      adoptable: false,
    })
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]?.phase).toBe('failed')
    expect(board.rootNodeId).toBe(state.root?.nodeId)
    expect(
      unwrap(await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
    ).toEqual([])

    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-prepare',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(retried.root?.nativeSessionId).toBe('session-real-1')
    // No second native creation; the recorded Session is prepared again and bound.
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(2)
    expect(env.host.prepareRequests[1]?.sessionId).toBe('session-real-1')
    const after = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(after.nodes).toHaveLength(1)
    expect(after.rootNodeId).toBe(state.root?.nodeId)
  })

  it('resumes a recovery_required operation with a recorded host ID through reconcile without creating again', async () => {
    env.host.prepareError = appError('NATIVE_OUTCOME_UNKNOWN', {
      operation: 'setWorkingDirectory',
      sessionRef: null,
    })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.operation).toMatchObject({
      state: 'recovery_required',
      lastErrorCode: 'RECOVERY_REQUIRED',
      nativeRefKnown: true,
    })
    expect(state.recovery.retry).toBe('direct')
    expect(state.recovery.resumeKnownSession).toBe(true)
    expect(state.root?.phase).toBe('provisioning')
    expect(env.host.calls.createSession).toBe(1)
    env.host.prepareError = null
    const reconciled = unwrap(
      await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(reconciled.ready).toBe(true)
    expect(reconciled.root?.nativeSessionId).toBe('session-real-1')
    expect(reconciled.root?.nodeId).toBe(state.root?.nodeId)
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(2)
    expect(env.host.prepareRequests[1]?.sessionId).toBe('session-real-1')
  })

  it('rejects a conflicting returned Session ID with NATIVE_SESSION_ALREADY_BOUND and never overwrites the existing binding', async () => {
    env.host.createOutcomes.push({
      status: 'created',
      sessionId: 'session-taken',
      agentPreset: null,
      usedSuggestedId: false,
    })
    unwrap(
      env.global.sessionBindings.reserve({
        nativeSessionId: 'session-taken' as NativeSessionId,
        workflowId: testUuid(800) as never,
        nodeId: testUuid(801) as never,
        operationId: testUuid(802) as never,
        createdAt: env.clock.now(),
      })
    )
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'failed',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation?.lastErrorCode).toBe('NATIVE_SESSION_ALREADY_BOUND')
    expect(env.host.calls.createSession).toBe(1)
    const binding = unwrap(env.global.sessionBindings.get('session-taken' as NativeSessionId))
    expect(binding).toMatchObject({
      workflowId: testUuid(800),
      nodeId: testUuid(801),
      state: 'reserved',
    })
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes[0]?.nativeSessionId).toBeNull()
    expect(board.nodes[0]?.nativeBinding).toBe('unbound')
  })

  it('treats an explicit host rejection as definite not-created, allowing direct retry on the same root node', async () => {
    env.host.createOutcomes.push({ status: 'failed', sessionId: null, reason: 'permission-denied' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.operation).toMatchObject({
      state: 'failed',
      lastErrorCode: 'ROOT_PROVISIONING_FAILED',
      lastErrorParams: { stage: 'create', reason: 'permission-denied' },
      nativeRefKnown: false,
    })
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'direct',
      resumeKnownSession: false,
      adoptable: false,
    })
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(0)
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-after-reject',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(env.host.calls.createSession).toBe(2)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
  })

  it('fails safely when directory publication fails before the host call, keeps the root node, and reuses it on retry', async () => {
    env.tree.failNodeDirectories = 1
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'failed',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation?.lastErrorCode).toBe('FILE_IO_FAILED')
    expect(state.recovery.retry).toBe('direct')
    expect(env.host.calls.createSession).toBe(0)
    expect(existsSync(join(workRoot, 'nodes'))).toBe(false)
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-directory',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(env.host.calls.createSession).toBe(1)
    expect(env.tree.nodePublishCalls).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.rootNodeId).toBe(state.root?.nodeId)
  })

  it('refuses retry and adoption when the binding registry is incomplete, before any side effect', async () => {
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    unwrap(
      env.global.sessionBindings.setRegistryState(
        { complete: false, missingRoots: 0 },
        env.clock.now()
      )
    )
    expectErrorCode(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-incomplete',
        confirmNotCreated: true,
      }),
      'BINDING_REGISTRY_INCOMPLETE'
    )
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(0)
    expect(
      unwrap(await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
        .nodes[0]?.phase
    ).toBe('provisioning')
  })

  it('fails safely when node directory publication fails before rename and retries with a fresh confirmed attempt', async () => {
    env.tree.failNodePublishBefore = 1
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'failed',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation?.lastErrorCode).toBe('FILE_CHANGED')
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'direct',
      resumeKnownSession: false,
      adoptable: false,
    })
    expect(env.host.calls.createSession).toBe(0)
    expect(env.tree.nodePublishCalls).toBe(1)
    expect(existsSync(join(workRoot, 'nodes', state.root?.nodeId ?? ''))).toBe(false)
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-after-publish-failure',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(retried.root?.nativeSessionId).toBe('session-real-1')
    expect(env.host.calls.createSession).toBe(1)
    expect(env.tree.nodePublishCalls).toBe(2)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]?.phase).toBe('draft')
  })

  it('retries node directory publication after a process restart without recreating the root', async () => {
    env.tree.failNodePublishBefore = 1
    const state = unwrap(
      await env.roots.createRoot(rootInput({ idempotencyKey: 'root-restart-publish-fail' }))
    )
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'failed',
      health: 'recovery_required',
      nativeSessionId: null,
    })
    expect(state.operation?.lastErrorCode).toBe('FILE_CHANGED')
    expect(env.host.calls.createSession).toBe(0)
    expect(existsSync(join(workRoot, 'nodes', state.root?.nodeId ?? ''))).toBe(false)
    // After a restart the retry starts its own owned staging attempt; the
    // previous failed operation's unpublished staging stays preserved.
    await env.restart()
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-restart-after-publish-failure',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(retried.root?.nativeSessionId).toBe('session-real-1')
    expect(env.host.calls.createSession).toBe(1)
    expect(env.tree.nodePublishCalls).toBe(1)
    expect(existsSync(join(workRoot, 'nodes', state.root?.nodeId ?? '', 'agent', 'work'))).toBe(
      true
    )
    expect(readdirSync(join(workRoot, '.staging')).filter((name) => name !== '.meta')).toHaveLength(
      1
    )
  })

  it('retries after an incomplete node directory attempt and a process restart with a fresh tree', async () => {
    env.tree.failNodeDirectories = 1
    const state = unwrap(
      await env.roots.createRoot(rootInput({ idempotencyKey: 'root-restart-dir-fail' }))
    )
    expect(state.ready).toBe(false)
    expect(state.operation?.lastErrorCode).toBe('FILE_IO_FAILED')
    expect(env.host.calls.createSession).toBe(0)
    await env.restart()
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-restart-after-dir-failure',
        confirmNotCreated: false,
      })
    )
    expect(retried.ready).toBe(true)
    expect(retried.root?.nodeId).toBe(state.root?.nodeId)
    expect(env.host.calls.createSession).toBe(1)
    expect(env.tree.nodePublishCalls).toBe(1)
    expect(readdirSync(join(workRoot, '.staging')).filter((name) => name !== '.meta')).toHaveLength(
      1
    )
  })

  it('adopts a listed candidate after a definite failed attempt, transitions the same failed node back and never duplicates creation', async () => {
    env.host.createOutcomes.push({ status: 'failed', sessionId: null, reason: 'permission-denied' })
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root?.phase).toBe('failed')
    expect(state.recovery.retry).toBe('direct')
    env.host.addSession({
      sessionId: 'candidate-after-failed',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: Date.parse(env.clock.now()) + 500,
      agentAvailable: true,
      blank: true,
      running: false,
    })
    const candidates = unwrap(
      await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(candidates.map((candidate) => candidate.sessionId)).toEqual(['candidate-after-failed'])
    const adopted = unwrap(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        candidateSessionId: 'candidate-after-failed',
        idempotencyKey: 'adopt-after-failed',
      })
    )
    expect(adopted.ready).toBe(true)
    expect(adopted.root?.nodeId).toBe(state.root?.nodeId)
    expect(adopted.root?.nativeSessionId).toBe('candidate-after-failed')
    // The candidate was prepared/bound; host createSession was not called again.
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    expect(env.host.prepareRequests[0]?.sessionId).toBe('candidate-after-failed')
    // Adopting/retrying an already-draft root returns the durable state without side effects.
    const again = unwrap(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        candidateSessionId: 'candidate-after-failed',
        idempotencyKey: 'adopt-after-failed-2',
      })
    )
    expect(again.ready).toBe(true)
    const retryAgain = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-ready-again',
        confirmNotCreated: false,
      })
    )
    expect(retryAgain.ready).toBe(true)
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
  })

  it('rejects candidate adoption when recorded Session evidence already exists and treats retry key reuse with another payload as a conflict', async () => {
    env.host.prepareOutcomes.push({
      ready: false,
      sessionId: 'session-real-1',
      enclosureLabel: 'nodes/x/agent',
      readOnlyApplied: true,
      reason: 'read-only-not-applied',
    })
    const prepareFailed = unwrap(
      await env.roots.createRoot(rootInput({ idempotencyKey: 'known-evidence-root' }))
    )
    expect(prepareFailed.recovery.resumeKnownSession).toBe(true)
    const adoption = expectErrorCode(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: prepareFailed.root?.nodeId ?? '',
        candidateSessionId: 'some-candidate',
        idempotencyKey: 'adopt-known-evidence',
      }),
      'INVALID_REQUEST'
    )
    expect(adoption.params).toMatchObject({ field: 'nodeId' })
    expect(env.host.calls.prepareExistingSession).toBe(1)

    // Fresh workflow for retry idempotency conflict: unknown outcome, retry fails again, then same key with another payload.
    const second = await createWorkflowInEnv(env, {
      idempotencyKey: 'retry-conflict-workflow',
      stages: [],
    })
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const unknown = unwrap(
      await env.roots.createRoot(
        rootInput({ workflowId: second.workflowId, stageId: null, idempotencyKey: 'unknown-root' })
      )
    )
    env.host.createOutcomes.push({ status: 'failed', sessionId: null, reason: 'permission-denied' })
    const failedAgain = unwrap(
      await env.roots.retryRoot({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: unknown.root?.nodeId ?? '',
        idempotencyKey: 'retry-still-fails',
        confirmNotCreated: true,
      })
    )
    expect(failedAgain.ready).toBe(false)
    expect(failedAgain.operation?.lastErrorCode).toBe('ROOT_PROVISIONING_FAILED')
    const conflict = expectErrorCode(
      await env.roots.retryRoot({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: unknown.root?.nodeId ?? '',
        idempotencyKey: 'retry-still-fails',
        confirmNotCreated: false,
      }),
      'OPERATION_IDEMPOTENCY_CONFLICT'
    )
    expect(conflict.params).toMatchObject({
      existingOperationId: failedAgain.operation?.operationId,
    })
    const recovered = unwrap(
      await env.roots.retryRoot({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: unknown.root?.nodeId ?? '',
        idempotencyKey: 'retry-final',
        confirmNotCreated: false,
      })
    )
    expect(recovered.ready).toBe(true)
    expect(recovered.root?.nodeId).toBe(unknown.root?.nodeId)
    expect(env.host.calls.createSession).toBe(4)
  })

  it('uses the original root intent time for candidates even after a later retry fails', async () => {
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const state = unwrap(
      await env.roots.createRoot(rootInput({ idempotencyKey: 'candidate-window-original' }))
    )
    expect(state.ready).toBe(false)
    const intentTime = Date.parse(env.clock.now())
    env.clock.advance(5000)
    env.host.addSession({
      sessionId: 'candidate-between-attempts',
      workspaceId: MAIN_WORKSPACE_ID,
      cwd: env.workspaceDir,
      updatedAt: intentTime + 1000,
      agentAvailable: true,
      blank: true,
      running: false,
    })
    env.host.createOutcomes.push({ status: 'failed', sessionId: null, reason: 'permission-denied' })
    const retried = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'candidate-window-retry',
        confirmNotCreated: true,
      })
    )
    expect(retried.ready).toBe(false)
    expect(retried.root?.nativeSessionId).toBeNull()
    const candidates = unwrap(
      await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(candidates.map((candidate) => candidate.sessionId)).toEqual([
      'candidate-between-attempts',
    ])
    const adopted = unwrap(
      await env.roots.adoptRootCandidate({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        candidateSessionId: 'candidate-between-attempts',
        idempotencyKey: 'candidate-window-adopt',
      })
    )
    expect(adopted.ready).toBe(true)
    expect(adopted.root?.nativeSessionId).toBe('candidate-between-attempts')
  })

  it('reports invalid retry targets and reconciles a workflow with no root as an honest empty root state', async () => {
    const empty = unwrap(
      await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(empty).toEqual({
      root: null,
      operation: null,
      recovery: { inProgress: false, retry: 'none', resumeKnownSession: false, adoptable: false },
      ready: false,
    })
    expectErrorCode(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: testUuid(7001),
        idempotencyKey: 'retry-missing',
        confirmNotCreated: true,
      }),
      'NODE_NOT_FOUND'
    )
    const state = unwrap(await env.roots.createRoot(rootInput()))
    const notRoot = expectErrorCode(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: testUuid(7002),
        idempotencyKey: 'retry-not-root',
        confirmNotCreated: false,
      }),
      'NODE_NOT_FOUND'
    )
    expect(notRoot.params).toEqual({ nodeId: testUuid(7002) })
    // Retrying an already-ready root simply returns the durable state.
    const again = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: state.root?.nodeId ?? '',
        idempotencyKey: 'retry-ready',
        confirmNotCreated: false,
      })
    )
    expect(again.ready).toBe(true)
    expect(env.host.calls.createSession).toBe(1)
  })
})

describe('root provisioning: injected host and repository failures, binding reconciliation', () => {
  it('recovers a reserved global binding after commit failure via reconcile on the same node and Session', async () => {
    const originalCommit = env.global.sessionBindings.commit.bind(env.global.sessionBindings)
    let failOnce = true
    env.global.sessionBindings.commit = (input) => {
      if (failOnce) {
        failOnce = false
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalCommit(input)
    }
    const state = unwrap(await env.roots.createRoot(rootInput()))
    expect(state.ready).toBe(false)
    expect(state.root).toMatchObject({
      phase: 'provisioning',
      health: 'recovery_required',
      nativeSessionId: 'session-real-1',
    })
    expect(state.operation).toMatchObject({
      state: 'recovery_required',
      lastErrorCode: 'RECOVERY_REQUIRED',
      nativeRefKnown: true,
    })
    expect(state.recovery).toEqual({
      inProgress: false,
      retry: 'direct',
      resumeKnownSession: true,
      adoptable: false,
    })
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    // The node binding and global reservation exist; the global commit is still reserved.
    expect(unwrap(env.global.sessionBindings.get('session-real-1' as NativeSessionId))?.state).toBe(
      'reserved'
    )
    const reconciled = unwrap(
      await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(reconciled.ready).toBe(true)
    expect(reconciled.root?.nodeId).toBe(state.root?.nodeId)
    expect(reconciled.root?.nativeSessionId).toBe('session-real-1')
    expect(unwrap(env.global.sessionBindings.get('session-real-1' as NativeSessionId))?.state).toBe(
      'committed'
    )
    // Reconciliation completed the same Session: no second create and no second prepare call.
    expect(env.host.calls.createSession).toBe(1)
    expect(env.host.calls.prepareExistingSession).toBe(1)
    const board = unwrap(
      await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID })
    )
    expect(board.nodes).toHaveLength(1)
    expect(board.nodes[0]).toMatchObject({ phase: 'draft', nativeBinding: 'bound' })
  })

  it('propagates repository read failures cleanly across create, retry, adopt, reconcile and query entry points', async () => {
    const failure = {
      ok: false as const,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    }
    const target = env.global.workflowIndex as unknown as Record<string, unknown>
    const originalGet = target['get']
    const originalList = target['list']
    const originalUpdateCache = target['updateCache']
    const bindings = env.global.sessionBindings as unknown as Record<string, unknown>
    const originalRegistryState = bindings['getRegistryState']
    const originalBindingsList = bindings['list']
    try {
      target['get'] = () => failure
      expectErrorCode(await env.roots.createRoot(rootInput()), 'PERSISTENCE_BUSY')
      expectErrorCode(
        await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.retryRoot({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7100),
          idempotencyKey: 'retry-repo-error',
          confirmNotCreated: true,
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.adoptRootCandidate({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7100),
          candidateSessionId: 'session-candidate',
          idempotencyKey: 'adopt-repo-error',
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.getSessionStatuses({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeIds: [testUuid(7101)],
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.getNodeDetail({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7101),
        }),
        'PERSISTENCE_BUSY'
      )
      target['get'] = originalGet

      target['list'] = () => failure
      expectErrorCode(await env.queries.listWorkflows(), 'PERSISTENCE_BUSY')
      target['list'] = originalList

      bindings['getRegistryState'] = () => failure
      expectErrorCode(await env.roots.createRoot(rootInput()), 'PERSISTENCE_BUSY')
      expectErrorCode(
        await env.roots.retryRoot({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7100),
          idempotencyKey: 'retry-registry-error',
          confirmNotCreated: true,
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.adoptRootCandidate({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7100),
          candidateSessionId: 'session-candidate',
          idempotencyKey: 'adopt-registry-error',
        }),
        'PERSISTENCE_BUSY'
      )
      bindings['getRegistryState'] = originalRegistryState

      // Real root created, then bindings list / cache refresh failure paths are exercised.
      const state = unwrap(await env.roots.createRoot(rootInput()))
      expect(state.ready).toBe(true)
      bindings['list'] = () => failure
      expectErrorCode(
        await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      bindings['list'] = originalBindingsList
      target['updateCache'] = () => failure
      expectErrorCode(
        await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      target['updateCache'] = originalUpdateCache
      expect(
        unwrap(await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }))
          .rootNodeId
      ).toBeTruthy()
    } finally {
      target['get'] = originalGet
      target['list'] = originalList
      target['updateCache'] = originalUpdateCache
      bindings['getRegistryState'] = originalRegistryState
      bindings['list'] = originalBindingsList
    }
  })

  it('handles host create port errors, preparation permission errors, candidate-list read failures and missing-node queries', async () => {
    const originalCreate = env.host.createSession.bind(env.host)
    env.host.createSession = async () =>
      err(
        appError('CAPABILITY_UNAVAILABLE', {
          capability: 'host.sessions',
          operation: 'createSession',
          reason: 'service_unavailable',
        })
      )
    const capabilityFailed = unwrap(await env.roots.createRoot(rootInput()))
    expect(capabilityFailed.ready).toBe(false)
    expect(capabilityFailed.operation?.lastErrorCode).toBe('CAPABILITY_UNAVAILABLE')
    expect(capabilityFailed.recovery).toEqual({
      inProgress: false,
      retry: 'direct',
      resumeKnownSession: false,
      adoptable: false,
    })
    expect(capabilityFailed.root?.phase).toBe('failed')
    env.host.createSession = originalCreate
    env.host.prepareError = appError('PERMISSION_DENIED', { operation: 'applyReadOnly' })
    const prepareFailed = unwrap(
      await env.roots.retryRoot({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: capabilityFailed.root?.nodeId ?? '',
        idempotencyKey: 'retry-permission-prepare',
        confirmNotCreated: false,
      })
    )
    expect(prepareFailed.ready).toBe(false)
    expect(prepareFailed.operation?.lastErrorCode).toBe('PERMISSION_DENIED')
    expect(prepareFailed.recovery.resumeKnownSession).toBe(true)
    expect(env.host.calls.createSession).toBe(1)
    env.host.prepareError = null

    // Candidate listing: host read failures propagate and are not converted into an empty-as-success state.
    const second = await createWorkflowInEnv(env, {
      idempotencyKey: 'candidate-read-errors',
      stages: [],
    })
    env.host.createOutcomes.push({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
    const unknown = unwrap(
      await env.roots.createRoot(
        rootInput({
          workflowId: second.workflowId,
          stageId: null,
          idempotencyKey: 'unknown-for-candidate-error',
        })
      )
    )
    env.host.listSessionsError = appError('PERMISSION_DENIED', { operation: 'listSessions' })
    expectErrorCode(
      await env.roots.listRootCandidates({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      }),
      'PERMISSION_DENIED'
    )
    env.host.listSessionsError = null
    const originalMain = env.host.workspaceMainDirectory.bind(env.host)
    env.host.workspaceMainDirectory = () =>
      err(appError('PERMISSION_DENIED', { operation: 'workspaceMainDirectory' }))
    expectErrorCode(
      await env.roots.listRootCandidates({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      }),
      'PERMISSION_DENIED'
    )
    env.host.workspaceMainDirectory = originalMain
    const afterRestore = unwrap(
      await env.roots.listRootCandidates({
        workflowId: second.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    // Candidate listing works again after the host recovers; it never auto-adopts anything.
    expect(Array.isArray(afterRestore)).toBe(true)
    expect(unknown.root?.nodeId).toBeTruthy()

    // Missing node queries are explicit, not empty results.
    expectErrorCode(
      await env.queries.getSessionStatuses({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeIds: [testUuid(7200)],
      }),
      'NODE_NOT_FOUND'
    )
    expectErrorCode(
      await env.queries.getNodeDetail({
        workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
        nodeId: testUuid(7201),
      }),
      'NODE_NOT_FOUND'
    )
  })

  it('propagates workflow database open failures across root/query operations and reports explicit host rejection', async () => {
    const failure = {
      ok: false as const,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    }
    const database = env.workflowDatabase as unknown as {
      openExisting: (rootPath: string) => Promise<typeof failure>
    }
    const originalOpen = database.openExisting
    database.openExisting = async () => failure
    try {
      expectErrorCode(await env.roots.createRoot(rootInput()), 'PERSISTENCE_BUSY')
      expectErrorCode(
        await env.roots.reconcileRoot({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.retryRoot({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7300),
          idempotencyKey: 'retry-open-fail',
          confirmNotCreated: true,
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.listRootCandidates({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.roots.adoptRootCandidate({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7300),
          candidateSessionId: 'candidate-open-fail',
          idempotencyKey: 'adopt-open-fail',
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.openWorkflow({ workflowId, workspaceId: MAIN_WORKSPACE_ID }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.getSessionStatuses({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeIds: [testUuid(7301)],
        }),
        'PERSISTENCE_BUSY'
      )
      expectErrorCode(
        await env.queries.getNodeDetail({
          workflowId,
          workspaceId: MAIN_WORKSPACE_ID,
          nodeId: testUuid(7301),
        }),
        'PERSISTENCE_BUSY'
      )
    } finally {
      database.openExisting = originalOpen
    }
    // A workflow database missing its authoritative workflow row is reported explicitly by root operations too.
    const missingRow = await createWorkflowInEnv(env, {
      idempotencyKey: 'root-missing-row',
      stages: [],
    })
    const pathsService = new DatabasePathService({ dshHome: env.dshHome, env: {} })
    const opened = unwrap(
      await openWorkflowPersistence({
        clock: env.clock,
        pathsService,
        rootPath: missingRow.workRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      })
    )
    try {
      opened.connection.run('DELETE FROM workflows WHERE id = ?', missingRow.workflowId)
    } finally {
      opened.connection.close()
    }
    expectErrorCode(
      await env.roots.reconcileRoot({
        workflowId: missingRow.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      }),
      'DATABASE_CORRUPT'
    )
    expectErrorCode(
      await env.roots.createRoot(
        rootInput({
          workflowId: missingRow.workflowId,
          stageId: null,
          idempotencyKey: 'root-missing-row-create',
        })
      ),
      'DATABASE_CORRUPT'
    )
    // Host-rejected creation maps to the closed host-rejected reason and remains directly retryable.
    const rejectedWorkflow = await createWorkflowInEnv(env, {
      idempotencyKey: 'host-rejected-wf',
      stages: [],
    })
    env.host.createOutcomes.push({ status: 'failed', sessionId: null, reason: 'host-rejected' })
    const rejected = unwrap(
      await env.roots.createRoot(
        rootInput({
          workflowId: rejectedWorkflow.workflowId,
          stageId: null,
          idempotencyKey: 'host-rejected-root',
        })
      )
    )
    expect(rejected.ready).toBe(false)
    expect(rejected.operation).toMatchObject({
      lastErrorCode: 'ROOT_PROVISIONING_FAILED',
      lastErrorParams: { stage: 'create', reason: 'host-rejected' },
      nativeRefKnown: false,
    })
    expect(rejected.recovery.retry).toBe('direct')
    expect(rejected.root?.phase).toBe('failed')
  })
})
