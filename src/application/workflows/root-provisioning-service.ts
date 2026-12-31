import {
  assertWorkflowAllowsNewWork,
  transitionNodePhase,
  type NodeStatus,
} from '../../domain/state.js'
import type { JsonObject, JsonValue } from '../../shared/canonical-json.js'
import {
  appError,
  toErrorDto,
  type AppError,
  type AppResult,
  type ErrorCode,
} from '../../shared/errors/index.js'
import type { NativeSessionId, NodeId, OperationId, StageId, WorkflowId } from '../../shared/ids.js'
import type {
  AdoptRootCandidateRequest,
  CreateRootRequest,
  ListRootCandidatesRequest,
  ReconcileRootRequest,
  RetryRootRequest,
  RootCandidateDto,
  RootNodeDto,
  RootOperationDto,
  RootRecoveryDto,
  RootStateDto,
} from '../../shared/remote/workflow.js'
import { ok } from '../../shared/result.js'
import {
  includesValue,
  ROOT_PROVISION_STAGES,
  type PausablePhase,
  type RootProvisionFailureReason,
  type RootProvisionStage,
} from '../../shared/vocabulary.js'
import type {
  AuditEventRecord,
  NodeRecord,
  OperationRecord,
  OperationResourceRef,
  WorkflowIndexRecord,
  WorkflowRecord,
} from '../persistence/models.js'
import { operationCallMarker, operationRequestDigest } from '../persistence/operation-markers.js'
import { SessionBindingCoordinator } from '../persistence/session-binding-coordinator.js'
import { SessionBindingReconciler } from '../persistence/session-binding-reconciler.js'
import type { Clock } from '../ports/clock.js'
import type { DigestPort } from '../ports/digest.js'
import type {
  FoundationHostPort,
  FoundationPreparationFailureReason,
} from '../ports/foundation-host.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type {
  GlobalRepositories,
  WorkflowDatabasePort,
  WorkflowDatabaseSession,
} from '../ports/workflow-database.js'
import {
  NODE_DIRECTORY_LAYOUT,
  nodeAgentEnclosureSegments,
  type WorkflowTreePort,
} from '../ports/workflow-tree.js'

export interface RootProvisioningServiceDeps {
  readonly global: GlobalRepositories
  readonly workflowDatabase: WorkflowDatabasePort
  readonly host: FoundationHostPort
  readonly tree: WorkflowTreePort
  readonly clock: Clock
  readonly ids: IdGenerator
  readonly digest: DigestPort
}

interface RootContext {
  readonly workflowId: WorkflowId
  readonly workspaceId: string
  readonly rootPath: string
  readonly index: WorkflowIndexRecord
  readonly session: WorkflowDatabaseSession
  readonly workflowRecord: WorkflowRecord
}

type StagingResourceRef = Extract<OperationResourceRef, { readonly kind: 'staging_path' }>

const PROVISION_KIND = 'provision_root'

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function nodeStatusOf(node: NodeRecord): NodeStatus {
  return {
    phase: node.phase,
    health: node.health,
    archivedAt: node.archivedAt,
    resumePhase: node.resumePhase as PausablePhase | null,
    failedFrom: node.failedFrom as PausablePhase | null,
    failedErrorCode: null,
  }
}

function payloadRecord(operation: OperationRecord): Record<string, JsonValue | undefined> {
  const payload = operation.payload
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return {}
  return payload as Record<string, JsonValue | undefined>
}

function rootNodeIdFromOperation(operation: OperationRecord): NodeId | null {
  const value = payloadRecord(operation)['rootNodeId']
  return typeof value === 'string' ? (value as NodeId) : null
}

function stagingResourceOf(operation: OperationRecord): StagingResourceRef | null {
  for (const resource of operation.ownedResources) {
    if (resource.kind === 'staging_path') return resource
  }
  return null
}

function withNativeResource(
  resources: readonly OperationResourceRef[],
  sessionId: string
): readonly OperationResourceRef[] {
  const without = resources.filter(
    (resource) => !(resource.kind === 'native_session' && resource.sessionRef === sessionId)
  )
  return [...without, { kind: 'native_session', sessionRef: sessionId }]
}

function withStagingResource(
  resources: readonly OperationResourceRef[],
  resource: StagingResourceRef
): readonly OperationResourceRef[] {
  return [
    ...resources.filter(
      (candidate) =>
        !(candidate.kind === 'staging_path' && candidate.relativePath === resource.relativePath)
    ),
    resource,
  ]
}

function preparationReason(reason: FoundationPreparationFailureReason): RootProvisionFailureReason {
  return includesValue(
    [
      'enclosure-invalid',
      'enclosure-missing',
      'enclosure-link',
      'enclosure-outside-root',
      'session-not-found',
      'read-only-unavailable',
      'read-only-not-applied',
      'working-directory-not-applied',
      'working-directory-mismatch',
      'sandbox-root-mismatch',
      'host-rejected',
    ] as const,
    reason
  )
    ? reason
    : 'host-error'
}

function stageOf(operation: OperationRecord): RootProvisionStage | null {
  if (operation.lastError !== null && operation.lastError.code === 'ROOT_PROVISIONING_FAILED') {
    const stage = operation.lastError.params['stage']
    if (includesValue(ROOT_PROVISION_STAGES, stage)) return stage
  }
  if (operation.state === 'succeeded') return 'finalize'
  if (operation.lastErrorCode === null) return null
  if (
    operation.lastErrorCode === 'RECOVERY_REQUIRED' ||
    operation.lastErrorCode === 'NATIVE_OUTCOME_UNKNOWN'
  ) {
    return 'create'
  }
  if (
    operation.lastErrorCode === 'NATIVE_SESSION_ALREADY_BOUND' ||
    operation.lastErrorCode === 'BINDING_REGISTRY_INCOMPLETE' ||
    operation.lastErrorCode === 'RELATION_IMMUTABLE'
  ) {
    return 'bind'
  }
  return 'directory'
}

function definiteNoSession(operation: OperationRecord): boolean {
  if (operation.nativeRef !== null) return false
  if (operation.lastErrorCode === null) return false
  if (
    operation.lastErrorCode === 'RECOVERY_REQUIRED' ||
    operation.lastErrorCode === 'NATIVE_OUTCOME_UNKNOWN'
  ) {
    return false
  }
  if (operation.lastErrorCode === 'ROOT_PROVISIONING_FAILED') {
    const reason = operation.lastError?.params['reason']
    if (reason === 'unknown-outcome' || reason === 'host-error') return false
  }
  return true
}

/**
 * Workflow-level root provisioning, evidence-based recovery, candidate
 * adoption and explicit retry (tasks 3.1-3.4). The single initial root is
 * recorded in one Workflow transaction before any file or host side effect;
 * native creation is called at most once per attempt and its returned ID is
 * persisted immediately as operation evidence.
 */
