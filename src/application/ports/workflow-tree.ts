import type { AppResult } from '../../shared/errors/index.js'
import type { OperationId } from '../../shared/ids.js'
import type { OperationResourceRef } from '../persistence/models.js'

/** Result of verifying a workspace directory chosen as workflow location. */
export interface WorkspaceDirectoryInspection {
  /** Canonical absolute path of the real directory. */
  readonly realPath: string
  /** True when the directory contains no entries. */
  readonly empty: boolean
  /** Direct entry names of the inspected directory (display metadata only). */
  readonly entries: readonly string[]
}

/** Filesystem boundary for workspace/user-selected directory verification. */
export interface WorkspacePathPort {
  inspectWorkspaceDirectory(input: {
    readonly directory: string
    readonly requireEmpty: boolean
  }): Promise<AppResult<WorkspaceDirectoryInspection>>
}

export interface WorkflowStagingInfo {
  readonly stagingId: string
  /** Absolute Host-side path of the fresh Workflow database inside staging. */
  readonly stagingDatabasePath: string
  readonly resource: OperationResourceRef
}

export interface StagingInspectionInfo {
  readonly stagingExists: boolean
  readonly treeSafe: boolean
  readonly targetExists: boolean
  readonly expectedDestination: string | null
  readonly expectedManifestHash: string | null
}

export interface PublishedTreeInfo {
  readonly exists: boolean
  readonly matches: boolean
  readonly directories: readonly string[]
  readonly files: readonly string[]
}

/**
 * Controlled directory-tree staging and same-volume, no-overwrite publication
 * (task 1.1). All methods operate only below an authorized root and preserve
 * SafeFileStore ownership evidence; staging outside the recorded operation is
 * never removed.
 */
export interface WorkflowTreePort {
  /** Platform-correct `<workspaceMainDir>/.decision-flow/workflows/<workflowId>`. */
  plannedWorkflowRoot(workspaceMainDir: string, workflowId: string): string
  /** Canonical locator path key (case-folded on Windows, NFC normalized). */
  pathKeyFor(rootPath: string): string

  /** Safely ensures `.decision-flow/workflows` under a real workspace directory. */
  ensureWorkflowContainer(
    workspaceMainDir: string
  ): Promise<AppResult<{ readonly containerPath: string }>>

  createWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<WorkflowStagingInfo>>

  persistWorkflowPublish(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
  }): Promise<AppResult<{ readonly destination: string; readonly manifestHash: string }>>

  publishWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly rootPath: string; readonly manifestHash: string }>>

  finalizeWorkflowPublish(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly workflowId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<void>>

  removeWorkflowStaging(input: {
    readonly workspaceMainDir: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<void>>

  createNodeStaging(input: {
    readonly workflowRoot: string
    readonly nodeId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<{ readonly stagingId: string; readonly resource: OperationResourceRef }>>

  createNodeDirectories(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly directories: readonly string[]
  }): Promise<AppResult<void>>

  persistNodePublish(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
  }): Promise<AppResult<{ readonly destination: string; readonly manifestHash: string }>>

  publishNodeStaging(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly manifestHash: string }>>

  finalizeNodePublish(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly nodeId: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<void>>

  removeNodeStaging(input: {
    readonly workflowRoot: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<void>>

  inspectStaging(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<StagingInspectionInfo>>

  scanOwnedStaging(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
  }): Promise<AppResult<{ readonly manifestHash: string }>>

  /** Publishes an inspected staging tree from recovery evidence with a computed manifest hash. */
  retryPublishFromRecovery(input: {
    readonly rootPath: string
    readonly stagingId: string
    readonly operationId: OperationId
    readonly marker: string
    readonly destination: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly manifestHash: string }>>

  verifyPublishedTree(input: {
    readonly rootPath: string
    readonly destination: string
    readonly expected: {
      readonly directories: readonly string[]
      readonly requiredFiles: readonly string[]
      readonly allowUnknown: boolean
    }
  }): Promise<AppResult<PublishedTreeInfo>>

  verifyPublishedManifest(input: {
    readonly rootPath: string
    readonly destination: string
    readonly expectedManifestHash: string
  }): Promise<AppResult<{ readonly exists: boolean; readonly hashMatches: boolean }>>
}

/** Expected node directory tree layout below `nodes/<node-id>` (D5). */
export const NODE_DIRECTORY_LAYOUT: readonly string[] = Object.freeze([
  'agent',
  'agent/artifacts',
  'agent/work',
  'inputs',
  'handoff',
])

/** Relative directory segments of a node's closed agent working directory. */
export function nodeAgentEnclosureSegments(nodeId: string): readonly string[] {
  return Object.freeze(['nodes', nodeId, 'agent'])
}
