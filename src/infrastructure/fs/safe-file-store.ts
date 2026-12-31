import { randomBytes as cryptoRandomBytes } from 'node:crypto'
import { join } from 'node:path'
import type {
  FilePublishIntent,
  OperationResourceRef,
} from '../../application/persistence/models.js'
import type { Clock } from '../../application/ports/clock.js'
import type { DigestPort } from '../../application/ports/digest.js'
import type { StagingPathInspection } from '../../application/ports/operation-file.js'
import { AppError, appError, type AppResult } from '../../shared/errors/index.js'
import type { IsoTimestamp, OperationId } from '../../shared/ids.js'
import { isUuid } from '../../shared/ids.js'
import type { StagingOwnershipInvalidReason } from '../../shared/vocabulary.js'
import { sha256Digest } from '../crypto/sha256-digest.js'
import {
  createAuthorizedRoot,
  getRootState,
  verifyRootIdentity,
  type AuthorizedRoot,
  type RootState,
} from './authorized-root.js'
import { mapFileError } from './errors.js'
import {
  assertExistingFileChain,
  assertNoSiblingCollision,
  assertRealDirectory,
  assertRegularSingleLinkFile,
  assertWithinRoot,
  copyRegularFileToStaging,
  ensureDirectoryChain,
  lstatMapped,
  mkdirMapped,
  readdirMapped,
  resolveWithinRoot,
  scanDirectoryInternal,
  scanSelectionInternal,
  scanStagingRootInternal,
  walkExistingDirectoryPrefix,
  type ExistingDirectoryPrefix,
  type FileScanContext,
} from './file-scan.js'
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  EXCLUSIVE_WRITE_OPEN_FLAGS,
  hasReliableIdentity,
  objectIdentity,
  READ_ONLY_OPEN_FLAGS,
  READ_WRITE_OPEN_FLAGS,
  sameObjectIdentity,
  type SafeFileHandle,
  type SafeFileSystem,
} from './file-system.js'
import { fileLimitError, resolveFileStoreLimits, type FileStoreLimits } from './limits.js'
import { computeManifestHash, type FileManifest } from './manifest.js'
import {
  foldPathSegment,
  parseRelativePath,
  validateSnapshotId,
  validateStagingId,
  type ParsedRelativePath,
} from './path-policy.js'
import {
  parseStagingSidecar,
  serializeStagingSidecar,
  STAGING_SIDECAR_DESTINATION_MAX,
  STAGING_SIDECAR_SCHEMA_VERSION,
  type StagingSidecar,
} from './staging-sidecar.js'

export type StagingResourceRef = Extract<OperationResourceRef, { readonly kind: 'staging_path' }>

export interface StagingPlan {
  readonly handleKind: 'dfc-staging-plan'
  readonly rootId: string
  readonly operationId: OperationId
  readonly marker: string
  readonly stagingId: string
  readonly relativePath: string
  readonly sidecarPath: string
  readonly resource: StagingResourceRef
}

export interface StagingHandle {
  readonly handleKind: 'dfc-staging-handle'
  readonly rootId: string
  readonly operationId: OperationId
  readonly marker: string
  readonly stagingId: string
  readonly relativePath: string
  readonly sidecarPath: string
  readonly createdAt: IsoTimestamp
  readonly resource: StagingResourceRef
}

export type StagingWriteContent = Uint8Array | string | AsyncIterable<Uint8Array | string>

export interface StagingOwnership {
  readonly operationId: OperationId
  readonly marker: string
}

export interface PublishIntentInput {
  readonly destination: string
  readonly expectedManifestHash?: string
}

export interface PersistedPublishIntent {
  readonly destination: string
  readonly destinationPathKey: string
  readonly manifest: FileManifest
  readonly manifestHash: string
  readonly sidecar: StagingSidecar
}

export interface FilePublishResult {
  readonly destination: string
  readonly targetPathKey: string
  readonly manifest: FileManifest
  readonly manifestHash: string
  readonly files: number
  readonly bytes: number
}

export interface FileSnapshotInput {
  readonly snapshotId: string
  readonly selections: readonly string[]
  readonly operationId: OperationId
  readonly marker: string
}

export interface FileSnapshotHookInput {
  readonly plan: StagingPlan
  readonly handle: StagingHandle
  readonly intent: FilePublishIntent
  readonly manifest: FileManifest
}

/** Journal hooks let the operation journal persist ownership and intent before mutation. */
export interface FileSnapshotJournalHooks {
  beforeStagingCreate(plan: StagingPlan): Promise<AppResult<void>>
  beforePublish(
    handle: StagingHandle,
    intent: FilePublishIntent,
    manifest: FileManifest
  ): Promise<AppResult<void>>
}

export interface FileSnapshotResult extends FilePublishResult {
  readonly snapshotId: string
  readonly sourceManifestHash: string
  readonly targetManifestHash: string
}

export interface StagingOwnershipDetails {
  readonly sidecar: StagingSidecar
  readonly sidecarAbs: string
  readonly stagingAbs: string
  readonly stagingExists: boolean
  readonly stagingIdentity: ReturnType<typeof objectIdentity> | null
  readonly treeSafe: boolean
  readonly targetExists: boolean
}

export interface StagingRemovalResult {
  readonly removedStaging: boolean
  readonly removedSidecar: boolean
}

export interface DestinationVerification {
  readonly exists: boolean
  readonly manifestHash: string | null
  readonly hashMatches: boolean
  readonly manifest: FileManifest | null
}

export interface PublishedTreeInspection {
  readonly exists: boolean
  readonly matches: boolean
  readonly directories: readonly string[]
  readonly files: readonly string[]
}

export interface SafeFileStoreOptions {
  readonly clock?: Clock
  readonly digest?: DigestPort
  readonly limits?: Partial<FileStoreLimits>
  readonly fs?: SafeFileSystem
  readonly randomBytes?: (size: number) => Uint8Array
}

interface PlanState {
  readonly rootHandle: AuthorizedRoot
  readonly rootState: RootState
  readonly stagingId: string
  readonly operationId: OperationId
  readonly marker: string
  readonly relativePath: string
  readonly sidecarPath: string
  readonly createdAt: IsoTimestamp
}

interface HandleState extends PlanState {
  readonly stagingAbs: string
  readonly sidecarAbs: string
  readonly identity: ReturnType<typeof objectIdentity>
  committed: boolean
}

const DEFAULT_CLOCK: Clock = {
  now: () => new Date().toISOString() as IsoTimestamp,
}
const SHA256_HEX = /^[0-9a-f]{64}$/
const SIDECAR_MAX_BYTES = 16 * 1024

function ownershipInvalid(
  reason: StagingOwnershipInvalidReason
): AppError<'STAGING_OWNERSHIP_INVALID'> {
  return appError('STAGING_OWNERSHIP_INVALID', { reason })
}

function validateOwnership(ownership: unknown): StagingOwnership {
  if (typeof ownership !== 'object' || ownership === null) {
    throw appError('INVALID_REQUEST', { field: 'ownership', reason: 'schema_invalid' })
  }
  const candidate = ownership as Partial<StagingOwnership>
  if (
    typeof candidate.operationId !== 'string' ||
    !isUuid(candidate.operationId) ||
    typeof candidate.marker !== 'string' ||
    candidate.marker.length === 0 ||
    candidate.marker.length > 256 ||
    candidate.marker.includes('\0')
  ) {
    throw appError('INVALID_REQUEST', { field: 'ownership', reason: 'schema_invalid' })
  }
  return { operationId: candidate.operationId as OperationId, marker: candidate.marker }
}

function validateExpectedHash(value: unknown): string {
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    throw appError('INVALID_REQUEST', { field: 'expectedManifestHash', reason: 'schema_invalid' })
  }
  return value
}

function sidecarAbsolute(root: RootState, stagingId: string): string {
  return join(root.location, '.staging', '.meta', `${stagingId}.json`)
}

function stagingAbsolute(root: RootState, stagingId: string): string {
  return join(root.location, '.staging', stagingId)
}

function sidecarRelative(stagingId: string): string {
  return `.staging/.meta/${stagingId}.json`
}

function stagingRelative(stagingId: string): string {
  return `.staging/${stagingId}`
}

/**
 * SafeFileStore: server-side file boundary for authorized roots, strict
 * relative paths, link/hard-link rejection, reproducible manifests, staging,
 * same-volume atomic publication, immutable snapshots and recovery primitives.
 */
export class SafeFileStore {
  readonly #clock: Clock
  readonly #digest: DigestPort
  readonly #limits: Readonly<FileStoreLimits>
  readonly #fs: SafeFileSystem
  readonly #randomBytes: (size: number) => Uint8Array
  readonly #plans = new WeakMap<StagingPlan, PlanState>()
  readonly #handles = new WeakMap<StagingHandle, HandleState>()
  readonly #writeQueues = new Map<string, Promise<void>>()

