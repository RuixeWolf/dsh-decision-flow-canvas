/**
 * Controlled directory-tree staging and publication for P2 (task 1.1).
 *
 * Reuses SafeFileStore ownership sidecars, root identity verification, path
 * policy, same-volume no-overwrite rename and manifest verification. Adds only
 * the directory-tree primitives P2 needs: empty-directory staging, an absolute
 * staging path for Host-side database creation, published tree inspection, and
 * the `.decision-flow/workflows` container established below a real workspace
 * directory.
 */
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import type {
  PublishedTreeInfo,
  StagingInspectionInfo,
  WorkflowStagingInfo,
  WorkflowTreePort,
} from '../../application/ports/workflow-tree.js'
import { AppError, appError, type AppResult } from '../../shared/errors/index.js'
import type { OperationId } from '../../shared/ids.js'
import { ok } from '../../shared/result.js'
import { createAuthorizedRoot, getRootState, type AuthorizedRoot } from './authorized-root.js'
import { mapFileError } from './errors.js'
import { ensureDirectoryChain, type FileScanContext } from './file-scan.js'
import { DEFAULT_SAFE_FILE_SYSTEM, type SafeFileSystem } from './file-system.js'
import type { SafeFileStore, StagingHandle } from './safe-file-store.js'

function sha256DigestPort() {
  return {
    sha256Hex(value: string): string {
      return createHash('sha256').update(value, 'utf8').digest('hex')
    },
  }
}

interface StagedEntry {
  readonly root: AuthorizedRoot
  readonly handle: StagingHandle
  readonly rootPath: string
}

export interface DirectoryTreeServiceOptions {
  readonly store: SafeFileStore
  readonly fs?: SafeFileSystem
}

export class DirectoryTreeService implements WorkflowTreePort {
  readonly #store: SafeFileStore
  readonly #fs: SafeFileSystem
  readonly #staged = new Map<string, StagedEntry>()

  constructor(options: DirectoryTreeServiceOptions) {
    this.#store = options.store
    this.#fs = options.fs ?? DEFAULT_SAFE_FILE_SYSTEM
  }

  plannedWorkflowRoot(workspaceMainDir: string, workflowId: string): string {
    return join(resolve(workspaceMainDir), '.decision-flow', 'workflows', workflowId)
  }

  pathKeyFor(rootPath: string): string {
    const normalized = resolve(rootPath).normalize('NFC')
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized
  }

  async ensureWorkflowContainer(
    workspaceMainDir: string
  ): Promise<AppResult<{ readonly containerPath: string }>> {
    try {
      const authorized = await createAuthorizedRoot(workspaceMainDir, this.#fs)
      if (!authorized.ok) return authorized
      const state = getRootState(authorized.value)
      if (state === undefined) {
        return { ok: false, error: appError('PATH_UNSAFE', { reason: 'forged_root' }) }
      }
      const ctx: FileScanContext = {
        root: state,
        fs: this.#fs,
        limits: this.#store.limits,
        digest: sha256DigestPort(),
      }
      await ensureDirectoryChain(ctx, ['.decision-flow', 'workflows'])
      return ok({ containerPath: join(state.location, '.decision-flow') })
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error }
      return { ok: false, error: mapFileError(error, 'mkdir') }
    }
  }

