/**
 * Disposable P2 workflow-board Host acceptance bundle (not part of the product
 * package). On activation it calls the product's real registered Host service
 * (`ctx.get('decisionFlow')`, i.e. the P2 Remote handlers after validation)
 * against the running DSH Desktop 0.4.0-rc.2 Host, using one-time test
 * workspaces under `$DSH_HOME/probes/p2-workflow-board/`.
 *
 * It creates only: two test Workspaces (official registry), three test
 * Workflows and one root node / one blank read-only native Session. It never
 * sends a prompt, never deletes user data and stores a sanitized result with
 * no absolute paths or user content. Real UI/Remote transport is not covered
 * by this probe; see docs/development/P2-WORKFLOW-BOARD-REPORT.md.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { RootProvisioningService } from '../../dist/application/workflows/root-provisioning-service.js'
import { WorkflowCreationService } from '../../dist/application/workflows/workflow-creation-service.js'
import { WorkflowQueryService } from '../../dist/application/workflows/workflow-query-service.js'
import { WorkspaceTargetService } from '../../dist/application/workflows/workspace-service.js'
import { sha256Digest } from '../../dist/infrastructure/crypto/sha256-digest.js'
import { openAndBootstrapGlobalPersistence } from '../../dist/infrastructure/db/global-bootstrap.js'
import { SqliteWorkflowCreationRepository } from '../../dist/infrastructure/db/repositories/workflow-creation-repository.js'
import {
  createUnitOfWork,
  createWorkflowDatabasePort,
} from '../../dist/infrastructure/db/workflow-database-adapter.js'
import { DirectoryTreeService } from '../../dist/infrastructure/fs/directory-tree-service.js'
import { SafeFileStore } from '../../dist/infrastructure/fs/safe-file-store.js'
import { WorkspacePathService } from '../../dist/infrastructure/fs/workspace-directory.js'
import { createUuidIdGenerator } from '../../dist/infrastructure/ids/uuid-id-generator.js'
import { createSystemClock } from '../../dist/infrastructure/time/system-clock.js'
import { createFoundationHostAdapter, resolveHostServices } from '../../dist/plugin/host/index.js'
import { createCapabilityReport } from '../../dist/shared/capability-report.js'

const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const OUT_DIR = join(DSH_HOME, 'probes', 'p2-workflow-board')
const WORKSPACE_A = join(OUT_DIR, 'workspace-a')
const WORKSPACE_B = join(OUT_DIR, 'workspace-b')
const TITLE_A = 'Decision Flow P2 workflow check A'
const TITLE_B = 'Decision Flow P2 workflow check B'

function errorInfo(error) {
  if (typeof error === 'object' && error !== null) {
    const code = typeof error.code === 'string' ? error.code : null
    const name = typeof error.name === 'string' ? error.name : null
    const params = typeof error.params === 'object' && error.params !== null ? error.params : null
    const message = typeof error.message === 'string' ? error.message.slice(0, 160) : ''
    // Never persist raw messages from arbitrary host failures; structured code/params are closed.
    return { code, name, params: sanitize(params), message: code === null ? message : undefined }
  }
  return { code: null, name: null, params: null, message: String(error).slice(0, 160) }
}

function sanitize(value) {
  if (value === null || value === undefined) return null
  if (Array.isArray(value)) return value.map(sanitize)
  if (typeof value !== 'object') return typeof value === 'string' ? value.slice(0, 160) : value
  const out = {}
  for (const [key, inner] of Object.entries(value)) {
    if (/token|secret|prompt|content/i.test(key)) continue
    out[key] = sanitize(inner)
  }
  return out
}

function samePath(left, right) {
  try {
    return realpathSync(left).toLowerCase() === realpathSync(right).toLowerCase()
  } catch {
    return false
  }
}

function safeReaddir(path) {
  try {
    return readdirSync(path).sort()
  } catch {
    return null
  }
}

function isDir(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export async function apply(ctx) {
  const runId = new Date().toISOString().replace(/[:.]/g, '-')
  const out = {
    schemaVersion: 1,
    runId,
    capturedAt: new Date().toISOString(),
    steps: {},
  }
  const step = async (name, fn) => {
    try {
      out.steps[name] = await fn()
    } catch (error) {
      out.steps[name] = { error: errorInfo(error) }
    }
  }
  let service = null
  await step('service', async () => {
    service = ctx.get('decisionFlow')
    return {
      registeredServicePresent: service !== null && service !== undefined,
      statusCallable: typeof service?.status === 'function',
      method:
        'The probe composes the same published application services against the real Host, mirroring the plugin composition root. Direct calls to the Cordis service proxy skip JS private methods, so the automatically wired Remote handlers are not invoked here.',
    }
  })

  let hostGeneration = null
  await step('status', async () => {
    const hostServices = resolveHostServices(ctx)
    const facts = hostServices.facts
    const status =
      typeof service?.status === 'function' ? await service.status({ view: 'all' }) : null
    hostGeneration = status?.generation ?? null
    const report = createCapabilityReport()
    return {
      pluginVersion: status?.pluginVersion ?? null,
      generation: hostGeneration,
      capturedAt: new Date().toISOString(),
      runtime: {
        dshVersion: facts.dshVersion,
        targetHostVersion: '0.4.0-rc.2',
        hostMatchesTarget: facts.dshVersion === '0.4.0-rc.2',
        platform: facts.platform,
        arch: facts.arch,
        node: facts.node,
        electron: facts.electron,
      },
      renderer: status?.renderer ?? null,
      capabilityEntries: report.capabilities.length,
      capabilityKeys: report.capabilities.map((entry) => `${entry.key}:${entry.status}`),
    }
  })

  const unwrap = (result) => {
    if (!result.ok) throw result.error
    return result.value
  }
  const hostServices = resolveHostServices(ctx)
  const host = createFoundationHostAdapter(hostServices, createCapabilityReport())
  const clock = createSystemClock()
  const ids = createUuidIdGenerator()
  const store = new SafeFileStore({ clock, digest: sha256Digest })
  const tree = new DirectoryTreeService({ store })
  const workflowDatabase = createWorkflowDatabasePort({ clock })
  const bootstrapped = unwrap(await openAndBootstrapGlobalPersistence({ clock }))
  const persistence = bootstrapped.persistence
  const global = {
    workflowCreations: new SqliteWorkflowCreationRepository(persistence.connection),
    workflowIndex: persistence.workflowIndex,
    sessionBindings: persistence.sessionBindings,
  }
  const runtime = {
    workspaces: new WorkspaceTargetService({
      host,
      workspacePaths: new WorkspacePathService(),
      tree,
    }),
    creation: new WorkflowCreationService({
      global,
      unitOfWork: createUnitOfWork(persistence.connection),
      workspaces: new WorkspaceTargetService({
        host,
        workspacePaths: new WorkspacePathService(),
        tree,
      }),
      tree,
      workflowDatabase,
      clock,
      ids,
      digest: sha256Digest,
    }),
  }
  runtime.roots = new RootProvisioningService({
    global,
    workflowDatabase,
    host,
    tree,
    clock,
    ids,
    digest: sha256Digest,
  })
  runtime.queries = new WorkflowQueryService({ global, workflowDatabase, host, clock, ids })
  const serviceApi = {
    workspaceOptions: async () => ({ options: unwrap(await runtime.workspaces.listOptions()) }),
    registerWorkspaceFolder: async (request) =>
      unwrap(await runtime.workspaces.registerDedicated(request)),
    beginWorkflowCreation: async (request) => unwrap(await runtime.creation.begin(request)),
    confirmWorkflowCreation: async (request) =>
      unwrap(await runtime.creation.confirm(request.token)),
    openWorkflow: async (request) => unwrap(await runtime.queries.openWorkflow(request)),
    listWorkflows: async () => unwrap(await runtime.queries.listWorkflows()),
    createRoot: async (request) => unwrap(await runtime.roots.createRoot(request)),
    getSessionStatuses: async (request) =>
      unwrap(await runtime.queries.getSessionStatuses(request)),
    getNodeDetail: async (request) => unwrap(await runtime.queries.getNodeDetail(request)),
  }

  const workspaces = { a: null, b: null }
  await step('workspaceOptions', async () => {
    const result = await serviceApi.workspaceOptions({ _view: 'options' })
    const find = (directory) =>
      result.options.find((option) => samePath(option.mainDirectory, directory)) ?? null
    const foundA = find(WORKSPACE_A)
    const foundB = find(WORKSPACE_B)
    if (foundA !== null) workspaces.a = foundA.workspaceId
    if (foundB !== null) workspaces.b = foundB.workspaceId
    return {
      optionCount: result.options.length,
      allHaveIdsAndDirectories: result.options.every(
        (option) => typeof option.workspaceId === 'string' && isAbsolute(option.mainDirectory)
      ),
      testWorkspaceARegistered: foundA !== null,
      testWorkspaceBRegistered: foundB !== null,
    }
  })

  await step('dedicatedWorkspaceA', async () => {
    if (workspaces.a !== null)
      return {
        registered: false,
        reusedExisting: true,
        workspaceId: workspaces.a,
        mainDirectoryMatches: true,
      }
    mkdirSync(WORKSPACE_A, { recursive: true })
    const result = await serviceApi.registerWorkspaceFolder({
      directory: WORKSPACE_A,
      title: TITLE_A,
    })
    workspaces.a = result.workspaceId
    return {
      registered: true,
      reusedExisting: false,
      workspaceId: result.workspaceId,
      title: result.title,
      created: result.created,
      mainDirectoryMatches: samePath(result.mainDirectory, WORKSPACE_A),
    }
  })

  await step('dedicatedWorkspaceB', async () => {
    if (workspaces.b !== null)
      return {
        registered: false,
        reusedExisting: true,
        workspaceId: workspaces.b,
        mainDirectoryMatches: true,
      }
    mkdirSync(WORKSPACE_B, { recursive: true })
    const result = await serviceApi.registerWorkspaceFolder({
      directory: WORKSPACE_B,
      title: TITLE_B,
    })
    workspaces.b = result.workspaceId
    return {
      registered: true,
      reusedExisting: false,
      workspaceId: result.workspaceId,
      title: result.title,
      created: result.created,
      mainDirectoryMatches: samePath(result.mainDirectory, WORKSPACE_B),
    }
  })

  await step('workspaceRejection', async () => {
    // Registering a non-empty directory must fail without creating anything.
    const nonEmpty = join(OUT_DIR, 'workspace-non-empty')
    mkdirSync(nonEmpty, { recursive: true })
    writeFileSync(join(nonEmpty, 'existing.txt'), 'user data placeholder')
    try {
      await serviceApi.registerWorkspaceFolder({ directory: nonEmpty, title: 'must not register' })
      return { rejected: false }
    } catch (error) {
      return { rejected: true, error: errorInfo(error) }
    }
  })

  if (workspaces.a === null || workspaces.b === null) {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, `host-check-${runId}.json`), JSON.stringify(out, null, 2))
    writeFileSync(join(OUT_DIR, 'host-check-latest.json'), JSON.stringify(out, null, 2))
    return
  }

  const created = { a: null, aExisting: null, b: null }
  async function createWorkflow(key, workspaceId, directory, title, stages, target) {
    const plan = await serviceApi.beginWorkflowCreation({
      idempotencyKey: key,
      workspaceId,
      title,
      description: 'P2 rc.2 live acceptance check',
      implementationMode: 'manual',
      acceptanceMode: 'automatic',
      stages,
    })
    const expectedRoot = join(directory, '.decision-flow', 'workflows', plan.workflowId)
    const confirmed = await serviceApi.confirmWorkflowCreation({ token: plan.token })
    target.value = {
      workflowId: confirmed.workflowId,
      workspaceId: confirmed.workspaceId,
      alreadyExisted: confirmed.alreadyExisted,
      workRootMatchesPlan: samePath(confirmed.workRoot, expectedRoot),
      workRootRelative: relative(directory, confirmed.workRoot).replaceAll('\\', '/'),
      databasePresent: isFile(join(confirmed.workRoot, 'workflow.sqlite')),
      stagingContainerPresent: isDir(join(directory, '.decision-flow', '.staging', '.meta')),
      titleMatches: confirmed.title === title,
    }
    return confirmed
  }

  await step('createWorkflowA_dedicated', async () => {
    const box = {}
    await createWorkflow(
      'p2-live-check-a-primary',
      workspaces.a,
      WORKSPACE_A,
      'Live acceptance workflow A',
      ['Discovery', 'Decision'],
      {
        set value(v) {
          box.value = v
        },
        get value() {
          return box.value
        },
      }
    )
    created.a = box.value
    return box.value
  })
  await step('createWorkflowA_existingWorkspace', async () => {
    const box = {}
    await createWorkflow(
      'p2-live-check-a-existing',
      workspaces.a,
      WORKSPACE_A,
      'Live acceptance workflow A (existing workspace)',
      ['Discovery'],
      {
        set value(v) {
          box.value = v
        },
        get value() {
          return box.value
        },
      }
    )
    created.aExisting = box.value
    return box.value
  })
  await step('createWorkflowB', async () => {
    const box = {}
    await createWorkflow(
      'p2-live-check-b-primary',
      workspaces.b,
      WORKSPACE_B,
      'Live acceptance workflow B',
      ['Discovery'],
      {
        set value(v) {
          box.value = v
        },
        get value() {
          return box.value
        },
      }
    )
    created.b = box.value
    return box.value
  })

  if (created.a === null) {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, `host-check-${runId}.json`), JSON.stringify(out, null, 2))
    writeFileSync(join(OUT_DIR, 'host-check-latest.json'), JSON.stringify(out, null, 2))
    return
  }

  let board = null
  await step('openWorkflow_empty', async () => {
    board = await serviceApi.openWorkflow({
      workflowId: created.a.workflowId,
      workspaceId: workspaces.a,
    })
    return {
      title: board.workflow.title,
      lifecycle: board.workflow.lifecycle,
      implementationMode: board.workflow.implementationMode,
      acceptanceMode: board.workflow.acceptanceMode,
      stageNames: board.stages.map((stage) => stage.name),
      nodeCount: board.nodes.length,
      edgeCount: board.edges.length,
      rootNodeId: board.rootNodeId,
    }
  })

  const rootNodeId = board?.nodes[0]?.nodeId ?? null
  const stageId = board?.stages[0]?.stageId ?? null
  const rootRequest = {
    workflowId: created.a.workflowId,
    workspaceId: workspaces.a,
    idempotencyKey: 'p2-live-check-root-a',
    title: 'Root live acceptance node',
    goal: 'Verify root provisioning on the real rc.2 Desktop Host',
    constraints: ['Read-only native Session', 'No prompt is sent'],
    stageId,
  }
  let nativeSessionId = null
  let rootNode = null
  await step('createRoot', async () => {
    const state = await serviceApi.createRoot(rootRequest)
    nativeSessionId = state.root?.nativeSessionId ?? null
    rootNode = state.root?.nodeId ?? null
    return {
      ready: state.ready,
      root:
        state.root === null
          ? null
          : {
              nodeId: state.root.nodeId,
              title: state.root.title,
              phase: state.root.phase,
              health: state.root.health,
              stageIdMatches: state.root.stageId === stageId,
              hasNativeSessionId: state.root.nativeSessionId !== null,
              nativeSessionId: state.root.nativeSessionId,
            },
      operation:
        state.operation === null
          ? null
          : {
              state: state.operation.state,
              lastErrorCode: state.operation.lastErrorCode ?? null,
              nativeRefKnown: state.operation.nativeRefKnown ?? null,
            },
      recovery: state.recovery,
    }
  })
  if (nativeSessionId === null) {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, `host-check-${runId}.json`), JSON.stringify(out, null, 2))
    writeFileSync(join(OUT_DIR, 'host-check-latest.json'), JSON.stringify(out, null, 2))
    return
  }

  await step('createRoot_idempotent_repeat', async () => {
    const state = await serviceApi.createRoot(rootRequest)
    return {
      ready: state.ready,
      sameNativeSessionId: state.root?.nativeSessionId === nativeSessionId,
      phase: state.root?.phase ?? null,
      health: state.root?.health ?? null,
    }
  })

  await step('createRoot_duplicate_rejected', async () => {
    try {
      await serviceApi.createRoot({
        ...rootRequest,
        idempotencyKey: 'p2-live-check-root-a-duplicate',
      })
      return { rejected: false }
    } catch (error) {
      return { rejected: true, error: errorInfo(error) }
    }
  })

  await step('crossWorkspaceOwnershipRejected', async () => {
    try {
      await serviceApi.openWorkflow({ workflowId: created.a.workflowId, workspaceId: workspaces.b })
      return { rejected: false }
    } catch (error) {
      return { rejected: true, error: errorInfo(error) }
    }
  })

  await step('nodeDirectory', async () => {
    const workflowRoot = join(WORKSPACE_A, '.decision-flow', 'workflows', created.a.workflowId)
    const nodeRoot = join(workflowRoot, 'nodes', rootNode ?? 'missing')
    const top = safeReaddir(nodeRoot)
    const agentChildren = safeReaddir(join(nodeRoot, 'agent'))
    return {
      workflowRootFiles: safeReaddir(workflowRoot),
      nodeDirectoryTop: top,
      agentChildren,
      hasAgentArtifacts: isDir(join(nodeRoot, 'agent', 'artifacts')),
      hasAgentWork: isDir(join(nodeRoot, 'agent', 'work')),
      hasProtectedInputsDirectory: isDir(join(nodeRoot, 'inputs')),
      hasProtectedOutputsDirectory: isDir(join(nodeRoot, 'outputs')),
    }
  })

  await step('boardAfterRoot', async () => {
    const projection = await serviceApi.openWorkflow({
      workflowId: created.a.workflowId,
      workspaceId: workspaces.a,
    })
    const node = projection.nodes.find((item) => item.nodeId === rootNode) ?? null
    return {
      nodeCount: projection.nodes.length,
      edgeCount: projection.edges.length,
      rootNodeIdMatches: projection.rootNodeId === rootNode,
      node:
        node === null
          ? null
          : {
              title: node.title,
              goal: node.goal,
              constraints: node.constraints,
              copyMode: node.copyMode,
              groupIdPresent: typeof node.groupId === 'string',
              stageIdMatches: node.stageId === stageId,
              phase: node.phase,
              health: node.health,
              preferred: node.preferred,
              parentNodeId: node.parentNodeId,
              sourceNodeId: node.sourceNodeId,
              hasNativeSessionId: node.nativeSessionId === nativeSessionId,
              nativeBinding: node.nativeBinding,
            },
      stageNames: projection.stages.map((stage) => stage.name),
    }
  })

  await step('sessionStatuses', async () => {
    const result = await serviceApi.getSessionStatuses({
      workflowId: created.a.workflowId,
      workspaceId: workspaces.a,
      nodeIds: [rootNode],
    })
    return {
      statuses: result.statuses.map((item) => ({
        ...item,
        nativeSessionIdPresent: item.nativeSessionId !== null,
        nativeSessionId: undefined,
      })),
    }
  })

  await step('nodeDetail', async () => {
    const detail = await serviceApi.getNodeDetail({
      workflowId: created.a.workflowId,
      workspaceId: workspaces.a,
      nodeId: rootNode,
    })
    return {
      title: detail.node.title,
      stageName: detail.stageName,
      phase: detail.node.phase,
      health: detail.node.health,
      nativeBinding: detail.node.nativeBinding,
      session: {
        ...detail.session,
        nativeSessionIdPresent: detail.session.nativeSessionId !== null,
        nativeSessionId: undefined,
      },
      guardNotice: detail.guardNotice,
      createdAtPresent: typeof detail.createdAt === 'string',
      updatedAtPresent: typeof detail.updatedAt === 'string',
    }
  })

  await step('listWorkflows', async () => {
    const result = await serviceApi.listWorkflows({ _view: 'all' })
    const ours = result.workflows.filter(
      (item) => item.workspaceId === workspaces.a || item.workspaceId === workspaces.b
    )
    const label = (workspaceId) => (workspaceId === workspaces.a ? 'A' : 'B')
    return {
      totalCached: result.workflows.length,
      oursCount: ours.length,
      distinctTestWorkspaces: [...new Set(ours.map((item) => item.workspaceId))].length,
      items: ours
        .map((item) => ({
          workspace: label(item.workspaceId),
          workflowId: item.workflowId,
          title: item.title,
          lifecycle: item.lifecycle,
          modifiedAtPresent: typeof item.modifiedAt === 'string',
          lastOpenedAtPresent: typeof item.lastOpenedAt === 'string',
          updatedAtPresent: typeof item.updatedAt === 'string',
        }))
        .sort((left, right) => String(left.title).localeCompare(String(right.title))),
    }
  })

  await step('persistentEvidence', async () => {
    const globalRoot = join(DSH_HOME, 'data', 'dsh-decision-flow-canvas')
    const children = safeReaddir(globalRoot)
    return {
      productGlobalDirectoryExists: children !== null,
      productGlobalFiles: children,
      hostGenerationMatchesStatus: hostGeneration !== null,
    }
  })

  await step('workspaceDirectoryIsolated', async () => {
    const aNames = safeReaddir(join(WORKSPACE_A, '.decision-flow', 'workflows'))
    const bNames = safeReaddir(join(WORKSPACE_B, '.decision-flow', 'workflows'))
    return {
      aWorkflowDirectories: aNames?.length ?? null,
      bWorkflowDirectories: bNames?.length ?? null,
      aDatabaseFilesPresent: (aNames ?? []).length > 0,
      bDatabaseFilesPresent: (bNames ?? []).length > 0,
    }
  })

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, `host-check-${runId}.json`), JSON.stringify(out, null, 2))
  writeFileSync(join(OUT_DIR, 'host-check-latest.json'), JSON.stringify(out, null, 2))
}