  constructor(options: SafeFileStoreOptions = {}) {
    this.#clock = options.clock ?? DEFAULT_CLOCK
    this.#digest = options.digest ?? sha256Digest
    this.#limits = resolveFileStoreLimits(options.limits)
    this.#fs = options.fs ?? DEFAULT_SAFE_FILE_SYSTEM
    this.#randomBytes = options.randomBytes ?? ((size) => cryptoRandomBytes(size))
  }

  get limits(): Readonly<FileStoreLimits> {
    return this.#limits
  }

  async authorizeRoot(rootPath: string): Promise<AppResult<AuthorizedRoot>> {
    return createAuthorizedRoot(rootPath, this.#fs)
  }

  manifestHash(manifest: FileManifest): string {
    return computeManifestHash(manifest, this.#digest, this.#limits)
  }

  #context(rootState: RootState): FileScanContext {
    return {
      root: rootState,
      fs: this.#fs,
      limits: this.#limits,
      digest: this.#digest,
    }
  }

  async #capture<T>(
    operation: Parameters<typeof mapFileError>[1],
    fn: () => Promise<T>
  ): Promise<AppResult<T>> {
    try {
      return { ok: true, value: await fn() }
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error }
      return { ok: false, error: mapFileError(error, operation) }
    }
  }

  async #verifyRoot(root: unknown): Promise<RootState> {
    const state = getRootState(root)
    if (state === undefined) throw appError('PATH_UNSAFE', { reason: 'forged_root' })
    const verified = await verifyRootIdentity(root, this.#fs)
    if (!verified.ok) throw verified.error
    return verified.value
  }

  async #withRootLock<T>(root: AuthorizedRoot, fn: () => Promise<T>): Promise<T> {
    if (getRootState(root) === undefined) {
      throw appError('PATH_UNSAFE', { reason: 'forged_root' })
    }
    const key = root.rootId
    const previous = this.#writeQueues.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.#writeQueues.set(key, tail)
    await previous
    try {
      return await fn()
    } finally {
      release()
      if (this.#writeQueues.get(key) === tail) this.#writeQueues.delete(key)
    }
  }

  async scanDirectory(
    root: AuthorizedRoot,
    relativeDirectory: string
  ): Promise<AppResult<FileManifest>> {
    return this.#capture('readdir', async () => {
      const state = await this.#verifyRoot(root)
      const manifest = await scanDirectoryInternal(this.#context(state), relativeDirectory)
      await this.#verifyRoot(root)
      return manifest
    })
  }

  async scanSelection(
    root: AuthorizedRoot,
    selections: readonly string[]
  ): Promise<AppResult<FileManifest>> {
    return this.#capture('read', async () => {
      const state = await this.#verifyRoot(root)
      const manifest = await scanSelectionInternal(this.#context(state), selections)
      await this.#verifyRoot(root)
      return manifest
    })
  }

  async allocateStaging(
    root: AuthorizedRoot,
    ownership: StagingOwnership
  ): Promise<AppResult<StagingPlan>> {
    return this.#capture('open', async () => {
      const state = await this.#verifyRoot(root)
      const plan = this.#allocatePlan(state, root, ownership)
      await this.#verifyRoot(root)
      return plan
    })
  }

  #allocatePlan(
    rootState: RootState,
    rootHandle: AuthorizedRoot,
    ownershipInput: StagingOwnership
  ): StagingPlan {
    const ownership = validateOwnership(ownershipInput)
    const stagingId = `stg-${Buffer.from(this.#randomBytes(16)).toString('hex')}`
    const validId = validateStagingId(stagingId, this.#limits)
    if (!validId.ok) throw validId.error
    const relativePath = stagingRelative(stagingId)
    const sidecarPath = sidecarRelative(stagingId)
    const resource: StagingResourceRef = {
      kind: 'staging_path',
      pathKind: 'directory',
      rootId: rootHandle.rootId,
      relativePath,
      marker: ownership.marker,
    }
    const plan: StagingPlan = Object.freeze({
      handleKind: 'dfc-staging-plan',
      rootId: rootHandle.rootId,
      operationId: ownership.operationId,
      marker: ownership.marker,
      stagingId,
      relativePath,
      sidecarPath,
      resource,
    })
    this.#plans.set(plan, {
      rootHandle,
      rootState,
      stagingId,
      operationId: ownership.operationId,
      marker: ownership.marker,
      relativePath,
      sidecarPath,
      createdAt: this.#clock.now(),
    })
    return plan
  }

  async createStaging(root: AuthorizedRoot, plan: StagingPlan): Promise<AppResult<StagingHandle>> {
    return this.#capture('mkdir', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const handle = await this.#createStagingLocked(state, root, plan)
        await this.#verifyRoot(root)
        return handle
      })
    )
  }

  /**
   * Re-attaches a live staging handle after a process restart from the verified
   * ownership sidecar. Requires the existing staging tree to be safe and still
   * owned by this root/operation/marker; no new directory or sidecar is made.
   */
  async recoverStagingHandle(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
    }
  ): Promise<AppResult<StagingHandle>> {
    return this.#capture('lstat', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const details = await this.#inspectStagingOwnershipLocked(state, input)
        if (!details.stagingExists || details.stagingIdentity === null) {
          throw ownershipInvalid('staging_mismatch')
        }
        if (!details.treeSafe) throw ownershipInvalid('unsafe_staging_tree')
        const relativePath = stagingRelative(input.stagingId)
        const sidecarPath = sidecarRelative(input.stagingId)
        const createdAt = details.sidecar.createdAt as IsoTimestamp
        const handleState: HandleState = {
          rootHandle: root,
          rootState: state,
          stagingId: input.stagingId,
          operationId: input.operationId,
          marker: input.marker,
          relativePath,
          sidecarPath,
          createdAt,
          stagingAbs: details.stagingAbs,
          sidecarAbs: details.sidecarAbs,
          identity: details.stagingIdentity,
          committed: false,
        }
        const resource: StagingResourceRef = {
          kind: 'staging_path',
          pathKind: 'directory',
          rootId: root.rootId,
          relativePath,
          marker: input.marker,
        }
        const handle: StagingHandle = Object.freeze({
          handleKind: 'dfc-staging-handle',
          rootId: root.rootId,
          operationId: input.operationId,
          marker: input.marker,
          stagingId: input.stagingId,
          relativePath,
          sidecarPath,
          createdAt,
          resource,
        })
        this.#handles.set(handle, handleState)
        await this.#verifyRoot(root)
        return handle
      })
    )
  }

  async #createStagingLocked(
    rootState: RootState,
    rootHandle: AuthorizedRoot,
    plan: StagingPlan
  ): Promise<StagingHandle> {
    const planState = this.#plans.get(plan)
    if (
      planState === undefined ||
      plan.handleKind !== 'dfc-staging-plan' ||
      planState.rootHandle !== rootHandle ||
      planState.rootState.rootId !== rootState.rootId
    ) {
      throw ownershipInvalid('forged_staging')
    }
    const stagingIdCheck = validateStagingId(plan.stagingId, this.#limits)
    if (!stagingIdCheck.ok || plan.stagingId !== planState.stagingId) {
      throw ownershipInvalid('staging_mismatch')
    }
    if (
      plan.operationId !== planState.operationId ||
      plan.marker !== planState.marker ||
      plan.relativePath !== planState.relativePath ||
      plan.sidecarPath !== planState.sidecarPath
    ) {
      throw ownershipInvalid('forged_staging')
    }
    const ctx = this.#context(rootState)
    await ensureDirectoryChain(ctx, ['.staging', '.meta'])
    const stagingAbs = stagingAbsolute(rootState, planState.stagingId)
    const sidecarAbs = sidecarAbsolute(rootState, planState.stagingId)
    for (const [path, reason] of [
      [stagingAbs, 'staging_mismatch'],
      [sidecarAbs, 'sidecar_invalid'],
    ] as const) {
      try {
        await this.#fs.lstat(path)
        throw ownershipInvalid(reason)
      } catch (error) {
        if (error instanceof AppError) throw error
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw mapFileError(error, 'lstat')
        }
      }
    }
    await mkdirMapped(this.#fs, stagingAbs)
    let stagingStat
    try {
      stagingStat = await lstatMapped(this.#fs, stagingAbs)
      await assertRealDirectory(stagingStat)
    } catch (error) {
      try {
        await this.#fs.rmdir(stagingAbs)
      } catch {
        // best-effort cleanup of the still-empty directory
      }
      throw error
    }
    const sidecar: StagingSidecar = {
      schemaVersion: STAGING_SIDECAR_SCHEMA_VERSION,
      stagingId: planState.stagingId,
      operationId: planState.operationId,
      marker: planState.marker,
      rootId: rootState.rootId,
      rootDev: rootState.identity.dev.toString(),
      rootIno: rootState.identity.ino.toString(),
      relativePath: planState.relativePath,
      createdAt: planState.createdAt,
      expectedDestination: null,
      expectedManifestHash: null,
    }
    try {
      await this.#writeExclusiveBytes(
        ctx,
        sidecarAbs,
        Buffer.from(serializeStagingSidecar(sidecar), 'utf8'),
        planState.sidecarPath
      )
      await this.#syncDirectory(join(rootState.location, '.staging', '.meta'))
    } catch (error) {
      try {
        await this.#fs.rmdir(stagingAbs)
      } catch {
        // best-effort cleanup; the operation journal still records ownership
      }
      throw error
    }
    const handleState: HandleState = {
      rootHandle,
      rootState,
      stagingId: planState.stagingId,
      operationId: planState.operationId,
      marker: planState.marker,
      relativePath: planState.relativePath,
      sidecarPath: planState.sidecarPath,
      createdAt: planState.createdAt,
      stagingAbs,
      sidecarAbs,
      identity: objectIdentity(stagingStat),
      committed: false,
    }
    const handle: StagingHandle = Object.freeze({
      handleKind: 'dfc-staging-handle',
      rootId: rootHandle.rootId,
      operationId: planState.operationId,
      marker: planState.marker,
      stagingId: planState.stagingId,
      relativePath: planState.relativePath,
      sidecarPath: planState.sidecarPath,
      createdAt: planState.createdAt,
      resource: plan.resource,
    })
    this.#handles.set(handle, handleState)
    return handle
  }

  async #syncDirectory(path: string): Promise<void> {
    if (this.#fs.syncDirectory === undefined) return
    try {
      await this.#fs.syncDirectory(path)
    } catch {
      // Directory fsync is best-effort where the platform supports it.
    }
  }

  async #assertHandle(
    rootHandle: AuthorizedRoot,
    rootState: RootState,
    handle: StagingHandle
  ): Promise<{ readonly handleState: HandleState; readonly sidecar: StagingSidecar }> {
    const handleState = this.#handles.get(handle)
    if (
      handleState === undefined ||
      handle.handleKind !== 'dfc-staging-handle' ||
      handleState.rootHandle !== rootHandle ||
      handleState.rootState.rootId !== rootState.rootId ||
      handle.stagingId !== handleState.stagingId ||
      handle.operationId !== handleState.operationId ||
      handle.marker !== handleState.marker
    ) {
      throw ownershipInvalid('forged_staging')
    }
    const sidecar = await this.#readSidecar(rootState, handleState.stagingId)
    this.#verifySidecarAgainstRoot(rootState, sidecar)
    if (
      sidecar.operationId !== handleState.operationId ||
      sidecar.marker !== handleState.marker ||
      sidecar.stagingId !== handleState.stagingId ||
      sidecar.relativePath !== handleState.relativePath
    ) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    return { handleState, sidecar }
  }

  #verifySidecarAgainstRoot(rootState: RootState, sidecar: StagingSidecar): void {
    if (
      sidecar.rootId !== rootState.rootId ||
      sidecar.rootDev !== rootState.identity.dev.toString() ||
      sidecar.rootIno !== rootState.identity.ino.toString()
    ) {
      throw ownershipInvalid('root_mismatch')
    }
  }

  async #resolveSafeMetaDirectory(rootState: RootState): Promise<string> {
    try {
      const prefix = await walkExistingDirectoryPrefix(this.#context(rootState), [
        '.staging',
        '.meta',
      ])
      if (prefix.missingAt !== null) throw ownershipInvalid('sidecar_missing')
      return prefix.parentAbs
    } catch (error) {
      if (error instanceof AppError) {
        if (error.code === 'STAGING_OWNERSHIP_INVALID') throw error
        throw ownershipInvalid('sidecar_invalid')
      }
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
  }

  async #readSidecar(rootState: RootState, stagingId: string): Promise<StagingSidecar> {
    const validId = validateStagingId(stagingId, this.#limits)
    if (!validId.ok) throw ownershipInvalid('sidecar_invalid')
    const metaDirAbs = await this.#resolveSafeMetaDirectory(rootState)
    const sidecarAbs = join(metaDirAbs, `${stagingId}.json`)
    let sidecarStat
    try {
      sidecarStat = await this.#fs.lstat(sidecarAbs)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw ownershipInvalid('sidecar_missing')
      }
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
    try {
      await assertRegularSingleLinkFile(sidecarStat)
    } catch {
      throw ownershipInvalid('sidecar_invalid')
    }
    if (sidecarStat.size > BigInt(SIDECAR_MAX_BYTES)) throw ownershipInvalid('sidecar_invalid')
    let handle
    try {
      handle = await this.#fs.open(sidecarAbs, READ_ONLY_OPEN_FLAGS)
    } catch (error) {
      throw mapFileError(error, 'open', { readOperation: true })
    }
    let text: string
    try {
      const opened = await handle.stat()
      try {
        await assertRegularSingleLinkFile(opened)
      } catch {
        throw ownershipInvalid('sidecar_invalid')
      }
      if (
        !sameObjectIdentity(objectIdentity(opened), objectIdentity(sidecarStat)) ||
        opened.size !== sidecarStat.size
      ) {
        throw appError('FILE_CHANGED', { reason: 'identity_changed' })
      }
      const chunks: Buffer[] = []
      let total = 0n
      let position = 0
      const buffer = Buffer.allocUnsafe(4096)
      while (true) {
        let result
        try {
          result = await handle.read(buffer, 0, buffer.length, position)
        } catch (error) {
          throw mapFileError(error, 'read', { readOperation: true })
        }
        if (result.bytesRead === 0) break
        total += BigInt(result.bytesRead)
        if (total > BigInt(SIDECAR_MAX_BYTES)) throw ownershipInvalid('sidecar_invalid')
        chunks.push(Buffer.from(buffer.subarray(0, result.bytesRead)))
        position += result.bytesRead
      }
      if (total !== sidecarStat.size) throw ownershipInvalid('sidecar_invalid')
      text = Buffer.concat(chunks).toString('utf8')
    } finally {
      try {
        await handle.close()
      } catch {
        // Sidecar bytes were fully read and verified; keep the primary outcome.
      }
    }
    const sidecar = parseStagingSidecar(text)
    if (sidecar.stagingId !== stagingId) throw ownershipInvalid('sidecar_mismatch')
    return sidecar
  }

  async #writeExclusiveBytes(
    ctx: FileScanContext,
    targetAbs: string,
    bytes: Uint8Array,
    targetPathKey: string
  ): Promise<void> {
    let handle: SafeFileHandle
    try {
      handle = await ctx.fs.open(targetAbs, EXCLUSIVE_WRITE_OPEN_FLAGS, 0o600)
    } catch (error) {
      throw mapFileError(error, 'open', { targetPathKey })
    }
    let bodyError: unknown
    try {
      let offset = 0
      while (offset < bytes.length) {
        const result = await handle.write(bytes, offset, bytes.length - offset, null)
        if (result.bytesWritten <= 0) {
          throw appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' })
        }
        offset += result.bytesWritten
      }
      const stat = await handle.stat()
      await assertRegularSingleLinkFile(stat)
      if (stat.size !== BigInt(bytes.length)) {
        throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'size_mismatch' })
      }
      await handle.sync()
    } catch (error) {
      bodyError = error
      throw error instanceof AppError ? error : mapFileError(error, 'write')
    } finally {
      try {
        await handle.close()
      } catch {
        // Data was fsynced and verified before close; keep the primary outcome.
      }
      if (bodyError !== undefined) {
        try {
          await ctx.fs.unlink(targetAbs)
        } catch {
          // best-effort cleanup of an exclusively-created partial file
        }
      }
    }
  }

  async writeStagingFile(
    root: AuthorizedRoot,
    handle: StagingHandle,
    relativePath: string,
    content: StagingWriteContent
  ): Promise<
    AppResult<{ readonly relativePath: string; readonly pathKey: string; readonly size: number }>
  > {
    return this.#capture('write', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const { handleState } = await this.#assertHandle(root, state, handle)
        if (handleState.committed) throw ownershipInvalid('staging_mismatch')
        const result = await this.#writeStagingFileLocked(state, handleState, relativePath, content)
        await this.#verifyRoot(root)
        return result
      })
    )
  }

  /**
   * Resolves the absolute directory of a live staging handle. Used only by the
   * Host process (for example to place a fresh Workflow database into staging);
   * the path never leaves the Host boundary.
   */
  async stagingDirectoryPath(
    root: AuthorizedRoot,
    handle: StagingHandle
  ): Promise<AppResult<string>> {
    return this.#capture('lstat', async () => {
      const state = await this.#verifyRoot(root)
      const { handleState } = await this.#assertHandle(root, state, handle)
      if (handleState.committed) throw ownershipInvalid('staging_mismatch')
      await this.#verifyHandleStaging(state, handleState)
      return handleState.stagingAbs
    })
  }

  /**
   * Creates one empty directory inside an owned staging tree. Rejects links,
   * case/NFC collisions, reserved `.meta` and otherwise existing targets.
   */
  async createStagingDirectory(
    root: AuthorizedRoot,
    handle: StagingHandle,
    relativePath: string
  ): Promise<AppResult<{ readonly relativePath: string; readonly pathKey: string }>> {
    return this.#capture('mkdir', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const { handleState } = await this.#assertHandle(root, state, handle)
        if (handleState.committed) throw ownershipInvalid('staging_mismatch')
        const parsed = parseRelativePath(relativePath, this.#limits, { forbidDotMeta: true })
        await this.#verifyHandleStaging(state, handleState)
        const ctx = this.#context(state)
        const parentSegments = ['.staging', handleState.stagingId, ...parsed.segments.slice(0, -1)]
        const parentAbs = await ensureDirectoryChain(ctx, parentSegments)
        const finalSegment = parsed.segments.at(-1) as string
        const exact = await assertNoSiblingCollision(this.#fs, parentAbs, finalSegment)
        if (exact) {
          throw appError('DESTINATION_EXISTS', { targetPathKey: parsed.pathKey })
        }
        const targetAbs = assertWithinRoot(state.location, join(parentAbs, finalSegment))
        await mkdirMapped(this.#fs, targetAbs)
        const stat = await lstatMapped(this.#fs, targetAbs)
        await assertRealDirectory(stat)
        await this.#syncDirectory(parentAbs)
        await this.#verifyRoot(root)
        return { relativePath: parsed.displayPath, pathKey: parsed.pathKey }
      })
    )
  }

  async #writeStagingFileLocked(
    rootState: RootState,
    handleState: HandleState,
    relativePath: unknown,
    content: StagingWriteContent
  ): Promise<{ readonly relativePath: string; readonly pathKey: string; readonly size: number }> {
    const ctx = this.#context(rootState)
    const parsed = parseRelativePath(relativePath, this.#limits, { forbidDotMeta: true })
    await this.#verifyHandleStaging(rootState, handleState)
    const parentSegments = ['.staging', handleState.stagingId, ...parsed.segments.slice(0, -1)]
    const parentAbs = await ensureDirectoryChain(ctx, parentSegments)
    const finalSegment = parsed.segments.at(-1) as string
    const exact = await assertNoSiblingCollision(this.#fs, parentAbs, finalSegment)
    if (exact) {
      throw appError('DESTINATION_EXISTS', { targetPathKey: parsed.pathKey })
    }
    const targetAbs = assertWithinRoot(rootState.location, join(parentAbs, finalSegment))
    const size = await this.#writeContentExclusive(ctx, targetAbs, content, parsed.pathKey)
    await this.#syncDirectory(parentAbs)
    return { relativePath: parsed.displayPath, pathKey: parsed.pathKey, size: Number(size) }
  }

  async #verifyHandleStaging(rootState: RootState, handleState: HandleState): Promise<void> {
    const sidecar = await this.#readSidecar(rootState, handleState.stagingId)
    this.#verifySidecarAgainstRoot(rootState, sidecar)
    if (
      sidecar.operationId !== handleState.operationId ||
      sidecar.marker !== handleState.marker ||
      sidecar.relativePath !== handleState.relativePath
    ) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    if (handleState.committed) throw ownershipInvalid('staging_mismatch')
    let stat
    try {
      stat = await this.#fs.lstat(handleState.stagingAbs)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw ownershipInvalid('staging_mismatch')
      }
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
    if (stat.isSymbolicLink()) throw ownershipInvalid('unsafe_staging_tree')
    if (!stat.isDirectory() || !hasReliableIdentity(stat)) {
      throw ownershipInvalid('staging_mismatch')
    }
    if (!sameObjectIdentity(objectIdentity(stat), handleState.identity)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' })
    }
  }

  async #writeContentExclusive(
    ctx: FileScanContext,
    targetAbs: string,
    content: StagingWriteContent,
    targetPathKey: string
  ): Promise<bigint> {
    if (typeof content === 'string' || content instanceof Uint8Array) {
      const bytes =
        typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.length
      if (bytes > ctx.limits.maxFileBytes) {
        throw fileLimitError('single_file_bytes', bytes, ctx.limits.maxFileBytes)
      }
    } else if (
      typeof content !== 'object' ||
      content === null ||
      typeof (content as { readonly [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] !==
        'function'
    ) {
      throw appError('INVALID_REQUEST', { field: 'content', reason: 'schema_invalid' })
    }
    let handle: SafeFileHandle
    try {
      handle = await ctx.fs.open(targetAbs, EXCLUSIVE_WRITE_OPEN_FLAGS, 0o600)
    } catch (error) {
      throw mapFileError(error, 'open', { targetPathKey })
    }
    let bodyError: unknown
    let total = 0n
    try {
      const writeChunk = async (chunk: Uint8Array): Promise<void> => {
        if (chunk.length === 0) return
        total += BigInt(chunk.length)
        if (total > BigInt(ctx.limits.maxFileBytes)) {
          throw fileLimitError('single_file_bytes', total, ctx.limits.maxFileBytes)
        }
        let offset = 0
        while (offset < chunk.length) {
          let result
          try {
            result = await handle.write(chunk, offset, chunk.length - offset, null)
          } catch (error) {
            throw mapFileError(error, 'write')
          }
          if (result.bytesWritten <= 0) {
            throw appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' })
          }
          offset += result.bytesWritten
        }
      }
      if (typeof content === 'string') {
        await writeChunk(Buffer.from(content, 'utf8'))
      } else if (content instanceof Uint8Array) {
        await writeChunk(content)
      } else {
        for await (const part of content) {
          if (typeof part === 'string') {
            await writeChunk(Buffer.from(part, 'utf8'))
          } else if (part instanceof Uint8Array) {
            await writeChunk(part)
          } else {
            throw appError('INVALID_REQUEST', { field: 'content', reason: 'schema_invalid' })
          }
        }
      }
      const stat = await handle.stat()
      await assertRegularSingleLinkFile(stat)
      if (stat.size !== total) {
        throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'size_mismatch' })
      }
      await handle.sync()
    } catch (error) {
      bodyError = error
      throw error instanceof AppError ? error : mapFileError(error, 'write')
    } finally {
      try {
        await handle.close()
      } catch {
        // Data was fsynced and verified before close; keep the primary outcome.
      }
      if (bodyError !== undefined) {
        try {
          await ctx.fs.unlink(targetAbs)
        } catch {
          // best-effort cleanup of a partial exclusive write
        }
      }
    }
    return total
  }

  async scanStaging(root: AuthorizedRoot, handle: StagingHandle): Promise<AppResult<FileManifest>> {
    return this.#capture('read', async () => {
      const state = await this.#verifyRoot(root)
      const { handleState } = await this.#assertHandle(root, state, handle)
      if (handleState.committed) throw ownershipInvalid('staging_mismatch')
      await this.#verifyHandleStaging(state, handleState)
      const ctx = this.#context(state)
      const manifest = await scanStagingRootInternal(ctx, handleState.stagingAbs)
      await this.#verifyRoot(root)
      return manifest
    })
  }

  #parsePublishDestination(input: unknown): ParsedRelativePath {
    let parsed: ParsedRelativePath
    try {
      parsed = parseRelativePath(input, this.#limits, {
        allowReservedServicePaths: true,
        forbidDotMeta: true,
      })
    } catch (error) {
      if (error instanceof AppError) throw error
      throw appError('PATH_UNSAFE', { reason: 'destination_invalid' })
    }
    const firstKey = foldPathSegment(parsed.segments[0] as string)
    if (parsed.displayPath.length > STAGING_SIDECAR_DESTINATION_MAX) {
      throw appError('PATH_UNSAFE', { reason: 'too_long' })
    }
    if (firstKey === '.staging') {
      throw appError('PATH_UNSAFE', { reason: 'reserved_service_path' })
    }
    if (firstKey === 'snapshots') {
      if (parsed.segments.length !== 2) {
        throw appError('PATH_UNSAFE', { reason: 'destination_invalid' })
      }
      const snapshotId = validateSnapshotId(parsed.segments[1], this.#limits)
      if (!snapshotId.ok) throw snapshotId.error
    }
    return parsed
  }

  async #assertDestinationAbsent(
    rootState: RootState,
    destination: ParsedRelativePath
  ): Promise<void> {
    const parentSegments = destination.segments.slice(0, -1)
    const prefix = await walkExistingDirectoryPrefix(this.#context(rootState), parentSegments)
    if (prefix.missingAt !== null) return
    const finalSegment = destination.segments.at(-1) as string
    const exact = await assertNoSiblingCollision(this.#fs, prefix.parentAbs, finalSegment)
    if (exact) {
      const targetAbs = resolveWithinRoot(rootState, destination.segments)
      const stat = await lstatMapped(this.#fs, targetAbs)
      if (stat.isSymbolicLink()) {
        throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' })
      }
      throw appError('DESTINATION_EXISTS', { targetPathKey: destination.pathKey })
    }
  }

  async persistPublishIntent(
    root: AuthorizedRoot,
    handle: StagingHandle,
    input: PublishIntentInput
  ): Promise<AppResult<PersistedPublishIntent>> {
    return this.#capture('write', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const { handleState } = await this.#assertHandle(root, state, handle)
        const persisted = await this.#persistPublishIntentLocked(state, handleState, input)
        await this.#verifyRoot(root)
        return persisted
      })
    )
  }

  async #persistPublishIntentLocked(
    rootState: RootState,
    handleState: HandleState,
    input: PublishIntentInput
  ): Promise<PersistedPublishIntent> {
    await this.#verifyHandleStaging(rootState, handleState)
    const destination = this.#parsePublishDestination(input.destination)
    let expectedHash: string | undefined
    if (input.expectedManifestHash !== undefined) {
      expectedHash = validateExpectedHash(input.expectedManifestHash)
    }
    const ctx = this.#context(rootState)
    await this.#assertDestinationAbsent(rootState, destination)
    const sidecar = await this.#readSidecar(rootState, handleState.stagingId)
    this.#verifySidecarAgainstRoot(rootState, sidecar)
    if (sidecar.operationId !== handleState.operationId || sidecar.marker !== handleState.marker) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    const manifest = await scanStagingRootInternal(ctx, handleState.stagingAbs)
    const computedHash = computeManifestHash(manifest, this.#digest, this.#limits)
    if (expectedHash !== undefined && expectedHash !== computedHash) {
      throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
    }
    const manifestHash = expectedHash ?? computedHash
    if (
      sidecar.expectedDestination !== null &&
      sidecar.expectedDestination !== destination.displayPath
    ) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    if (sidecar.expectedManifestHash !== null && sidecar.expectedManifestHash !== manifestHash) {
      throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
    }
    const updated: StagingSidecar = {
      ...sidecar,
      expectedDestination: destination.displayPath,
      expectedManifestHash: manifestHash,
    }
    await this.#writeSidecarInPlace(ctx, handleState, updated)
    return {
      destination: destination.displayPath,
      destinationPathKey: destination.pathKey,
      manifest,
      manifestHash,
      sidecar: updated,
    }
  }

  async #writeSidecarInPlace(
    ctx: FileScanContext,
    handleState: HandleState,
    sidecar: StagingSidecar
  ): Promise<void> {
    const metaDirAbs = await this.#resolveSafeMetaDirectory(ctx.root)
    const sidecarAbs = join(metaDirAbs, `${handleState.stagingId}.json`)
    let sidecarStat
    try {
      sidecarStat = await this.#fs.lstat(sidecarAbs)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw ownershipInvalid('sidecar_missing')
      }
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
    try {
      await assertRegularSingleLinkFile(sidecarStat)
    } catch {
      throw ownershipInvalid('sidecar_invalid')
    }
    let handle
    try {
      handle = await this.#fs.open(sidecarAbs, READ_WRITE_OPEN_FLAGS)
    } catch (error) {
      throw mapFileError(error, 'open')
    }
    const bytes = Buffer.from(serializeStagingSidecar(sidecar), 'utf8')
    try {
      const opened = await handle.stat()
      try {
        await assertRegularSingleLinkFile(opened)
      } catch {
        throw ownershipInvalid('sidecar_invalid')
      }
      if (
        !sameObjectIdentity(objectIdentity(opened), objectIdentity(sidecarStat)) ||
        opened.size !== sidecarStat.size
      ) {
        throw appError('FILE_CHANGED', { reason: 'identity_changed' })
      }
      let offset = 0
      while (offset < bytes.length) {
        const result = await handle.write(bytes, offset, bytes.length - offset, offset)
        if (result.bytesWritten <= 0) {
          throw appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' })
        }
        offset += result.bytesWritten
      }
      await handle.truncate(bytes.length)
      await handle.sync()
      await this.#syncDirectory(metaDirAbs)
    } catch (error) {
      throw error instanceof AppError ? error : mapFileError(error, 'write')
    } finally {
      try {
        await handle.close()
      } catch {
        // Sidecar was written and synced before close; keep the primary outcome.
      }
    }
  }

  async publishStaging(
    root: AuthorizedRoot,
    handle: StagingHandle,
    input: Partial<PublishIntentInput> = {}
  ): Promise<AppResult<FilePublishResult>> {
    return this.#capture('rename', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const { handleState, sidecar } = await this.#assertHandle(root, state, handle)
        const published = await this.#publishLocked(root, state, handleState, input, sidecar)
        await this.#verifyRoot(root)
        return published
      })
    )
  }

  async #publishLocked(
    rootHandle: AuthorizedRoot,
    rootState: RootState,
    handleState: HandleState,
    input: Partial<PublishIntentInput>,
    existingSidecar?: StagingSidecar
  ): Promise<FilePublishResult> {
    if (handleState.committed) throw ownershipInvalid('staging_mismatch')
    await this.#verifyHandleStaging(rootState, handleState)
    let sidecar = existingSidecar ?? (await this.#readSidecar(rootState, handleState.stagingId))
    if (sidecar.expectedDestination === null || sidecar.expectedManifestHash === null) {
      if (input.destination === undefined) {
        throw ownershipInvalid('sidecar_mismatch')
      }
      await this.#persistPublishIntentLocked(rootState, handleState, {
        destination: input.destination,
        ...(input.expectedManifestHash === undefined
          ? {}
          : { expectedManifestHash: input.expectedManifestHash }),
      })
      sidecar = await this.#readSidecar(rootState, handleState.stagingId)
    }
    if (input.destination !== undefined && input.destination !== sidecar.expectedDestination) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    const expectedHash = sidecar.expectedManifestHash
    if (expectedHash === null) throw ownershipInvalid('sidecar_mismatch')
    if (
      input.expectedManifestHash !== undefined &&
      validateExpectedHash(input.expectedManifestHash) !== expectedHash
    ) {
      throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
    }
    let destination: ParsedRelativePath
    try {
      destination = this.#parsePublishDestination(sidecar.expectedDestination)
    } catch {
      throw ownershipInvalid('sidecar_invalid')
    }
    const ctx = this.#context(rootState)
    const destinationAbs = resolveWithinRoot(rootState, destination.segments)
    await this.#assertDestinationAbsent(rootState, destination)
    const parentSegments = destination.segments.slice(0, -1)
    const destinationParent =
      parentSegments.length === 0
        ? rootState.location
        : await ensureDirectoryChain(ctx, parentSegments)
    const parentStat = await lstatMapped(this.#fs, destinationParent)
    await assertRealDirectory(parentStat)
    await this.#assertDestinationAbsent(rootState, destination)
    let stagingVolume
    let destinationVolume
    try {
      stagingVolume = await this.#fs.volumeId(handleState.stagingAbs)
      destinationVolume = await this.#fs.volumeId(destinationParent)
    } catch (error) {
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
    if (stagingVolume !== destinationVolume) {
      throw appError('CROSS_VOLUME_UNSUPPORTED', { reason: 'device_mismatch' })
    }
    const manifest = await scanStagingRootInternal(ctx, handleState.stagingAbs)
    const manifestHash = computeManifestHash(manifest, this.#digest, this.#limits)
    if (manifestHash !== expectedHash) {
      throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
    }
    const currentStaging = await lstatMapped(this.#fs, handleState.stagingAbs, 'FILE_CHANGED')
    await assertRealDirectory(currentStaging)
    if (!sameObjectIdentity(objectIdentity(currentStaging), handleState.identity)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' })
    }
    try {
      await this.#fs.rename(handleState.stagingAbs, destinationAbs)
    } catch (error) {
      throw mapFileError(error, 'rename', { targetPathKey: destination.pathKey })
    }
    handleState.committed = true
    try {
      const targetStat = await lstatMapped(this.#fs, destinationAbs)
      await assertRealDirectory(targetStat)
      if (!sameObjectIdentity(objectIdentity(targetStat), handleState.identity)) {
        throw appError('FILE_CHANGED', { reason: 'identity_changed' })
      }
    } catch (error) {
      if (error instanceof AppError) throw error
      throw mapFileError(error, 'lstat')
    }
    await this.#syncDirectory(destinationParent)
    void rootHandle
    const bytes = manifest.entries.reduce((total, entry) => total + entry.size, 0)
    return {
      destination: destination.displayPath,
      targetPathKey: destination.pathKey,
      manifest,
      manifestHash,
      files: manifest.entries.length,
      bytes,
    }
  }

  async createSnapshot(
    root: AuthorizedRoot,
    input: FileSnapshotInput,
    hooks?: FileSnapshotJournalHooks
  ): Promise<AppResult<FileSnapshotResult>> {
    return this.#capture('write', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const snapshot = await this.#createSnapshotLocked(root, state, input, hooks)
        await this.#verifyRoot(root)
        return snapshot
      })
    )
  }

  async #createSnapshotLocked(
    rootHandle: AuthorizedRoot,
    rootState: RootState,
    input: FileSnapshotInput,
    hooks?: FileSnapshotJournalHooks
  ): Promise<FileSnapshotResult> {
    const snapshotIdCheck = validateSnapshotId(input.snapshotId, this.#limits)
    if (!snapshotIdCheck.ok) throw snapshotIdCheck.error
    const destination = this.#parsePublishDestination(`snapshots/${snapshotIdCheck.value}`)
    const ctx = this.#context(rootState)
    const destinationAbs = resolveWithinRoot(rootState, destination.segments)
    await this.#assertDestinationAbsent(rootState, destination)
    const ownership = validateOwnership({
      operationId: input.operationId,
      marker: input.marker,
    })
    const sourceManifest = await scanSelectionInternal(ctx, input.selections)
    const sourceHash = computeManifestHash(sourceManifest, this.#digest, this.#limits)
    const plan = this.#allocatePlan(rootState, rootHandle, ownership)
    let handleState: HandleState | undefined
    let handle: StagingHandle | undefined
    let journalIntentRecorded = false
    try {
      if (hooks !== undefined) {
        const hooked = await hooks.beforeStagingCreate(plan)
        if (!hooked.ok) throw hooked.error
      }
      handle = await this.#createStagingLocked(rootState, rootHandle, plan)
      handleState = this.#handles.get(handle)
      if (handleState === undefined) throw ownershipInvalid('forged_staging')
      await this.#verifyHandleStaging(rootState, handleState)
      for (const entry of sourceManifest.entries) {
        const parsed = parseRelativePath(entry.displayPath, this.#limits)
        const sourceFile = await assertExistingFileChain(ctx, parsed)
        const parentSegments = ['.staging', handleState.stagingId, ...parsed.segments.slice(0, -1)]
        await ensureDirectoryChain(ctx, parentSegments)
        const targetAbs = join(handleState.stagingAbs, ...parsed.segments)
        assertWithinRoot(rootState.location, targetAbs)
        const copied = await copyRegularFileToStaging(
          ctx,
          sourceFile.absolutePath,
          entry.displayPath,
          targetAbs
        )
        if (
          copied.entry.sha256 !== entry.sha256 ||
          copied.entry.size !== entry.size ||
          copied.entry.pathKey !== entry.pathKey
        ) {
          throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'hash_mismatch' })
        }
      }
      const targetManifest = await scanStagingRootInternal(ctx, handleState.stagingAbs)
      const targetHash = computeManifestHash(targetManifest, this.#digest, this.#limits)
      if (targetHash !== sourceHash) {
        throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
      }
      const freshSource = await scanSelectionInternal(ctx, input.selections)
      const freshSourceHash = computeManifestHash(freshSource, this.#digest, this.#limits)
      if (freshSourceHash !== sourceHash) {
        throw appError('FILE_CHANGED', { reason: 'source_changed' })
      }
      const persisted = await this.#persistPublishIntentLocked(rootState, handleState, {
        destination: destination.displayPath,
        expectedManifestHash: targetHash,
      })
      const intentResource: StagingResourceRef = {
        ...plan.resource,
        publishIntent: {
          destination: persisted.destination,
          manifestHash: persisted.manifestHash,
        },
      }
      if (hooks !== undefined) {
        const hooked = await hooks.beforePublish(
          handle,
          intentResource.publishIntent as FilePublishIntent,
          targetManifest
        )
        if (!hooked.ok) throw hooked.error
        journalIntentRecorded = true
      }
      const published = await this.#publishLocked(rootHandle, rootState, handleState, {
        destination: persisted.destination,
        expectedManifestHash: persisted.manifestHash,
      })
      return {
        ...published,
        snapshotId: snapshotIdCheck.value,
        sourceManifestHash: sourceHash,
        targetManifestHash: targetHash,
      }
    } catch (error) {
      if (handleState !== undefined) {
        let targetExists = true
        try {
          await this.#fs.lstat(destinationAbs)
        } catch {
          targetExists = false
        }
        if (!targetExists && !journalIntentRecorded) {
          try {
            await this.#removeOwnedStagingLocked(
              rootState,
              {
                stagingId: handleState.stagingId,
                operationId: handleState.operationId,
                marker: handleState.marker,
              },
              false
            )
          } catch {
            // cleanup is best-effort; fail closed and return the original error
          }
        }
      }
      throw error
    }
  }

  async #readSidecarOnly(
    rootState: RootState,
    stagingId: string
  ): Promise<{
    readonly sidecar: StagingSidecar
    readonly sidecarAbs: string
    readonly stagingAbs: string
  }> {
    const validId = validateStagingId(stagingId, this.#limits)
    if (!validId.ok) throw ownershipInvalid('staging_mismatch')
    const sidecar = await this.#readSidecar(rootState, stagingId)
    this.#verifySidecarAgainstRoot(rootState, sidecar)
    return {
      sidecar,
      sidecarAbs: sidecarAbsolute(rootState, stagingId),
      stagingAbs: stagingAbsolute(rootState, stagingId),
    }
  }

  async #inspectTreeSafe(rootState: RootState, stagingAbs: string): Promise<boolean> {
    assertWithinRoot(rootState.location, stagingAbs)
    const visit = async (dirAbs: string): Promise<boolean> => {
      let names
      try {
        names = await readdirMapped(this.#fs, dirAbs)
      } catch {
        return false
      }
      const seenKeys = new Set<string>()
      for (const name of names) {
        const key = foldPathSegment(name)
        if (seenKeys.has(key)) return false
        seenKeys.add(key)
        let stat
        try {
          stat = await this.#fs.lstat(join(dirAbs, name))
        } catch {
          return false
        }
        if (stat.isSymbolicLink()) return false
        if (stat.isDirectory()) {
          if (!hasReliableIdentity(stat) || !(await visit(join(dirAbs, name)))) return false
          continue
        }
        if (!stat.isFile() || stat.nlink !== 1n || !hasReliableIdentity(stat)) return false
      }
      return true
    }
    return visit(stagingAbs)
  }

  async #removeTreeSafe(rootState: RootState, dirAbs: string): Promise<void> {
    const safe = await this.#inspectTreeSafe(rootState, dirAbs)
    if (!safe) throw ownershipInvalid('unsafe_staging_tree')
    const visit = async (currentAbs: string): Promise<void> => {
      const names = await readdirMapped(this.#fs, currentAbs)
      for (const name of names) {
        const childAbs = assertWithinRoot(rootState.location, join(currentAbs, name))
        const stat = await lstatMapped(this.#fs, childAbs)
        if (stat.isSymbolicLink()) throw ownershipInvalid('unsafe_staging_tree')
        if (stat.isDirectory()) {
          await visit(childAbs)
        } else if (stat.isFile() && stat.nlink === 1n) {
          try {
            await this.#fs.unlink(childAbs)
          } catch (error) {
            throw mapFileError(error, 'remove')
          }
        } else {
          throw ownershipInvalid('unsafe_staging_tree')
        }
      }
      try {
        await this.#fs.rmdir(currentAbs)
      } catch (error) {
        throw mapFileError(error, 'remove')
      }
    }
    await visit(dirAbs)
  }

  async #inspectStagingOwnershipLocked(
    rootState: RootState,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly expectedDestination?: string | null
      readonly expectedManifestHash?: string | null
    }
  ): Promise<StagingOwnershipDetails> {
    const { sidecar, sidecarAbs, stagingAbs } = await this.#readSidecarOnly(
      rootState,
      input.stagingId
    )
    if (sidecar.operationId !== input.operationId || sidecar.marker !== input.marker) {
      throw ownershipInvalid('operation_mismatch')
    }
    if (
      input.expectedDestination !== undefined &&
      sidecar.expectedDestination !== input.expectedDestination
    ) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    if (
      input.expectedManifestHash !== undefined &&
      sidecar.expectedManifestHash !== input.expectedManifestHash
    ) {
      throw ownershipInvalid('sidecar_mismatch')
    }
    let stagingExists = false
    let stagingIdentity: ReturnType<typeof objectIdentity> | null = null
    let treeSafe = false
    try {
      const stat = await this.#fs.lstat(stagingAbs)
      if (stat.isSymbolicLink() || !stat.isDirectory() || !hasReliableIdentity(stat)) {
        throw ownershipInvalid('unsafe_staging_tree')
      }
      stagingExists = true
      stagingIdentity = objectIdentity(stat)
      treeSafe = await this.#inspectTreeSafe(rootState, stagingAbs)
    } catch (error) {
      if (error instanceof AppError) throw error
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
    }
    let targetExists = false
    if (sidecar.expectedDestination !== null) {
      let destination: ParsedRelativePath
      try {
        destination = this.#parsePublishDestination(sidecar.expectedDestination)
      } catch {
        throw ownershipInvalid('sidecar_invalid')
      }
      try {
        const prefix = await walkExistingDirectoryPrefix(
          this.#context(rootState),
          destination.segments.slice(0, -1)
        )
        if (prefix.missingAt === null) {
          const targetAbs = resolveWithinRoot(rootState, destination.segments)
          try {
            const targetStat = await this.#fs.lstat(targetAbs)
            if (targetStat.isSymbolicLink()) throw ownershipInvalid('sidecar_invalid')
            targetExists = true
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
        }
      } catch (error) {
        if (error instanceof AppError) throw ownershipInvalid('sidecar_invalid')
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
    }
    return {
      sidecar,
      sidecarAbs,
      stagingAbs,
      stagingExists,
      stagingIdentity,
      treeSafe,
      targetExists,
    }
  }

  async inspectStagingOwnership(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly expectedDestination?: string | null
      readonly expectedManifestHash?: string | null
    }
  ): Promise<AppResult<StagingOwnershipDetails>> {
    return this.#capture('lstat', async () => {
      const state = await this.#verifyRoot(root)
      const details = await this.#inspectStagingOwnershipLocked(state, input)
      await this.#verifyRoot(root)
      return details
    })
  }

  async scanOwnedStaging(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
    }
  ): Promise<
    AppResult<{
      readonly manifest: FileManifest
      readonly manifestHash: string
      readonly details: StagingOwnershipDetails
    }>
  > {
    return this.#capture('read', async () => {
      const state = await this.#verifyRoot(root)
      const details = await this.#inspectStagingOwnershipLocked(state, input)
      if (!details.stagingExists || !details.treeSafe) {
        throw ownershipInvalid(details.stagingExists ? 'unsafe_staging_tree' : 'staging_mismatch')
      }
      const manifest = await scanStagingRootInternal(this.#context(state), details.stagingAbs)
      const manifestHash = computeManifestHash(manifest, this.#digest, this.#limits)
      if (
        details.sidecar.expectedManifestHash !== null &&
        details.sidecar.expectedManifestHash !== manifestHash
      ) {
        throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
      }
      const result = { manifest, manifestHash, details }
      await this.#verifyRoot(root)
      return result
    })
  }

  async #removeOwnedStagingLocked(
    rootState: RootState,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly expectedDestination?: string | null
      readonly expectedManifestHash?: string | null
    },
    refuseCommittedTarget = true
  ): Promise<StagingRemovalResult> {
    const details = await this.#inspectStagingOwnershipLocked(rootState, input)
    if (refuseCommittedTarget && details.targetExists) {
      throw ownershipInvalid('unexpected_content')
    }
    if (details.stagingExists && !details.treeSafe) {
      throw ownershipInvalid('unsafe_staging_tree')
    }
    let removedStaging = false
    if (details.stagingExists) {
      await this.#removeTreeSafe(rootState, details.stagingAbs)
      removedStaging = true
    }
    let sidecarStat
    try {
      sidecarStat = await this.#fs.lstat(details.sidecarAbs)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { removedStaging, removedSidecar: false }
      }
      throw mapFileError(error, 'lstat', { readOperation: true })
    }
    try {
      await assertRegularSingleLinkFile(sidecarStat)
      await this.#fs.unlink(details.sidecarAbs)
    } catch (error) {
      if (error instanceof AppError) throw ownershipInvalid('sidecar_invalid')
      throw mapFileError(error, 'remove')
    }
    await this.#syncDirectory(join(rootState.location, '.staging', '.meta'))
    return { removedStaging, removedSidecar: true }
  }

  async removeOwnedStaging(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly expectedDestination?: string | null
      readonly expectedManifestHash?: string | null
    }
  ): Promise<AppResult<StagingRemovalResult>> {
    return this.#capture('remove', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const removed = await this.#removeOwnedStagingLocked(state, input)
        await this.#verifyRoot(root)
        return removed
      })
    )
  }

  async verifyDestinationManifest(
    root: AuthorizedRoot,
    destinationInput: string,
    expectedManifestHash: string
  ): Promise<AppResult<DestinationVerification>> {
    return this.#capture('read', async () => {
      const state = await this.#verifyRoot(root)
      const destination = this.#parsePublishDestination(destinationInput)
      const expected = validateExpectedHash(expectedManifestHash)
      const ctx = this.#context(state)
      const prefix = await walkExistingDirectoryPrefix(ctx, destination.segments.slice(0, -1))
      if (prefix.missingAt !== null) {
        return { exists: false, manifestHash: null, hashMatches: false, manifest: null }
      }
      const targetAbs = resolveWithinRoot(state, destination.segments)
      let stat
      try {
        stat = await this.#fs.lstat(targetAbs)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return { exists: false, manifestHash: null, hashMatches: false, manifest: null }
        }
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
      if (stat.isSymbolicLink()) {
        throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' })
      }
      if (!stat.isDirectory()) {
        return { exists: true, manifestHash: null, hashMatches: false, manifest: null }
      }
      try {
        const manifest = await scanStagingRootInternal(ctx, targetAbs)
        const hash = computeManifestHash(manifest, this.#digest, this.#limits)
        return {
          exists: true,
          manifestHash: hash,
          hashMatches: hash === expected,
          manifest,
        }
      } catch (error) {
        if (
          error instanceof AppError &&
          (error.code === 'FILE_LINK_UNSAFE' ||
            error.code === 'FILE_LOCKED' ||
            error.code === 'FILE_IO_FAILED' ||
            error.code === 'FILE_CHANGED')
        ) {
          throw error
        }
        return { exists: true, manifestHash: null, hashMatches: false, manifest: null }
      }
    })
  }

  /**
   * Inspects a published directory tree below the authorized root: every entry
   * must be a real directory or single-link regular file (no links, no
   * normalized-name collisions). `matches` requires all expected directories
   * and files; unless `allowUnknown` is set the tree must contain nothing else.
   */
  async inspectPublishedTree(
    root: AuthorizedRoot,
    destinationInput: string,
    expected: {
      readonly directories: readonly string[]
      readonly requiredFiles: readonly string[]
      readonly allowUnknown: boolean
    }
  ): Promise<AppResult<PublishedTreeInspection>> {
    return this.#capture('readdir', async () => {
      const state = await this.#verifyRoot(root)
      const destination = this.#parsePublishDestination(destinationInput)
      const prefix = await walkExistingDirectoryPrefix(
        this.#context(state),
        destination.segments.slice(0, -1)
      )
      const empty: PublishedTreeInspection = {
        exists: false,
        matches: false,
        directories: [],
        files: [],
      }
      if (prefix.missingAt !== null) return empty
      const targetAbs = resolveWithinRoot(state, destination.segments)
      let stat
      try {
        stat = await this.#fs.lstat(targetAbs)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
      if (stat.isSymbolicLink()) {
        throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' })
      }
      if (!stat.isDirectory()) {
        return { exists: true, matches: false, directories: [], files: [] }
      }
      const directories: string[] = []
      const files: string[] = []
      const visit = async (dirAbs: string, relativeDir: string): Promise<void> => {
        const names = await readdirMapped(this.#fs, dirAbs)
        const seen = new Set<string>()
        for (const name of names) {
          const key = foldPathSegment(name)
          if (seen.has(key)) throw appError('PATH_UNSAFE', { reason: 'collision' })
          seen.add(key)
          const childAbs = assertWithinRoot(state.location, join(dirAbs, name))
          const child = await lstatMapped(this.#fs, childAbs)
          if (child.isSymbolicLink()) {
            throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' })
          }
          const relativePath = relativeDir.length === 0 ? name : `${relativeDir}/${name}`
          if (child.isDirectory()) {
            if (!hasReliableIdentity(child)) {
              throw appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' })
            }
            directories.push(relativePath)
            await visit(childAbs, relativePath)
          } else if (child.isFile()) {
            if (child.nlink !== 1n) throw appError('FILE_LINK_UNSAFE', { reason: 'hard_link' })
            files.push(relativePath)
          } else {
            throw appError('FILE_LINK_UNSAFE', { reason: 'non_regular_file' })
          }
        }
      }
      await visit(targetAbs, '')
      const sortedDirectories = [...directories].sort()
      const sortedFiles = [...files].sort()
      const hasAllExpected =
        expected.directories.every((dir) => sortedDirectories.includes(dir)) &&
        expected.requiredFiles.every((file) => sortedFiles.includes(file))
      const exact =
        expected.allowUnknown ||
        (sortedDirectories.length === expected.directories.length &&
          new Set(expected.directories).size === sortedDirectories.length &&
          sortedFiles.length === expected.requiredFiles.length)
      await this.#verifyRoot(root)
      return {
        exists: true,
        matches: hasAllExpected && exact,
        directories: sortedDirectories,
        files: sortedFiles,
      }
    })
  }

  async retryPublishFromRecovery(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly destination: string
      readonly expectedManifestHash: string
    }
  ): Promise<AppResult<FilePublishResult>> {
    return this.#capture('rename', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const details = await this.#inspectStagingOwnershipLocked(state, {
          stagingId: input.stagingId,
          operationId: input.operationId,
          marker: input.marker,
        })
        if (!details.stagingExists || details.stagingIdentity === null || !details.treeSafe) {
          throw ownershipInvalid('staging_mismatch')
        }
        const destination = this.#parsePublishDestination(input.destination)
        const expectedHash = validateExpectedHash(input.expectedManifestHash)
        if (
          details.sidecar.expectedDestination !== null &&
          details.sidecar.expectedDestination !== destination.displayPath
        ) {
          throw ownershipInvalid('sidecar_mismatch')
        }
        if (
          details.sidecar.expectedManifestHash !== null &&
          details.sidecar.expectedManifestHash !== expectedHash
        ) {
          throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' })
        }
        const handleState: HandleState = {
          rootHandle: root,
          rootState: state,
          stagingId: input.stagingId,
          operationId: input.operationId,
          marker: input.marker,
          relativePath: stagingRelative(input.stagingId),
          sidecarPath: sidecarRelative(input.stagingId),
          createdAt: details.sidecar.createdAt as IsoTimestamp,
          stagingAbs: details.stagingAbs,
          sidecarAbs: details.sidecarAbs,
          identity: details.stagingIdentity,
          committed: false,
        }
        if (
          details.sidecar.expectedDestination === null ||
          details.sidecar.expectedManifestHash === null
        ) {
          await this.#persistPublishIntentLocked(state, handleState, {
            destination: destination.displayPath,
            expectedManifestHash: expectedHash,
          })
        }
        const published = await this.#publishLocked(root, state, handleState, {
          destination: destination.displayPath,
          expectedManifestHash: expectedHash,
        })
        await this.#verifyRoot(root)
        return published
      })
    )
  }

  async finalizeCommittedSidecar(
    root: AuthorizedRoot,
    input: {
      readonly stagingId: string
      readonly operationId: OperationId
      readonly marker: string
      readonly destination: string
      readonly expectedManifestHash: string
    }
  ): Promise<AppResult<{ readonly removedSidecar: boolean }>> {
    return this.#capture('remove', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        const details = await this.#inspectStagingOwnershipLocked(state, {
          stagingId: input.stagingId,
          operationId: input.operationId,
          marker: input.marker,
          expectedDestination: input.destination,
          expectedManifestHash: input.expectedManifestHash,
        })
        if (details.stagingExists) throw ownershipInvalid('staging_mismatch')
        const verified = await this.verifyDestinationManifest(
          root,
          input.destination,
          input.expectedManifestHash
        )
        if (!verified.ok) throw verified.error
        if (!verified.value.exists || !verified.value.hashMatches) {
          throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'destination_conflict' })
        }
        try {
          const stat = await this.#fs.lstat(details.sidecarAbs)
          await assertRegularSingleLinkFile(stat)
          await this.#fs.unlink(details.sidecarAbs)
        } catch (error) {
          if (error instanceof AppError) throw ownershipInvalid('sidecar_invalid')
          throw mapFileError(error, 'remove')
        }
        await this.#syncDirectory(join(state.location, '.staging', '.meta'))
        const result = { removedSidecar: true }
        await this.#verifyRoot(root)
        return result
      })
    )
  }

  async inspectOperationResource(
    root: AuthorizedRoot,
    input: {
      readonly rootId: string
      readonly relativePath: string
      readonly pathKind: 'file' | 'directory'
      readonly expectedMarker?: string
      readonly expectedOperationId?: string
    }
  ): Promise<AppResult<StagingPathInspection>> {
    return this.#capture('lstat', async () => {
      const state = await this.#verifyRoot(root)
      const outside = {
        withinRoot: false as const,
        exists: false,
        pathKind: null,
        marker: null,
        hasUnexpectedContent: false,
      }
      if (input.rootId !== root.rootId) return outside
      if (typeof input.relativePath !== 'string' || !input.relativePath.startsWith('.staging/')) {
        return outside
      }
      const stagingId = input.relativePath.slice('.staging/'.length)
      if (stagingId.includes('/') || !validateStagingId(stagingId, this.#limits).ok) {
        return outside
      }
      const ownershipErrorInspection = {
        withinRoot: true as const,
        exists: true,
        pathKind: null,
        marker: null,
        hasUnexpectedContent: false,
        ownershipError: 'STAGING_OWNERSHIP_INVALID' as const,
      }
      const ctx = this.#context(state)
      let stagingRootPrefix: ExistingDirectoryPrefix
      try {
        stagingRootPrefix = await walkExistingDirectoryPrefix(ctx, ['.staging'])
      } catch (error) {
        if (error instanceof AppError) return ownershipErrorInspection
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
      if (stagingRootPrefix.missingAt !== null) {
        return {
          withinRoot: true,
          exists: false,
          pathKind: null,
          marker: null,
          hasUnexpectedContent: false,
        }
      }
      let metaPrefix: ExistingDirectoryPrefix
      try {
        metaPrefix = await walkExistingDirectoryPrefix(ctx, ['.staging', '.meta'])
      } catch (error) {
        if (error instanceof AppError) return ownershipErrorInspection
        throw mapFileError(error, 'lstat', { readOperation: true })
      }
      const stagingAbs = join(stagingRootPrefix.parentAbs, stagingId)
      let stagingExists = false
      let sidecarExists = false
      try {
        const stat = await this.#fs.lstat(stagingAbs)
        stagingExists = true
        if (stat.isSymbolicLink()) {
          return {
            ...ownershipErrorInspection,
            hasUnexpectedContent: true,
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          throw mapFileError(error, 'lstat', { readOperation: true })
      }
      if (metaPrefix.missingAt === null) {
        const sidecarAbs = join(metaPrefix.parentAbs, `${stagingId}.json`)
        try {
          await this.#fs.lstat(sidecarAbs)
          sidecarExists = true
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw mapFileError(error, 'lstat', { readOperation: true })
          }
        }
      }
      if (!stagingExists && !sidecarExists) {
        return {
          withinRoot: true,
          exists: false,
          pathKind: null,
          marker: null,
          hasUnexpectedContent: false,
        }
      }
      if (
        input.expectedOperationId === undefined ||
        !isUuid(input.expectedOperationId) ||
        input.expectedMarker === undefined ||
        input.pathKind !== 'directory'
      ) {
        return {
          withinRoot: true,
          exists: true,
          pathKind: null,
          marker: null,
          hasUnexpectedContent: false,
          ownershipError: 'STAGING_OWNERSHIP_INVALID',
        }
      }
      try {
        const details = await this.#inspectStagingOwnershipLocked(state, {
          stagingId,
          operationId: input.expectedOperationId as OperationId,
          marker: input.expectedMarker,
        })
        if (details.stagingExists && !details.treeSafe) {
          return ownershipErrorInspection
        }
        if (details.sidecar.expectedDestination !== null) {
          return {
            withinRoot: true,
            exists: true,
            pathKind: 'directory',
            marker: details.sidecar.marker,
            hasUnexpectedContent: false,
            pendingPublishIntent: true,
          }
        }
        if (details.targetExists) return ownershipErrorInspection
        return {
          withinRoot: true,
          exists: true,
          pathKind: 'directory',
          marker: details.sidecar.marker,
          hasUnexpectedContent: false,
        }
      } catch (error) {
        if (error instanceof AppError && error.code === 'STAGING_OWNERSHIP_INVALID') {
          return ownershipErrorInspection
        }
        throw error
      }
    })
  }

  async removeOperationResource(
    root: AuthorizedRoot,
    input: {
      readonly rootId: string
      readonly relativePath: string
      readonly pathKind: 'file' | 'directory'
      readonly expectedMarker?: string
      readonly expectedOperationId?: string
    }
  ): Promise<AppResult<StagingRemovalResult>> {
    return this.#capture('remove', async () =>
      this.#withRootLock(root, async () => {
        const state = await this.#verifyRoot(root)
        if (
          input.rootId !== root.rootId ||
          !input.relativePath.startsWith('.staging/') ||
          input.pathKind !== 'directory' ||
          input.expectedMarker === undefined ||
          input.expectedOperationId === undefined ||
          !isUuid(input.expectedOperationId)
        ) {
          throw ownershipInvalid('operation_mismatch')
        }
        const stagingId = input.relativePath.slice('.staging/'.length)
        if (stagingId.includes('/') || !validateStagingId(stagingId, this.#limits).ok) {
          throw ownershipInvalid('staging_mismatch')
        }
        return this.#removeOwnedStagingLocked(state, {
          stagingId,
          operationId: input.expectedOperationId as OperationId,
          marker: input.expectedMarker,
        })
      })
    )
  }

  /** Lists staging entries for crash reporting without deleting unknown paths. */
  async listStagingRoot(
    root: AuthorizedRoot
  ): Promise<
    AppResult<readonly { readonly name: string; readonly pathKind: 'file' | 'directory' | null }[]>
  > {
    return this.#capture('readdir', async () => {
      const state = await this.#verifyRoot(root)
      const prefix = await walkExistingDirectoryPrefix(this.#context(state), ['.staging'])
      if (prefix.missingAt !== null) return []
      const stagingRoot = prefix.parentAbs
      const names = await readdirMapped(this.#fs, stagingRoot)
      const entries: { readonly name: string; readonly pathKind: 'file' | 'directory' | null }[] =
        []
      for (const name of names) {
        if (name === '.meta') continue
        let stat
        try {
          stat = await this.#fs.lstat(join(stagingRoot, name))
        } catch {
          continue
        }
        entries.push({
          name,
          pathKind: stat.isSymbolicLink()
            ? null
            : stat.isFile()
              ? 'file'
              : stat.isDirectory()
                ? 'directory'
                : null,
        })
      }
      return entries.sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0
      )
    })
  }
}
