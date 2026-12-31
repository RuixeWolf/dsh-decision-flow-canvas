/**
 * Structural views of the public DSH Desktop 0.4.0-rc.2 Host services used by
 * the foundation integration, plus the Cordis lookup that resolves them.
 *
 * Only publicly documented Cordis services are read (`workspaceRegistry`,
 * `sessionController`, `workingDirectory`, `permissionPresets`,
 * `sandboxPolicy`). The shapes are structural so unit tests can inject fakes
 * without importing or patching the host runtime.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Workspace row returned by the public workspace registry. */
export interface HostWorkspaceLike {
  readonly id: unknown
  readonly title?: unknown
  readonly sessionIds?: readonly unknown[]
  readonly path?: unknown
  readonly defaultEnvironmentId?: unknown
}

/** Public `workspaceRegistry` subset. */
export interface HostWorkspaceRegistry {
  list(): readonly HostWorkspaceLike[]
  get?(id: unknown): HostWorkspaceLike | undefined
  create(path: string, title?: string): Promise<HostWorkspaceLike>
  resolveByPath(path: string): Promise<HostWorkspaceLike | undefined>
  environments?: { mainDirectory(id: unknown): string }
}

/** Passive Session list row returned by `sessionController.list`. */
export interface HostSessionSummaryLike {
  readonly sessionId: string
  readonly running?: unknown
  readonly blank?: unknown
  readonly agentAvailable?: unknown
  readonly updatedAt?: unknown
  readonly cwd?: unknown
}

/** Passive Session state returned by `sessionController.state`. */
export interface HostSessionStateLike {
  readonly active?: unknown
  readonly running?: unknown
  readonly pendingInput?: unknown
  readonly queue?: unknown
}

/** Projection read result returned by `sessionController.projections`. */
export interface HostProjectionsLike {
  readonly kind?: unknown
  readonly values?: Record<string, unknown> | null
}

/** Live Session object reachable through an Agent. */
export interface HostSessionLike {
  readonly id?: unknown
  readonly header?: { readonly cwd?: unknown }
}

/** Live Agent handle returned by `sessionController.resolveAgent`. */
export interface HostSessionAgentLike {
  readonly id?: unknown
  readonly session?: HostSessionLike
}

/** Public `sessionController` subset used by the foundation layer. */
export interface HostSessionController {
  create(request: {
    readonly workspaceId?: string
    readonly sessionId?: string
    readonly agentPreset?: string
  }): Promise<{ readonly sessionId?: unknown; readonly agentPreset?: unknown }>
  list(
    request: Record<string, never>,
    signal: AbortSignal
  ): Promise<{ readonly items?: readonly HostSessionSummaryLike[] }>
  state(request: { readonly sessionId: string }, signal: AbortSignal): Promise<HostSessionStateLike>
  projections(
    request: { readonly sessionId: string },
    signal: AbortSignal
  ): Promise<HostProjectionsLike | null>
  resolveAgent(sessionId: string): Promise<{
    readonly agent?: HostSessionAgentLike
    readonly error?: unknown
  }>
}

/** Public `workingDirectory` subset. */
export interface HostWorkingDirectory {
  get(session: HostSessionLike): string
  set(agent: HostSessionAgentLike, path: string, signal?: AbortSignal): Promise<string>
  ensure(agent: HostSessionAgentLike, signal?: AbortSignal): Promise<string>
}

/** Public `sandboxPolicy` subset. */
export interface HostSandboxPolicy {
  resolve(input: {
    readonly session: HostSessionLike
  }): { readonly mode?: unknown; readonly workspaceRoot?: unknown } | undefined
}

/** Public `permissionPresets` subset. */
export interface HostPermissionPresets {
  catalog(): {
    readonly options?: readonly { readonly value?: unknown }[]
    readonly defaultPreset?: unknown
  }
  current(session: HostSessionLike): string
  resolve(name: string): { readonly sandbox?: unknown; readonly approval?: unknown }
  set(session: HostSessionLike, name: string): void
}

