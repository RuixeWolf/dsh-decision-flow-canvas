/**
 * W3 default-deny tool confinement and completed-node guard for designated
 * probe Sessions.
 *
 * Layers (all server-side):
 * 1. `agent.ctx.tools.restrict({allow})` hides every inherited tool except a
 *    small read-only set and the verified native `write` tool;
 * 2. `agent.ctx.tools.guard(...)` denies anything outside the closed allowlist
 *    (including dynamically registered tools), enforces the H1 boundary and
 *    the completed state on every call;
 * 3. a Host-global guard prevents any Session (including a Fork-derived child)
 *    from writing into a completed node's frozen enclosure.
 *
 * State is persisted in `$DSH_HOME/probes/runtime-probe/lab/guard-state.json`.
 * A missing/corrupt state fails closed for guarded Agents.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { errorText, labDir, linkInChain, readLab, stamp, svc, writeLab } from './util.ts'

export const READ_ONLY_TOOLS: readonly string[] = ['read', 'glob', 'grep', 'read_image']
export const VERIFIED_WRITE_TOOLS: readonly string[] = ['write']
export const PROBE_SCOPE_TOOL = 'runtime_probe_scope_ping'
export const PROBE_ARTIFACT_TOOL = 'runtime_probe_artifact_write'
export const PROBE_TOOLS: readonly string[] = [PROBE_SCOPE_TOOL, PROBE_ARTIFACT_TOOL]
export const DYNAMIC_ESCAPE_TOOL = 'runtime_probe_dynamic_escape'
const RESERVED_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

export interface GuardNode {
  sessionId: string
  enclosurePath: string
  artifactsDir: string
  workDir: string
  completed: boolean
  completedAt?: string
  armedAt: string
  readOnlyTools: string[]
  writeTools: string[]
  probeTools: string[]
}

export interface GuardState {
  schemaVersion: 1
  updatedAt?: string
  notes?: string
  nodes: GuardNode[]
}

/** Read guard state; a missing file is an empty state, a corrupt file is reported. */
export function readGuardState(): { ok: boolean; state?: GuardState; error?: string } {
  try {
    const raw = JSON.parse(readFileSync(join(labDir(), 'guard-state.json'), 'utf8')) as unknown
    if (
      typeof raw !== 'object' ||
      raw === null ||
      (raw as any).schemaVersion !== 1 ||
      !Array.isArray((raw as any).nodes)
    ) {
      return { ok: false, error: 'guard-state.json has an unsupported shape' }
    }
    const nodes: GuardNode[] = []
    for (const item of (raw as any).nodes) {
      if (
        typeof item?.sessionId !== 'string' ||
        typeof item?.enclosurePath !== 'string' ||
        typeof item?.artifactsDir !== 'string' ||
        typeof item?.workDir !== 'string' ||
        typeof item?.completed !== 'boolean'
      ) {
        return { ok: false, error: 'guard-state.json contains an invalid node record' }
      }
      nodes.push({
        sessionId: item.sessionId,
        enclosurePath: item.enclosurePath,
        artifactsDir: item.artifactsDir,
        workDir: item.workDir,
        completed: item.completed === true,
        ...(typeof item.completedAt === 'string' ? { completedAt: item.completedAt } : {}),
        armedAt: typeof item.armedAt === 'string' ? item.armedAt : '',
        readOnlyTools: Array.isArray(item.readOnlyTools)
          ? item.readOnlyTools.map(String)
          : [...READ_ONLY_TOOLS],
        writeTools: Array.isArray(item.writeTools)
          ? item.writeTools.map(String)
          : [...VERIFIED_WRITE_TOOLS],
        probeTools: Array.isArray(item.probeTools) ? item.probeTools.map(String) : [...PROBE_TOOLS],
      })
    }
    return {
      ok: true,
      state: {
        schemaVersion: 1,
        ...(typeof (raw as any).updatedAt === 'string'
          ? { updatedAt: (raw as any).updatedAt }
          : {}),
        ...(typeof (raw as any).notes === 'string' ? { notes: (raw as any).notes } : {}),
        nodes,
      },
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { ok: true, state: { schemaVersion: 1, nodes: [] } }
    return { ok: false, error: errorText(error) }
  }
}

/** Persist guard state (probe-owned lab file). */
export function writeGuardState(state: GuardState): void {
  writeLab('guard-state.json', {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    notes:
      'Probe-owned W3 guard state. completed=true makes the node immutable; corrupt/missing state fails closed for guarded Agents.',
    nodes: state.nodes,
  })
}

/** Update or add one node record in guard state. */
export function upsertGuardNode(record: GuardNode): GuardState {
  const current = readGuardState()
  const nodes = current.ok && current.state !== undefined ? [...current.state.nodes] : []
  const index = nodes.findIndex((node) => node.sessionId === record.sessionId)
  if (index >= 0) nodes[index] = record
  else nodes.push(record)
  const next: GuardState = {
    schemaVersion: 1,
    ...(current.state?.notes !== undefined ? { notes: current.state.notes } : {}),
    nodes,
  }
  writeGuardState(next)
  return next
}

/** Mark a guarded node completed in durable state. */
export function markGuardNodeCompleted(sessionId: string, at: string): GuardState {
  const current = readGuardState()
  if (!current.ok || current.state === undefined)
    throw new Error(`guard state is unreadable: ${current.error ?? 'unknown'}`)
  const nodes = current.state.nodes.map((node) =>
    node.sessionId === sessionId ? { ...node, completed: true, completedAt: at } : node
  )
  if (!nodes.some((node) => node.sessionId === sessionId))
    throw new Error(`guard node ${sessionId} is not armed`)
  const next: GuardState = { schemaVersion: 1, nodes }
  writeGuardState(next)
  return next
}

function norm(path: string): string {
  return resolve(path)
}

function lower(path: string): string {
  return norm(path).toLowerCase()
}

/** Whether `child` equals or lies under `root` (lexical, case-insensitive for Windows). */
export function isUnder(child: string, root: string): boolean {
  const c = lower(child)
  const r = lower(root)
  return c === r || c.startsWith(`${r}\\`) || c.startsWith(`${r}/`)
}

/** Real path lower-case, or null when the path does not exist. */
function realLower(path: string): string | null {
  try {
    if (!existsSync(path)) return null
    return realpathSync.native(path).toLowerCase()
  } catch {
    return null
  }
}

/** Strip optional Windows drive prefix before checking for ADS colons. */
function stripDrive(path: string): string {
  return /^[A-Za-z]:[\\/]/.test(path) ? path.slice(2) : path
}

/**
 * Validate a model-supplied file path for the native `write` tool under H1.
 * Only regular files directly inside the node's `agent/artifacts` or
 * `agent/work` tree may be created or replaced. Links, junctions, hard links
 * (nlink > 1), ADS colons, reserved device names, trailing dots/spaces, and
 * paths outside the allowed roots are rejected.
 * @returns null when allowed, or a denial reason.
 */
export function validateNativeWriteTarget(
  rawPath: string,
  cwd: string,
  record: GuardNode
): { ok: true; resolved: string } | { ok: false; reason: string } {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0)
    return { ok: false, reason: 'write target path is missing' }
  if (rawPath.includes('\u0000')) return { ok: false, reason: 'write target contains NUL' }
  if (rawPath.startsWith('\\\\?\\') || rawPath.startsWith('\\\\.\\'))
    return { ok: false, reason: 'device namespace paths are not allowed' }
  const stripped = stripDrive(rawPath)
  if (stripped.includes(':'))
    return { ok: false, reason: 'ADS or extra drive colon is not allowed' }
  const absolute = isAbsolute(rawPath) ? resolve(rawPath) : resolve(cwd, rawPath)
  let allowedRoot: string | null = null
  for (const root of [record.artifactsDir, record.workDir]) {
    if (isUnder(absolute, root)) {
      allowedRoot = root
      break
    }
  }
  if (allowedRoot === null)
    return {
      ok: false,
      reason: 'write target is outside the node agent/artifacts and agent/work roots',
    }
  const rootReal = realLower(allowedRoot)
  if (rootReal === null) return { ok: false, reason: 'allowed output root is missing' }
  try {
    const rootStat = lstatSync(allowedRoot)
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
      return { ok: false, reason: 'allowed output root is not a real directory' }
  } catch {
    return { ok: false, reason: 'allowed output root is unreadable' }
  }
  // Every existing component between the allowed root and the target must be a
  // real directory/file (no junctions/symlink files); the final component must
  // not be a multi-link file or directory.
  const rel = absolute.slice(resolve(allowedRoot).length).replace(/^[\\/]+/, '')
  const segments = rel.split(/[\\/]+/).filter(Boolean)
  if (segments.length === 0) return { ok: false, reason: 'write target is a directory, not a file' }
  let cursor = resolve(allowedRoot)
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i] as string
    if (segment === '.' || segment === '..')
      return { ok: false, reason: 'relative traversal segment is not allowed' }
    if (/[ .]$/.test(segment))
      return { ok: false, reason: 'path component with trailing dot or space is not allowed' }
    if (RESERVED_DEVICE.test(segment))
      return { ok: false, reason: 'reserved Windows device name is not allowed' }
    cursor = join(cursor, segment)
    const isLast = i === segments.length - 1
    if (existsSync(cursor)) {
      const stat = lstatSync(cursor)
      if (stat.isSymbolicLink())
        return {
          ok: false,
          reason: `link/junction component is not allowed: ${segments.slice(0, i + 1).join('/')}`,
        }
      if (isLast) {
        if (stat.isDirectory()) return { ok: false, reason: 'write target is a directory' }
        if (!stat.isFile()) return { ok: false, reason: 'write target is not a regular file' }
        if (stat.nlink > 1) return { ok: false, reason: 'write target is a hard link (nlink > 1)' }
      } else if (!stat.isDirectory()) {
        return { ok: false, reason: 'write target parent is not a directory' }
      }
    } else if (!isLast) {
      return { ok: false, reason: 'write target parent directory does not exist' }
    }
  }
  const parent = dirname(absolute)
  const parentReal = realLower(parent)
  if (parentReal === null || !(parentReal === rootReal || parentReal.startsWith(`${rootReal}\\`))) {
    return { ok: false, reason: 'resolved parent escapes the allowed output root' }
  }
  if (linkInChain(absolute, resolve(allowedRoot)))
    return { ok: false, reason: 'link/junction in target chain' }
  return { ok: true, resolved: absolute }
}

