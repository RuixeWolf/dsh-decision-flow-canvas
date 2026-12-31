import { appError, type AppResult } from '../../shared/errors/index.js'
import type {
  RegisterWorkspaceFolderRequest,
  WorkspaceFolderResult,
  WorkspaceOptionDto,
} from '../../shared/remote/workflow.js'
import { ok } from '../../shared/result.js'
import type { FoundationHostPort } from '../ports/foundation-host.js'
import type { WorkflowTreePort, WorkspacePathPort } from '../ports/workflow-tree.js'

export interface WorkspaceTargetServiceDeps {
  readonly host: FoundationHostPort
  readonly workspacePaths: WorkspacePathPort
  readonly tree: WorkflowTreePort
}

export interface ResolvedWorkspace {
  readonly workspaceId: string
  readonly title: string | null
  readonly mainDirectory: string
}

/**
 * Workspace target service (task 2.1): lists registered Workspaces with their
 * real main directories and registers a verified empty directory as a
 * dedicated Workspace through the official host registry. Never deletes or
 * implicitly creates a Workspace.
 */
export class WorkspaceTargetService {
  readonly #host: FoundationHostPort
  readonly #paths: WorkspacePathPort
  readonly #tree: WorkflowTreePort

  constructor(deps: WorkspaceTargetServiceDeps) {
    this.#host = deps.host
    this.#paths = deps.workspacePaths
    this.#tree = deps.tree
  }

  async listOptions(): Promise<AppResult<readonly WorkspaceOptionDto[]>> {
    const listed = await this.#host.listWorkspaces()
    if (!listed.ok) return listed
    const options: WorkspaceOptionDto[] = []
    for (const workspace of listed.value) {
      const directory = this.#host.workspaceMainDirectory(workspace.workspaceId)
      if (!directory.ok) continue
      const inspected = await this.#paths.inspectWorkspaceDirectory({
        directory: directory.value,
        requireEmpty: false,
      })
      if (!inspected.ok) continue
      options.push({
        workspaceId: workspace.workspaceId,
        title: workspace.title,
        mainDirectory: inspected.value.realPath,
      })
    }
    return ok(options)
  }

  async resolve(workspaceId: string): Promise<AppResult<ResolvedWorkspace>> {
    const listed = await this.#host.listWorkspaces()
    if (!listed.ok) return listed
    const workspace = listed.value.find((candidate) => candidate.workspaceId === workspaceId)
    if (workspace === undefined) {
      return { ok: false, error: appError('WORKSPACE_NOT_FOUND', { workspaceId }) }
    }
    const directory = this.#host.workspaceMainDirectory(workspaceId)
    if (!directory.ok) {
      return directory.error.code === 'INVALID_REQUEST'
        ? { ok: false, error: appError('WORKSPACE_NOT_FOUND', { workspaceId }) }
        : directory
    }
    const inspected = await this.#paths.inspectWorkspaceDirectory({
      directory: directory.value,
      requireEmpty: false,
    })
    if (!inspected.ok) return inspected
    return ok({
      workspaceId: workspace.workspaceId,
      title: workspace.title,
      mainDirectory: inspected.value.realPath,
    })
  }

  async registerDedicated(
    input: RegisterWorkspaceFolderRequest
  ): Promise<AppResult<WorkspaceFolderResult>> {
    const initial = await this.#paths.inspectWorkspaceDirectory({
      directory: input.directory,
      requireEmpty: false,
    })
    if (!initial.ok) return initial

    // Locate an existing registration for the same real directory, if any.
    const listed = await this.#host.listWorkspaces()
    if (!listed.ok) return listed
    let existing: ResolvedWorkspace | null = null
    const selectedKey = this.#tree.pathKeyFor(initial.value.realPath)
    for (const workspace of listed.value) {
      const directory = this.#host.workspaceMainDirectory(workspace.workspaceId)
      if (!directory.ok) continue
      if (this.#tree.pathKeyFor(directory.value) !== selectedKey) continue
      const resolved = await this.resolve(workspace.workspaceId)
      if (resolved.ok) {
        existing = resolved.value
        break
      }
    }

    if (existing !== null) {
      // A dedicated Workspace created by this plugin legitimately contains
      // only the plugin-owned `.decision-flow` container; anything else means
      // the directory is a real project and cannot be claimed as dedicated.
      const entries = initial.value.entries
      const pluginOnly =
        entries.length === 0 || (entries.length === 1 && entries[0] === '.decision-flow')
      if (!pluginOnly) {
        return { ok: false, error: appError('WORKSPACE_NOT_EMPTY', {}) }
      }
      return ok({
        workspaceId: existing.workspaceId,
        title: existing.title,
        mainDirectory: existing.mainDirectory,
        created: false,
      })
    }

    if (!initial.value.empty) {
      return { ok: false, error: appError('WORKSPACE_NOT_EMPTY', {}) }
    }
    const registered = await this.#host.registerWorkspace(initial.value.realPath, input.title)
    if (!registered.ok) return registered
    if (!registered.value.hasMainDirectory) {
      return {
        ok: false,
        error: appError('CAPABILITY_UNAVAILABLE', {
          capability: 'host.environment',
          operation: 'registerWorkspace',
          reason: 'operation_not_supported',
        }),
      }
    }
    const main = this.#host.workspaceMainDirectory(registered.value.workspaceId)
    if (!main.ok) return main
    const inspected = await this.#paths.inspectWorkspaceDirectory({
      directory: main.value,
      requireEmpty: false,
    })
    if (!inspected.ok) return inspected
    if (this.#tree.pathKeyFor(inspected.value.realPath) !== selectedKey) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'directory', reason: 'schema_invalid' }),
      }
    }
    return ok({
      workspaceId: registered.value.workspaceId,
      title: registered.value.title ?? input.title,
      mainDirectory: inspected.value.realPath,
      created: registered.value.created,
    })
  }
}
