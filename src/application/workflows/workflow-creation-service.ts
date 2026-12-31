import type { JsonObject } from '../../shared/canonical-json.js'
import { canonicalJson } from '../../shared/canonical-json.js'
import { appError, toErrorDto, type AppError, type AppResult } from '../../shared/errors/index.js'
import type { OperationId, WorkflowId } from '../../shared/ids.js'
import type {
  BeginWorkflowCreationRequest,
  ConfirmWorkflowCreationResult,
  WorkflowCreationPlanDto,
} from '../../shared/remote/workflow.js'
import { ok } from '../../shared/result.js'
import type { WorkflowCreationRecord } from '../persistence/models.js'
import type { Clock } from '../ports/clock.js'
import type { DigestPort } from '../ports/digest.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type {
  GlobalRepositories,
  UnitOfWork,
  WorkflowDatabasePort,
} from '../ports/workflow-database.js'
import type { WorkflowTreePort } from '../ports/workflow-tree.js'
import type { WorkspaceTargetService } from './workspace-service.js'

export interface WorkflowCreationServiceDeps {
  readonly global: GlobalRepositories
  readonly unitOfWork: UnitOfWork
  readonly workspaces: WorkspaceTargetService
  readonly tree: WorkflowTreePort
  readonly workflowDatabase: WorkflowDatabasePort
  readonly clock: Clock
  readonly ids: IdGenerator
  readonly digest: DigestPort
}

export interface CreationReconcileReport {
  readonly scanned: number
  readonly recovered: number
  readonly failed: number
  readonly errorCodes: readonly string[]
}

const CREATE_KIND = 'create_workflow'

function stagingMarker(workflowId: WorkflowId): string {
  return `dfc:create_workflow:${workflowId}`
}

function stagingOperationId(workflowId: WorkflowId): OperationId {
  // Staging sidecars only require a UUID operation owner; the workflow id is a
  // stable UUID retained across every retry of the same creation intent.
  return workflowId as unknown as OperationId
}

/**
 * Durable, idempotent workflow creation (tasks 1.4 and 2.2):
 * begin records an unpublished draft intent and returns the exact planned root;
 * confirm builds the Workflow database inside owned staging, publishes the
 * tree same-volume without overwrite, registers the global locator and marks
 * the intent succeeded. Recovery never overwrites an existing target or
 * rebuilds a missing database from nothing.
 */
export class WorkflowCreationService {
  readonly #global: GlobalRepositories
  readonly #unitOfWork: UnitOfWork
  readonly #workspaces: WorkspaceTargetService
  readonly #tree: WorkflowTreePort
  readonly #workflowDatabase: WorkflowDatabasePort
  readonly #clock: Clock
  readonly #ids: IdGenerator
  readonly #digest: DigestPort
  readonly #inFlight = new Map<string, Promise<AppResult<ConfirmWorkflowCreationResult>>>()

  constructor(deps: WorkflowCreationServiceDeps) {
    this.#global = deps.global
    this.#unitOfWork = deps.unitOfWork
    this.#workspaces = deps.workspaces
    this.#tree = deps.tree
    this.#workflowDatabase = deps.workflowDatabase
    this.#clock = deps.clock
    this.#ids = deps.ids
    this.#digest = deps.digest
  }

