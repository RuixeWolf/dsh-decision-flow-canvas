import { deriveEdges } from '../../domain/edges.js'
import { appError, type AppResult } from '../../shared/errors/index.js'
import type { NodeId, WorkflowId } from '../../shared/ids.js'
import type {
  BoardEdgeDto,
  BoardNodeDto,
  BoardProjectionDto,
  GetNodeDetailRequest,
  GetSessionStatusesRequest,
  ListWorkflowsResult,
  NativeBindingState,
  NodeDetailDto,
  NodeSessionDto,
  NodeSessionStatusDto,
  OpenWorkflowRequest,
  SessionStatusesResult,
  StageDto,
} from '../../shared/remote/workflow.js'
import { ok } from '../../shared/result.js'
import type { NativeSessionStatusKind, ReadOnlyPosture } from '../../shared/vocabulary.js'
import type {
  AuditEventRecord,
  NodeRecord,
  SessionBindingRecord,
  StageRecord,
  WorkflowRecord,
} from '../persistence/models.js'
import type { Clock } from '../ports/clock.js'
import type { FoundationHostPort, FoundationSessionSummary } from '../ports/foundation-host.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type {
  GlobalRepositories,
  WorkflowDatabasePort,
  WorkflowDatabaseSession,
} from '../ports/workflow-database.js'

export interface WorkflowQueryServiceDeps {
  readonly global: GlobalRepositories
  readonly workflowDatabase: WorkflowDatabasePort
  readonly host: FoundationHostPort
  readonly clock: Clock
  readonly ids: IdGenerator
}

function bindingStateFor(
  node: Pick<NodeRecord, 'workflowId' | 'id' | 'nativeSessionId'>,
  bindings: ReadonlyMap<string, SessionBindingRecord>
): NativeBindingState {
  if (node.nativeSessionId === null) return 'unbound'
  const binding = bindings.get(node.nativeSessionId)
  if (binding === undefined) return 'unverified'
  if (binding.workflowId !== node.workflowId || binding.nodeId !== node.id) return 'unverified'
  return binding.state === 'committed' ? 'bound' : 'reserved'
}

function mapBoardNode(
  node: NodeRecord,
  preferredNodeId: NodeId | null,
  bindings: ReadonlyMap<string, SessionBindingRecord>
): BoardNodeDto {
  return {
    nodeId: node.id,
    groupId: node.groupId,
    stageId: node.stageId,
    parentNodeId: node.parentNodeId,
    sourceNodeId: node.sourceNodeId,
    title: node.title,
    goal: node.goal,
    constraints: [...node.constraints],
    copyMode: node.copyMode,
    phase: node.phase,
    health: node.health,
    preferred: preferredNodeId === node.id,
    nativeSessionId: node.nativeSessionId,
    nativeBinding: bindingStateFor(node, bindings),
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
  }
}

function mapStage(stage: StageRecord): StageDto {
  return { stageId: stage.id, name: stage.name, orderIndex: stage.orderIndex }
}

/**
 * Read models of the workflow board, node detail and native Session status
 * (task 4.1). Listing uses only the global locator cache and never opens
 * Workflow databases; opening one workflow migrates only that database and
 * refreshes its cache from authoritative rows.
 */
export class WorkflowQueryService {
  readonly #global: GlobalRepositories
  readonly #workflowDatabase: WorkflowDatabasePort
  readonly #host: FoundationHostPort
  readonly #clock: Clock
  readonly #ids: IdGenerator

  constructor(deps: WorkflowQueryServiceDeps) {
    this.#global = deps.global
    this.#workflowDatabase = deps.workflowDatabase
    this.#host = deps.host
    this.#clock = deps.clock
    this.#ids = deps.ids
  }

  async listWorkflows(): Promise<AppResult<ListWorkflowsResult>> {
    const listed = this.#global.workflowIndex.list()
    if (!listed.ok) return listed
    return ok({
      workflows: listed.value.map((record) => ({
        workflowId: record.workflowId,
        workspaceId: record.workspaceId,
        title: record.labelCache,
        lifecycle: record.lifecycleCache,
        modifiedAt: record.modifiedAtCache,
        lastOpenedAt: record.lastOpenedAt,
        updatedAt: record.updatedAt,
      })),
    })
  }

