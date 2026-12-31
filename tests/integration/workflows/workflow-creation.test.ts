import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appError, type AppError } from '../../../src/shared/errors/index.js'
import {
  validateBeginWorkflowCreationRequest,
  validateConfirmWorkflowCreationRequest,
  validateRegisterWorkspaceFolderRequest,
  validateWorkflowMetadata,
  validateWorkspaceOptionsRequest,
} from '../../../src/shared/remote/workflow.js'
import { testUuid, unwrap } from '../../helpers/fixtures.js'
import {
  cleanupWorkflowEnv,
  createWorkflowEnv,
  createWorkflowInEnv,
  MAIN_WORKSPACE_ID,
  type WorkflowTestEnv,
} from '../../helpers/workflow-env.js'

let env: WorkflowTestEnv

beforeEach(async () => {
  env = await createWorkflowEnv()
})

afterEach(() => {
  cleanupWorkflowEnv(env)
})

function expectErrorCode(
  result: { readonly ok: boolean; readonly error?: AppError },
  code: string
) {
  expect(result.ok).toBe(false)
  if (result.ok || result.error === undefined) throw new Error('expected failure')
  expect(result.error.code).toBe(code)
  return result.error
}

const BASE_BEGIN = {
  idempotencyKey: 'create-1',
  workspaceId: MAIN_WORKSPACE_ID,
  title: 'Architecture review',
  description: 'Choose an architecture',
  implementationMode: 'manual' as const,
  acceptanceMode: 'automatic' as const,
  stages: ['Discovery', 'Decision'],
}

