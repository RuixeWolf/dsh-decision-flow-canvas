import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NODE_DIRECTORY_LAYOUT } from '../../../src/application/ports/workflow-tree.js'
import { sha256Digest } from '../../../src/infrastructure/crypto/sha256-digest.js'
import { DirectoryTreeService } from '../../../src/infrastructure/fs/directory-tree-service.js'
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  type SafeFileSystem,
} from '../../../src/infrastructure/fs/file-system.js'
import { SafeFileStore } from '../../../src/infrastructure/fs/safe-file-store.js'
import { WorkspacePathService } from '../../../src/infrastructure/fs/workspace-directory.js'
import type { AppError } from '../../../src/shared/errors/index.js'
import type { OperationId } from '../../../src/shared/ids.js'
import { createTempDir, removeTempDir, TestClock } from '../../helpers/db-fixtures.js'
import { testUuid, unwrap } from '../../helpers/fixtures.js'

let tempDir = ''
let workspaceDir = ''
let clock: TestClock
let tree: DirectoryTreeService
let workflowRoot = ''

const NODE_ID = testUuid(900)
const WORKFLOW_ID = testUuid(901)
const OP_A = testUuid(902) as OperationId
const OP_B = testUuid(903) as OperationId
const MARKER_A = 'dfc:provision_root:op-a'
const MARKER_B = 'dfc:provision_root:op-b'