export class RootProvisioningService {
  readonly #global: GlobalRepositories
  readonly #workflowDatabase: WorkflowDatabasePort
  readonly #host: FoundationHostPort
  readonly #tree: WorkflowTreePort
  readonly #clock: Clock
  readonly #ids: IdGenerator
  readonly #digest: DigestPort
  readonly #locks = new Map<string, Promise<void>>()

  constructor(deps: RootProvisioningServiceDeps) {
    this.#global = deps.global
    this.#workflowDatabase = deps.workflowDatabase
    this.#host = deps.host
    this.#tree = deps.tree
    this.#clock = deps.clock
    this.#ids = deps.ids
    this.#digest = deps.digest
  }

  async #withLock<T>(workflowId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#locks.get(workflowId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.#locks.set(workflowId, tail)
    await previous
    try {
      return await work()
    } finally {
      release()
      if (this.#locks.get(workflowId) === tail) this.#locks.delete(workflowId)
    }
  }

  async #openContext(workflowId: WorkflowId, workspaceId: string): Promise<AppResult<RootContext>> {
    const index = this.#global.workflowIndex.get(workflowId)
    if (!index.ok) return index
    if (index.value === null || index.value.workspaceId !== workspaceId) {
      return { ok: false, error: appError('WORKFLOW_NOT_FOUND', { workflowId }) }
    }
    const opened = await this.#workflowDatabase.openExisting(index.value.rootPath)
    if (!opened.ok) return opened
    const workflow = opened.value.workflow.getWorkflow(workflowId)
    if (!workflow.ok) {
      opened.value.close()
      return workflow
    }
    if (workflow.value === null || workflow.value.workspaceId !== workspaceId) {
      opened.value.close()
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    return ok({
      workflowId,
      workspaceId,
      rootPath: index.value.rootPath,
      index: index.value,
      session: opened.value,
      workflowRecord: workflow.value,
    })
  }