describe('workflow creation: begin plan and authoritative confirmation', () => {
  it('begin records an unpublished draft and returns the exact planned work root without touching the disk', async () => {
    const plan = unwrap(await env.creation.begin(BASE_BEGIN))
    expect(plan.workRoot).toBe(
      join(env.workspaceDir, '.decision-flow', 'workflows', plan.workflowId)
    )
    expect(plan.workspaceId).toBe(MAIN_WORKSPACE_ID)
    expect(plan.workspaceTitle).toBe('Main Workspace')
    expect(plan.stages).toEqual(['Discovery', 'Decision'])
    expect(existsSync(join(env.workspaceDir, '.decision-flow'))).toBe(false)
    const intent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(intent?.state).toBe('draft')
    const listed = unwrap(await env.queries.listWorkflows())
    expect(listed.workflows).toEqual([])
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
  })

  it('confirm creates the staged Workflow database, publishes the tree, registers the locator and refreshes caches', async () => {
    const plan = unwrap(await env.creation.begin(BASE_BEGIN))
    const confirmed = unwrap(await env.creation.confirm(plan.token))
    expect(confirmed).toEqual({
      workflowId: plan.workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
      workRoot: plan.workRoot,
      title: BASE_BEGIN.title,
      alreadyExisted: false,
    })
    expect(readdirSync(plan.workRoot)).toEqual(['workflow.sqlite'])
    expect(existsSync(join(env.workspaceDir, '.decision-flow', '.staging', '.meta'))).toBe(true)
    const index = unwrap(env.global.workflowIndex.get(plan.workflowId as never))
    expect(index).toMatchObject({
      workflowId: plan.workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
      rootPath: plan.workRoot,
      labelCache: BASE_BEGIN.title,
      lifecycleCache: 'active',
    })
    expect(index?.modifiedAtCache).not.toBeNull()
    expect(index?.lastOpenedAt).not.toBeNull()
    const listed = unwrap(await env.queries.listWorkflows())
    expect(listed.workflows).toHaveLength(1)
    expect(listed.workflows[0]).toMatchObject({
      workflowId: plan.workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
      title: BASE_BEGIN.title,
      lifecycle: 'active',
    })
    const board = unwrap(
      await env.queries.openWorkflow({
        workflowId: plan.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    expect(board.workflow).toMatchObject({
      workflowId: plan.workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
      title: BASE_BEGIN.title,
      description: BASE_BEGIN.description,
      implementationMode: 'manual',
      acceptanceMode: 'automatic',
      lifecycle: 'active',
      workRoot: plan.workRoot,
      revision: 0,
    })
    expect(board.stages.map((stage) => stage.name)).toEqual(['Discovery', 'Decision'])
    expect(board.stages.map((stage) => stage.orderIndex)).toEqual([0, 1])
    expect(board.nodes).toEqual([])
    expect(board.edges).toEqual([])
    expect(board.rootNodeId).toBeNull()
    // No native Session or Agent prompt is involved in workflow creation.
    expect(env.host.calls.createSession).toBe(0)
    // Repeating confirm is idempotent and never creates a second directory.
    const repeated = unwrap(await env.creation.confirm(plan.token))
    expect(repeated.alreadyExisted).toBe(true)
    expect(repeated.workflowId).toBe(plan.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
  })

  it('creates a blank workflow without stages', async () => {
    const created = await createWorkflowInEnv(env, { stages: [], idempotencyKey: 'no-stages' })
    const board = unwrap(
      await env.queries.openWorkflow({
        workflowId: created.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    expect(board.stages).toEqual([])
    expect(board.nodes).toEqual([])
    expect(board.rootNodeId).toBeNull()
  })

  it('repeating begin with the same key and payload returns the same plan; another payload conflicts', async () => {
    const first = unwrap(await env.creation.begin(BASE_BEGIN))
    const second = unwrap(await env.creation.begin({ ...BASE_BEGIN }))
    expect(second.workflowId).toBe(first.workflowId)
    expect(second.token).toBe(first.token)
    expect(second.workRoot).toBe(first.workRoot)
    const conflict = expectErrorCode(
      await env.creation.begin({ ...BASE_BEGIN, title: 'Different payload' }),
      'OPERATION_IDEMPOTENCY_CONFLICT'
    )
    expect(conflict.params).toEqual({ existingOperationId: first.workflowId })
    expect(unwrap(env.global.workflowCreations.getByToken(first.token))).toMatchObject({
      state: 'draft',
      payload: { title: BASE_BEGIN.title },
    })
    const otherKey = unwrap(await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'create-2' }))
    expect(otherKey.workflowId).not.toBe(first.workflowId)
    expect(otherKey.workRoot).not.toBe(first.workRoot)
  })

  it('concurrent begin with the same key and concurrent confirm commit at most one workflow', async () => {
    const [a, b] = await Promise.all([
      env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'race-begin' }),
      env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'race-begin' }),
    ])
    const first = unwrap(a)
    const second = unwrap(b)
    expect(second.workflowId).toBe(first.workflowId)
    const [c, d] = await Promise.all([
      env.creation.confirm(first.token),
      env.creation.confirm(first.token),
    ])
    expect(c.ok).toBe(true)
    expect(d.ok).toBe(true)
    if (c.ok && d.ok) expect(d.value.workflowId).toBe(c.value.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      first.workflowId,
    ])
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', '.staging', '.meta'))).toEqual([])
  })

  it('rejects invalid metadata and unsafe/unknown workspaces before writing anything', async () => {
    expect(validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, title: '' })).toMatchObject({
      ok: false,
      field: 'title',
    })
    expect(
      validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, title: 'x'.repeat(201) })
    ).toMatchObject({
      ok: false,
      field: 'title',
    })
    expect(
      validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, stages: ['A', ' a '] })
    ).toMatchObject({
      ok: false,
      field: 'stages',
    })
    expect(validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, stages: [''] })).toMatchObject({
      ok: false,
      field: 'stages',
    })
    expect(
      validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, implementationMode: 'auto' })
    ).toMatchObject({
      ok: false,
      field: 'implementationMode',
    })
    expect(validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, extra: 1 })).toMatchObject({
      ok: false,
      field: 'extra',
    })
    expect(
      validateWorkflowMetadata({
        title: 'ok',
        description: '',
        implementationMode: 'manual',
        acceptanceMode: 'manual',
        stages: [],
      })
    ).toEqual({ ok: true })
    expect(validateConfirmWorkflowCreationRequest({ token: 'not-a-uuid' })).toMatchObject({
      ok: false,
      field: 'token',
    })
    expect(validateWorkspaceOptionsRequest({ _view: 'options' })).toEqual({
      ok: true,
      value: { _view: 'options' },
    })
    expect(validateWorkspaceOptionsRequest({ _view: 'other' })).toMatchObject({
      ok: false,
      field: '_view',
    })

    const unknown = expectErrorCode(
      await env.creation.begin({ ...BASE_BEGIN, workspaceId: 'ws-missing' }),
      'WORKSPACE_NOT_FOUND'
    )
    expect(unknown.params).toEqual({ workspaceId: 'ws-missing' })
    const missingToken = expectErrorCode(
      await env.creation.confirm(testUuid(999)),
      'INVALID_REQUEST'
    )
    expect(missingToken.params).toMatchObject({ field: 'token' })
    expect(existsSync(join(env.workspaceDir, '.decision-flow'))).toBe(false)
    expect(unwrap(env.global.workflowCreations.list())).toEqual([])
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
  })

  it('rejects creation in a workspace whose directory disappears or turns unsafe', async () => {
    const plan = unwrap(await env.creation.begin(BASE_BEGIN))
    env.host.workspaces.delete(MAIN_WORKSPACE_ID)
    expectErrorCode(await env.creation.confirm(plan.token), 'WORKSPACE_NOT_FOUND')
    expect(existsSync(join(env.workspaceDir, '.decision-flow'))).toBe(false)
    env.host.addWorkspace({
      workspaceId: MAIN_WORKSPACE_ID,
      title: 'Main',
      mainDirectory: env.workspaceDir,
    })
    // Replace the workspace directory with a junction-like link target path.
    const moved = `${env.workspaceDir}-moved`
    rmSync(env.workspaceDir, { recursive: true, force: true })
    mkdirSync(moved, { recursive: true })
    const { symlinkSync } = await import('node:fs')
    symlinkSync(moved, env.workspaceDir, 'junction')
    expectErrorCode(await env.creation.confirm(plan.token), 'FILE_LINK_UNSAFE')
    expect(readdirSync(moved)).toEqual([])
  })
})

describe('workspace target service', () => {
  it('lists registered workspaces with real main directories and registers an empty dedicated folder once', async () => {
    const options = unwrap(await env.workspaces.listOptions())
    expect(options).toEqual([
      { workspaceId: MAIN_WORKSPACE_ID, title: 'Main Workspace', mainDirectory: env.workspaceDir },
    ])
    const dedicated = join(env.tempDir, 'dedicated-empty')
    mkdirSync(dedicated, { recursive: true })
    const registered = unwrap(
      await env.workspaces.registerDedicated({ directory: dedicated, title: null })
    )
    expect(registered).toMatchObject({ title: null, mainDirectory: dedicated, created: true })
    expect(env.host.calls.registerWorkspace).toBe(1)
    // The same dedicated directory registered again returns the existing workspace.
    const again = unwrap(
      await env.workspaces.registerDedicated({ directory: dedicated, title: 'ignored' })
    )
    expect(again.created).toBe(false)
    expect(again.workspaceId).toBe(registered.workspaceId)
    expect(env.host.calls.registerWorkspace).toBe(1)
    // A project folder with real content is refused as a dedicated Workspace.
    const project = join(env.tempDir, 'project')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, 'README.md'), 'project')
    const rejected = expectErrorCode(
      await env.workspaces.registerDedicated({ directory: project, title: 'project' }),
      'WORKSPACE_NOT_EMPTY'
    )
    expect(rejected.params).toEqual({})
    expect(env.host.calls.registerWorkspace).toBe(1)
    // A dedicated workspace that only holds the plugin container is still reusable.
    mkdirSync(join(dedicated, '.decision-flow'), { recursive: true })
    const reusable = unwrap(
      await env.workspaces.registerDedicated({ directory: dedicated, title: null })
    )
    expect(reusable.workspaceId).toBe(registered.workspaceId)
    // Missing and relative directories fail closed.
    expectErrorCode(
      await env.workspaces.registerDedicated({
        directory: join(env.tempDir, 'missing'),
        title: null,
      }),
      'PATH_UNSAFE'
    )
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: 'relative/path', title: null })
    ).toMatchObject({
      ok: false,
      field: 'directory',
    })
  })
})