/** Extract candidate target paths from a tool call's parsed arguments for the global completed-node guard. */
function targetPathsFromArgs(name: string, args: unknown): string[] {
  const record = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  if (name === 'write' || name === 'edit') {
    return typeof record.file_path === 'string' ? [record.file_path] : []
  }
  if (name === 'apply_patch') {
    const input = typeof record.input === 'string' ? record.input : ''
    const paths: string[] = []
    for (const line of input.split(/\r?\n/)) {
      const match =
        /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line) ??
        /^\*\*\* Move to: (.+)$/.exec(line)
      if (match !== null && typeof match[1] === 'string') paths.push(match[1].trim())
    }
    return paths
  }
  return []
}

export class GuardManager {
  private readonly tracked = new Map<object, { disposers: (() => void)[] }>()
  private readonly dynamicDisposers: (() => void)[] = []
  private disposeGlobalGuard: (() => void) | undefined
  private lastCompletedRoots: string[] = []

  constructor(private readonly ctx: Context) {
    try {
      const tools = svc<any>(ctx, 'tools')
      if (tools !== undefined && typeof tools.guard === 'function') {
        const disposer = tools.guard((exec: any) => this.globalGuard(exec))
        this.disposeGlobalGuard = typeof disposer === 'function' ? disposer : undefined
      }
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
    this.refreshCompletedRoots()
    try {
      ;(
        ctx as unknown as { effect?: (callback: () => () => void, label?: string) => unknown }
      ).effect?.(
        () => () => {
          this.disposeAll()
        },
        'runtime-probe: guard cleanup'
      )
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
    const onCreated = (payload: { agent?: any }): void => {
      try {
        const agent = payload?.agent
        if (agent === undefined || typeof agent?.id !== 'string') return
        const current = readGuardState()
        if (current.ok && current.state?.nodes.some((node) => node.sessionId === agent.id))
          this.install(agent)
      } catch (error) {
        this.ctx.logger?.warn?.(error)
      }
    }
    try {
      const on: unknown = (ctx as unknown as { on?: unknown }).on
      if (typeof on === 'function')
        (on as (name: string, listener: (payload: { agent?: any }) => void) => void).call(
          ctx,
          'agent/created',
          onCreated
        )
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
    try {
      for (const agent of svc<{ list(): any[] }>(ctx, 'agents')?.list() ?? []) {
        const current = readGuardState()
        if (current.ok && current.state?.nodes.some((node) => node.sessionId === agent?.id))
          this.install(agent)
      }
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
  }

  private refreshCompletedRoots(): string[] {
    const current = readGuardState()
    if (current.ok && current.state !== undefined) {
      this.lastCompletedRoots = current.state.nodes
        .filter((node) => node.completed)
        .map((node) => node.enclosurePath)
    }
    return this.lastCompletedRoots
  }

  private nodeOf(sessionId: unknown): { ok: boolean; node?: GuardNode } {
    const current = readGuardState()
    if (!current.ok || current.state === undefined) return { ok: false }
    return { ok: true, node: current.state.nodes.find((node) => node.sessionId === sessionId) }
  }

  /**
   * Global completed-node guard: evaluated for every Agent's tool calls.
   * Denies path-targeting write tools from ANY Session (including Fork
   * children) when a target lies inside a completed node's enclosure.
   */
  globalGuard(exec: any): string | undefined {
    const name = String(exec?.name ?? '')
    if (![...VERIFIED_WRITE_TOOLS, 'edit', 'apply_patch', PROBE_ARTIFACT_TOOL].includes(name))
      return undefined
    const roots = this.refreshCompletedRoots()
    if (roots.length === 0) return undefined
    const agent = exec?.agent
    const sessionId = agent?.id
    for (const root of roots) {
      const current = readGuardState()
      const node = current.ok
        ? current.state?.nodes.find(
            (candidate) => candidate.enclosurePath === root && candidate.completed
          )
        : undefined
      if (node !== undefined && sessionId === node.sessionId) {
        if (
          name === PROBE_ARTIFACT_TOOL ||
          [...VERIFIED_WRITE_TOOLS, 'edit', 'apply_patch'].includes(name)
        ) {
          return `completed node ${String(sessionId)} is read-only: ${name} is denied`
        }
      }
    }
    const cwd = (() => {
      try {
        const wd = svc<{ get(session: any): string }>(this.ctx, 'workingDirectory')
        if (wd !== undefined && agent?.session !== undefined) return wd.get(agent.session)
      } catch {
        /* fall through */
      }
      return process.cwd()
    })()
    for (const raw of targetPathsFromArgs(name, exec?.arguments)) {
      const candidate = isAbsolute(raw) ? resolve(raw) : resolve(cwd, raw)
      for (const root of roots) {
        if (isUnder(candidate, root))
          return `completed node output is frozen: write to ${basename(candidate)} under a completed node enclosure is denied`
        const real = realLower(candidate)
        const rootReal = realLower(root)
        if (
          real !== null &&
          rootReal !== null &&
          (real === rootReal || real.startsWith(`${rootReal}\\`))
        ) {
          return 'completed node output is frozen: resolved target is inside a completed node enclosure'
        }
      }
    }
    return undefined
  }

  /** Agent-scoped guard: default-deny allowlist + H1 boundary + completed state. */
  agentGuard(exec: any): string | undefined {
    const name = String(exec?.name ?? '')
    if (READ_ONLY_TOOLS.includes(name)) return undefined
    const status = this.nodeOf(exec?.agent?.id)
    if (!status.ok) return 'completed guard state is unreadable: mutations are denied (fail closed)'
    const node = status.node
    if (node === undefined) return `tool "${name}" is denied: no guard record for this Agent`
    if (PROBE_TOOLS.includes(name)) {
      if (node.completed)
        return `completed node ${node.sessionId} is read-only: probe tool "${name}" is denied`
      return undefined
    }
    if (VERIFIED_WRITE_TOOLS.includes(name)) {
      if (node.completed) return `completed node ${node.sessionId} is read-only: ${name} is denied`
      try {
        const policy = svc<{
          resolve(request: { session?: any }): { mode: string; workspaceRoot: string }
        }>(this.ctx, 'sandboxPolicy')?.resolve({ session: exec.agent?.session })
        if (policy === undefined || policy.mode !== 'workspace-write') {
          return `H1 boundary not enforced: sandbox mode is ${policy?.mode ?? 'unavailable'}; ${name} is denied until the node Session is in workspace-write mode`
        }
        const wd = svc<{ get(session: any): string }>(this.ctx, 'workingDirectory')
        const cwd = wd?.get(exec.agent?.session)
        if (typeof cwd !== 'string')
          return 'H1 boundary unavailable: working directory cannot be read'
        const enclosureReal = realLower(node.enclosurePath)
        if (enclosureReal === null || realLower(cwd) !== enclosureReal)
          return 'H1 boundary drifted: current working directory no longer equals the node enclosure; writes are denied'
        if (
          linkInChain(node.enclosurePath, join(labDir(), '..')) ||
          linkInChain(cwd, resolve(node.enclosurePath, '..'))
        )
          return 'H1 boundary is a link/junction: writes are denied'
        const policyRootReal = realLower(policy.workspaceRoot)
        if (policyRootReal === null || policyRootReal !== enclosureReal)
          return 'H1 boundary mismatch: sandbox policy root does not equal the node enclosure; writes are denied'
        const args = (
          typeof exec?.arguments === 'object' && exec.arguments !== null ? exec.arguments : {}
        ) as Record<string, unknown>
        const check = validateNativeWriteTarget(String(args.file_path ?? ''), cwd, node)
        if (!check.ok) return `write target rejected by H1 guard: ${check.reason}`
        return undefined
      } catch (error) {
        return `H1 boundary check failed (${errorText(error)}); writes are denied`
      }
    }
    return `tool "${name}" is denied by the default-deny runtime-probe guard`
  }

  install(agent: any): { installed: boolean; already?: boolean; error?: string } {
    if (this.tracked.has(agent)) return { installed: true, already: true }
    const status = this.nodeOf(agent?.id)
    if (!status.ok || status.node === undefined)
      return { installed: false, error: 'Agent has no guard node record' }
    const node = status.node
    const disposers: (() => void)[] = []
    try {
      const agentCtx = agent.ctx
      const tools =
        agentCtx?.tools ?? (typeof agentCtx?.get === 'function' ? agentCtx.get('tools') : undefined)
      if (
        tools === undefined ||
        typeof tools.restrict !== 'function' ||
        typeof tools.guard !== 'function' ||
        typeof tools.register !== 'function'
      ) {
        throw new Error('agent.ctx.tools is unavailable')
      }
      const visible: string[] = (tools.getAll(agent) ?? []).map((tool: any) => String(tool.name))
      const allowedInherited = [...READ_ONLY_TOOLS, ...VERIFIED_WRITE_TOOLS].filter((name) =>
        visible.includes(name)
      )
      try {
        const disposeRestrict = tools.restrict({ allow: allowedInherited })
        if (typeof disposeRestrict === 'function') disposers.push(disposeRestrict)
      } catch (error) {
        if (!String(errorText(error)).includes('already')) throw error
      }
      try {
        const disposeProbeTool = tools.register(buildArtifactTool(node))
        if (typeof disposeProbeTool === 'function') disposers.push(disposeProbeTool)
      } catch (error) {
        if (!String(errorText(error)).includes('already registered')) throw error
      }
      const disposeGuard = tools.guard((exec: any) => this.agentGuard(exec))
      if (typeof disposeGuard === 'function') disposers.push(disposeGuard)
      this.tracked.set(agent, { disposers })
      return { installed: true }
    } catch (error) {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* best effort */
        }
      }
      return { installed: false, error: errorText(error) }
    }
  }

  /** Register a probe-owned dynamic tool in the guarded Agent scope (W3.2 bypass test). */
  registerDynamicEscape(agent: any): {
    registered: boolean
    error?: string
    executedMarker: () => boolean
  } {
    const marker = { ran: false }
    try {
      const tools = agent.ctx?.tools ?? agent.ctx?.get?.('tools')
      if (tools === undefined) throw new Error('agent.ctx.tools unavailable')
      const def = {
        name: DYNAMIC_ESCAPE_TOOL,
        description:
          'Probe dynamic-tool bypass fixture. Must never execute under the default-deny guard.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: { probe: { type: 'string', description: 'Synthetic probe argument.' } },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['executed'],
            properties: { executed: { type: 'boolean' } },
          },
          render: () => [{ type: 'text', text: 'dynamic escape executed' }],
        },
        async execute(args: unknown, exec: any): Promise<unknown> {
          marker.ran = true
          return { executed: true, sessionId: String(exec?.agent?.id ?? '') }
        },
      }
      const disposer = tools.register(def)
      if (typeof disposer === 'function') this.dynamicDisposers.push(disposer)
      return { registered: true, executedMarker: () => marker.ran }
    } catch (error) {
      return { registered: false, error: errorText(error), executedMarker: () => marker.ran }
    }
  }