  async begin(input: BeginWorkflowCreationRequest): Promise<AppResult<WorkflowCreationPlanDto>> {
    const resolved = await this.#workspaces.resolve(input.workspaceId)
    if (!resolved.ok) return resolved
    const workflowId = this.#ids.next('workflow')
    const token: string = this.#ids.next('operation')
    const rootPath = this.#tree.plannedWorkflowRoot(resolved.value.mainDirectory, workflowId)
    const pathKey = this.#tree.pathKeyFor(rootPath)
    const payload = {
      title: input.title,
      description: input.description,
      implementationMode: input.implementationMode,
      acceptanceMode: input.acceptanceMode,
      stages: [...input.stages],
    }
    const digestInput: JsonObject = {
      kind: CREATE_KIND,
      workspaceId: input.workspaceId,
      payload: {
        title: payload.title,
        description: payload.description,
        implementationMode: payload.implementationMode,
        acceptanceMode: payload.acceptanceMode,
        stages: payload.stages,
      },
    }
    const requestDigest = this.#digest.sha256Hex(canonicalJson(digestInput))
    const created = this.#global.workflowCreations.createOrGet({
      token,
      idempotencyKey: input.idempotencyKey,
      requestDigest,
      workflowId,
      workspaceId: input.workspaceId,
      rootPath,
      pathKey,
      payload,
      createdAt: this.#clock.now(),
    })
    if (!created.ok) return created
    const record = created.value.record
    return ok({
      workflowId: record.workflowId,
      token: record.token,
      workspaceId: record.workspaceId,
      workspaceTitle: resolved.value.title,
      workRoot: record.rootPath,
      title: record.payload.title,
      description: record.payload.description,
      implementationMode: record.payload.implementationMode,
      acceptanceMode: record.payload.acceptanceMode,
      stages: [...record.payload.stages],
    })
  }

  async confirm(token: string): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const initial = this.#global.workflowCreations.getByToken(token)
    if (!initial.ok) return initial
    if (initial.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' }),
      }
    }
    const workflowId = initial.value.workflowId
    const existing = this.#inFlight.get(workflowId)
    if (existing !== undefined) return existing
    const run = this.#confirmInternal(token)
    this.#inFlight.set(workflowId, run)
    try {
      return await run
    } finally {
      if (this.#inFlight.get(workflowId) === run) this.#inFlight.delete(workflowId)
    }
  }

  async #confirmInternal(token: string): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const loaded = this.#global.workflowCreations.getByToken(token)
    if (!loaded.ok) return loaded
    if (loaded.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' }),
      }
    }
    let record = loaded.value
    if (record.state === 'succeeded') {
      if (record.result === null) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
        }
      }
      return ok({
        workflowId: record.result.workflowId,
        workspaceId: record.result.workspaceId,
        workRoot: record.result.rootPath,
        title: record.result.title,
        alreadyExisted: true,
      })
    }
    const resolved = await this.#workspaces.resolve(record.workspaceId)
    if (!resolved.ok) return resolved
    const plannedRoot = this.#tree.plannedWorkflowRoot(
      resolved.value.mainDirectory,
      record.workflowId
    )
    if (this.#tree.pathKeyFor(plannedRoot) !== record.pathKey) {
      return { ok: false, error: appError('PATH_UNSAFE', { reason: 'forged_root' }) }
    }
    if (record.state === 'draft' || record.state === 'failed') {
      const moved = this.#global.workflowCreations.transition({
        token,
        expectedRevision: record.revision,
        to: 'pending',
        updatedAt: this.#clock.now(),
      })
      if (!moved.ok) return moved
      record = moved.value
    }
    return this.#execute(record, resolved.value.mainDirectory, plannedRoot)
  }

  #reload(token: string): AppResult<WorkflowCreationRecord> {
    const current = this.#global.workflowCreations.getByToken(token)
    if (!current.ok) return current
    if (current.value === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' }),
      }
    }
    return ok(current.value)
  }

  #succeededFrom(
    record: WorkflowCreationRecord,
    alreadyExisted: boolean
  ): AppResult<ConfirmWorkflowCreationResult> {
    if (record.result === null) {
      return {
        ok: false,
        error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
      }
    }
    return ok({
      workflowId: record.result.workflowId,
      workspaceId: record.result.workspaceId,
      workRoot: record.result.rootPath,
      title: record.result.title,
      alreadyExisted,
    })
  }

  async #markRecovery(
    record: WorkflowCreationRecord,
    error: AppError
  ): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const reloaded = this.#reload(record.token)
    if (!reloaded.ok) return reloaded
    const current = reloaded.value
    if (current.state === 'succeeded') return this.#succeededFrom(current, true)
    if (current.state === 'recovery_required') return { ok: false, error }
    if (current.state === 'pending' || current.state === 'publishing') {
      const moved = this.#global.workflowCreations.transition({
        token: current.token,
        expectedRevision: current.revision,
        to: 'recovery_required',
        updatedAt: this.#clock.now(),
        error: toErrorDto(error),
      })
      if (!moved.ok) return moved
    }
    return { ok: false, error }
  }

  async #failIntent(
    record: WorkflowCreationRecord,
    error: AppError
  ): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const reloaded = this.#reload(record.token)
    if (!reloaded.ok) return reloaded
    const current = reloaded.value
    if (current.state === 'succeeded') return this.#succeededFrom(current, true)
    if (current.state !== 'failed') {
      const moved = this.#global.workflowCreations.transition({
        token: current.token,
        expectedRevision: current.revision,
        to: 'failed',
        updatedAt: this.#clock.now(),
        error: toErrorDto(error),
      })
      if (!moved.ok) return moved
    }
    return { ok: false, error }
  }

  async #verifyPublishedWorkflow(
    rootPath: string,
    record: WorkflowCreationRecord
  ): Promise<AppResult<{ readonly updatedAt: string }>> {
    const opened = await this.#workflowDatabase.openExisting(rootPath)
    if (!opened.ok) return opened
    try {
      const workflow = opened.value.workflow.getWorkflow(record.workflowId)
      if (!workflow.ok) return workflow
      if (
        workflow.value === null ||
        workflow.value.workspaceId !== record.workspaceId ||
        workflow.value.title !== record.payload.title
      ) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
        }
      }
      const stages = opened.value.workflow.listStages(record.workflowId)
      if (!stages.ok) return stages
      if (stages.value.length !== record.payload.stages.length) {
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
        }
      }
      for (let index = 0; index < stages.value.length; index += 1) {
        if (stages.value[index]?.name !== record.payload.stages[index]) {
          return {
            ok: false,
            error: appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
          }
        }
      }
      return ok({ updatedAt: workflow.value.updatedAt })
    } finally {
      opened.value.close()
    }
  }

  async #execute(
    initial: WorkflowCreationRecord,
    workspaceMainDir: string,
    rootPath: string
  ): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    let record = initial
    const container = await this.#tree.ensureWorkflowContainer(workspaceMainDir)
    if (!container.ok) return this.#failIntent(record, container.error)
    const containerPath = container.value.containerPath
    const destination = `workflows/${record.workflowId}`
    const marker = stagingMarker(record.workflowId)
    const operationId = stagingOperationId(record.workflowId)

    const destinationCheck = await this.#tree.verifyPublishedTree({
      rootPath: containerPath,
      destination,
      expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
    })
    if (destinationCheck.ok && destinationCheck.value.exists) {
      if (!destinationCheck.value.matches) {
        return this.#markRecovery(
          record,
          appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
        )
      }
      const verified = await this.#verifyPublishedWorkflow(rootPath, record)
      if (!verified.ok) return this.#markRecovery(record, verified.error)
      return this.#finalizeSuccess(record, rootPath, verified.value.updatedAt, true)
    }
    if (!destinationCheck.ok) return this.#failIntent(record, destinationCheck.error)

    if (record.stagingId !== null) {
      const inspection = await this.#tree.inspectStaging({
        rootPath: containerPath,
        stagingId: record.stagingId,
        operationId,
        marker,
      })
      if (!inspection.ok) {
        return this.#markRecovery(record, inspection.error)
      }
      const info = inspection.value
      if (info.expectedDestination !== null && info.expectedDestination !== destination) {
        return this.#markRecovery(
          record,
          appError('STAGING_OWNERSHIP_INVALID', { reason: 'sidecar_mismatch' })
        )
      }
      if (
        info.expectedManifestHash !== null &&
        record.publishManifestHash !== null &&
        info.expectedManifestHash !== record.publishManifestHash
      ) {
        return this.#markRecovery(
          record,
          appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
        )
      }
      if (info.stagingExists && !info.treeSafe) {
        return this.#markRecovery(
          record,
          appError('STAGING_OWNERSHIP_INVALID', { reason: 'unsafe_staging_tree' })
        )
      }
      if (info.stagingExists) {
        // No publish intent (neither sidecar nor intent) means the staging tree
        // was never handed to rename. It may be an incomplete database from a
        // crash during initialization, so discard only this proven-owned tree
        // and rebuild fresh rather than publishing a partial candidate.
        if (
          info.expectedDestination === null &&
          info.expectedManifestHash === null &&
          record.publishManifestHash === null
        ) {
          // Clear the durable evidence first so a crash or cleanup failure
          // cannot leave an intent pointing at a removed tree/sidecar; the
          // proven-owned tree is removed immediately after the intent update.
          const cleared = await this.#global.workflowCreations.updateEvidence({
            token: record.token,
            expectedRevision: record.revision,
            stagingId: null,
            publishManifestHash: null,
            updatedAt: this.#clock.now(),
          })
          if (!cleared.ok) return cleared
          const removed = await this.#tree.removeWorkflowStaging({
            workspaceMainDir,
            stagingId: record.stagingId,
            operationId,
            marker,
          })
          if (!removed.ok) return this.#markRecovery(cleared.value, removed.error)
          return this.#startFresh(cleared.value, workspaceMainDir, containerPath, rootPath)
        }
        let manifestHash = info.expectedManifestHash ?? record.publishManifestHash
        if (manifestHash === null) {
          const scanned = await this.#tree.scanOwnedStaging({
            rootPath: containerPath,
            stagingId: record.stagingId,
            operationId,
            marker,
          })
          if (!scanned.ok) return this.#markRecovery(record, scanned.error)
          const persisted = await this.#tree.persistWorkflowPublish({
            workspaceMainDir,
            stagingId: record.stagingId,
            operationId,
            marker,
            workflowId: record.workflowId,
          })
          if (!persisted.ok) return this.#failIntent(record, persisted.error)
          manifestHash = persisted.value.manifestHash
        }
        if (manifestHash !== record.publishManifestHash) {
          const withHash = await this.#global.workflowCreations.updateEvidence({
            token: record.token,
            expectedRevision: record.revision,
            publishManifestHash: manifestHash,
            updatedAt: this.#clock.now(),
          })
          if (!withHash.ok) return withHash
          record = withHash.value
        }
        if (record.state !== 'publishing') {
          const moved = await this.#global.workflowCreations.transition({
            token: record.token,
            expectedRevision: record.revision,
            to: 'publishing',
            updatedAt: this.#clock.now(),
          })
          if (!moved.ok) return moved
          record = moved.value
        }
        return this.#publishAndFinalize({
          record,
          workspaceMainDir,
          containerPath,
          rootPath,
          destination,
          stagingId: record.stagingId as string,
          manifestHash,
          operationId,
          marker,
        })
      }
      if (info.targetExists) {
        if (info.expectedManifestHash === null) {
          return this.#markRecovery(
            record,
            appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
          )
        }
        const manifest = await this.#tree.verifyPublishedManifest({
          rootPath: containerPath,
          destination,
          expectedManifestHash: info.expectedManifestHash,
        })
        if (!manifest.ok || !manifest.value.exists || !manifest.value.hashMatches) {
          return this.#markRecovery(
            record,
            manifest.ok
              ? appError('FILE_INTEGRITY_MISMATCH', { reason: 'hash_mismatch' })
              : manifest.error
          )
        }
        const verified = await this.#verifyPublishedWorkflow(rootPath, record)
        if (!verified.ok) return this.#markRecovery(record, verified.error)
        await this.#tree.finalizeWorkflowPublish({
          workspaceMainDir,
          stagingId: record.stagingId,
          operationId,
          marker,
          workflowId: record.workflowId,
          expectedManifestHash: info.expectedManifestHash,
        })
        return this.#finalizeSuccess(record, rootPath, verified.value.updatedAt, true)
      }
      // Neither staging nor destination exists: the recorded staging vanished
      // without publishing anything. Clear the evidence and start fresh.
      const cleared = await this.#global.workflowCreations.updateEvidence({
        token: record.token,
        expectedRevision: record.revision,
        stagingId: null,
        publishManifestHash: null,
        updatedAt: this.#clock.now(),
      })
      if (!cleared.ok) return cleared
      record = cleared.value
    }
    return this.#startFresh(record, workspaceMainDir, containerPath, rootPath)
  }

  async #startFresh(
    record: WorkflowCreationRecord,
    workspaceMainDir: string,
    containerPath: string,
    rootPath: string
  ): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const marker = stagingMarker(record.workflowId)
    const operationId = stagingOperationId(record.workflowId)
    void containerPath
    const staged = await this.#tree.createWorkflowStaging({
      workspaceMainDir,
      operationId,
      marker,
    })
    if (!staged.ok) return this.#failIntent(record, staged.error)
    const stagingId = staged.value.stagingId
    const withStaging = await this.#global.workflowCreations.updateEvidence({
      token: record.token,
      expectedRevision: record.revision,
      stagingId,
      publishManifestHash: null,
      updatedAt: this.#clock.now(),
    })
    if (!withStaging.ok) {
      await this.#tree.removeWorkflowStaging({ workspaceMainDir, stagingId, operationId, marker })
      return withStaging
    }
    record = withStaging.value
    const createdAt = this.#clock.now()
    const initialized = await this.#workflowDatabase.initializeNew({
      databasePath: staged.value.stagingDatabasePath,
      workflow: {
        id: record.workflowId,
        workspaceId: record.workspaceId,
        title: record.payload.title,
        description: record.payload.description,
        templateSnapshot: {},
        implementationMode: record.payload.implementationMode,
        acceptanceMode: record.payload.acceptanceMode,
        lifecycle: 'active',
        archivedAt: null,
        createdAt,
      },
      stages: record.payload.stages.map((name, index) => ({
        id: this.#ids.next('stage'),
        workflowId: record.workflowId,
        name,
        orderIndex: index,
        goal: null,
        suggestedTask: null,
        constraints: [],
      })),
    })
    if (!initialized.ok) {
      await this.#tree.removeWorkflowStaging({ workspaceMainDir, stagingId, operationId, marker })
      const cleared = await this.#global.workflowCreations.updateEvidence({
        token: record.token,
        expectedRevision: record.revision,
        stagingId: null,
        publishManifestHash: null,
        updatedAt: this.#clock.now(),
      })
      return this.#failIntent(cleared.ok ? cleared.value : record, initialized.error)
    }
    const persisted = await this.#tree.persistWorkflowPublish({
      workspaceMainDir,
      stagingId,
      operationId,
      marker,
      workflowId: record.workflowId,
    })
    if (!persisted.ok) return this.#failIntent(record, persisted.error)
    const withHash = await this.#global.workflowCreations.updateEvidence({
      token: record.token,
      expectedRevision: record.revision,
      publishManifestHash: persisted.value.manifestHash,
      updatedAt: this.#clock.now(),
    })
    if (!withHash.ok) return withHash
    const moved = await this.#global.workflowCreations.transition({
      token: record.token,
      expectedRevision: withHash.value.revision,
      to: 'publishing',
      updatedAt: this.#clock.now(),
    })
    if (!moved.ok) return moved
    return this.#publishAndFinalize({
      record: moved.value,
      workspaceMainDir,
      containerPath: containerPath,
      rootPath,
      destination: `workflows/${record.workflowId}`,
      stagingId,
      manifestHash: persisted.value.manifestHash,
      operationId,
      marker,
    })
  }

  async #publishAndFinalize(input: {
    readonly record: WorkflowCreationRecord
    readonly workspaceMainDir: string
    readonly containerPath: string
    readonly rootPath: string
    readonly destination: string
    readonly stagingId: string
    readonly manifestHash: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const published = await this.#tree.publishWorkflowStaging({
      workspaceMainDir: input.workspaceMainDir,
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
      workflowId: input.record.workflowId,
      expectedManifestHash: input.manifestHash,
    })
    if (!published.ok) {
      // The rename may have happened before an error was observed; adopt a
      // verified, hash-matching destination rather than reporting a false
      // failure or attempting another rename.
      const dest = await this.#tree.verifyPublishedTree({
        rootPath: input.containerPath,
        destination: input.destination,
        expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
      })
      if (dest.ok && dest.value.exists && dest.value.matches) {
        const manifest = await this.#tree.verifyPublishedManifest({
          rootPath: input.containerPath,
          destination: input.destination,
          expectedManifestHash: input.manifestHash,
        })
        if (manifest.ok && manifest.value.exists && manifest.value.hashMatches) {
          const verified = await this.#verifyPublishedWorkflow(input.rootPath, input.record)
          if (verified.ok) {
            await this.#tree.finalizeWorkflowPublish({
              workspaceMainDir: input.workspaceMainDir,
              stagingId: input.stagingId,
              operationId: input.operationId,
              marker: input.marker,
              workflowId: input.record.workflowId,
              expectedManifestHash: input.manifestHash,
            })
            return this.#finalizeSuccess(
              input.record,
              input.rootPath,
              verified.value.updatedAt,
              true
            )
          }
        }
      }
      return this.#failIntent(input.record, published.error)
    }
    const treeCheck = await this.#tree.verifyPublishedTree({
      rootPath: input.containerPath,
      destination: input.destination,
      expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
    })
    if (!treeCheck.ok) return this.#markRecovery(input.record, treeCheck.error)
    if (!treeCheck.value.exists || !treeCheck.value.matches) {
      return this.#markRecovery(
        input.record,
        appError('FILE_INTEGRITY_MISMATCH', { reason: 'destination_conflict' })
      )
    }
    const verified = await this.#verifyPublishedWorkflow(input.rootPath, input.record)
    if (!verified.ok) return this.#markRecovery(input.record, verified.error)
    await this.#tree.finalizeWorkflowPublish({
      workspaceMainDir: input.workspaceMainDir,
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
      workflowId: input.record.workflowId,
      expectedManifestHash: input.manifestHash,
    })
    return this.#finalizeSuccess(input.record, input.rootPath, verified.value.updatedAt, false)
  }

  async #finalizeSuccess(
    record: WorkflowCreationRecord,
    rootPath: string,
    workflowUpdatedAt: string,
    alreadyPublished: boolean
  ): Promise<AppResult<ConfirmWorkflowCreationResult>> {
    const now = this.#clock.now()
    const transaction = this.#unitOfWork.run(() => {
      const latest = this.#global.workflowCreations.getByToken(record.token)
      if (!latest.ok) return latest
      if (latest.value === null) {
        return {
          ok: false as const,
          error: appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' }),
        }
      }
      const current = latest.value
      if (current.state === 'succeeded') {
        if (current.result === null) {
          return {
            ok: false as const,
            error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
          }
        }
        return {
          ok: true as const,
          value: {
            workflowId: current.result.workflowId,
            workspaceId: current.result.workspaceId,
            workRoot: current.result.rootPath,
            title: current.result.title,
            alreadyExisted: true,
          },
        }
      }
      if (
        current.state !== 'publishing' &&
        current.state !== 'recovery_required' &&
        current.state !== 'pending'
      ) {
        return {
          ok: false as const,
          error: appError('INVALID_REQUEST', { field: 'state', reason: 'unsupported' }),
        }
      }
      const pathKey = this.#tree.pathKeyFor(rootPath)
      if (pathKey !== current.pathKey) {
        return { ok: false as const, error: appError('PATH_UNSAFE', { reason: 'forged_root' }) }
      }
      const existing = this.#global.workflowIndex.get(current.workflowId)
      if (!existing.ok) return existing
      if (
        existing.value !== null &&
        (existing.value.pathKey !== current.pathKey ||
          existing.value.workspaceId !== current.workspaceId)
      ) {
        return {
          ok: false as const,
          error: appError('DESTINATION_EXISTS', { targetPathKey: current.pathKey }),
        }
      }
      const index = this.#global.workflowIndex.upsert({
        workflowId: current.workflowId,
        workspaceId: current.workspaceId,
        rootPath,
        pathKey: current.pathKey,
        labelCache: current.payload.title,
        lifecycleCache: 'active',
        modifiedAtCache: workflowUpdatedAt as WorkflowCreationRecord['createdAt'],
        lastOpenedAt: now,
        updatedAt: now,
      })
      if (!index.ok) return index
      const moved = this.#global.workflowCreations.transition({
        token: current.token,
        expectedRevision: current.revision,
        to: 'succeeded',
        updatedAt: now,
        result: {
          workflowId: current.workflowId,
          workspaceId: current.workspaceId,
          rootPath,
          title: current.payload.title,
        },
      })
      if (!moved.ok) return moved
      if (moved.value.result === null) {
        return {
          ok: false as const,
          error: appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' }),
        }
      }
      return {
        ok: true as const,
        value: {
          workflowId: moved.value.result.workflowId,
          workspaceId: moved.value.result.workspaceId,
          workRoot: moved.value.result.rootPath,
          title: moved.value.result.title,
          alreadyExisted: alreadyPublished,
        },
      }
    })
    return transaction
  }

  /**
   * Startup reconciliation over non-terminal global creation intents only. It
   * never opens or migrates Workflow databases outside the target being
   * reconciled, never scans unregistered directories and never overwrites or
   * recreates a missing database.
   */
  async reconcilePending(): Promise<AppResult<CreationReconcileReport>> {
    const listed = this.#global.workflowCreations.listRecoverable()
    if (!listed.ok) return listed
    let recovered = 0
    let failed = 0
    const errorCodes: string[] = []
    for (const record of listed.value) {
      const result = await this.confirm(record.token)
      if (result.ok) recovered += 1
      else {
        failed += 1
        errorCodes.push(result.error.code)
      }
    }
    return ok({ scanned: listed.value.length, recovered, failed, errorCodes })
  }

  /** Deletes unconfirmed draft intents older than the cutoff (no files exist for drafts). */
  async expireDrafts(cutoffIso: string): Promise<AppResult<number>> {
    const listed = this.#global.workflowCreations.list()
    if (!listed.ok) return listed
    let removed = 0
    for (const record of listed.value) {
      if (record.state !== 'draft') continue
      if (record.createdAt >= cutoffIso) continue
      const deleted = this.#global.workflowCreations.delete(record.token)
      if (!deleted.ok) return deleted
      removed += 1
    }
    return ok(removed)
  }
}