beforeEach(() => {
  tempDir = createTempDir('dfc-tree-')
  workspaceDir = join(tempDir, 'workspace')
  mkdirSync(workspaceDir, { recursive: true })
  clock = new TestClock()
  const store = new SafeFileStore({ clock, digest: sha256Digest })
  tree = new DirectoryTreeService({ store })
  workflowRoot = join(tempDir, 'workflow-root')
  mkdirSync(workflowRoot, { recursive: true })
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

describe('workspace container and workflow tree publication', () => {
  it('creates the .decision-flow/workflows container safely and returns the exact planned root and path key', async () => {
    const planned = tree.plannedWorkflowRoot(workspaceDir, WORKFLOW_ID)
    expect(planned).toBe(join(workspaceDir, '.decision-flow', 'workflows', WORKFLOW_ID))
    expect(existsSync(planned)).toBe(false)
    const container = unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    expect(container.containerPath).toBe(join(workspaceDir, '.decision-flow'))
    expect(readdirSync(container.containerPath)).toEqual(['workflows'])
    // Idempotent and does not create the workflow root itself.
    unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    expect(existsSync(planned)).toBe(false)
    const key = tree.pathKeyFor(planned)
    expect(key).toBe(tree.pathKeyFor(planned).normalize('NFC'))
    if (process.platform === 'win32') expect(key).toBe(key.toLowerCase())
  })

  it('stages, verifies the manifest, publishes same-volume without overwrite and finalizes a workflow tree', async () => {
    const container = unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    const staged = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expect(staged.stagingDatabasePath).toBe(
      join(container.containerPath, '.staging', staged.stagingId, 'workflow.sqlite')
    )
    expect(staged.resource).toMatchObject({
      kind: 'staging_path',
      pathKind: 'directory',
      relativePath: `.staging/${staged.stagingId}`,
      marker: MARKER_A,
    })
    expect(existsSync(staged.stagingDatabasePath)).toBe(false)
    writeFileSync(staged.stagingDatabasePath, 'sqlite-bytes', 'utf8')

    const destination = `workflows/${WORKFLOW_ID}`
    const absent = unwrap(
      await tree.verifyPublishedTree({
        rootPath: container.containerPath,
        destination,
        expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
      })
    )
    expect(absent).toEqual({ exists: false, matches: false, directories: [], files: [] })

    const persisted = unwrap(
      await tree.persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
      })
    )
    expect(persisted.destination).toBe(destination)
    expect(persisted.manifestHash).toMatch(/^[0-9a-f]{64}$/)

    const published = unwrap(
      await tree.publishWorkflowStaging({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(published.rootPath).toBe(join(container.containerPath, 'workflows', WORKFLOW_ID))
    expect(published.manifestHash).toBe(persisted.manifestHash)
    expect(readFileSync(join(published.rootPath, 'workflow.sqlite'), 'utf8')).toBe('sqlite-bytes')

    const publishedTree = unwrap(
      await tree.verifyPublishedTree({
        rootPath: container.containerPath,
        destination,
        expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
      })
    )
    expect(publishedTree).toMatchObject({ exists: true, matches: true, files: ['workflow.sqlite'] })
    const manifest = unwrap(
      await tree.verifyPublishedManifest({
        rootPath: container.containerPath,
        destination,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(manifest).toEqual({ exists: true, hashMatches: true })
    const wrongHash = unwrap(
      await tree.verifyPublishedManifest({
        rootPath: container.containerPath,
        destination,
        expectedManifestHash: '0'.repeat(64),
      })
    )
    expect(wrongHash).toEqual({ exists: true, hashMatches: false })

    unwrap(
      await tree.finalizeWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    // Staging and sidecar are gone; the target remains.
    expect(
      readdirSync(join(container.containerPath, '.staging')).filter((name) => name !== '.meta')
    ).toEqual([])
    expect(readdirSync(join(container.containerPath, '.staging', '.meta'))).toEqual([])
    expect(readFileSync(join(published.rootPath, 'workflow.sqlite'), 'utf8')).toBe('sqlite-bytes')
  })

  it('refuses to publish over an existing destination and preserves existing content', async () => {
    const container = unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    const target = join(container.containerPath, 'workflows', WORKFLOW_ID)
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'existing.txt'), 'do not overwrite')
    const staged = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    writeFileSync(staged.stagingDatabasePath, 'new-db', 'utf8')
    const persisted = await tree.persistWorkflowPublish({
      workspaceMainDir: workspaceDir,
      stagingId: staged.stagingId,
      operationId: OP_A,
      marker: MARKER_A,
      workflowId: WORKFLOW_ID,
    })
    const error = expectErrorCode(persisted, 'DESTINATION_EXISTS')
    expect(error.params).toMatchObject({ targetPathKey: `workflows/${WORKFLOW_ID}` })
    expect(readFileSync(join(target, 'existing.txt'), 'utf8')).toBe('do not overwrite')
    expect(existsSync(join(target, 'workflow.sqlite'))).toBe(false)
    // The staging tree is still owned and present; recovery may publish later.
    expect(existsSync(staged.stagingDatabasePath)).toBe(true)
  })

  it('rejects traversal and reserved destinations without reading or writing outside the root', async () => {
    const traversal = await tree.verifyPublishedTree({
      rootPath: workflowRoot,
      destination: '../escape',
      expected: { directories: [], requiredFiles: [], allowUnknown: true },
    })
    expectErrorCode(traversal, 'PATH_UNSAFE')
    const reserved = await tree.verifyPublishedTree({
      rootPath: workflowRoot,
      destination: '.staging/x',
      expected: { directories: [], requiredFiles: [], allowUnknown: true },
    })
    expectErrorCode(reserved, 'PATH_UNSAFE')
    const absolute = await tree.verifyPublishedTree({
      rootPath: workflowRoot,
      destination: 'C:/Windows/System32',
      expected: { directories: [], requiredFiles: [], allowUnknown: true },
    })
    expectErrorCode(absolute, 'PATH_UNSAFE')
  })

  it('recovers a publish from owned sidecar evidence, reports a file target honestly and removes owned workflow staging', async () => {
    const container = unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    const staged = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    writeFileSync(staged.stagingDatabasePath, 'recovered-db', 'utf8')
    const scanned = unwrap(
      await tree.scanOwnedStaging({
        rootPath: container.containerPath,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    const persisted = unwrap(
      await tree.persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
      })
    )
    expect(persisted.manifestHash).toBe(scanned.manifestHash)
    const recovered = unwrap(
      await tree.retryPublishFromRecovery({
        rootPath: container.containerPath,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        destination: `workflows/${WORKFLOW_ID}`,
        expectedManifestHash: scanned.manifestHash,
      })
    )
    expect(recovered.manifestHash).toBe(scanned.manifestHash)
    expect(
      readFileSync(
        join(container.containerPath, 'workflows', WORKFLOW_ID, 'workflow.sqlite'),
        'utf8'
      )
    ).toBe('recovered-db')
    unwrap(
      await tree.finalizeWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
        expectedManifestHash: scanned.manifestHash,
      })
    )
    // A file at the target is reported as existing but not matching, never throwing or overwriting.
    const fileWorkflowId = testUuid(940)
    const fileDestination = `workflows/${fileWorkflowId}`
    writeFileSync(
      join(container.containerPath, 'workflows', fileWorkflowId),
      'not-a-directory',
      'utf8'
    )
    const fileTree = unwrap(
      await tree.verifyPublishedTree({
        rootPath: container.containerPath,
        destination: fileDestination,
        expected: { directories: [], requiredFiles: ['workflow.sqlite'], allowUnknown: true },
      })
    )
    expect(fileTree).toEqual({ exists: true, matches: false, directories: [], files: [] })
    const fileManifest = unwrap(
      await tree.verifyPublishedManifest({
        rootPath: container.containerPath,
        destination: fileDestination,
        expectedManifestHash: scanned.manifestHash,
      })
    )
    expect(fileManifest).toEqual({ exists: true, hashMatches: false })
    expect(readFileSync(join(container.containerPath, 'workflows', fileWorkflowId), 'utf8')).toBe(
      'not-a-directory'
    )
    // Owned workflow staging can be explicitly removed before publication.
    const other = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_B,
        marker: MARKER_B,
      })
    )
    writeFileSync(other.stagingDatabasePath, 'unpublished', 'utf8')
    unwrap(
      await tree.removeWorkflowStaging({
        workspaceMainDir: workspaceDir,
        stagingId: other.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
      })
    )
    expect(existsSync(join(container.containerPath, '.staging', other.stagingId))).toBe(false)
    expect(readdirSync(join(container.containerPath, '.staging', '.meta'))).toEqual([])
  })
})

describe('node directory tree staging, layout verification and cleanup ownership', () => {
  async function stageNodeDirectories(operationId: OperationId, marker: string) {
    const staged = unwrap(
      await tree.createNodeStaging({
        workflowRoot,
        nodeId: NODE_ID,
        operationId,
        marker,
      })
    )
    unwrap(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId,
        marker,
        directories: NODE_DIRECTORY_LAYOUT,
      })
    )
    return staged
  }

  it('publishes the verified enclosure layout (agent/artifacts, agent/work, inputs, handoff) exactly', async () => {
    const staged = unwrap(
      await tree.createNodeStaging({
        workflowRoot,
        nodeId: NODE_ID,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    unwrap(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        directories: NODE_DIRECTORY_LAYOUT,
      })
    )
    const persisted = unwrap(
      await tree.persistNodePublish({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
      })
    )
    expect(persisted.destination).toBe(`nodes/${NODE_ID}`)
    const published = unwrap(
      await tree.publishNodeStaging({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(published.manifestHash).toBe(persisted.manifestHash)
    const nodeDir = join(workflowRoot, 'nodes', NODE_ID)
    expect(readdirSync(nodeDir).sort()).toEqual(['agent', 'handoff', 'inputs'])
    expect(readdirSync(join(nodeDir, 'agent')).sort()).toEqual(['artifacts', 'work'])
    for (const relative of ['agent/artifacts', 'agent/work', 'inputs', 'handoff']) {
      expect(readdirSync(join(nodeDir, relative))).toEqual([])
    }
    const inspected = unwrap(
      await tree.verifyPublishedTree({
        rootPath: workflowRoot,
        destination: `nodes/${NODE_ID}`,
        expected: { directories: NODE_DIRECTORY_LAYOUT, requiredFiles: [], allowUnknown: false },
      })
    )
    expect(inspected.exists).toBe(true)
    expect(inspected.matches).toBe(true)
    expect(inspected.directories).toEqual([...NODE_DIRECTORY_LAYOUT].sort())
    expect(inspected.files).toEqual([])
    const wrongLayout = unwrap(
      await tree.verifyPublishedTree({
        rootPath: workflowRoot,
        destination: `nodes/${NODE_ID}`,
        expected: { directories: ['agent'], requiredFiles: [], allowUnknown: false },
      })
    )
    expect(wrongLayout.matches).toBe(false)
    unwrap(
      await tree.finalizeNodePublish({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(readdirSync(join(workflowRoot, '.staging', '.meta'))).toEqual([])
  })

  it('rejects a link/junction on the destination chain with FILE_LINK_UNSAFE and leaves the linked target untouched', async () => {
    const outside = join(tempDir, 'outside-nodes')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'precious.txt'), 'precious')
    symlinkSync(outside, join(workflowRoot, 'nodes'), 'junction')
    const staged = unwrap(
      await tree.createNodeStaging({
        workflowRoot,
        nodeId: NODE_ID,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    unwrap(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        directories: NODE_DIRECTORY_LAYOUT,
      })
    )
    const persisted = await tree.persistNodePublish({
      workflowRoot,
      stagingId: staged.stagingId,
      operationId: OP_A,
      marker: MARKER_A,
      nodeId: NODE_ID,
    })
    expectErrorCode(persisted, 'FILE_LINK_UNSAFE')
    expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('precious')
    expect(readdirSync(outside).sort()).toEqual(['precious.txt'])
    // Owned staging can still be cleaned safely; the junction is preserved as unowned.
    unwrap(
      await tree.removeNodeStaging({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    const stagingRelative =
      staged.resource.kind === 'staging_path' ? staged.resource.relativePath : ''
    expect(existsSync(join(workflowRoot, stagingRelative))).toBe(false)
  })

  it('refuses to publish or remove a tampered staging tree containing a junction', async () => {
    const outside = join(tempDir, 'outside-staging')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    const staged = await stageNodeDirectories(OP_A, MARKER_A)
    const stagingDir = join(workflowRoot, '.staging', staged.stagingId)
    symlinkSync(outside, join(stagingDir, 'agent', 'evil'), 'junction')
    const persisted = await tree.persistNodePublish({
      workflowRoot,
      stagingId: staged.stagingId,
      operationId: OP_A,
      marker: MARKER_A,
      nodeId: NODE_ID,
    })
    const error = expectErrorCode(persisted, 'FILE_LINK_UNSAFE')
    expect(['symlink_or_reparse', 'non_regular_file']).toContain(
      (error.params as { reason?: string }).reason
    )
    const removed = await tree.removeNodeStaging({
      workflowRoot,
      stagingId: staged.stagingId,
      operationId: OP_A,
      marker: MARKER_A,
    })
    expectErrorCode(removed, 'STAGING_OWNERSHIP_INVALID')
    expect(existsSync(stagingDir)).toBe(true)
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
    // Removing the tampered entry by hand lets the owned cleanup proceed.
    unlinkSync(join(stagingDir, 'agent', 'evil'))
    unwrap(
      await tree.removeNodeStaging({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expect(existsSync(stagingDir)).toBe(false)
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('removes only staging proven owned by the requesting operation and marker', async () => {
    const first = await stageNodeDirectories(OP_A, MARKER_A)
    const second = await stageNodeDirectories(OP_B, MARKER_B)
    const firstDir = join(workflowRoot, '.staging', first.stagingId)
    const secondDir = join(workflowRoot, '.staging', second.stagingId)
    const wrongMarker = await tree.removeNodeStaging({
      workflowRoot,
      stagingId: second.stagingId,
      operationId: OP_B,
      marker: MARKER_A,
    })
    expectErrorCode(wrongMarker, 'STAGING_OWNERSHIP_INVALID')
    expect(existsSync(secondDir)).toBe(true)
    const wrongOperation = await tree.removeNodeStaging({
      workflowRoot,
      stagingId: second.stagingId,
      operationId: OP_A,
      marker: MARKER_B,
    })
    expectErrorCode(wrongOperation, 'STAGING_OWNERSHIP_INVALID')
    expect(existsSync(secondDir)).toBe(true)
    unwrap(
      await tree.removeNodeStaging({
        workflowRoot,
        stagingId: first.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expect(existsSync(firstDir)).toBe(false)
    expect(existsSync(secondDir)).toBe(true)
    expect(readdirSync(join(workflowRoot, '.staging', '.meta'))).toEqual([
      `${second.stagingId}.json`,
    ])
    unwrap(
      await tree.removeNodeStaging({
        workflowRoot,
        stagingId: second.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
      })
    )
    expect(existsSync(secondDir)).toBe(false)
  })

  it('reports staging inspection evidence and refuses cross-volume publication', async () => {
    const outside = join(tempDir, 'outside-root')
    mkdirSync(outside, { recursive: true })
    const staged = await stageNodeDirectories(OP_A, MARKER_A)
    const inspected = unwrap(
      await tree.inspectStaging({
        rootPath: workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expect(inspected).toEqual({
      stagingExists: true,
      treeSafe: true,
      targetExists: false,
      expectedDestination: null,
      expectedManifestHash: null,
    })
    const scanned = unwrap(
      await tree.scanOwnedStaging({
        rootPath: workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expect(scanned.manifestHash).toMatch(/^[0-9a-f]{64}$/)

    // Cross-volume publication: volumeId differs for the destination parent.
    const baseFs = DEFAULT_SAFE_FILE_SYSTEM
    const crossFs: SafeFileSystem = {
      lstat: (path) => baseFs.lstat(path),
      open: (path, flags, mode) => baseFs.open(path, flags, mode),
      readdir: (path) => baseFs.readdir(path),
      mkdir: (path, options) => baseFs.mkdir(path, options),
      rename: (from, to) => baseFs.rename(from, to),
      unlink: (path) => baseFs.unlink(path),
      rmdir: (path) => baseFs.rmdir(path),
      volumeId: async (path: string) =>
        path.includes(`${join('', 'nodes')}`) ? 'volume-other' : baseFs.volumeId(path),
    }
    const crossStore = new SafeFileStore({ clock, digest: sha256Digest, fs: crossFs })
    const crossTree = new DirectoryTreeService({ store: crossStore, fs: crossFs })
    const crossRoot = join(tempDir, 'cross-root')
    mkdirSync(crossRoot, { recursive: true })
    const crossStaging = unwrap(
      await crossTree.createNodeStaging({
        workflowRoot: crossRoot,
        nodeId: NODE_ID,
        operationId: OP_B,
        marker: MARKER_B,
      })
    )
    unwrap(
      await crossTree.createNodeDirectories({
        workflowRoot: crossRoot,
        stagingId: crossStaging.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
        directories: NODE_DIRECTORY_LAYOUT,
      })
    )
    const persisted = unwrap(
      await crossTree.persistNodePublish({
        workflowRoot: crossRoot,
        stagingId: crossStaging.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
        nodeId: NODE_ID,
      })
    )
    const crossError = expectErrorCode(
      await crossTree.publishNodeStaging({
        workflowRoot: crossRoot,
        stagingId: crossStaging.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
        nodeId: NODE_ID,
        expectedManifestHash: persisted.manifestHash,
      }),
      'CROSS_VOLUME_UNSUPPORTED'
    )
    expect(crossError.params).toEqual({ reason: 'device_mismatch' })
    // The destination parent may exist after the pre-rename checks, but the node tree was not published.
    expect(existsSync(join(crossRoot, 'nodes', NODE_ID))).toBe(false)
    expect(existsSync(join(crossRoot, '.staging', crossStaging.stagingId))).toBe(true)
    void outside
  })

  it('propagates missing-root, unknown-staging and conflicting-directory failures without creating targets', async () => {
    const missing = join(tempDir, 'no-such-root')
    const unknownStaging = `stg-${'f'.repeat(32)}`
    const zeroHash = '0'.repeat(64)
    expectErrorCode(
      await tree.createWorkflowStaging({
        workspaceMainDir: missing,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.createNodeStaging({
        workflowRoot: missing,
        nodeId: NODE_ID,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.verifyPublishedTree({
        rootPath: missing,
        destination: 'nodes/x',
        expected: { directories: [], requiredFiles: [], allowUnknown: true },
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.verifyPublishedManifest({
        rootPath: missing,
        destination: 'nodes/x',
        expectedManifestHash: zeroHash,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.inspectStaging({
        rootPath: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.scanOwnedStaging({
        rootPath: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.retryPublishFromRecovery({
        rootPath: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
        destination: 'nodes/x',
        expectedManifestHash: zeroHash,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.finalizeNodePublish({
        workflowRoot: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: zeroHash,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.removeNodeStaging({
        workflowRoot: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await tree.removeWorkflowStaging({
        workspaceMainDir: missing,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
      }),
      'PATH_UNSAFE'
    )
    // Unknown staging handles are rejected before any directory mutation.
    expectErrorCode(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
        directories: ['agent'],
      }),
      'STAGING_OWNERSHIP_INVALID'
    )
    expectErrorCode(
      await tree.persistNodePublish({
        workflowRoot,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )
    expectErrorCode(
      await tree.publishNodeStaging({
        workflowRoot,
        stagingId: unknownStaging,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: zeroHash,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )
    expect(existsSync(join(workflowRoot, 'nodes'))).toBe(false)
    // Duplicate or case-colliding directory names inside staging fail closed.
    const staged = unwrap(
      await tree.createNodeStaging({
        workflowRoot,
        nodeId: NODE_ID,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expectErrorCode(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        directories: ['agent', 'agent'],
      }),
      'DESTINATION_EXISTS'
    )
    const collision = expectErrorCode(
      await tree.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        directories: ['inputs', 'Inputs'],
      }),
      'PATH_UNSAFE'
    )
    expect(collision.params).toEqual({ reason: 'collision' })
    unwrap(
      await tree.removeNodeStaging({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
  })

  it('rejects a published destination that contains a link instead of trusting its structure', async () => {
    const outside = join(tempDir, 'outside-published')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    const nodeDir = join(workflowRoot, 'nodes', NODE_ID)
    mkdirSync(join(nodeDir, 'agent'), { recursive: true })
    symlinkSync(outside, join(nodeDir, 'linked'), 'junction')
    const inspected = await tree.verifyPublishedTree({
      rootPath: workflowRoot,
      destination: `nodes/${NODE_ID}`,
      expected: { directories: NODE_DIRECTORY_LAYOUT, requiredFiles: [], allowUnknown: false },
    })
    expectErrorCode(inspected, 'FILE_LINK_UNSAFE')
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })
})

describe('workspace directory path verification', () => {
  it('accepts a real empty directory and rejects missing, relative, non-directory and junction paths', async () => {
    const paths = new WorkspacePathService()
    const empty = join(tempDir, 'empty-dir')
    mkdirSync(empty, { recursive: true })
    expect(await paths.inspectWorkspaceDirectory({ directory: empty, requireEmpty: true })).toEqual(
      {
        ok: true,
        value: { realPath: empty, empty: true, entries: [] },
      }
    )
    const nonEmpty = join(tempDir, 'non-empty-dir')
    mkdirSync(nonEmpty, { recursive: true })
    writeFileSync(join(nonEmpty, 'file.txt'), 'x')
    const inspected = await paths.inspectWorkspaceDirectory({
      directory: nonEmpty,
      requireEmpty: false,
    })
    expect(inspected.ok).toBe(true)
    expectErrorCode(
      await paths.inspectWorkspaceDirectory({ directory: nonEmpty, requireEmpty: true }),
      'WORKSPACE_NOT_EMPTY'
    )
    expectErrorCode(
      await paths.inspectWorkspaceDirectory({
        directory: join(tempDir, 'missing-dir'),
        requireEmpty: false,
      }),
      'PATH_UNSAFE'
    )
    expectErrorCode(
      await paths.inspectWorkspaceDirectory({ directory: 'relative/path', requireEmpty: false }),
      'PATH_UNSAFE'
    )
    const file = join(tempDir, 'a-file.txt')
    writeFileSync(file, 'x')
    const fileError = expectErrorCode(
      await paths.inspectWorkspaceDirectory({ directory: file, requireEmpty: false }),
      'PATH_UNSAFE'
    )
    expect(fileError.params).toEqual({ reason: 'root_not_directory' })
    const real = join(tempDir, 'real-target')
    mkdirSync(real, { recursive: true })
    const junction = join(tempDir, 'linked-dir')
    symlinkSync(real, junction, 'junction')
    expectErrorCode(
      await paths.inspectWorkspaceDirectory({ directory: junction, requireEmpty: false }),
      'FILE_LINK_UNSAFE'
    )
  })
})

describe('staging recovery in a fresh DirectoryTreeService instance', () => {
  const freshTree = (): DirectoryTreeService =>
    new DirectoryTreeService({ store: new SafeFileStore({ clock, digest: sha256Digest }) })

  it('re-attaches workflow staging from its verified sidecar after a restart, then publishes and finalizes', async () => {
    const container = unwrap(await tree.ensureWorkflowContainer(workspaceDir))
    const staged = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    writeFileSync(staged.stagingDatabasePath, 'sqlite-bytes', 'utf8')
    const restarted = freshTree()
    const persisted = unwrap(
      await restarted.persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
      })
    )
    const published = unwrap(
      await restarted.publishWorkflowStaging({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(published.rootPath).toBe(join(container.containerPath, 'workflows', WORKFLOW_ID))
    expect(readFileSync(join(published.rootPath, 'workflow.sqlite'), 'utf8')).toBe('sqlite-bytes')
    unwrap(
      await restarted.finalizeWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(
      readdirSync(join(container.containerPath, '.staging')).filter((name) => name !== '.meta')
    ).toEqual([])
  })

  it('re-attaches node staging after a restart and completes directory creation and publication', async () => {
    const staged = unwrap(
      await tree.createNodeStaging({
        workflowRoot,
        nodeId: NODE_ID,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    const restarted = freshTree()
    unwrap(
      await restarted.createNodeDirectories({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        directories: NODE_DIRECTORY_LAYOUT,
      })
    )
    const persisted = unwrap(
      await restarted.persistNodePublish({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
      })
    )
    unwrap(
      await restarted.publishNodeStaging({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
    expect(existsSync(join(workflowRoot, 'nodes', NODE_ID, 'agent', 'artifacts'))).toBe(true)
    expect(existsSync(join(workflowRoot, 'nodes', NODE_ID, 'agent', 'work'))).toBe(true)
    unwrap(
      await restarted.finalizeNodePublish({
        workflowRoot,
        stagingId: staged.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        nodeId: NODE_ID,
        expectedManifestHash: persisted.manifestHash,
      })
    )
  })

  it('refuses to re-attach missing, unsafe, wrongly owned or wrong-root staging', async () => {
    const missing = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    rmSync(join(workspaceDir, '.decision-flow', '.staging', missing.stagingId), {
      recursive: true,
      force: true,
    })
    expectErrorCode(
      await freshTree().persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: missing.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )

    const unsafe = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_B,
        marker: MARKER_B,
      })
    )
    const outside = join(tempDir, 'outside-target')
    mkdirSync(outside, { recursive: true })
    symlinkSync(
      outside,
      join(workspaceDir, '.decision-flow', '.staging', unsafe.stagingId, 'linked'),
      'junction'
    )
    expectErrorCode(
      await freshTree().persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: unsafe.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
        workflowId: WORKFLOW_ID,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )

    const wrongOwner = unwrap(
      await tree.createWorkflowStaging({
        workspaceMainDir: workspaceDir,
        operationId: OP_A,
        marker: MARKER_A,
      })
    )
    expectErrorCode(
      await freshTree().persistWorkflowPublish({
        workspaceMainDir: workspaceDir,
        stagingId: wrongOwner.stagingId,
        operationId: OP_B,
        marker: MARKER_B,
        workflowId: WORKFLOW_ID,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )
    // An in-memory handle is never reused for a different root path.
    expectErrorCode(
      await tree.persistWorkflowPublish({
        workspaceMainDir: join(tempDir, 'other-workspace'),
        stagingId: wrongOwner.stagingId,
        operationId: OP_A,
        marker: MARKER_A,
        workflowId: WORKFLOW_ID,
      }),
      'STAGING_OWNERSHIP_INVALID'
    )
  })
})