describe('workflow creation crash recovery', () => {
  it('recovers a draft intent after a process restart and confirms exactly once', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'restart-confirm' })
    )
    await env.restart()
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('draft')
    const confirmed = unwrap(await env.creation.confirm(plan.token))
    expect(confirmed.workflowId).toBe(plan.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
  })

  it('recovers when the locator transaction failed before writing: destination exists, index missing', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'locator-before' })
    )
    env.unitFaults.failBeforeNext = true
    const failed = await env.creation.confirm(plan.token)
    expectErrorCode(failed, 'DATABASE_CORRUPT')
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(unwrap(env.global.workflowIndex.get(plan.workflowId as never))).toBeNull()
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('publishing')
    // A fresh process reconciles the intent from the published target.
    await env.restart()
    const report = unwrap(await env.creation.reconcilePending())
    expect(report).toMatchObject({ scanned: 1, recovered: 1, failed: 0 })
    expect(unwrap(env.global.workflowIndex.get(plan.workflowId as never))?.rootPath).toBe(
      plan.workRoot
    )
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('succeeded')
    const again = unwrap(await env.creation.confirm(plan.token))
    expect(again.alreadyExisted).toBe(true)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
  })

  it('handles an unknown global COMMIT without duplicating the directory or locator', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'commit-unknown' })
    )
    env.unitFaults.failAfterNext = true
    const reportedFailure = await env.creation.confirm(plan.token)
    expectErrorCode(reportedFailure, 'DATABASE_CORRUPT')
    // The COMMIT actually succeeded; the intent is already terminal and the locator exists once.
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('succeeded')
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
    const recovered = unwrap(await env.creation.confirm(plan.token))
    expect(recovered.alreadyExisted).toBe(true)
    expect(recovered.workflowId).toBe(plan.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(await env.creation.reconcilePending())).toMatchObject({ scanned: 0 })
  })

  it('resumes a complete staging tree after publish fails before rename and the process restarts', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'publish-retry' })
    )
    env.tree.failPublishBefore = 1
    const failed = await env.creation.confirm(plan.token)
    expectErrorCode(failed, 'FILE_CHANGED')
    const intent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(intent?.state).toBe('failed')
    expect(intent?.stagingId).not.toBeNull()
    expect(intent?.publishManifestHash).not.toBeNull()
    expect(existsSync(plan.workRoot)).toBe(false)
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    const stagingRoot = join(env.workspaceDir, '.decision-flow', '.staging')
    const stagingDirs = readdirSync(stagingRoot).filter((name) => name !== '.meta')
    expect(stagingDirs).toEqual([intent?.stagingId])
    // A brand-new process has no in-memory staging handle; it must re-attach
    // from the verified sidecar evidence and publish the same staged tree.
    await env.restart()
    // Same token: failed intent returns to pending and reuses the complete staging tree.
    const retried = unwrap(await env.creation.confirm(plan.token))
    expect(retried.workflowId).toBe(plan.workflowId)
    expect(env.tree.publishCalls).toBe(1)
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(readdirSync(stagingRoot).filter((name) => name !== '.meta')).toEqual([])
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
  })

  it('discards an unpublished partial staging tree left by a crash and rebuilds fresh after restart', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'unpublished-staging-crash' })
    )
    const record = unwrap(await env.global.workflowCreations.getByToken(plan.token))
    const staged = unwrap(
      await env.tree.createWorkflowStaging({
        workspaceMainDir: env.workspaceDir,
        operationId: plan.workflowId as never,
        marker: `dfc:create_workflow:${plan.workflowId}`,
      })
    )
    writeFileSync(staged.stagingDatabasePath, 'partial-db-before-crash', 'utf8')
    const evidence = unwrap(
      await env.global.workflowCreations.updateEvidence({
        token: plan.token,
        expectedRevision: (record?.revision ?? 0) as never,
        stagingId: staged.stagingId,
        publishManifestHash: null,
        updatedAt: env.clock.now(),
      })
    )
    expect(evidence.stagingId).toBe(staged.stagingId)
    await env.restart()
    const confirmed = unwrap(await env.creation.confirm(plan.token))
    expect(confirmed.workflowId).toBe(plan.workflowId)
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.stagingId).not.toBe(
      staged.stagingId
    )
    const stagingRoot = join(env.workspaceDir, '.decision-flow', '.staging')
    expect(readdirSync(stagingRoot).filter((name) => name !== '.meta')).toEqual([])
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(
      readFileSync(join(plan.workRoot, 'workflow.sqlite')).subarray(0, 15).toString('utf8')
    ).toBe('SQLite format 3')
  })

  it('keeps recovery conservative when unpublished staging cleanup or evidence clearing fails', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'unpublished-cleanup-faults' })
    )
    const record = unwrap(await env.global.workflowCreations.getByToken(plan.token))
    const staged = unwrap(
      await env.tree.createWorkflowStaging({
        workspaceMainDir: env.workspaceDir,
        operationId: plan.workflowId as never,
        marker: `dfc:create_workflow:${plan.workflowId}`,
      })
    )
    writeFileSync(staged.stagingDatabasePath, 'partial', 'utf8')
    unwrap(
      await env.global.workflowCreations.updateEvidence({
        token: plan.token,
        expectedRevision: (record?.revision ?? 0) as never,
        stagingId: staged.stagingId,
        publishManifestHash: null,
        updatedAt: env.clock.now(),
      })
    )
    const originalRemove = env.tree.removeWorkflowStaging.bind(env.tree)
    env.tree.removeWorkflowStaging = async () => ({
      ok: false,
      error: appError('FILE_IO_FAILED', { operation: 'remove', reason: 'io_error' }),
    })
    expectErrorCode(await env.creation.confirm(plan.token), 'FILE_IO_FAILED')
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe(
      'recovery_required'
    )
    env.tree.removeWorkflowStaging = originalRemove

    const secondPlan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'unpublished-clear-fault' })
    )
    const secondRecord = unwrap(await env.global.workflowCreations.getByToken(secondPlan.token))
    const secondStaged = unwrap(
      await env.tree.createWorkflowStaging({
        workspaceMainDir: env.workspaceDir,
        operationId: secondPlan.workflowId as never,
        marker: `dfc:create_workflow:${secondPlan.workflowId}`,
      })
    )
    writeFileSync(secondStaged.stagingDatabasePath, 'partial', 'utf8')
    unwrap(
      await env.global.workflowCreations.updateEvidence({
        token: secondPlan.token,
        expectedRevision: (secondRecord?.revision ?? 0) as never,
        stagingId: secondStaged.stagingId,
        publishManifestHash: null,
        updatedAt: env.clock.now(),
      })
    )
    const originalUpdate = env.global.workflowCreations.updateEvidence.bind(
      env.global.workflowCreations
    )
    let failClear = true
    env.global.workflowCreations.updateEvidence = (input) => {
      if (failClear && input.stagingId === null) {
        failClear = false
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalUpdate(input)
    }
    expectErrorCode(await env.creation.confirm(secondPlan.token), 'PERSISTENCE_BUSY')
    env.global.workflowCreations.updateEvidence = originalUpdate
    const recovered = unwrap(await env.creation.confirm(secondPlan.token))
    expect(recovered.workflowId).toBe(secondPlan.workflowId)
    expect(existsSync(join(secondPlan.workRoot, 'workflow.sqlite'))).toBe(true)
  })

  it('never overwrites an existing destination and reports it instead of publishing a second copy', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'destination-conflict' })
    )
    // A pre-existing unrelated directory at the planned workflow root must not be touched.
    mkdirSync(plan.workRoot, { recursive: true })
    writeFileSync(join(plan.workRoot, 'unrelated.txt'), 'keep me')
    const failed = await env.creation.confirm(plan.token)
    expect(failed.ok).toBe(false)
    expect(readFileSync(join(plan.workRoot, 'unrelated.txt'), 'utf8')).toBe('keep me')
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(false)
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
  })

  it('never reports success, rebuilds or overwrites when the published database is unrecognized or corrupt', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'corrupt-published' })
    )
    env.tree.corruptWorkflowDbWith = 'this-is-not-the-expected-workflow-database'
    const failed = await env.creation.confirm(plan.token)
    expect(failed.ok).toBe(false)
    if (!failed.ok) {
      expect([
        'DATABASE_CORRUPT',
        'MIGRATION_FAILED',
        'DATABASE_MISSING',
        'FILE_INTEGRITY_MISMATCH',
      ]).toContain(failed.error.code)
    }
    expect(readFileSync(join(plan.workRoot, 'workflow.sqlite'), 'utf8')).toBe(
      'this-is-not-the-expected-workflow-database'
    )
    const intent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(intent?.state).toBe('recovery_required')
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    // Retrying confirmation must not recreate or overwrite the bad database; it stays non-ready.
    const again = await env.creation.confirm(plan.token)
    expect(again.ok).toBe(false)
    expect(readFileSync(join(plan.workRoot, 'workflow.sqlite'), 'utf8')).toBe(
      'this-is-not-the-expected-workflow-database'
    )
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe(
      'recovery_required'
    )
    expect(unwrap(await env.creation.reconcilePending())).toMatchObject({
      scanned: 1,
      recovered: 0,
      failed: 1,
    })
  })

  it('clears vanished staging evidence and starts one fresh owned staging attempt on explicit re-confirm', async () => {
    const plan = unwrap(await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'staging-lost' }))
    env.tree.failPublishBefore = 1
    expect((await env.creation.confirm(plan.token)).ok).toBe(false)
    const failedIntent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    const oldStagingId = failedIntent?.stagingId
    if (failedIntent === null || oldStagingId === null || oldStagingId === undefined) {
      throw new Error('expected staging evidence')
    }
    const stagingRoot = join(env.workspaceDir, '.decision-flow', '.staging')
    rmSync(join(stagingRoot, oldStagingId), { recursive: true, force: true })
    // The sidecar remains, but both staging and destination are gone: recovery starts a fresh staging attempt.
    const retried = unwrap(await env.creation.confirm(plan.token))
    expect(retried.workflowId).toBe(plan.workflowId)
    const succeededIntent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(succeededIntent?.state).toBe('succeeded')
    expect(succeededIntent?.stagingId).not.toBe(oldStagingId)
    expect(readdirSync(stagingRoot).filter((name) => name !== '.meta')).toEqual([])
    expect(readFileSync(join(plan.workRoot, 'workflow.sqlite')).length).toBeGreaterThan(0)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
  })

  it('adopts a verified destination when the publish call reports an error after the rename already happened', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'publish-after-error' })
    )
    env.tree.failWorkflowPublishAfter = 1
    const confirmed = unwrap(await env.creation.confirm(plan.token))
    // The rename happened; the adoption path verifies tree + manifest + database and registers it once.
    expect(confirmed.workflowId).toBe(plan.workflowId)
    expect(confirmed.workRoot).toBe(plan.workRoot)
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('succeeded')
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', '.staging', '.meta'))).toEqual([])
  })

  it('treats a published database whose workflow row does not match the intent as recovery_required without rewriting it', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'tampered-title' })
    )
    env.tree.tamperPublishedTitle = 'Impostor title'
    const failed = await env.creation.confirm(plan.token)
    expectErrorCode(failed, 'DATABASE_CORRUPT')
    const intent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(intent?.state).toBe('recovery_required')
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    const stored = unwrap(await env.workflowDatabase.openExisting(plan.workRoot))
    try {
      expect(unwrap(stored.workflow.getWorkflow(plan.workflowId as never))?.title).toBe(
        'Impostor title'
      )
    } finally {
      stored.close()
    }
    // Confirming again never overwrites the mismatching database nor reports success.
    const again = await env.creation.confirm(plan.token)
    expect(again.ok).toBe(false)
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe(
      'recovery_required'
    )
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
  })

  it('cleans an unusable staging tree when Workflow database initialization fails and retries fresh on re-confirm', async () => {
    const original = env.workflowDatabase.initializeNew.bind(env.workflowDatabase)
    let failOnce = true
    env.workflowDatabase.initializeNew = async (input) => {
      if (failOnce) {
        failOnce = false
        return {
          ok: false,
          error: appError('MIGRATION_FAILED', { databaseKind: 'workflow', reason: 'apply' }),
        }
      }
      return original(input)
    }
    const plan = unwrap(await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'init-failure' }))
    const failed = await env.creation.confirm(plan.token)
    expectErrorCode(failed, 'MIGRATION_FAILED')
    const intent = unwrap(env.global.workflowCreations.getByToken(plan.token))
    expect(intent).toMatchObject({ state: 'failed', stagingId: null, publishManifestHash: null })
    expect(
      readdirSync(join(env.workspaceDir, '.decision-flow', '.staging')).filter(
        (name) => name !== '.meta'
      )
    ).toEqual([])
    expect(existsSync(plan.workRoot)).toBe(false)
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    const retried = unwrap(await env.creation.confirm(plan.token))
    expect(retried.workflowId).toBe(plan.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows'))).toEqual([
      plan.workflowId,
    ])
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('succeeded')
  })

  it('reports a corrupted succeeded intent record instead of fabricating a result', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'succeeded-missing-result' })
    )
    unwrap(await env.creation.confirm(plan.token))
    env.persistence.connection.run(
      'UPDATE workflow_creations SET result_json = NULL WHERE token = ?',
      plan.token
    )
    const repeated = await env.creation.confirm(plan.token)
    expectErrorCode(repeated, 'DATABASE_CORRUPT')
  })

  it('never reports success when a published workflow database has different stages than the intent', async () => {
    const renamedPlan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'tampered-stage-name' })
    )
    env.tree.tamperPublishedStages = 'rename'
    expectErrorCode(await env.creation.confirm(renamedPlan.token), 'DATABASE_CORRUPT')
    expect(unwrap(env.global.workflowCreations.getByToken(renamedPlan.token))?.state).toBe(
      'recovery_required'
    )
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    const droppedPlan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'tampered-stage-drop' })
    )
    env.tree.tamperPublishedStages = 'drop'
    expectErrorCode(await env.creation.confirm(droppedPlan.token), 'DATABASE_CORRUPT')
    expect(unwrap(env.global.workflowCreations.getByToken(droppedPlan.token))?.state).toBe(
      'recovery_required'
    )
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    // Neither tampered target is overwritten or recreated into a second copy.
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows')).sort()).toEqual(
      [renamedPlan.workflowId, droppedPlan.workflowId].sort()
    )
  }, 20_000)

  it('turns a post-publish verification error or mismatch into recovery_required while keeping the verified target', async () => {
    const originalVerify = env.tree.verifyPublishedTree.bind(env.tree)
    // Second verify call happens after the rename; first is the pre-publish destination check.
    let calls = 0
    env.tree.verifyPublishedTree = async (input) => {
      calls += 1
      if (calls === 2) {
        return { ok: false, error: appError('FILE_CHANGED', { reason: 'source_changed' }) }
      }
      return originalVerify(input)
    }
    const errorPlan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'post-publish-verify-error' })
    )
    expectErrorCode(await env.creation.confirm(errorPlan.token), 'FILE_CHANGED')
    expect(unwrap(env.global.workflowCreations.getByToken(errorPlan.token))?.state).toBe(
      'recovery_required'
    )
    expect(existsSync(join(errorPlan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    env.tree.verifyPublishedTree = originalVerify

    const originalVerify2 = env.tree.verifyPublishedTree.bind(env.tree)
    let calls2 = 0
    env.tree.verifyPublishedTree = async (input) => {
      calls2 += 1
      if (calls2 === 2) {
        return { ok: true, value: { exists: true, matches: false, directories: [], files: [] } }
      }
      return originalVerify2(input)
    }
    const mismatchPlan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'post-publish-verify-mismatch' })
    )
    expectErrorCode(await env.creation.confirm(mismatchPlan.token), 'FILE_INTEGRITY_MISMATCH')
    expect(unwrap(env.global.workflowCreations.getByToken(mismatchPlan.token))?.state).toBe(
      'recovery_required'
    )
    env.tree.verifyPublishedTree = originalVerify2
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows')).sort()).toEqual(
      [errorPlan.workflowId, mismatchPlan.workflowId].sort()
    )
  }, 20_000)

  it('propagates intent-read, transition and locator write failures without losing recoverability', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'intent-write-faults' })
    )
    const creations = env.global.workflowCreations
    const originalGetByToken = creations.getByToken.bind(creations)
    creations.getByToken = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.confirm(plan.token), 'PERSISTENCE_BUSY')
    creations.getByToken = originalGetByToken

    const originalTransition = creations.transition.bind(creations)
    creations.transition = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.confirm(plan.token), 'PERSISTENCE_BUSY')
    creations.transition = originalTransition
    expect(unwrap(creations.getByToken(plan.token))?.state).toBe('draft')

    // Locator upsert failure rolls back the final transaction, leaving the published target recoverable.
    const originalUpsert = env.global.workflowIndex.upsert.bind(env.global.workflowIndex)
    env.global.workflowIndex.upsert = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.confirm(plan.token), 'PERSISTENCE_BUSY')
    env.global.workflowIndex.upsert = originalUpsert
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    expect(unwrap(creations.getByToken(plan.token))?.state).toBe('publishing')
    expect(unwrap(await env.creation.confirm(plan.token)).workflowId).toBe(plan.workflowId)
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(1)

    // Succeeded-transition failure inside the locator transaction also rolls back the locator.
    const second = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'succeed-transition-fault' })
    )
    const originalTransition2 = creations.transition.bind(creations)
    let failSucceeded = 1
    creations.transition = (input) => {
      if (input.to === 'succeeded' && failSucceeded > 0) {
        failSucceeded -= 1
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalTransition2(input)
    }
    expectErrorCode(await env.creation.confirm(second.token), 'PERSISTENCE_BUSY')
    creations.transition = originalTransition2
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))).toBeNull()
    expect(unwrap(await env.creation.confirm(second.token)).workflowId).toBe(second.workflowId)
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))?.rootPath).toBe(
      second.workRoot
    )

    // Listing failure in recovery/expiry is reported; fresh drafts survive a cutoff earlier than creation.
    const draft = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'expiry-boundary-draft' })
    )
    expect(unwrap(await env.creation.expireDrafts(env.clock.now()))).toBe(0)
    const originalList = creations.listRecoverable.bind(creations)
    creations.listRecoverable = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.reconcilePending(), 'PERSISTENCE_BUSY')
    creations.listRecoverable = originalList
    const originalListAll = creations.list.bind(creations)
    creations.list = () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.expireDrafts(env.clock.now()), 'PERSISTENCE_BUSY')
    creations.list = originalListAll
    expect(unwrap(env.global.workflowCreations.getByToken(draft.token))?.state).toBe('draft')
  }, 25_000)

  it('expires unconfirmed draft intents without touching published workflows', async () => {
    const published = await createWorkflowInEnv(env, { idempotencyKey: 'published' })
    const draft = unwrap(await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'stale-draft' }))
    env.clock.advance(60_000)
    const cutoff = env.clock.advance(1000)
    const removed = unwrap(await env.creation.expireDrafts(cutoff))
    expect(removed).toBe(1)
    expect(unwrap(env.global.workflowCreations.getByToken(draft.token))).toBeNull()
    expect(
      unwrap(env.global.workflowCreations.list()).some((record) => record.state === 'draft')
    ).toBe(false)
    expect(existsSync(join(published.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(
      existsSync(join(env.workspaceDir, '.decision-flow', 'workflows', published.workflowId))
    ).toBe(true)
  })
})