/** Sanitized runtime facts of the Host process. */
export interface HostRuntimeFacts {
  readonly dshVersion: string | null
  readonly platform: string
  readonly arch: string
  readonly node: string
  readonly electron: string | null
}

/** Resolved public services and runtime facts. Missing services stay undefined. */
export interface FoundationHostServices {
  readonly workspaceRegistry?: HostWorkspaceRegistry
  readonly sessionController?: HostSessionController
  readonly workingDirectory?: HostWorkingDirectory
  readonly permissionPresets?: HostPermissionPresets
  readonly sandboxPolicy?: HostSandboxPolicy
  readonly facts: HostRuntimeFacts
}

function readVersionManifest(manifestPath: string, expectedName: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      name?: unknown
      version?: unknown
    }
    if (manifest.name === expectedName && typeof manifest.version === 'string') {
      return manifest.version
    }
  } catch {
    // Not a readable installation anchor; report the absence instead of guessing.
  }
  return null
}

/**
 * Reads the running DSH version from the process installation anchor. This is
 * the same public anchor P0 used; the value is only used for evidence-bounded
 * gating and reporting, never as a capability claim by itself.
 */
export function readDshVersion(): string | null {
  const installDir = process.env['DSH_INSTALL_DIR']
  if (typeof installDir === 'string' && installDir.length > 0) {
    const version = readVersionManifest(join(installDir, 'package.json'), '@deepseek-ai/dsh')
    if (version !== null) return version
  }
  const resourcesPath = (process as unknown as { resourcesPath?: unknown }).resourcesPath
  if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
    for (const manifestPath of [
      join(resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
      join(resourcesPath, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    ]) {
      const version = readVersionManifest(manifestPath, '@deepseek-ai/dsh')
      if (version !== null) return version
    }
  }
  return null
}

/** Reads sanitized runtime facts of the current Host process. */
export function readHostRuntimeFacts(): HostRuntimeFacts {
  const versions = process.versions as unknown as Record<string, string | undefined>
  return {
    dshVersion: readDshVersion(),
    platform: process.platform,
    arch: process.arch,
    node: versions['node'] ?? 'unknown',
    electron: versions['electron'] ?? null,
  }
}

type ServiceGetter = { readonly get?: (name: string) => unknown }

function getService<T>(ctx: unknown, name: string): T | undefined {
  const getter = (ctx as ServiceGetter | null | undefined)?.get
  if (typeof getter !== 'function') return undefined
  try {
    const service = getter.call(ctx, name)
    return service === null || service === undefined ? undefined : (service as T)
  } catch {
    return undefined
  }
}

/**
 * Resolves the public Host services from a Cordis context. Only the optional
 * `ctx.get(name)` accessor is used; absent services stay undefined and every
 * port operation then fails closed with CAPABILITY_UNAVAILABLE.
 * @param ctx - Cordis plugin context (or a structural test double).
 * @param facts - runtime facts; defaults to the live process facts.
 * @returns the resolved services and runtime facts.
 */
export function resolveHostServices(
  ctx: unknown,
  facts: HostRuntimeFacts = readHostRuntimeFacts()
): FoundationHostServices {
  const workspaceRegistry = getService<HostWorkspaceRegistry>(ctx, 'workspaceRegistry')
  const sessionController = getService<HostSessionController>(ctx, 'sessionController')
  const workingDirectory = getService<HostWorkingDirectory>(ctx, 'workingDirectory')
  const permissionPresets = getService<HostPermissionPresets>(ctx, 'permissionPresets')
  const sandboxPolicy = getService<HostSandboxPolicy>(ctx, 'sandboxPolicy')
  return {
    facts,
    ...(workspaceRegistry === undefined ? {} : { workspaceRegistry }),
    ...(sessionController === undefined ? {} : { sessionController }),
    ...(workingDirectory === undefined ? {} : { workingDirectory }),
    ...(permissionPresets === undefined ? {} : { permissionPresets }),
    ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
  }
}