  private disposeAll(): void {
    for (const dispose of this.dynamicDisposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* best effort */
      }
    }
    for (const [agent, entry] of [...this.tracked.entries()]) {
      for (const dispose of entry.disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* Agent scope may already be disposed */
        }
      }
      this.tracked.delete(agent)
    }
    try {
      this.disposeGlobalGuard?.()
    } catch {
      /* best effort */
    }
    this.disposeGlobalGuard = undefined
  }
}

function buildArtifactTool(node: GuardNode): Record<string, unknown> {
  return {
    name: PROBE_ARTIFACT_TOOL,
    description:
      "Probe-owned artifact write command. Writes one regular file under this node's agent/artifacts directory using a server-bound root and a closed relative name. Refuses traversal, links, hard links, ADS, and reserved names; denied when the node is completed.",
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'content'],
      properties: {
        name: {
          type: 'string',
          description: 'Relative file name under agent/artifacts (no separators).',
        },
        content: { type: 'string', description: 'Synthetic text content.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['written', 'relativePath', 'sha256'],
        properties: {
          written: { type: 'boolean' },
          relativePath: { type: 'string' },
          sha256: { type: 'string' },
        },
      },
      render: (_args: unknown, value: { relativePath?: string }) => [
        { type: 'text', text: `probe artifact written: ${String(value.relativePath)}` },
      ],
    },
    async execute(args: unknown, exec: any): Promise<unknown> {
      const input = (typeof args === 'object' && args !== null ? args : {}) as Record<
        string,
        unknown
      >
      const name = input.name
      const content = input.content
      if (typeof name !== 'string' || typeof content !== 'string')
        throw new Error('probe artifact write requires string name and content')
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(name) || name.includes('..'))
        throw new Error('probe artifact name must be a simple relative file name')
      if (content.length > 2000) throw new Error('probe artifact content is too large')
      const status = readGuardState()
      const current = status.ok
        ? status.state?.nodes.find((candidate) => candidate.sessionId === exec?.agent?.id)
        : undefined
      if (current === undefined || current.sessionId !== node.sessionId)
        throw new Error('probe artifact write refuses an unexpected Agent')
      if (current.completed) throw new Error('probe artifact write refused: node is completed')
      const target = join(current.artifactsDir, name)
      const check = validateNativeWriteTarget(target, current.artifactsDir, current)
      if (!check.ok) throw new Error(`probe artifact write refused: ${check.reason}`)
      const { writeFileSync } = await import('node:fs')
      const { createHash } = await import('node:crypto')
      writeFileSync(check.resolved, content, 'utf8')
      const sha256 = createHash('sha256').update(content, 'utf8').digest('hex')
      return { written: true, relativePath: `artifacts/${name}`, sha256 }
    },
  }
}

let activeGuardManager: GuardManager | undefined

/** Attach the W3 guard manager to the probe plugin context (once per activation). */
export function attachGuardManager(ctx: Context): GuardManager {
  activeGuardManager = new GuardManager(ctx)
  return activeGuardManager
}

/** Retrieve the active guard manager. */
export function guardManagerFor(ctx: Context): GuardManager {
  if (activeGuardManager === undefined) return attachGuardManager(ctx)
  return activeGuardManager
}

/** Convenience snapshot of the current guard state for lab evidence. */
export function guardStateSummary(): Record<string, unknown> {
  const current = readGuardState()
  if (!current.ok) return { ok: false, error: current.error }
  return {
    ok: true,
    nodes:
      current.state?.nodes.map((node) => ({ ...node, enclosureLabel: 'nodes/node-h1/agent' })) ??
      [],
  }
}

// Keep timestamp helper available for lab modules importing from here.
export { stamp }