  async #loadBindings(): Promise<AppResult<ReadonlyMap<string, SessionBindingRecord>>> {
    const bindings = this.#global.sessionBindings.list()
    if (!bindings.ok) return bindings
    const map = new Map<string, SessionBindingRecord>()
    for (const binding of bindings.value) map.set(binding.nativeSessionId, binding)
    return ok(map)
  }

  async openWorkflow(input: OpenWorkflowRequest): Promise<AppResult<BoardProjectionDto>> {
    const workflowId = input.workflowId as WorkflowId
    const index = this.#global.workflowIndex.get(workflowId)
    if (!index.ok) return index
    if (index.value === null || index.value.workspaceId !== input.workspaceId) {
      return { ok: false, error: appError('WORKFLOW_NOT_FOUND', { workflowId: input.workflowId }) }
    }
    const opened = await this.#workflowDatabase.openExisting(index.value.rootPath)
    if (!opened.ok) return opened
    const session = opened.value
    try {
      const workflowResult = session.workflow.getWorkflow(workflowId)
      if (!workflowResult.ok) return workflowResult
      const workflow = workflowResult.value
      if (workflow === null || workflow.workspaceId !== input.workspaceId) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
        }
      }
      const stages = session.workflow.listStages(workflowId)
      if (!stages.ok) return stages
      const nodes = session.workflow.listNodes(workflowId)
      if (!nodes.ok) return nodes
      const groups = session.workflow.listCandidateGroups(workflowId)
      if (!groups.ok) return groups
      const bindings = await this.#loadBindings()
      if (!bindings.ok) return bindings
      const preferredByGroup = new Map<string, NodeId | null>()
      for (const group of groups.value) preferredByGroup.set(group.id, group.preferredNodeId)
      const boardNodes = nodes.value.map((node) =>
        mapBoardNode(node, preferredByGroup.get(node.groupId) ?? null, bindings.value)
      )
      const edgesResult = deriveEdges(
        nodes.value.map((node) => ({
          id: node.id,
          parentNodeId: node.parentNodeId,
          sourceNodeId: node.sourceNodeId,
        }))
      )
      if (!edgesResult.ok) return edgesResult
      const edges: BoardEdgeDto[] = edgesResult.value.map((edge) => ({
        id: edge.id,
        from: edge.from,
        to: edge.to,
        kind: edge.kind,
      }))
      const root =
        nodes.value.find((node) => node.parentNodeId === null && node.sourceNodeId === null) ?? null
      let modifiedAt: string = workflow.updatedAt
      for (const node of nodes.value) {
        if (node.updatedAt > modifiedAt) modifiedAt = node.updatedAt
      }
      const now = this.#clock.now()
      const refreshed = this.#global.workflowIndex.updateCache(
        workflowId,
        {
          labelCache: workflow.title,
          lifecycleCache: workflow.lifecycle,
          modifiedAtCache: modifiedAt as WorkflowRecord['updatedAt'],
          lastOpenedAt: now,
        },
        now
      )
      if (!refreshed.ok) return refreshed
      return ok({
        workflow: {
          workflowId: workflow.id,
          workspaceId: workflow.workspaceId,
          title: workflow.title,
          description: workflow.description,
          implementationMode: workflow.implementationMode,
          acceptanceMode: workflow.acceptanceMode,
          lifecycle: workflow.lifecycle,
          revision: workflow.revision,
          createdAt: workflow.createdAt,
          updatedAt: workflow.updatedAt,
          modifiedAt: modifiedAt as WorkflowRecord['updatedAt'],
          workRoot: index.value.rootPath,
        },
        stages: stages.value.map(mapStage),
        nodes: boardNodes,
        edges,
        rootNodeId: root?.id ?? null,
      })
    } finally {
      session.close()
    }
  }

  async #computeStatuses(
    session: WorkflowDatabaseSession,
    workflowId: WorkflowId,
    nodes: readonly NodeRecord[],
    bindings: ReadonlyMap<string, SessionBindingRecord>
  ): Promise<AppResult<ReadonlyMap<string, NodeSessionDto>>> {
    const result = new Map<string, NodeSessionDto>()
    const boundNodes = nodes.filter((node) => node.nativeSessionId !== null)
    if (boundNodes.length === 0) {
      for (const node of nodes) {
        result.set(node.id, {
          nativeSessionId: null,
          binding: 'unbound',
          status: 'unbound',
          available: false,
          readOnly: 'unverified',
          drift: false,
        })
      }
      return ok(result)
    }
    const listed = await this.#host.listSessions()
    let byId: Map<string, FoundationSessionSummary> | null = null
    if (listed.ok) {
      byId = new Map<string, FoundationSessionSummary>()
      for (const summary of listed.value) byId.set(summary.sessionId, summary)
    }
    for (const node of nodes) {
      const binding = bindingStateFor(node, bindings)
      if (node.nativeSessionId === null) {
        result.set(node.id, {
          nativeSessionId: null,
          binding: 'unbound',
          status: 'unbound',
          available: false,
          readOnly: 'unverified',
          drift: false,
        })
        continue
      }
      const nativeSessionId: string = node.nativeSessionId
      if (byId === null) {
        result.set(node.id, {
          nativeSessionId,
          binding,
          status: 'unknown',
          available: false,
          readOnly: 'unverified',
          drift: false,
        })
        continue
      }
      const summary = byId.get(nativeSessionId)
      if (summary === undefined) {
        result.set(node.id, {
          nativeSessionId,
          binding,
          status: 'missing',
          available: false,
          readOnly: 'unverified',
          drift: false,
        })
        if (node.health !== 'native_missing') {
          const fresh = session.workflow.getNode(node.id)
          if (!fresh.ok) return fresh
          if (fresh.value !== null && fresh.value.health !== 'native_missing') {
            const audit: AuditEventRecord = {
              id: this.#ids.next('auditEvent'),
              workflowId,
              nodeId: node.id,
              operationId: null,
              actor: 'system:session-status',
              action: 'native_session_marked_missing',
              beforeRef: fresh.value.health,
              afterRef: 'native_missing',
              details: { nativeSessionId, source: 'host_list_absent' },
              timestamp: this.#clock.now(),
            }
            const updated = session.workflow.updateNodeWithAudit(
              node.id,
              fresh.value.revision,
              { health: 'native_missing' },
              this.#clock.now(),
              audit
            )
            if (!updated.ok) return updated
          }
        }
        continue
      }
      let status: NativeSessionStatusKind
      let readOnly: ReadOnlyPosture = 'unverified'
      if (!summary.agentAvailable) {
        status = 'cold'
      } else {
        const state = await this.#host.readSessionState(nativeSessionId)
        if (!state.ok) {
          status = 'unknown'
        } else if (state.value.pendingInput.length > 0) {
          status = 'waiting_input'
        } else if (state.value.running) {
          status = 'running'
        } else if (state.value.active) {
          status = 'idle'
        } else {
          status = 'unknown'
        }
        if (status !== 'unknown') {
          const posture = await this.#host.readSessionPosture(nativeSessionId)
          readOnly = posture.ok ? posture.value : 'unverified'
        }
      }
      const available =
        status === 'cold' || status === 'idle' || status === 'running' || status === 'waiting_input'
      result.set(node.id, {
        nativeSessionId,
        binding,
        status,
        available,
        readOnly,
        drift: readOnly === 'not_read_only',
      })
    }
    return ok(result)
  }

  async getSessionStatuses(
    input: GetSessionStatusesRequest
  ): Promise<AppResult<SessionStatusesResult>> {
    const workflowId = input.workflowId as WorkflowId
    const index = this.#global.workflowIndex.get(workflowId)
    if (!index.ok) return index
    if (index.value === null || index.value.workspaceId !== input.workspaceId) {
      return { ok: false, error: appError('WORKFLOW_NOT_FOUND', { workflowId: input.workflowId }) }
    }
    const opened = await this.#workflowDatabase.openExisting(index.value.rootPath)
    if (!opened.ok) return opened
    const session = opened.value
    try {
      const nodes = session.workflow.listNodes(workflowId)
      if (!nodes.ok) return nodes
      const byId = new Map(nodes.value.map((node) => [node.id as string, node]))
      const requested: NodeRecord[] = []
      const seen = new Set<string>()
      for (const rawId of input.nodeIds) {
        if (seen.has(rawId)) continue
        seen.add(rawId)
        const node = byId.get(rawId)
        if (node === undefined)
          return { ok: false, error: appError('NODE_NOT_FOUND', { nodeId: rawId }) }
        requested.push(node)
      }
      const bindings = await this.#loadBindings()
      if (!bindings.ok) return bindings
      const statuses = await this.#computeStatuses(session, workflowId, requested, bindings.value)
      if (!statuses.ok) return statuses
      const output: NodeSessionStatusDto[] = []
      for (const node of requested) {
        const status = statuses.value.get(node.id)
        if (status !== undefined) output.push({ nodeId: node.id, ...status })
      }
      return ok({ statuses: output })
    } finally {
      session.close()
    }
  }

  async getNodeDetail(input: GetNodeDetailRequest): Promise<AppResult<NodeDetailDto>> {
    const workflowId = input.workflowId as WorkflowId
    const index = this.#global.workflowIndex.get(workflowId)
    if (!index.ok) return index
    if (index.value === null || index.value.workspaceId !== input.workspaceId) {
      return { ok: false, error: appError('WORKFLOW_NOT_FOUND', { workflowId: input.workflowId }) }
    }
    const opened = await this.#workflowDatabase.openExisting(index.value.rootPath)
    if (!opened.ok) return opened
    const session = opened.value
    try {
      const nodeResult = session.workflow.getNode(input.nodeId as NodeId)
      if (!nodeResult.ok) return nodeResult
      const node = nodeResult.value
      if (node === null || node.workflowId !== input.workflowId) {
        return { ok: false, error: appError('NODE_NOT_FOUND', { nodeId: input.nodeId }) }
      }
      const groups = session.workflow.listCandidateGroups(workflowId)
      if (!groups.ok) return groups
      const stages = session.workflow.listStages(workflowId)
      if (!stages.ok) return stages
      const bindings = await this.#loadBindings()
      if (!bindings.ok) return bindings
      const group = groups.value.find((candidate) => candidate.id === node.groupId) ?? null
      const boardNode = mapBoardNode(node, group?.preferredNodeId ?? null, bindings.value)
      const statuses = await this.#computeStatuses(session, workflowId, [node], bindings.value)
      if (!statuses.ok) return statuses
      const status = statuses.value.get(node.id)
      if (status === undefined) {
        return { ok: false, error: appError('NODE_NOT_FOUND', { nodeId: input.nodeId }) }
      }
      const stage = stages.value.find((candidate) => candidate.id === node.stageId) ?? null
      return ok({
        node: boardNode,
        stageName: stage?.name ?? null,
        session: status,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt as NodeDetailDto['updatedAt'],
        guardNotice: 'p2_not_p4_guard',
      })
    } finally {
      session.close()
    }
  }
}