  async #authorize(rootPath: string): Promise<AppResult<AuthorizedRoot>> {
    return this.#store.authorizeRoot(rootPath)
  }

  async #take(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<StagedEntry>> {
    const entry = this.#staged.get(input.stagingId)
    if (entry !== undefined) {
      if (entry.rootPath !== input.rootPath) {
        return {
          ok: false,
          error: appError('STAGING_OWNERSHIP_INVALID', { reason: 'staging_not_allocated' }),
        }
      }
      return ok(entry)
    }
    // After a process restart the in-memory handle is gone; the durable
    // ownership sidecar is the authority for re-attaching an unpublished tree.
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const recovered = await this.#store.recoverStagingHandle(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!recovered.ok) return recovered
    const next: StagedEntry = {
      root: root.value,
      handle: recovered.value,
      rootPath: input.rootPath,
    }
    this.#staged.set(input.stagingId, next)
    return ok(next)
  }

  async createWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<WorkflowStagingInfo>> {
    const container = await this.ensureWorkflowContainer(input.workspaceMainDir)
    if (!container.ok) return container
    const root = await this.#authorize(container.value.containerPath)
    if (!root.ok) return root
    const plan = await this.#store.allocateStaging(root.value, {
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!plan.ok) return plan
    const handle = await this.#store.createStaging(root.value, plan.value)
    if (!handle.ok) return handle
    const dir = await this.#store.stagingDirectoryPath(root.value, handle.value)
    if (!dir.ok) return dir
    this.#staged.set(plan.value.stagingId, {
      root: root.value,
      handle: handle.value,
      rootPath: container.value.containerPath,
    })
    return ok({
      stagingId: plan.value.stagingId,
      stagingDatabasePath: join(dir.value, 'workflow.sqlite'),
      resource: plan.value.resource,
    })
  }

  async persistWorkflowPublish(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
  }): Promise<AppResult<{ readonly destination: string; readonly manifestHash: string }>> {
    const containerPath = join(resolve(input.workspaceMainDir), '.decision-flow')
    const entry = await this.#take({
      rootPath: containerPath,
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!entry.ok) return entry
    const persisted = await this.#store.persistPublishIntent(entry.value.root, entry.value.handle, {
      destination: `workflows/${input.workflowId}`,
    })
    if (!persisted.ok) return persisted
    return ok({
      destination: persisted.value.destination,
      manifestHash: persisted.value.manifestHash,
    })
  }

  async publishWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly rootPath: string; readonly manifestHash: string }>> {
    const containerPath = join(resolve(input.workspaceMainDir), '.decision-flow')
    const entry = await this.#take({
      rootPath: containerPath,
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!entry.ok) return entry
    const published = await this.#store.publishStaging(entry.value.root, entry.value.handle, {
      destination: `workflows/${input.workflowId}`,
      expectedManifestHash: input.expectedManifestHash,
    })
    if (!published.ok) return published
    return ok({
      rootPath: join(containerPath, 'workflows', input.workflowId),
      manifestHash: published.value.manifestHash,
    })
  }

  async finalizeWorkflowPublish(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<void>> {
    const containerPath = join(resolve(input.workspaceMainDir), '.decision-flow')
    const root = await this.#authorize(containerPath)
    if (!root.ok) return root
    const finalized = await this.#store.finalizeCommittedSidecar(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
      destination: `workflows/${input.workflowId}`,
      expectedManifestHash: input.expectedManifestHash,
    })
    if (!finalized.ok) return finalized
    this.#staged.delete(input.stagingId)
    return ok(undefined)
  }

  async removeWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<void>> {
    const containerPath = join(resolve(input.workspaceMainDir), '.decision-flow')
    const root = await this.#authorize(containerPath)
    if (!root.ok) return root
    const removed = await this.#store.removeOwnedStaging(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!removed.ok) return removed
    this.#staged.delete(input.stagingId)
    return ok(undefined)
  }

  async createNodeStaging(input: {
    readonly workflowRoot: string
    readonly nodeId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<
    AppResult<{ readonly stagingId: string; readonly resource: WorkflowStagingInfo['resource'] }>
  > {
    const root = await this.#authorize(input.workflowRoot)
    if (!root.ok) return root
    const plan = await this.#store.allocateStaging(root.value, {
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!plan.ok) return plan
    const handle = await this.#store.createStaging(root.value, plan.value)
    if (!handle.ok) return handle
    this.#staged.set(plan.value.stagingId, {
      root: root.value,
      handle: handle.value,
      rootPath: resolve(input.workflowRoot),
    })
    return ok({ stagingId: plan.value.stagingId, resource: plan.value.resource })
  }

  async createNodeDirectories(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly directories: readonly string[]
  }): Promise<AppResult<void>> {
    const entry = await this.#take({
      rootPath: resolve(input.workflowRoot),
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!entry.ok) return entry
    for (const directory of input.directories) {
      const created = await this.#store.createStagingDirectory(
        entry.value.root,
        entry.value.handle,
        directory
      )
      if (!created.ok) return created
    }
    return ok(undefined)
  }

  async persistNodePublish(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
  }): Promise<AppResult<{ readonly destination: string; readonly manifestHash: string }>> {
    const entry = await this.#take({
      rootPath: resolve(input.workflowRoot),
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!entry.ok) return entry
    const persisted = await this.#store.persistPublishIntent(entry.value.root, entry.value.handle, {
      destination: `nodes/${input.nodeId}`,
    })
    if (!persisted.ok) return persisted
    return ok({
      destination: persisted.value.destination,
      manifestHash: persisted.value.manifestHash,
    })
  }

  async publishNodeStaging(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly manifestHash: string }>> {
    const entry = await this.#take({
      rootPath: resolve(input.workflowRoot),
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!entry.ok) return entry
    const published = await this.#store.publishStaging(entry.value.root, entry.value.handle, {
      destination: `nodes/${input.nodeId}`,
      expectedManifestHash: input.expectedManifestHash,
    })
    if (!published.ok) return published
    return ok({ manifestHash: published.value.manifestHash })
  }

  async finalizeNodePublish(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<void>> {
    const root = await this.#authorize(input.workflowRoot)
    if (!root.ok) return root
    const finalized = await this.#store.finalizeCommittedSidecar(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
      destination: `nodes/${input.nodeId}`,
      expectedManifestHash: input.expectedManifestHash,
    })
    if (!finalized.ok) return finalized
    this.#staged.delete(input.stagingId)
    return ok(undefined)
  }

  async removeNodeStaging(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<void>> {
    const root = await this.#authorize(input.workflowRoot)
    if (!root.ok) return root
    const removed = await this.#store.removeOwnedStaging(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!removed.ok) return removed
    this.#staged.delete(input.stagingId)
    return ok(undefined)
  }

  async inspectStaging(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<StagingInspectionInfo>> {
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const details = await this.#store.inspectStagingOwnership(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!details.ok) return details
    return ok({
      stagingExists: details.value.stagingExists,
      treeSafe: details.value.treeSafe,
      targetExists: details.value.targetExists,
      expectedDestination: details.value.sidecar.expectedDestination,
      expectedManifestHash: details.value.sidecar.expectedManifestHash,
    })
  }

  async scanOwnedStaging(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<{ readonly manifestHash: string }>> {
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const scanned = await this.#store.scanOwnedStaging(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
    })
    if (!scanned.ok) return scanned
    return ok({ manifestHash: scanned.value.manifestHash })
  }

  async retryPublishFromRecovery(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly destination: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly manifestHash: string }>> {
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const published = await this.#store.retryPublishFromRecovery(root.value, {
      stagingId: input.stagingId,
      operationId: input.operationId,
      marker: input.marker,
      destination: input.destination,
      expectedManifestHash: input.expectedManifestHash,
    })
    if (!published.ok) return published
    return ok({ manifestHash: published.value.manifestHash })
  }

  async verifyPublishedTree(input: {
    readonly rootPath: string
    readonly destination: string
    readonly expected: {
      readonly directories: readonly string[]
      readonly requiredFiles: readonly string[]
      readonly allowUnknown: boolean
    }
  }): Promise<AppResult<PublishedTreeInfo>> {
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const inspected = await this.#store.inspectPublishedTree(
      root.value,
      input.destination,
      input.expected
    )
    if (!inspected.ok) return inspected
    return ok(inspected.value)
  }

  async verifyPublishedManifest(input: {
    readonly rootPath: string
    readonly destination: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly exists: boolean; readonly hashMatches: boolean }>> {
    const root = await this.#authorize(input.rootPath)
    if (!root.ok) return root
    const verified = await this.#store.verifyDestinationManifest(
      root.value,
      input.destination,
      input.expectedManifestHash
    )
    if (!verified.ok) return verified
    return ok({ exists: verified.value.exists, hashMatches: verified.value.hashMatches })
  }
}