describe('workflow list/detail isolation and truthful recovery errors', () => {
  it('lists across workspaces from cache without opening workflow databases; detail opens only the target', async () => {
    const workspaceTwo = join(env.tempDir, 'workspace-two')
    mkdirSync(workspaceTwo, { recursive: true })
    env.host.addWorkspace({
      workspaceId: 'ws-two',
      title: 'Second Workspace',
      mainDirectory: workspaceTwo,
    })
    const first = await createWorkflowInEnv(env, { idempotencyKey: 'iso-1', title: 'First' })
    const second = await createWorkflowInEnv(env, {
      idempotencyKey: 'iso-2',
      title: 'Second',
      workspaceId: 'ws-two',
      stages: [],
    })
    const secondDb = join(second.workRoot, 'workflow.sqlite')
    const bytesBefore = readFileSync(secondDb)
    rmSync(secondDb)
    const listed = unwrap(await env.queries.listWorkflows())
    expect(listed.workflows.map((item) => item.workspaceId).sort()).toEqual(['ws-main', 'ws-two'])
    expect(listed.workflows.find((item) => item.workflowId === second.workflowId)?.title).toBe(
      'Second'
    )
    // Opening the first workflow does not recreate the missing second database.
    const opened = unwrap(
      await env.queries.openWorkflow({
        workflowId: first.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    expect(opened.workflow.title).toBe('First')
    expect(existsSync(secondDb)).toBe(false)
    expectErrorCode(
      await env.queries.openWorkflow({ workflowId: second.workflowId, workspaceId: 'ws-two' }),
      'DATABASE_MISSING'
    )
    expect(existsSync(secondDb)).toBe(false)
    const index = unwrap(env.global.workflowIndex.get(second.workflowId as never))
    expect(index?.rootPath).toBe(second.workRoot)
    expect(bytesBefore.length).toBeGreaterThan(0)
    // Cross-workspace ownership is rejected.
    expectErrorCode(
      await env.queries.openWorkflow({ workflowId: first.workflowId, workspaceId: 'ws-two' }),
      'WORKFLOW_NOT_FOUND'
    )
  })

  it('reports a corrupt workflow database without rewriting or replacing it', async () => {
    const created = await createWorkflowInEnv(env, { idempotencyKey: 'corrupt-1' })
    const dbPath = join(created.workRoot, 'workflow.sqlite')
    const garbage = Buffer.from('not a sqlite database at all')
    writeFileSync(dbPath, garbage)
    const opened = await env.queries.openWorkflow({
      workflowId: created.workflowId,
      workspaceId: MAIN_WORKSPACE_ID,
    })
    expect(opened.ok).toBe(false)
    if (!opened.ok) {
      expect(['DATABASE_CORRUPT', 'MIGRATION_FAILED', 'DATABASE_MISSING']).toContain(
        opened.error.code
      )
    }
    expect(readFileSync(dbPath).equals(garbage)).toBe(true)
    expect(unwrap(env.global.workflowIndex.get(created.workflowId as never))?.rootPath).toBe(
      created.workRoot
    )
    // The list still reads from cache and never reports a recovery error as an empty list.
    const listed = unwrap(await env.queries.listWorkflows())
    expect(listed.workflows.map((item) => item.workflowId)).toContain(created.workflowId)
  })

  it('opening detail refreshes stale cached label/lifecycle from the authoritative database', async () => {
    const created = await createWorkflowInEnv(env, {
      idempotencyKey: 'cache-refresh',
      title: 'Authoritative',
    })
    const index = unwrap(env.global.workflowIndex.get(created.workflowId as never))
    if (index === null) throw new Error('missing index')
    unwrap(
      env.global.workflowIndex.updateCache(
        created.workflowId as never,
        {
          labelCache: 'Stale label',
          lifecycleCache: 'completed',
          modifiedAtCache: index.modifiedAtCache,
          lastOpenedAt: index.lastOpenedAt,
        },
        env.clock.now()
      )
    )
    const board = unwrap(
      await env.queries.openWorkflow({
        workflowId: created.workflowId,
        workspaceId: MAIN_WORKSPACE_ID,
      })
    )
    expect(board.workflow.title).toBe('Authoritative')
    expect(board.workflow.lifecycle).toBe('active')
    expect(unwrap(env.global.workflowIndex.get(created.workflowId as never))?.labelCache).toBe(
      'Authoritative'
    )
    expect(unwrap(env.global.workflowIndex.get(created.workflowId as never))?.lifecycleCache).toBe(
      'active'
    )
  })

  it('startup only reconciles creation intents and never opens unopened workflow databases', async () => {
    const created = await createWorkflowInEnv(env, { idempotencyKey: 'untouched' })
    const dbPath = join(created.workRoot, 'workflow.sqlite')
    const before = readFileSync(dbPath)
    await env.restart()
    const report = unwrap(await env.creation.reconcilePending())
    expect(report.scanned).toBe(0)
    expect(readFileSync(dbPath).equals(before)).toBe(true)
    expect(
      existsSync(
        join(env.workspaceDir, '.decision-flow', 'workflows', created.workflowId, 'workflow.sqlite')
      )
    ).toBe(true)
  })
})

describe('workflow creation: injected storage and state-transition fault branches', () => {
  it('recovers when container creation or destination inspection fails before any staging exists', async () => {
    const originalEnsure = env.tree.ensureWorkflowContainer.bind(env.tree)
    let failEnsure = 1
    env.tree.ensureWorkflowContainer = async (workspaceMainDir: string) => {
      if (failEnsure > 0) {
        failEnsure -= 1
        return {
          ok: false,
          error: appError('FILE_IO_FAILED', { operation: 'mkdir', reason: 'io_error' }),
        }
      }
      return originalEnsure(workspaceMainDir)
    }
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'container-fail' })
    )
    expectErrorCode(await env.creation.confirm(plan.token), 'FILE_IO_FAILED')
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('failed')
    expect(unwrap(env.global.workflowIndex.list())).toEqual([])
    expect(existsSync(plan.workRoot)).toBe(false)
    env.tree.ensureWorkflowContainer = originalEnsure
    expect(unwrap(await env.creation.confirm(plan.token)).workflowId).toBe(plan.workflowId)

    const originalVerify = env.tree.verifyPublishedTree.bind(env.tree)
    let failVerify = 1
    env.tree.verifyPublishedTree = async (input) => {
      if (failVerify > 0) {
        failVerify -= 1
        return { ok: false, error: appError('FILE_CHANGED', { reason: 'source_changed' }) }
      }
      return originalVerify(input)
    }
    const second = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'inspect-fail' })
    )
    expectErrorCode(await env.creation.confirm(second.token), 'FILE_CHANGED')
    expect(unwrap(env.global.workflowCreations.getByToken(second.token))?.state).toBe('failed')
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))).toBeNull()
    env.tree.verifyPublishedTree = originalVerify
    expect(unwrap(await env.creation.confirm(second.token)).workflowId).toBe(second.workflowId)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows')).sort()).toEqual(
      [plan.workflowId, second.workflowId].sort()
    )
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(2)
  }, 20_000)

  it('retries safely when staging evidence update or the publishing transition fails', async () => {
    const originalUpdate = env.global.workflowCreations.updateEvidence.bind(
      env.global.workflowCreations
    )
    let failUpdate = 1
    env.global.workflowCreations.updateEvidence = (input) => {
      if (failUpdate > 0) {
        failUpdate -= 1
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalUpdate(input)
    }
    const first = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'evidence-fail' })
    )
    expectErrorCode(await env.creation.confirm(first.token), 'PERSISTENCE_BUSY')
    const afterEvidence = unwrap(env.global.workflowCreations.getByToken(first.token))
    expect(afterEvidence).toMatchObject({
      state: 'pending',
      stagingId: null,
      publishManifestHash: null,
    })
    expect(
      readdirSync(join(env.workspaceDir, '.decision-flow', '.staging')).filter(
        (name) => name !== '.meta'
      )
    ).toEqual([])
    expect(existsSync(first.workRoot)).toBe(false)
    env.global.workflowCreations.updateEvidence = originalUpdate
    expect(unwrap(await env.creation.confirm(first.token)).workflowId).toBe(first.workflowId)

    const originalTransition = env.global.workflowCreations.transition.bind(
      env.global.workflowCreations
    )
    let failPublishing = 1
    env.global.workflowCreations.transition = (input) => {
      if (input.to === 'publishing' && failPublishing > 0) {
        failPublishing -= 1
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalTransition(input)
    }
    const second = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'publishing-fail' })
    )
    expectErrorCode(await env.creation.confirm(second.token), 'PERSISTENCE_BUSY')
    const afterTransition = unwrap(env.global.workflowCreations.getByToken(second.token))
    expect(afterTransition?.state).toBe('pending')
    expect(afterTransition?.stagingId).not.toBeNull()
    expect(afterTransition?.publishManifestHash).not.toBeNull()
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))).toBeNull()
    env.global.workflowCreations.transition = originalTransition
    expect(unwrap(await env.creation.confirm(second.token)).workflowId).toBe(second.workflowId)
    expect(unwrap(env.global.workflowCreations.getByToken(second.token))?.state).toBe('succeeded')
    expect(unwrap(env.global.workflowIndex.list())).toHaveLength(2)
    expect(readdirSync(join(env.workspaceDir, '.decision-flow', 'workflows')).sort()).toEqual(
      [first.workflowId, second.workflowId].sort()
    )
  }, 20_000)

  it('rejects a conflicting pre-existing locator and a forged path key, then succeeds once the conflict is gone', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'locator-conflict' })
    )
    const now = env.clock.now()
    const foreignRoot = join(env.tempDir, 'foreign-root')
    unwrap(
      env.global.workflowIndex.upsert({
        workflowId: plan.workflowId as never,
        workspaceId: 'other-workspace',
        rootPath: foreignRoot,
        pathKey: env.tree.pathKeyFor(foreignRoot),
        labelCache: 'Foreign label',
        lifecycleCache: 'completed',
        modifiedAtCache: now,
        lastOpenedAt: null,
        updatedAt: now,
      })
    )
    expectErrorCode(await env.creation.confirm(plan.token), 'DESTINATION_EXISTS')
    // The published target is kept for recovery; the foreign locator is not overwritten.
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(unwrap(env.global.workflowIndex.get(plan.workflowId as never))?.labelCache).toBe(
      'Foreign label'
    )
    expect(unwrap(env.global.workflowCreations.getByToken(plan.token))?.state).toBe('publishing')
    env.persistence.connection.run(
      'DELETE FROM workflow_index WHERE workflow_id = ?',
      plan.workflowId
    )
    const confirmed = unwrap(await env.creation.confirm(plan.token))
    expect(confirmed.alreadyExisted).toBe(true)
    expect(unwrap(env.global.workflowIndex.get(plan.workflowId as never))?.labelCache).toBe(
      BASE_BEGIN.title
    )

    // A path-key mismatch detected inside the final locator transaction rolls back and stays recoverable.
    const second = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'forged-path-key' })
    )
    const originalKeyFor = env.tree.pathKeyFor.bind(env.tree)
    let keyCalls = 0
    env.tree.pathKeyFor = (rootPath: string) => {
      keyCalls += 1
      if (keyCalls === 2) return 'forged-path-key'
      return originalKeyFor(rootPath)
    }
    expectErrorCode(await env.creation.confirm(second.token), 'PATH_UNSAFE')
    env.tree.pathKeyFor = originalKeyFor
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))).toBeNull()
    expect(unwrap(env.global.workflowCreations.getByToken(second.token))?.state).toBe('publishing')
    expect(unwrap(await env.creation.confirm(second.token)).workflowId).toBe(second.workflowId)
    expect(unwrap(env.global.workflowIndex.get(second.workflowId as never))?.rootPath).toBe(
      second.workRoot
    )
  }, 20_000)

  it('propagates workspace resolution, forged-root planning and draft-cleanup failures without corrupting published workflows', async () => {
    const plan = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'resolve-then-forged' })
    )
    const originalResolve = env.workspaces.resolve.bind(env.workspaces)
    env.workspaces.resolve = async () => ({
      ok: false,
      error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
    })
    expectErrorCode(await env.creation.confirm(plan.token), 'PERSISTENCE_BUSY')
    env.workspaces.resolve = originalResolve
    const originalPlanned = env.tree.plannedWorkflowRoot.bind(env.tree)
    env.tree.plannedWorkflowRoot = () => join(env.tempDir, 'forged-workflow-root')
    const forged = expectErrorCode(await env.creation.confirm(plan.token), 'PATH_UNSAFE')
    expect(forged.params).toEqual({ reason: 'forged_root' })
    env.tree.plannedWorkflowRoot = originalPlanned
    expect(existsSync(join(env.tempDir, 'forged-workflow-root'))).toBe(false)
    unwrap(await env.creation.confirm(plan.token))
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)

    const draft = unwrap(
      await env.creation.begin({ ...BASE_BEGIN, idempotencyKey: 'draft-delete-fails' })
    )
    env.clock.advance(60_000)
    const cutoff = env.clock.now()
    const originalDelete = env.global.workflowCreations.delete.bind(env.global.workflowCreations)
    let failDelete = 1
    env.global.workflowCreations.delete = (token: string) => {
      if (failDelete > 0) {
        failDelete -= 1
        return { ok: false, error: appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }) }
      }
      return originalDelete(token)
    }
    expectErrorCode(await env.creation.expireDrafts(cutoff), 'PERSISTENCE_BUSY')
    env.global.workflowCreations.delete = originalDelete
    expect(unwrap(await env.creation.expireDrafts(cutoff))).toBe(1)
    expect(unwrap(env.global.workflowCreations.getByToken(draft.token))).toBeNull()
    expect(existsSync(join(plan.workRoot, 'workflow.sqlite'))).toBe(true)
    expect(unwrap(env.global.workflowIndex.get(plan.workflowId as never))?.rootPath).toBe(
      plan.workRoot
    )
  }, 20_000)
})