  async #listRootOperations(
    ctx: RootContext,
    rootNodeId: NodeId
  ): Promise<AppResult<readonly OperationRecord[]>> {
    const listed = ctx.session.operations.list()
    if (!listed.ok) return listed
    const operations = listed.value
      .filter(
        (operation) =>
          operation.kind === PROVISION_KIND &&
          operation.workflowId === ctx.workflowId &&
          rootNodeIdFromOperation(operation) === rootNodeId
      )
      .sort(
        (left, right) =>
          compareText(left.createdAt, right.createdAt) || compareText(left.id, right.id)
      )
    return ok(operations)
  }

  async #latestRootOperation(
    ctx: RootContext,
    rootNodeId: NodeId
  ): Promise<AppResult<OperationRecord | null>> {
    const ops = await this.#listRootOperations(ctx, rootNodeId)
    if (!ops.ok) return ops
    return ok(ops.value.at(-1) ?? null)
  }

  async #buildRootState(ctx: RootContext): Promise<AppResult<RootStateDto>> {
    const root = await ctx.session.rootIntents.findRoot(ctx.workflowId)
    if (!root.ok) return root
    const node = root.value
    if (node === null) {
      return ok({
        root: null,
        operation: null,
        recovery: { inProgress: false, retry: 'none', resumeKnownSession: false, adoptable: false },
        ready: false,
      })
    }
    const latest = await this.#latestRootOperation(ctx, node.id)
    if (!latest.ok) return latest
    const operation = latest.value
    const rootDto: RootNodeDto = {
      nodeId: node.id,
      title: node.title,
      goal: node.goal,
      constraints: [...node.constraints],
      stageId: node.stageId,
      phase: node.phase,
      health: node.health,
      nativeSessionId: node.nativeSessionId,
    }
    let operationDto: RootOperationDto | null = null
    if (operation !== null) {
      operationDto = {
        operationId: operation.id,
        state: operation.state,
        lastErrorCode: operation.lastErrorCode,
        lastErrorParams: operation.lastError === null ? {} : { ...operation.lastError.params },
        stage: stageOf(operation),
        nativeRefKnown: operation.nativeRef !== null,
      }
    }
    const recovery: {
      inProgress: boolean
      retry: RootRecoveryDto['retry']
      resumeKnownSession: boolean
      adoptable: boolean
    } = {
      inProgress: false,
      retry: 'none',
      resumeKnownSession: false,
      adoptable: false,
    }
    if (node.phase !== 'draft' && operation !== null) {
      if (operation.state === 'pending' || operation.state === 'in_progress') {
        recovery.inProgress = true
      } else if (operation.state === 'succeeded') {
        recovery.retry = 'direct'
        recovery.resumeKnownSession = true
      } else {
        const known = operation.nativeRef !== null || node.nativeSessionId !== null
        if (known) {
          recovery.retry = 'direct'
          recovery.resumeKnownSession = true
        } else if (operation.state === 'recovery_required') {
          recovery.retry = 'confirm_not_created'
          recovery.adoptable = true
        } else if (definiteNoSession(operation)) {
          recovery.retry = 'direct'
        } else {
          recovery.retry = 'confirm_not_created'
          recovery.adoptable = true
        }
      }
    }
    return ok({
      root: rootDto,
      operation: operationDto,
      recovery: {
        inProgress: recovery.inProgress,
        retry: recovery.retry,
        resumeKnownSession: recovery.resumeKnownSession,
        adoptable: recovery.adoptable,
      },
      ready: node.phase === 'draft',
    })
  }

  #audit(
    ctx: RootContext,
    input: {
      readonly nodeId: NodeId | null
      readonly operationId: OperationId | null
      readonly action: string
      readonly beforeRef: string | null
      readonly afterRef: string | null
      readonly details: JsonObject
      readonly actor?: string
    }
  ): AuditEventRecord {
    return {
      id: this.#ids.next('auditEvent'),
      workflowId: ctx.workflowId,
      nodeId: input.nodeId,
      operationId: input.operationId,
      actor: input.actor ?? 'system:root-provisioning',
      action: input.action,
      beforeRef: input.beforeRef,
      afterRef: input.afterRef,
      details: input.details,
      timestamp: this.#clock.now(),
    }
  }

  async #updateResources(
    ctx: RootContext,
    operation: OperationRecord,
    resources: readonly OperationResourceRef[]
  ): Promise<AppResult<OperationRecord>> {
    return ctx.session.operations.updateOwnedResources({
      operationId: operation.id,
      expectedRevision: operation.revision,
      ownedResources: resources,
      updatedAt: this.#clock.now(),
    })
  }

  async #markNodeFailed(
    ctx: RootContext,
    nodeId: NodeId,
    operationId: OperationId,
    errorCode: ErrorCode | null
  ): Promise<AppResult<void>> {
    const loaded = ctx.session.workflow.getNode(nodeId)
    if (!loaded.ok) return loaded
    const node = loaded.value
    if (node === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    if (node.phase === 'failed') return ok(undefined)
    if (node.phase !== 'provisioning') return ok(undefined)
    const transitioned = transitionNodePhase(nodeStatusOf(node), 'failed', {
      failureConfirmed: true,
      failedErrorCode: errorCode,
    })
    if (!transitioned.ok) return transitioned
    const updated = ctx.session.workflow.updateNodeWithAudit(
      nodeId,
      node.revision,
      {
        phase: 'failed',
        health: 'recovery_required',
        failedFrom: transitioned.value.failedFrom,
        resumePhase: null,
      },
      this.#clock.now(),
      this.#audit(ctx, {
        nodeId,
        operationId,
        action: 'root_provisioning_failed',
        beforeRef: `node-revision:${node.revision}`,
        afterRef: 'failed',
        details: { errorCode: errorCode ?? 'UNKNOWN' },
      })
    )
    return updated.ok ? ok(undefined) : updated
  }

  async #markNodeRecoveryRequired(
    ctx: RootContext,
    nodeId: NodeId,
    operationId: OperationId
  ): Promise<AppResult<void>> {
    const loaded = ctx.session.workflow.getNode(nodeId)
    if (!loaded.ok) return loaded
    const node = loaded.value
    if (node === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    if (node.phase !== 'provisioning' || node.health === 'recovery_required') return ok(undefined)
    const updated = ctx.session.workflow.updateNodeWithAudit(
      nodeId,
      node.revision,
      { health: 'recovery_required' },
      this.#clock.now(),
      this.#audit(ctx, {
        nodeId,
        operationId,
        action: 'root_provisioning_recovery_required',
        beforeRef: node.health,
        afterRef: 'recovery_required',
        details: {},
      })
    )
    return updated.ok ? ok(undefined) : updated
  }

  async #failOperation(
    ctx: RootContext,
    operationId: OperationId,
    error: AppError
  ): Promise<AppResult<void>> {
    const loaded = ctx.session.operations.get(operationId)
    if (!loaded.ok) return loaded
    if (loaded.value === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    let operation = loaded.value
    if (operation.state === 'succeeded' || operation.state === 'failed') return ok(undefined)
    const rootNodeId = rootNodeIdFromOperation(operation)
    const unknown = error.code === 'RECOVERY_REQUIRED' || error.code === 'NATIVE_OUTCOME_UNKNOWN'
    if (unknown) {
      if (operation.state !== 'recovery_required') {
        const moved = ctx.session.operations.transition({
          operationId,
          expectedRevision: operation.revision,
          to: 'recovery_required',
          updatedAt: this.#clock.now(),
          lastError: {
            code: 'RECOVERY_REQUIRED',
            params: { operationId, reason: 'unknown_outcome' },
          },
        })
        if (!moved.ok) return moved
      }
      if (rootNodeId !== null) {
        const marked = await this.#markNodeRecoveryRequired(ctx, rootNodeId, operationId)
        if (!marked.ok) return marked
      }
      return ok(undefined)
    }
    if (operation.state === 'recovery_required') {
      const reset = ctx.session.operations.transition({
        operationId,
        expectedRevision: operation.revision,
        to: 'pending',
        updatedAt: this.#clock.now(),
      })
      if (!reset.ok) return reset
      operation = reset.value
    }
    if (operation.state === 'pending') {
      const started = ctx.session.operations.transition({
        operationId,
        expectedRevision: operation.revision,
        to: 'in_progress',
        updatedAt: this.#clock.now(),
      })
      if (!started.ok) return started
      operation = started.value
    }
    const failed = ctx.session.operations.transition({
      operationId,
      expectedRevision: operation.revision,
      to: 'failed',
      updatedAt: this.#clock.now(),
      lastError: toErrorDto(error),
    })
    if (!failed.ok) return failed
    if (rootNodeId !== null) {
      const marked = await this.#markNodeFailed(ctx, rootNodeId, operationId, error.code)
      if (!marked.ok) return marked
    }
    return ok(undefined)
  }

  async #ensureNodeDirectory(
    ctx: RootContext,
    initial: OperationRecord
  ): Promise<AppResult<{ readonly op: OperationRecord }>> {
    const rootNodeId = rootNodeIdFromOperation(initial)
    if (rootNodeId === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    const destination = `nodes/${rootNodeId}`
    const expected = { directories: NODE_DIRECTORY_LAYOUT, requiredFiles: [], allowUnknown: false }
    const verifiedBefore = await this.#tree.verifyPublishedTree({
      rootPath: ctx.rootPath,
      destination,
      expected,
    })
    if (!verifiedBefore.ok) return verifiedBefore
    let op = initial
    if (verifiedBefore.value.exists) {
      if (!verifiedBefore.value.matches) {
        return {
          ok: false,
          error: appError('FILE_INTEGRITY_MISMATCH', { reason: 'destination_conflict' }),
        }
      }
      return ok({ op })
    }
    const marker = op.callMarker ?? `dfc:${PROVISION_KIND}:${op.id}`
    const existingResource = stagingResourceOf(op)
    let stagingId: string | null = null
    let manifestHash: string | null = null
    let resource: StagingResourceRef | null = null
    if (existingResource !== null && existingResource.relativePath.startsWith('.staging/')) {
      const candidateId = existingResource.relativePath.slice('.staging/'.length)
      const inspection = await this.#tree.inspectStaging({
        rootPath: ctx.rootPath,
        stagingId: candidateId,
        operationId: op.id,
        marker,
      })
      if (!inspection.ok) return inspection
      if (inspection.value.stagingExists && !inspection.value.treeSafe) {
        return {
          ok: false,
          error: appError('STAGING_OWNERSHIP_INVALID', { reason: 'unsafe_staging_tree' }),
        }
      }
      if (inspection.value.stagingExists) {
        if (
          inspection.value.expectedDestination !== null &&
          inspection.value.expectedDestination !== destination
        ) {
          return {
            ok: false,
            error: appError('STAGING_OWNERSHIP_INVALID', { reason: 'sidecar_mismatch' }),
          }
        }
        stagingId = candidateId
        resource = existingResource
        manifestHash =
          inspection.value.expectedManifestHash ??
          existingResource.publishIntent?.manifestHash ??
          null
      }
    }
    if (stagingId === null || resource === null) {
      const staged = await this.#tree.createNodeStaging({
        workflowRoot: ctx.rootPath,
        nodeId: rootNodeId,
        operationId: op.id,
        marker,
      })
      if (!staged.ok) return staged
      stagingId = staged.value.stagingId
      resource = staged.value.resource as StagingResourceRef
      manifestHash = null
      const updated = await this.#updateResources(
        ctx,
        op,
        withStagingResource(op.ownedResources, resource)
      )
      if (!updated.ok) {
        await this.#tree.removeNodeStaging({
          workflowRoot: ctx.rootPath,
          stagingId,
          operationId: op.id,
          marker,
        })
        return updated
      }
      op = updated.value
      const directories = await this.#tree.createNodeDirectories({
        workflowRoot: ctx.rootPath,
        stagingId,
        operationId: op.id,
        marker,
        directories: NODE_DIRECTORY_LAYOUT,
      })
      if (!directories.ok) return directories
    }
    const currentStagingId = stagingId
    if (manifestHash === null) {
      const persisted = await this.#tree.persistNodePublish({
        workflowRoot: ctx.rootPath,
        stagingId: currentStagingId,
        operationId: op.id,
        marker,
        nodeId: rootNodeId,
      })
      if (!persisted.ok) return persisted
      manifestHash = persisted.value.manifestHash
      const resourceWithIntent: StagingResourceRef = {
        ...resource,
        publishIntent: { destination, manifestHash },
      }
      const updated = await this.#updateResources(
        ctx,
        op,
        withStagingResource(op.ownedResources, resourceWithIntent)
      )
      if (!updated.ok) return updated
      op = updated.value
    }
    const currentHash = manifestHash
    const published = await this.#tree.publishNodeStaging({
      workflowRoot: ctx.rootPath,
      stagingId: currentStagingId,
      operationId: op.id,
      marker,
      nodeId: rootNodeId,
      expectedManifestHash: currentHash,
    })
    if (!published.ok) {
      const check = await this.#tree.verifyPublishedTree({
        rootPath: ctx.rootPath,
        destination,
        expected,
      })
      if (check.ok && check.value.exists && check.value.matches) {
        const manifest = await this.#tree.verifyPublishedManifest({
          rootPath: ctx.rootPath,
          destination,
          expectedManifestHash: currentHash,
        })
        if (manifest.ok && manifest.value.exists && manifest.value.hashMatches) {
          await this.#tree.finalizeNodePublish({
            workflowRoot: ctx.rootPath,
            stagingId: currentStagingId,
            operationId: op.id,
            marker,
            nodeId: rootNodeId,
            expectedManifestHash: currentHash,
          })
          return ok({ op })
        }
      }
      return published
    }
    const verified = await this.#tree.verifyPublishedTree({
      rootPath: ctx.rootPath,
      destination,
      expected,
    })
    if (!verified.ok) return verified
    if (!verified.value.exists || !verified.value.matches) {
      return {
        ok: false,
        error: appError('FILE_INTEGRITY_MISMATCH', { reason: 'destination_conflict' }),
      }
    }
    const manifest = await this.#tree.verifyPublishedManifest({
      rootPath: ctx.rootPath,
      destination,
      expectedManifestHash: currentHash,
    })
    if (!manifest.ok) return manifest
    if (!manifest.value.exists || !manifest.value.hashMatches) {
      return {
        ok: false,
        error: appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' }),
      }
    }
    await this.#tree.finalizeNodePublish({
      workflowRoot: ctx.rootPath,
      stagingId: currentStagingId,
      operationId: op.id,
      marker,
      nodeId: rootNodeId,
      expectedManifestHash: currentHash,
    })
    return ok({ op })
  }

  async #finalizeNode(
    ctx: RootContext,
    operationId: OperationId,
    nodeId: NodeId,
    sessionId: string
  ): Promise<AppResult<void>> {
    const opLoaded = ctx.session.operations.get(operationId)
    if (!opLoaded.ok) return opLoaded
    if (opLoaded.value === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    let operation = opLoaded.value
    const nodeLoaded = ctx.session.workflow.getNode(nodeId)
    if (!nodeLoaded.ok) return nodeLoaded
    if (nodeLoaded.value === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    const node = nodeLoaded.value
    const now = this.#clock.now()
    if (node.phase === 'provisioning') {
      const transitioned = transitionNodePhase(nodeStatusOf(node), 'draft')
      if (!transitioned.ok) return await this.#failOperation(ctx, operationId, transitioned.error)
      const updated = ctx.session.workflow.updateNodeWithAudit(
        nodeId,
        node.revision,
        { phase: 'draft', health: 'ok', failedFrom: null, resumePhase: null },
        now,
        this.#audit(ctx, {
          nodeId,
          operationId,
          action: 'root_provisioned',
          beforeRef: `node-revision:${node.revision}`,
          afterRef: 'draft',
          details: { nativeSessionId: sessionId },
        })
      )
      if (!updated.ok) return updated
    } else if (node.phase !== 'draft') {
      return await this.#failOperation(
        ctx,
        operationId,
        appError('INVALID_TRANSITION', { from: node.phase, to: 'draft' })
      )
    }
    if (operation.state !== 'succeeded') {
      if (operation.state === 'recovery_required') {
        // recovery_required may transition directly to succeeded.
      } else if (operation.state === 'pending') {
        const started = ctx.session.operations.transition({
          operationId,
          expectedRevision: operation.revision,
          to: 'in_progress',
          updatedAt: now,
        })
        if (!started.ok) return started
        operation = started.value
      } else if (operation.state !== 'in_progress') {
        return ok(undefined)
      }
      const completed = ctx.session.operations.transitionWithAudit(
        {
          operationId,
          expectedRevision: operation.revision,
          to: 'succeeded',
          updatedAt: now,
          result: { rootNodeId: nodeId, nativeSessionId: sessionId },
          nativeRef: sessionId,
          lastError: null,
        },
        this.#audit(ctx, {
          nodeId,
          operationId,
          action: 'root_provisioned',
          beforeRef: `operation-revision:${operation.revision}`,
          afterRef: 'succeeded',
          details: { nativeSessionId: sessionId },
        })
      )
      if (!completed.ok) return completed
    }
    const index = this.#global.workflowIndex.get(ctx.workflowId)
    if (index.ok && index.value !== null) {
      this.#global.workflowIndex.updateCache(
        ctx.workflowId,
        {
          labelCache: ctx.workflowRecord.title,
          lifecycleCache: ctx.workflowRecord.lifecycle,
          modifiedAtCache: now,
          lastOpenedAt: index.value.lastOpenedAt,
        },
        now
      )
    }
    return ok(undefined)
  }

  async #executeOperation(ctx: RootContext, operationId: OperationId): Promise<AppResult<void>> {
    const loaded = ctx.session.operations.get(operationId)
    if (!loaded.ok) return loaded
    if (loaded.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' }),
      }
    }
    let operation = loaded.value
    if (operation.state === 'succeeded' || operation.state === 'failed') return ok(undefined)
    const now = this.#clock.now()
    if (operation.state === 'recovery_required') {
      const reset = ctx.session.operations.transition({
        operationId,
        expectedRevision: operation.revision,
        to: 'pending',
        updatedAt: now,
      })
      if (!reset.ok) return reset
      operation = reset.value
    }
    if (operation.state === 'pending') {
      const started = ctx.session.operations.transition({
        operationId,
        expectedRevision: operation.revision,
        to: 'in_progress',
        updatedAt: now,
      })
      if (!started.ok) return started
      operation = started.value
    }
    const nodeId = rootNodeIdFromOperation(operation)
    if (nodeId === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    const directory = await this.#ensureNodeDirectory(ctx, operation)
    if (!directory.ok) return await this.#failOperation(ctx, operationId, directory.error)
    operation = directory.value.op
    const nodeLoaded = ctx.session.workflow.getNode(nodeId)
    if (!nodeLoaded.ok) return nodeLoaded
    if (nodeLoaded.value === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
      }
    }
    const node = nodeLoaded.value
    let sessionId: string | null = node.nativeSessionId ?? operation.nativeRef
    if (sessionId === null) {
      const created = await this.#host.createSession({
        workspaceId: ctx.workflowRecord.workspaceId,
        suggestedSessionId: null,
        agentPreset: null,
      })
      if (!created.ok) {
        return await this.#failOperation(ctx, operationId, created.error)
      }
      const outcome = created.value
      if (outcome.status === 'created' || outcome.status === 'created-with-error') {
        sessionId = outcome.sessionId
        const fresh = ctx.session.operations.get(operationId)
        if (!fresh.ok) return fresh
        if (fresh.value === null) {
          return {
            ok: false,
            error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
          }
        }
        const recorded = ctx.session.operations.recordNativeEvidence({
          operationId,
          expectedRevision: fresh.value.revision,
          nativeRef: sessionId,
          ownedResources: withNativeResource(fresh.value.ownedResources, sessionId),
          updatedAt: this.#clock.now(),
        })
        if (!recorded.ok) return recorded
      } else if (outcome.status === 'failed') {
        return await this.#failOperation(
          ctx,
          operationId,
          appError('ROOT_PROVISIONING_FAILED', {
            stage: 'create',
            reason: outcome.reason === 'permission-denied' ? 'permission-denied' : 'host-rejected',
          })
        )
      } else {
        return await this.#failOperation(
          ctx,
          operationId,
          appError('RECOVERY_REQUIRED', { operationId, reason: 'unknown_outcome' })
        )
      }
    } else if (operation.nativeRef === null) {
      const fresh = ctx.session.operations.get(operationId)
      if (!fresh.ok) return fresh
      if (fresh.value === null) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
        }
      }
      const recorded = ctx.session.operations.recordNativeEvidence({
        operationId,
        expectedRevision: fresh.value.revision,
        nativeRef: sessionId,
        ownedResources: withNativeResource(fresh.value.ownedResources, sessionId),
        updatedAt: this.#clock.now(),
      })
      if (!recorded.ok) return recorded
    }
    if (node.nativeSessionId === null) {
      const prepared = await this.#host.prepareExistingSession({
        sessionId,
        authorizedRoot: ctx.rootPath,
        enclosureSegments: nodeAgentEnclosureSegments(nodeId),
      })
      if (!prepared.ok) {
        const error =
          prepared.error.code === 'NATIVE_OUTCOME_UNKNOWN'
            ? appError('RECOVERY_REQUIRED', { operationId, reason: 'unknown_outcome' })
            : prepared.error
        return await this.#failOperation(ctx, operationId, error)
      }
      if (!prepared.value.ready) {
        return await this.#failOperation(
          ctx,
          operationId,
          appError('ROOT_PROVISIONING_FAILED', {
            stage: 'prepare',
            reason: preparationReason(prepared.value.reason),
          })
        )
      }
      const coordinator = new SessionBindingCoordinator({
        workflowId: ctx.workflowId,
        workflow: ctx.session.workflow,
        operations: ctx.session.operations,
        globalBindings: this.#global.sessionBindings,
        clock: this.#clock,
        ids: this.#ids,
        digest: this.#digest,
      })
      const bound = await coordinator.bindNativeSession({
        nodeId,
        nativeSessionId: sessionId as NativeSessionId,
        idempotencyKey: `root-bind:${operationId}`,
      })
      if (!bound.ok) {
        const error =
          bound.error.code === 'RECOVERY_REQUIRED'
            ? appError('RECOVERY_REQUIRED', { operationId, reason: 'unknown_outcome' })
            : bound.error
        return await this.#failOperation(ctx, operationId, error)
      }
    }
    return await this.#finalizeNode(ctx, operationId, nodeId, sessionId)
  }

  async #reconcileInternal(ctx: RootContext): Promise<AppResult<void>> {
    const bindingReconciler = new SessionBindingReconciler({
      workflowId: ctx.workflowId,
      workflow: ctx.session.workflow,
      operations: ctx.session.operations,
      globalBindings: this.#global.sessionBindings,
      clock: this.#clock,
      ids: this.#ids,
    })
    const bindings = await bindingReconciler.reconcile()
    if (!bindings.ok) return bindings
    const root = await ctx.session.rootIntents.findRoot(ctx.workflowId)
    if (!root.ok) return root
    const node = root.value
    if (node === null) return ok(undefined)
    const latest = await this.#latestRootOperation(ctx, node.id)
    if (!latest.ok) return latest
    const operation = latest.value
    if (operation === null) return ok(undefined)
    const knownSession = operation.nativeRef !== null || node.nativeSessionId !== null
    if (operation.state === 'pending') {
      return await this.#executeOperation(ctx, operation.id)
    }
    if (operation.state === 'in_progress' || operation.state === 'recovery_required') {
      if (knownSession) {
        return await this.#executeOperation(ctx, operation.id)
      }
      if (operation.state === 'in_progress') {
        return await this.#failOperation(
          ctx,
          operation.id,
          appError('RECOVERY_REQUIRED', { operationId: operation.id, reason: 'unknown_outcome' })
        )
      }
      return await this.#markNodeRecoveryRequired(ctx, node.id, operation.id)
    }
    if (operation.state === 'succeeded' && node.phase === 'provisioning') {
      const sessionId = operation.nativeRef ?? node.nativeSessionId
      if (sessionId !== null) return await this.#finalizeNode(ctx, operation.id, node.id, sessionId)
    }
    return ok(undefined)
  }

  async #computeCandidates(
    ctx: RootContext,
    intentCreatedAt: string
  ): Promise<AppResult<readonly RootCandidateDto[]>> {
    const mainDirectory = this.#host.workspaceMainDirectory(ctx.workflowRecord.workspaceId)
    if (!mainDirectory.ok) return mainDirectory
    const workspaceKey = this.#tree.pathKeyFor(mainDirectory.value)
    const separator = workspaceKey.includes('\\') ? '\\' : '/'
    const sessions = await this.#host.listSessions()
    if (!sessions.ok) return sessions
    const bindings = this.#global.sessionBindings.list()
    if (!bindings.ok) return bindings
    const bound = new Set<string>(bindings.value.map((binding) => binding.nativeSessionId))
    const intentMs = Date.parse(intentCreatedAt)
    const candidates: RootCandidateDto[] = []
    for (const summary of sessions.value) {
      if (bound.has(summary.sessionId)) continue
      if (summary.cwd === null) continue
      const cwdKey = this.#tree.pathKeyFor(summary.cwd)
      if (!(cwdKey === workspaceKey || cwdKey.startsWith(`${workspaceKey}${separator}`))) continue
      const updatedAt =
        summary.updatedAt < 1_000_000_000_000 ? summary.updatedAt * 1000 : summary.updatedAt
      if (!Number.isFinite(intentMs) || updatedAt < intentMs) continue
      candidates.push({
        sessionId: summary.sessionId,
        running: summary.running,
        blank: summary.blank,
        agentAvailable: summary.agentAvailable,
        updatedAt,
      })
    }
    candidates.sort(
      (left, right) =>
        left.updatedAt - right.updatedAt || compareText(left.sessionId, right.sessionId)
    )
    return ok(candidates)
  }

  async createRoot(input: CreateRootRequest): Promise<AppResult<RootStateDto>> {
    const workflowId = input.workflowId as WorkflowId
    return await this.#withLock(workflowId, async () => {
      const opened = await this.#openContext(workflowId, input.workspaceId)
      if (!opened.ok) return opened
      const ctx = opened.value
      try {
        const registry = this.#global.sessionBindings.getRegistryState()
        if (!registry.ok) return registry
        if (!registry.value.complete) {
          return {
            ok: false,
            error: appError('BINDING_REGISTRY_INCOMPLETE', {
              missingRoots: registry.value.missingRoots,
            }),
          }
        }
        const lifecycle = assertWorkflowAllowsNewWork(
          { lifecycle: ctx.workflowRecord.lifecycle },
          'create_node'
        )
        if (!lifecycle.ok) return lifecycle
        if (input.stageId !== null) {
          const stage = ctx.session.workflow.getStage(input.stageId as StageId)
          if (!stage.ok) return stage
          if (stage.value === null || stage.value.workflowId !== workflowId) {
            return {
              ok: false,
              error: appError('INVALID_REQUEST', { field: 'stageId', reason: 'schema_invalid' }),
            }
          }
        }
        const userRequest: JsonObject = {
          title: input.title,
          goal: input.goal,
          constraints: [...input.constraints],
          stageId: input.stageId,
        }
        const requestDigest = operationRequestDigest(this.#digest, {
          kind: PROVISION_KIND,
          workflowId,
          nodeId: null,
          request: userRequest,
        })
        const existing = ctx.session.operations.getByIdempotencyKey(input.idempotencyKey)
        if (!existing.ok) return existing
        if (existing.value !== null) {
          return await this.#resumeKeyed(ctx, existing.value, requestDigest)
        }
        const root = ctx.session.rootIntents.findRoot(workflowId)
        if (!root.ok) return root
        if (root.value !== null) {
          return { ok: false, error: appError('ROOT_ALREADY_EXISTS', { workflowId }) }
        }
        const now = this.#clock.now()
        const nodeId = this.#ids.next('node')
        const groupId = this.#ids.next('candidateGroup')
        const operationId = this.#ids.next('operation')
        const payload: JsonObject = {
          rootNodeId: nodeId,
          groupId,
          title: input.title,
          goal: input.goal,
          constraints: [...input.constraints],
          stageId: input.stageId,
        }
        const created = ctx.session.rootIntents.createRootIntent({
          workflowId,
          group: {
            id: groupId,
            workflowId,
            parentNodeId: null,
            stageId: input.stageId as StageId | null,
            taskTitle: input.title,
            createdAt: now,
          },
          node: {
            id: nodeId,
            workflowId,
            groupId,
            stageId: input.stageId as StageId | null,
            parentNodeId: null,
            sourceNodeId: null,
            nativeSessionId: null,
            nativeForkRef: null,
            title: input.title,
            goal: input.goal,
            constraints: [...input.constraints],
            copyMode: 'root',
            phase: 'provisioning',
            health: 'ok',
            archivedAt: null,
            resumePhase: null,
            failedFrom: null,
            implementationModeOverride: null,
            acceptanceModeOverride: null,
            createdAt: now,
          },
          operation: {
            id: operationId,
            idempotencyKey: input.idempotencyKey,
            kind: PROVISION_KIND,
            workflowId,
            nodeId: null,
            requestDigest,
            payload,
            callMarker: operationCallMarker(PROVISION_KIND, operationId),
            createdAt: now,
          },
        })
        if (!created.ok) return created
        if (!created.value.created) {
          return await this.#resumeKeyed(ctx, created.value.operation, requestDigest)
        }
        const executed = await this.#executeOperation(ctx, created.value.operation.id)
        if (!executed.ok) return executed
        return await this.#buildRootState(ctx)
      } finally {
        ctx.session.close()
      }
    })
  }

  async #resumeKeyed(
    ctx: RootContext,
    operation: OperationRecord,
    requestDigest: string
  ): Promise<AppResult<RootStateDto>> {
    if (
      operation.kind !== PROVISION_KIND ||
      operation.workflowId !== ctx.workflowId ||
      operation.requestDigest !== requestDigest ||
      operation.nodeId !== null
    ) {
      return {
        ok: false,
        error: appError('OPERATION_IDEMPOTENCY_CONFLICT', { existingOperationId: operation.id }),
      }
    }
    if (operation.state === 'pending') {
      const executed = await this.#executeOperation(ctx, operation.id)
      if (!executed.ok) return executed
    } else if (operation.state === 'in_progress') {
      const reconciled = await this.#reconcileInternal(ctx)
      if (!reconciled.ok) return reconciled
    }
    return await this.#buildRootState(ctx)
  }

  async reconcileRoot(input: ReconcileRootRequest): Promise<AppResult<RootStateDto>> {
    const workflowId = input.workflowId as WorkflowId
    return await this.#withLock(workflowId, async () => {
      const opened = await this.#openContext(workflowId, input.workspaceId)
      if (!opened.ok) return opened
      const ctx = opened.value
      try {
        const reconciled = await this.#reconcileInternal(ctx)
        if (!reconciled.ok) return reconciled
        return await this.#buildRootState(ctx)
      } finally {
        ctx.session.close()
      }
    })
  }

  async retryRoot(input: RetryRootRequest): Promise<AppResult<RootStateDto>> {
    const workflowId = input.workflowId as WorkflowId
    return await this.#withLock(workflowId, async () => {
      const opened = await this.#openContext(workflowId, input.workspaceId)
      if (!opened.ok) return opened
      const ctx = opened.value
      try {
        const registry = this.#global.sessionBindings.getRegistryState()
        if (!registry.ok) return registry
        if (!registry.value.complete) {
          return {
            ok: false,
            error: appError('BINDING_REGISTRY_INCOMPLETE', {
              missingRoots: registry.value.missingRoots,
            }),
          }
        }
        const nodeLoaded = ctx.session.workflow.getNode(input.nodeId as NodeId)
        if (!nodeLoaded.ok) return nodeLoaded
        if (nodeLoaded.value === null) {
          return { ok: false, error: appError('NODE_NOT_FOUND', { nodeId: input.nodeId }) }
        }
        let node = nodeLoaded.value
        const root = await ctx.session.rootIntents.findRoot(ctx.workflowId)
        if (!root.ok) return root
        if (root.value === null || root.value.id !== node.id) {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'schema_invalid' }),
          }
        }
        if (node.phase === 'draft') return await this.#buildRootState(ctx)
        if (node.phase !== 'failed' && node.phase !== 'provisioning') {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'unsupported' }),
          }
        }
        const request: JsonObject = {
          nodeId: input.nodeId,
          confirmNotCreated: input.confirmNotCreated,
        }
        const requestDigest = operationRequestDigest(this.#digest, {
          kind: PROVISION_KIND,
          workflowId,
          nodeId: null,
          request,
        })
        const existing = ctx.session.operations.getByIdempotencyKey(input.idempotencyKey)
        if (!existing.ok) return existing
        if (existing.value !== null) {
          if (
            existing.value.kind !== PROVISION_KIND ||
            existing.value.workflowId !== ctx.workflowId ||
            existing.value.requestDigest !== requestDigest
          ) {
            return {
              ok: false,
              error: appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                existingOperationId: existing.value.id,
              }),
            }
          }
          if (existing.value.state === 'pending') {
            const executed = await this.#executeOperation(ctx, existing.value.id)
            if (!executed.ok) return executed
          }
          return await this.#buildRootState(ctx)
        }
        const latest = await this.#latestRootOperation(ctx, node.id)
        if (!latest.ok) return latest
        const previous = latest.value
        const knownSession = (previous?.nativeRef ?? null) !== null || node.nativeSessionId !== null
        if (
          previous !== null &&
          (previous.state === 'pending' || previous.state === 'in_progress')
        ) {
          return { ok: false, error: appError('NODE_BUSY', { reason: 'pending_operations' }) }
        }
        if (!knownSession) {
          const evidence = previous !== null && definiteNoSession(previous)
          if (!evidence && input.confirmNotCreated !== true) {
            return {
              ok: false,
              error: appError('RECOVERY_REQUIRED', {
                operationId: previous?.id ?? input.nodeId,
                reason: 'unknown_outcome',
              }),
            }
          }
        }
        const now = this.#clock.now()
        const operationId = this.#ids.next('operation')
        const payload: JsonObject = {
          rootNodeId: node.id,
          groupId: node.groupId,
          title: node.title,
          goal: node.goal,
          constraints: [...node.constraints],
          stageId: node.stageId,
          retryOf: previous?.id ?? null,
          confirmNotCreated: input.confirmNotCreated,
        }
        const created = ctx.session.operations.createOrGet({
          id: operationId,
          idempotencyKey: input.idempotencyKey,
          kind: PROVISION_KIND,
          workflowId,
          nodeId: null,
          requestDigest,
          payload,
          callMarker: operationCallMarker(PROVISION_KIND, operationId),
          createdAt: now,
        })
        if (!created.ok) return created
        if (!created.value.created) {
          if (created.value.operation.requestDigest !== requestDigest) {
            return {
              ok: false,
              error: appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                existingOperationId: created.value.operation.id,
              }),
            }
          }
          return await this.#buildRootState(ctx)
        }
        let operation = created.value.operation
        if (node.phase === 'failed') {
          const transitioned = transitionNodePhase(nodeStatusOf(node), 'provisioning')
          if (!transitioned.ok) return transitioned
          const updated = ctx.session.workflow.updateNodeWithAudit(
            node.id,
            node.revision,
            { phase: 'provisioning', health: 'ok', failedFrom: null, resumePhase: null },
            now,
            this.#audit(ctx, {
              nodeId: node.id,
              operationId: operation.id,
              action: 'root_retry_started',
              beforeRef: 'failed',
              afterRef: 'provisioning',
              details: { confirmNotCreated: input.confirmNotCreated },
            })
          )
          if (!updated.ok) return updated
          node = updated.value.node
        } else if (node.health !== 'ok') {
          const updated = ctx.session.workflow.updateNodeWithAudit(
            node.id,
            node.revision,
            { health: 'ok' },
            now,
            this.#audit(ctx, {
              nodeId: node.id,
              operationId: operation.id,
              action: 'root_retry_started',
              beforeRef: node.health,
              afterRef: 'ok',
              details: { confirmNotCreated: input.confirmNotCreated },
            })
          )
          if (!updated.ok) return updated
          node = updated.value.node
        }
        if (knownSession) {
          const sessionId = node.nativeSessionId ?? previous?.nativeRef ?? null
          if (sessionId === null) {
            return {
              ok: false,
              error: appError('DATABASE_CORRUPT', {
                databaseKind: 'workflow',
                reason: 'unreadable',
              }),
            }
          }
          const recorded = ctx.session.operations.recordNativeEvidence({
            operationId: operation.id,
            expectedRevision: operation.revision,
            nativeRef: sessionId,
            ownedResources: withNativeResource(operation.ownedResources, sessionId),
            updatedAt: now,
          })
          if (!recorded.ok) return recorded
          operation = recorded.value
        }
        const executed = await this.#executeOperation(ctx, operation.id)
        if (!executed.ok) return executed
        return await this.#buildRootState(ctx)
      } finally {
        ctx.session.close()
      }
    })
  }

  async listRootCandidates(
    input: ListRootCandidatesRequest
  ): Promise<AppResult<readonly RootCandidateDto[]>> {
    const opened = await this.#openContext(input.workflowId as WorkflowId, input.workspaceId)
    if (!opened.ok) return opened
    const ctx = opened.value
    try {
      const root = await ctx.session.rootIntents.findRoot(ctx.workflowId)
      if (!root.ok) return root
      const node = root.value
      if (node === null || node.phase === 'draft') return ok([])
      const latest = await this.#latestRootOperation(ctx, node.id)
      if (!latest.ok) return latest
      const operation = latest.value
      if (operation === null) return ok([])
      if (operation.nativeRef !== null || node.nativeSessionId !== null) return ok([])
      if (operation.state !== 'recovery_required' && operation.state !== 'failed') return ok([])
      return await this.#computeCandidates(ctx, node.createdAt)
    } finally {
      ctx.session.close()
    }
  }

  async adoptRootCandidate(input: AdoptRootCandidateRequest): Promise<AppResult<RootStateDto>> {
    const workflowId = input.workflowId as WorkflowId
    return await this.#withLock(workflowId, async () => {
      const opened = await this.#openContext(workflowId, input.workspaceId)
      if (!opened.ok) return opened
      const ctx = opened.value
      try {
        const registry = this.#global.sessionBindings.getRegistryState()
        if (!registry.ok) return registry
        if (!registry.value.complete) {
          return {
            ok: false,
            error: appError('BINDING_REGISTRY_INCOMPLETE', {
              missingRoots: registry.value.missingRoots,
            }),
          }
        }
        const nodeLoaded = ctx.session.workflow.getNode(input.nodeId as NodeId)
        if (!nodeLoaded.ok) return nodeLoaded
        if (nodeLoaded.value === null) {
          return { ok: false, error: appError('NODE_NOT_FOUND', { nodeId: input.nodeId }) }
        }
        let node = nodeLoaded.value
        const root = await ctx.session.rootIntents.findRoot(ctx.workflowId)
        if (!root.ok) return root
        if (root.value === null || root.value.id !== node.id) {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'schema_invalid' }),
          }
        }
        if (node.phase === 'draft') return await this.#buildRootState(ctx)
        const latest = await this.#latestRootOperation(ctx, node.id)
        if (!latest.ok) return latest
        const previous = latest.value
        if (previous === null) {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'unsupported' }),
          }
        }
        if (previous.nativeRef !== null || node.nativeSessionId !== null) {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'unsupported' }),
          }
        }
        if (previous.state === 'pending' || previous.state === 'in_progress') {
          return { ok: false, error: appError('NODE_BUSY', { reason: 'pending_operations' }) }
        }
        if (previous.state !== 'recovery_required' && previous.state !== 'failed') {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', { field: 'nodeId', reason: 'unsupported' }),
          }
        }
        const request: JsonObject = {
          nodeId: input.nodeId,
          candidateSessionId: input.candidateSessionId,
        }
        const requestDigest = operationRequestDigest(this.#digest, {
          kind: PROVISION_KIND,
          workflowId,
          nodeId: null,
          request,
        })
        const existing = ctx.session.operations.getByIdempotencyKey(input.idempotencyKey)
        if (!existing.ok) return existing
        if (existing.value !== null) {
          if (
            existing.value.kind !== PROVISION_KIND ||
            existing.value.workflowId !== ctx.workflowId ||
            existing.value.requestDigest !== requestDigest
          ) {
            return {
              ok: false,
              error: appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                existingOperationId: existing.value.id,
              }),
            }
          }
          if (existing.value.state === 'pending') {
            const executed = await this.#executeOperation(ctx, existing.value.id)
            if (!executed.ok) return executed
          }
          return await this.#buildRootState(ctx)
        }
        const candidates = await this.#computeCandidates(ctx, node.createdAt)
        if (!candidates.ok) return candidates
        if (
          !candidates.value.some((candidate) => candidate.sessionId === input.candidateSessionId)
        ) {
          return {
            ok: false,
            error: appError('INVALID_REQUEST', {
              field: 'candidateSessionId',
              reason: 'schema_invalid',
            }),
          }
        }
        const now = this.#clock.now()
        const operationId = this.#ids.next('operation')
        const payload: JsonObject = {
          rootNodeId: node.id,
          groupId: node.groupId,
          title: node.title,
          goal: node.goal,
          constraints: [...node.constraints],
          stageId: node.stageId,
          retryOf: previous.id,
          adoptedCandidateSessionId: input.candidateSessionId,
        }
        const created = ctx.session.operations.createOrGet({
          id: operationId,
          idempotencyKey: input.idempotencyKey,
          kind: PROVISION_KIND,
          workflowId,
          nodeId: null,
          requestDigest,
          payload,
          callMarker: operationCallMarker(PROVISION_KIND, operationId),
          createdAt: now,
        })
        if (!created.ok) return created
        if (!created.value.created) {
          if (created.value.operation.requestDigest !== requestDigest) {
            return {
              ok: false,
              error: appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                existingOperationId: created.value.operation.id,
              }),
            }
          }
          return await this.#buildRootState(ctx)
        }
        let operation = created.value.operation
        if (node.phase === 'failed') {
          const transitioned = transitionNodePhase(nodeStatusOf(node), 'provisioning')
          if (!transitioned.ok) return transitioned
          const updated = ctx.session.workflow.updateNodeWithAudit(
            node.id,
            node.revision,
            { phase: 'provisioning', health: 'ok', failedFrom: null, resumePhase: null },
            now,
            this.#audit(ctx, {
              nodeId: node.id,
              operationId: operation.id,
              action: 'root_candidate_adopted',
              beforeRef: 'failed',
              afterRef: 'provisioning',
              details: { candidateSessionId: input.candidateSessionId },
            })
          )
          if (!updated.ok) return updated
          node = updated.value.node
        } else if (node.health !== 'ok') {
          const updated = ctx.session.workflow.updateNodeWithAudit(
            node.id,
            node.revision,
            { health: 'ok' },
            now,
            this.#audit(ctx, {
              nodeId: node.id,
              operationId: operation.id,
              action: 'root_candidate_adopted',
              beforeRef: node.health,
              afterRef: 'ok',
              details: { candidateSessionId: input.candidateSessionId },
            })
          )
          if (!updated.ok) return updated
          node = updated.value.node
        }
        const recorded = ctx.session.operations.recordNativeEvidence({
          operationId: operation.id,
          expectedRevision: operation.revision,
          nativeRef: input.candidateSessionId,
          ownedResources: withNativeResource(operation.ownedResources, input.candidateSessionId),
          updatedAt: now,
        })
        if (!recorded.ok) return recorded
        operation = recorded.value
        const executed = await this.#executeOperation(ctx, operation.id)
        if (!executed.ok) return executed
        return await this.#buildRootState(ctx)
      } finally {
        ctx.session.close()
      }
    })
  }
}
