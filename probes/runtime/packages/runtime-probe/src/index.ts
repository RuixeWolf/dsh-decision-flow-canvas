/**
 * Disposable P0 runtime probe Host service.
 *
 * Exposes two strict Remote methods to the probe's own Client page:
 * - `report`: read-only, sanitized facts about the running Host and probe state.
 * - `marker`: idempotent command keyed by `requestId` that records a marker in
 *   the probe-owned state file before returning success.
 */
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { attachGuardManager } from './lab/guard.ts'
import { runLabStep } from './lab/index.ts'
import { attachScopeManager } from './lab/scope.ts'
import type {
  ProbeH1Request,
  ProbeH1Result,
  ProbeH1VerifyRequest,
  ProbeH1VerifyResult,
  ProbeLabRequest,
  ProbeLabResult,
  ProbeLabStep,
  ProbeMarkerRequest,
  ProbeMarkerResult,
  ProbePromptLabRequest,
  ProbePromptLabResult,
  ProbePromptLabSession,
  ProbeSessionRecord,
  ProbeSessionsRequest,
  ProbeSessionsResult,
  ProbeWorkspaceRequest,
  ProbeWorkspaceResult,
  RuntimeHostFacts,
  RuntimeProbeReport,
  RuntimeProbeStorage,
  RuntimeVersions,
} from './types.ts'

export type {
  ProbeMarkerRequest,
  ProbeMarkerResult,
  ProbeLabRequest,
  ProbeLabResult,
  ProbeLabStep,
  ProbeH1Request,
  ProbeH1Result,
  ProbeH1VerifyRequest,
  ProbeH1VerifyResult,
  ProbePromptLabRequest,
  ProbePromptLabResult,
  ProbePromptLabSession,
  ProbeSessionRecord,
  ProbeSessionsRequest,
  ProbeSessionsResult,
  ProbeWorkspaceRequest,
  ProbeWorkspaceResult,
  RuntimeHostFacts,
  RuntimeProbeReport,
  RuntimeProbeStorage,
  RuntimeVersions,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Disposable P0 runtime probe service. */
    runtimeProbe: RuntimeProbeService
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'runtime-probe/invalid-request': {
      readonly field: 'request' | 'requestId' | 'label'
      readonly reason: 'not-object' | 'unknown-field' | 'missing' | 'pattern' | 'too-long'
    }
    'runtime-probe/id-conflict': {
      readonly requestId: string
    }
    'runtime-probe/state-unavailable': {
      readonly reason: 'unreadable' | 'corrupt' | 'write-failed'
    }
    'runtime-probe/workspace-unavailable': {
      readonly reason: 'service-missing' | 'invalid-run-id' | 'create-failed' | 'missing-workspace'
    }
    'runtime-probe/session-lab-failed': {
      readonly reason: string
    }
    'runtime-probe/lab-failed': {
      readonly reason: string
    }
  }
}

interface StoredMarker {
  readonly requestId: string
  readonly label: string
  readonly markerId: string
  readonly acceptedAt: string
  readonly sequence: number
}

interface PersistedState {
  readonly schemaVersion: 1
  readonly markers: StoredMarker[]
}

const PROBE_PACKAGE = '@local/dsh-decision-flow-canvas-runtime-probe'
const STATE_RELATIVE = 'DSH_HOME/probes/runtime-probe/state.json'
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,79}$/
const REQUEST_KEYS = new Set(['requestId', 'label'])
const WORKSPACE_RUN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/
const MAX_MARKERS = 500

function probePackageVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    ) as { version?: unknown }
    if (typeof manifest.version === 'string') return manifest.version
  } catch {
    // The version is diagnostic only; a missing manifest never enables a mutation.
  }
  return 'unknown'
}

function stateDir(): string {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'probes', 'runtime-probe')
}

function statePath(): string {
  return join(stateDir(), 'state.json')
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

function readDshVersion(): string | null {
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string' && installDir.length > 0) {
    const version = readVersionManifest(join(installDir, 'package.json'), '@deepseek-ai/dsh')
    if (version !== null) return version
  }
  const resourcesPath = (process as unknown as { resourcesPath?: unknown }).resourcesPath
  if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
    // Packaged Desktop installation metadata; the running Electron runtime
    // resolves reads inside app.asar through the same filesystem API.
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

function runtimeVersions(): RuntimeVersions {
  const versions = process.versions as unknown as Record<string, string | undefined>
  return {
    node: versions.node ?? 'unknown',
    electron: versions.electron ?? null,
    chrome: versions.chrome ?? null,
    v8: versions.v8 ?? 'unknown',
    modules: versions.modules ?? 'unknown',
    openssl: versions.openssl ?? null,
    uv: versions.uv ?? null,
    napi: versions.napi ?? null,
    zlib: versions.zlib ?? null,
  }
}

function hostFacts(): RuntimeHostFacts {
  const resourcesPath = (process as unknown as { resourcesPath?: unknown }).resourcesPath
  return {
    dshVersion: readDshVersion(),
    platform: process.platform,
    arch: process.arch,
    pid: process.pid,
    executableName: basename(process.execPath),
    isPackaged: typeof resourcesPath === 'string' && resourcesPath.length > 0,
  }
}

function freshState(): PersistedState {
  return { schemaVersion: 1, markers: [] }
}

function parseState(raw: string): PersistedState | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.schemaVersion !== 1 || !Array.isArray(record.markers)) return undefined
  const markers: StoredMarker[] = []
  for (const candidate of record.markers) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      return undefined
    }
    const item = candidate as Record<string, unknown>
    if (
      typeof item.requestId !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.markerId !== 'string' ||
      typeof item.acceptedAt !== 'string' ||
      typeof item.sequence !== 'number'
    ) {
      return undefined
    }
    markers.push({
      requestId: item.requestId,
      label: item.label,
      markerId: item.markerId,
      acceptedAt: item.acceptedAt,
      sequence: item.sequence,
    })
  }
  return { schemaVersion: 1, markers }
}

function loadState(): {
  status: RuntimeProbeStorage['stateStatus']
  state: PersistedState | undefined
} {
  let raw: string
  try {
    raw = readFileSync(statePath(), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { status: 'missing', state: freshState() }
    return { status: 'unreadable', state: undefined }
  }
  const state = parseState(raw)
  return state === undefined ? { status: 'unreadable', state: undefined } : { status: 'ok', state }
}

function writeStateAtomic(state: PersistedState): void {
  const dir = stateDir()
  mkdirSync(dir, { recursive: true })
  const target = statePath()
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  const payload = `${JSON.stringify(state, null, 2)}\n`
  const fd = openSync(temp, 'w')
  try {
    writeSync(fd, payload, null, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temp, target)
}

function markerIdOf(requestId: string): string {
  return `m-${createHash('sha256').update(requestId).digest('hex').slice(0, 16)}`
}

function invalid(
  field: 'request' | 'requestId' | 'label',
  reason: 'not-object' | 'unknown-field' | 'missing' | 'pattern' | 'too-long'
): never {
  throw new RemoteError(
    'runtime-probe/invalid-request',
    `runtime probe: invalid ${field} (${reason})`,
    { field, reason }
  )
}

function validateMarkerRequest(request: unknown): ProbeMarkerRequest {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    invalid('request', 'not-object')
  }
  const record = request as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!REQUEST_KEYS.has(key)) invalid('request', 'unknown-field')
  }
  if (typeof record.requestId !== 'string' || record.requestId.length === 0) {
    invalid('requestId', 'missing')
  }
  if (record.requestId.length > 80) invalid('requestId', 'too-long')
  if (!REQUEST_ID_PATTERN.test(record.requestId)) invalid('requestId', 'pattern')
  if (typeof record.label !== 'string' || record.label.length === 0) {
    invalid('label', 'missing')
  }
  if (record.label.length > 80) invalid('label', 'too-long')
  if (!LABEL_PATTERN.test(record.label)) invalid('label', 'pattern')
  return { requestId: record.requestId, label: record.label }
}

/**
 * Probe Host service: registered under `runtimeProbe` with the same wire namespace.
 */
export default class RuntimeProbeService extends TypertRemoteService {
  constructor(ctx: Context) {
    super(ctx, 'runtimeProbe')
    // Designated-node scoping must be armed as soon as the Host plugin loads so
    // resumed or newly created Agents of designated Sessions get their scope.
    attachScopeManager(this.ctx)
    // W3 default-deny restriction/guard and completed-node state are re-armed
    // from durable probe state for every designated live, resumed, or forked Agent.
    attachGuardManager(this.ctx)
  }

  /**
   * Read-only runtime report. Never creates or mutates the probe state file.
   * @returns sanitized Host/runtime facts and a summary of probe-owned markers.
   */
  @Remote
  report(): RuntimeProbeReport {
    const { status, state } = loadState()
    const markers = state?.markers ?? []
    return {
      schemaVersion: 1,
      packageName: PROBE_PACKAGE,
      probeVersion: probePackageVersion(),
      capturedAt: new Date().toISOString(),
      host: hostFacts(),
      versions: runtimeVersions(),
      storage: {
        stateFile: STATE_RELATIVE,
        stateStatus: status,
        markerCount: markers.length,
        lastRequestIds: markers.slice(-5).map((marker) => marker.requestId),
      },
      notes: [
        status === 'missing'
          ? 'No marker has been recorded yet.'
          : status === 'unreadable'
            ? 'Probe state is unreadable; marker writes are refused.'
            : 'Marker writes are atomic and idempotent by requestId.',
        'Facts come from the live DSH Host process, not from a developer shell.',
      ],
    }
  }

  /**
   * Record one idempotent marker. The durable state transition completes before
   * success is returned; replaying the same requestId returns the original result.
   * @param request - closed request with a restricted `requestId` and `label`.
   * @returns the recorded or replayed marker with its durable acceptance time.
   */
  @Remote
  marker(request: ProbeMarkerRequest): ProbeMarkerResult {
    const valid = validateMarkerRequest(request)
    const { status, state } = loadState()
    if (status === 'unreadable' || state === undefined) {
      throw new RemoteError(
        'runtime-probe/state-unavailable',
        'runtime probe: state file is unreadable',
        { reason: 'unreadable' }
      )
    }
    const existing = state.markers.find((marker) => marker.requestId === valid.requestId)
    if (existing !== undefined) {
      if (existing.label !== valid.label) {
        throw new RemoteError(
          'runtime-probe/id-conflict',
          `runtime probe: requestId "${valid.requestId}" was already recorded with another label`,
          { requestId: valid.requestId }
        )
      }
      return {
        requestId: existing.requestId,
        markerId: existing.markerId,
        status: 'replayed',
        acceptedAt: existing.acceptedAt,
        total: state.markers.length,
        stateFile: STATE_RELATIVE,
      }
    }
    const sequence = state.markers.length + 1
    const record: StoredMarker = {
      requestId: valid.requestId,
      label: valid.label,
      markerId: markerIdOf(valid.requestId),
      acceptedAt: new Date().toISOString(),
      sequence,
    }
    const next: PersistedState = {
      schemaVersion: 1,
      markers: [...state.markers, record].slice(-MAX_MARKERS),
    }
    try {
      writeStateAtomic(next)
    } catch (error) {
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/state-unavailable',
        'runtime probe: state file could not be written',
        { reason: 'write-failed' }
      )
    }
    return {
      requestId: record.requestId,
      markerId: record.markerId,
      status: 'recorded',
      acceptedAt: record.acceptedAt,
      total: next.markers.length,
      stateFile: STATE_RELATIVE,
    }
  }

  /**
   * Create the disposable P0 test Workspace fixture through the official
   * workspace registry. The directory is probe-owned and lives outside the
   * repository under `$DSH_HOME/probes/runtime-probe/lab/<runId>/workspace`.
   * @param request - closed request naming the fixture run.
   * @returns the host-issued workspace identity and a sanitized path label.
   */
  @Remote
  async prepareWorkspace(request: ProbeWorkspaceRequest): Promise<ProbeWorkspaceResult> {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      invalid('request', 'not-object')
    }
    const record = request as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (key !== 'runId') invalid('request', 'unknown-field')
    }
    const runId = record.runId
    if (typeof runId !== 'string' || runId.length === 0) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: runId is required',
        { reason: 'invalid-run-id' }
      )
    }
    if (!WORKSPACE_RUN_ID_PATTERN.test(runId)) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: runId must match the restricted pattern',
        { reason: 'invalid-run-id' }
      )
    }
    const registry = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workspaceRegistry'
    ) as
      | {
          create(path: string, title?: string): Promise<{ id: unknown; title: unknown }>
          list(): readonly unknown[]
        }
      | undefined
    if (registry === undefined) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspaceRegistry service is unavailable',
        { reason: 'service-missing' }
      )
    }
    const directory = join(stateDir(), 'lab', runId, 'workspace')
    mkdirSync(directory, { recursive: true })
    try {
      const workspace = await registry.create(directory, `Runtime probe workspace ${runId}`)
      return {
        workspaceId: String(workspace.id),
        title: String(workspace.title),
        pathLabel: `DSH_HOME/probes/runtime-probe/lab/${runId}/workspace`,
        totalWorkspaces: registry.list().length,
      }
    } catch (error) {
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspace creation failed',
        { reason: 'create-failed' }
      )
    }
  }

  /**
   * W2.1 experiment: create two independent native Sessions in the disposable
   * test Workspace through the official session controller, then report the
   * host-issued ids, canonical cwd, native list visibility and Workspace
   * attribution.
   * @param request - closed request; null runId selects the disposable fixture Workspace.
   * @returns the two Session records and attribution checks.
   */
  @Remote
  async createSessions(request: ProbeSessionsRequest): Promise<ProbeSessionsResult> {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      invalid('request', 'not-object')
    }
    const record = request as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (key !== 'runId') invalid('request', 'unknown-field')
    }
    const rawRunId = record.runId
    if (
      rawRunId !== null &&
      (typeof rawRunId !== 'string' || !WORKSPACE_RUN_ID_PATTERN.test(rawRunId))
    ) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: runId must be null or match the restricted pattern',
        { reason: 'invalid-run-id' }
      )
    }
    const registry = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workspaceRegistry'
    ) as
      | {
          create(
            path: string,
            title?: string
          ): Promise<{
            id: unknown
            path?: unknown
            title?: unknown
            defaultEnvironmentId?: unknown
          }>
          list(): readonly {
            id: unknown
            path?: unknown
            title?: unknown
            defaultEnvironmentId?: unknown
          }[]
          environments?: { mainDirectory(id: unknown): string }
        }
      | undefined
    const mainDirectory = (candidate: {
      path?: unknown
      defaultEnvironmentId?: unknown
    }): string | undefined => {
      try {
        if (registry?.environments !== undefined && candidate.defaultEnvironmentId !== undefined) {
          return registry.environments.mainDirectory(candidate.defaultEnvironmentId)
        }
      } catch {
        /* fall through */
      }
      return typeof candidate.path === 'string' ? candidate.path : undefined
    }
    const controller = (this.ctx as unknown as { get(name: string): unknown }).get(
      'sessionController'
    ) as
      | {
          create(request: { workspaceId?: string }): Promise<{ sessionId: string }>
          list(
            request: Record<string, never>,
            signal: AbortSignal
          ): Promise<{
            items: readonly { sessionId: string; cwd?: string; blank: boolean }[]
          }>
        }
      | undefined
    if (registry === undefined || controller === undefined) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspaceRegistry or sessionController is unavailable',
        { reason: 'service-missing' }
      )
    }
    try {
      let workspace: { id: unknown; path?: unknown; title?: unknown } | undefined
      let workspaceIdLabel: string
      if (rawRunId === null) {
        workspace = registry.list().find((candidate) => {
          const directory = mainDirectory(candidate)
          return (
            typeof candidate.title === 'string' &&
            candidate.title.startsWith('Runtime probe workspace ') &&
            typeof directory === 'string' &&
            directory.includes('probes') &&
            directory.includes('runtime-probe')
          )
        })
        if (workspace === undefined) {
          throw new RemoteError(
            'runtime-probe/workspace-unavailable',
            'runtime probe: no disposable test Workspace exists',
            { reason: 'missing-workspace' }
          )
        }
        workspaceIdLabel = `existing:${String(workspace.title)}`
      } else {
        const directory = join(stateDir(), 'lab', rawRunId, 'workspace')
        mkdirSync(directory, { recursive: true })
        workspace = await registry.create(directory, `Runtime probe workspace ${rawRunId}`)
        workspaceIdLabel = `DSH_HOME/probes/runtime-probe/lab/${rawRunId}/workspace`
      }
      const workspaceId = String(workspace.id)
      const first = await controller.create({ workspaceId })
      const second = await controller.create({ workspaceId })
      const signal = new AbortController().signal
      const listed = await controller.list({}, signal)
      const workspaceAfter = registry
        .list()
        .find((candidate) => String(candidate.id) === workspaceId)
      const workspaceIds: readonly string[] =
        (workspaceAfter as unknown as { sessionIds?: readonly string[] } | undefined)?.sessionIds ??
        []
      const headers: readonly { id?: unknown; cwd?: unknown; agentPreset?: unknown }[] =
        (
          workspaceAfter as unknown as
            | {
                getSessionHeaders?: () => readonly {
                  id?: unknown
                  cwd?: unknown
                  agentPreset?: unknown
                }[]
              }
            | undefined
        )?.getSessionHeaders?.() ?? []
      const recordOf = (sessionId: string): ProbeSessionRecord => {
        const summary = listed.items.find((item) => item.sessionId === sessionId)
        const header = headers.find((item) => String(item.id) === sessionId)
        return {
          sessionId,
          cwd:
            typeof header?.cwd === 'string'
              ? header.cwd
              : typeof summary?.cwd === 'string'
                ? summary.cwd
                : null,
          agentPreset: typeof header?.agentPreset === 'string' ? header.agentPreset : null,
          inNativeList: summary !== undefined,
          inWorkspace: workspaceIds.includes(sessionId),
          blank: summary?.blank ?? false,
        }
      }
      return {
        workspaceId: workspaceIdLabel,
        workspacePathLabel: `DSH_HOME/probes/runtime-probe/lab/.../workspace`,
        sessionIds: [first.sessionId, second.sessionId],
        distinct: first.sessionId !== second.sessionId,
        sessions: [recordOf(first.sessionId), recordOf(second.sessionId)],
        totalNativeListed: listed.items.length,
      }
    } catch (error) {
      if (error instanceof RemoteError) throw error
      const reason = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/session-lab-failed',
        `runtime probe: session lab failed: ${reason}`,
        { reason: reason.slice(0, 200) }
      )
    }
  }

  /**
   * W2.1/W2.2 experiment: for each fixture Session in the disposable test
   * Workspace, read passive state/projections, send one synthetic prompt
   * through the official session controller, wait for quiescence, and return
   * the bounded observation. Also persists the structured result under the
   * probe-owned lab directory.
   * @param request - closed request selecting the fixture Workspace.
   * @returns per-Session prompt/wait results and elapsed time.
   */
  @Remote
  async runPromptLab(request: ProbePromptLabRequest): Promise<ProbePromptLabResult> {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      invalid('request', 'not-object')
    }
    const record = request as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (key !== 'runId') invalid('request', 'unknown-field')
    }
    const rawRunId = record.runId
    if (
      rawRunId !== null &&
      (typeof rawRunId !== 'string' || !WORKSPACE_RUN_ID_PATTERN.test(rawRunId))
    ) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: runId must be null or match the restricted pattern',
        { reason: 'invalid-run-id' }
      )
    }
    const registry = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workspaceRegistry'
    ) as
      | {
          list(): readonly {
            id: unknown
            path?: unknown
            title?: unknown
            sessionIds?: readonly string[]
            defaultEnvironmentId?: unknown
          }[]
          environments?: { mainDirectory(id: unknown): string }
        }
      | undefined
    const mainDirectory = (candidate: {
      path?: unknown
      defaultEnvironmentId?: unknown
    }): string | undefined => {
      try {
        if (registry?.environments !== undefined && candidate.defaultEnvironmentId !== undefined) {
          return registry.environments.mainDirectory(candidate.defaultEnvironmentId)
        }
      } catch {
        /* fall through */
      }
      return typeof candidate.path === 'string' ? candidate.path : undefined
    }
    const controller = (this.ctx as unknown as { get(name: string): unknown }).get(
      'sessionController'
    ) as
      | {
          projections(request: { sessionId: string }, signal: AbortSignal): Promise<unknown>
          state(request: { sessionId: string }, signal: AbortSignal): Promise<unknown>
          prompt(
            request: {
              requestId: string
              sessionId: string
              mode: 'queue' | 'steer'
              content: readonly { type: 'text'; text: string }[]
            },
            signal: AbortSignal
          ): Promise<{ accepted: true }>
          wait(
            request: { sessionId: string; timeoutMs?: number; maxMessages?: number },
            signal: AbortSignal
          ): Promise<{
            reason: string
            state: { running: boolean }
            output: { records: readonly unknown[] }
          }>
        }
      | undefined
    if (registry === undefined || controller === undefined) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspaceRegistry or sessionController is unavailable',
        { reason: 'service-missing' }
      )
    }
    const started = Date.now()
    try {
      let workspace:
        { id: unknown; sessionIds?: readonly string[]; title?: unknown; path?: unknown } | undefined
      if (rawRunId !== null) {
        const directory = join(stateDir(), 'lab', rawRunId, 'workspace')
        workspace = registry.list().find((candidate) => {
          const main = mainDirectory(candidate)
          return typeof main === 'string' && main.toLowerCase() === directory.toLowerCase()
        })
      } else {
        workspace = registry.list().find((candidate) => {
          const main = mainDirectory(candidate)
          return (
            typeof candidate.title === 'string' &&
            candidate.title.startsWith('Runtime probe workspace ') &&
            typeof main === 'string' &&
            main.includes('runtime-probe')
          )
        })
      }
      if (workspace === undefined) {
        throw new RemoteError(
          'runtime-probe/workspace-unavailable',
          'runtime probe: no disposable test Workspace exists',
          { reason: 'missing-workspace' }
        )
      }
      const sessionIds = (workspace.sessionIds ?? []).slice(0, 2)
      if (sessionIds.length !== 2) {
        throw new RemoteError(
          'runtime-probe/session-lab-failed',
          `runtime probe: expected two fixture Sessions, found ${sessionIds.length}`,
          { reason: 'expected-two-sessions' }
        )
      }
      const sessions: ProbePromptLabSession[] = []
      for (const sessionId of sessionIds) {
        const outcome: ProbePromptLabSession = {
          sessionId,
          projectionSummary: '',
          stateSummaryBefore: '',
          promptAccepted: false,
          waitReason: 'not-run',
          runningAfter: false,
          recordCount: 0,
          recordTypes: [],
          assistantText: '',
          error: null,
        }
        try {
          const projection = await controller.projections(
            { sessionId },
            new AbortController().signal
          )
          outcome.projectionSummary = JSON.stringify(projection).slice(0, 1200)
          const before = await controller.state({ sessionId }, new AbortController().signal)
          outcome.stateSummaryBefore = JSON.stringify(before).slice(0, 400)
          const promptRequestId = `w2-${sessionId.slice(-8)}-${Date.now()}`
          const accepted = await controller.prompt(
            {
              requestId: promptRequestId,
              sessionId,
              mode: 'queue',
              content: [
                {
                  type: 'text',
                  text: 'Synthetic P0 runtime probe check. Reply with exactly PROBE_OK and do not call any tools.',
                },
              ],
            },
            new AbortController().signal
          )
          outcome.promptAccepted = accepted.accepted === true
          const waited = await controller.wait(
            { sessionId, timeoutMs: 90000, maxMessages: 40 },
            AbortSignal.timeout(120000)
          )
          outcome.waitReason = String(waited.reason)
          outcome.runningAfter = waited.state.running === true
          const records = waited.output.records as readonly {
            type?: string
            event?: {
              type?: string
              data?: { message?: { content?: { type?: string; text?: string }[] } }
            }
          }[]
          outcome.recordCount = records.length
          outcome.recordTypes = records.map((item) =>
            String(item.event?.type ?? item.type ?? 'unknown')
          )
          const texts: string[] = []
          for (const item of records) {
            if (item.event?.type !== 'assistant/message') continue
            const content = item.event.data?.message?.content
            if (!Array.isArray(content)) continue
            for (const block of content) {
              if (block && block.type === 'text' && typeof block.text === 'string')
                texts.push(block.text)
            }
          }
          outcome.assistantText = texts.join(' ').slice(0, 500)
        } catch (error) {
          outcome.error = (error instanceof Error ? error.message : String(error)).slice(0, 300)
        }
        sessions.push(outcome)
      }
      const result: ProbePromptLabResult = { sessions, totalDurationMs: Date.now() - started }
      const labDir = join(stateDir(), 'lab')
      mkdirSync(labDir, { recursive: true })
      writeFileSync(
        join(labDir, 'w2-prompt-lab.json'),
        `${JSON.stringify(result, null, 2)}\n`,
        'utf8'
      )
      return result
    } catch (error) {
      if (error instanceof RemoteError) throw error
      const reason = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/session-lab-failed',
        `runtime probe: prompt lab failed: ${reason}`,
        { reason: reason.slice(0, 200) }
      )
    }
  }

  /**
   * W2.3 H1 preparation: create a new Session in the disposable test
   * Workspace, create node/agent enclosure directories, and move the live
   * Session working directory into `nodes/node-h1/agent` through the official
   * workingDirectory service before its first prompt. Restart verification is
   * intentionally deferred to `lab/h1-state.json`.
   * @param request - closed request selecting the fixture Workspace.
   * @returns the H1 Session, enclosure and post-move projection facts.
   */
  @Remote
  async prepareH1(request: ProbeH1Request): Promise<ProbeH1Result> {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      invalid('request', 'not-object')
    }
    const record = request as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (key !== 'runId') invalid('request', 'unknown-field')
    }
    const rawRunId = record.runId
    if (
      rawRunId !== null &&
      (typeof rawRunId !== 'string' || !WORKSPACE_RUN_ID_PATTERN.test(rawRunId))
    ) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: runId must be null or match the restricted pattern',
        { reason: 'invalid-run-id' }
      )
    }
    const registry = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workspaceRegistry'
    ) as
      | {
          list(): readonly {
            id: unknown
            path?: unknown
            title?: unknown
            sessionIds?: readonly string[]
            defaultEnvironmentId?: unknown
          }[]
          environments?: { mainDirectory(id: unknown): string }
        }
      | undefined
    const mainDirectory = (candidate: {
      path?: unknown
      defaultEnvironmentId?: unknown
    }): string | undefined => {
      try {
        if (registry?.environments !== undefined && candidate.defaultEnvironmentId !== undefined) {
          return registry.environments.mainDirectory(candidate.defaultEnvironmentId)
        }
      } catch {
        /* fall through */
      }
      return typeof candidate.path === 'string' ? candidate.path : undefined
    }
    const controller = (this.ctx as unknown as { get(name: string): unknown }).get(
      'sessionController'
    ) as
      | {
          create(request: { workspaceId?: string }): Promise<{ sessionId: string }>
          resolveAgent(sessionId: string): Promise<{ agent?: unknown; error?: unknown }>
          projections(request: { sessionId: string }, signal: AbortSignal): Promise<unknown>
        }
      | undefined
    const directories = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workingDirectory'
    ) as
      | {
          set(agent: unknown, path: string): Promise<string>
        }
      | undefined
    if (registry === undefined || controller === undefined || directories === undefined) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspaceRegistry, sessionController or workingDirectory is unavailable',
        { reason: 'service-missing' }
      )
    }
    try {
      const workspace = registry.list().find((candidate) => {
        const main = mainDirectory(candidate)
        return (
          typeof candidate.title === 'string' &&
          candidate.title.startsWith('Runtime probe workspace ') &&
          typeof main === 'string' &&
          main.includes('runtime-probe')
        )
      })
      const workspacePath = workspace === undefined ? undefined : mainDirectory(workspace)
      if (workspace === undefined || workspacePath === undefined) {
        throw new RemoteError(
          'runtime-probe/workspace-unavailable',
          'runtime probe: no disposable test Workspace exists',
          { reason: 'missing-workspace' }
        )
      }
      const workspaceId = String(workspace.id)
      const nodeRoot = join(workspacePath, 'nodes', 'node-h1')
      const enclosure = join(nodeRoot, 'agent')
      for (const relative of ['artifacts', 'work'])
        mkdirSync(join(enclosure, relative), { recursive: true })
      for (const relative of ['inputs', 'handoff', '.staging', 'snapshots'])
        mkdirSync(join(nodeRoot, relative), { recursive: true })
      const created = await controller.create({ workspaceId })
      const resolved = await controller.resolveAgent(created.sessionId)
      if (resolved.agent === undefined) {
        throw new Error(`resolveAgent failed: ${JSON.stringify(resolved.error)}`)
      }
      const moved = await directories.set(resolved.agent, enclosure)
      const projection = (await controller.projections(
        { sessionId: created.sessionId },
        new AbortController().signal
      )) as {
        values?: { workingDirectory?: unknown; agentPreset?: unknown }
      }
      const workspaceAfter = registry
        .list()
        .find((candidate) => String(candidate.id) === workspaceId)
      const result: ProbeH1Result = {
        sessionId: created.sessionId,
        workspaceId,
        enclosureLabel: 'nodes/node-h1/agent',
        workingDirectoryAfter: moved.startsWith(workspacePath)
          ? `<workspace>${moved.slice(workspacePath.length)}`
          : moved,
        inWorkspace: workspaceAfter?.sessionIds?.includes(created.sessionId) ?? false,
        agentPreset:
          typeof projection.values?.agentPreset === 'string' ? projection.values.agentPreset : null,
        nodeDirectories: [
          'agent/artifacts',
          'agent/work',
          'inputs',
          'handoff',
          '.staging',
          'snapshots',
        ],
        restartRequired: true,
      }
      const labDir = join(stateDir(), 'lab')
      mkdirSync(labDir, { recursive: true })
      writeFileSync(
        join(labDir, 'h1-state.json'),
        `${JSON.stringify(
          {
            savedAt: new Date().toISOString(),
            workspaceId,
            workspacePath,
            sessionId: created.sessionId,
            enclosurePath: moved,
            w2SessionIds: workspaceAfter?.sessionIds ?? [],
            result,
          },
          null,
          2
        )}\n`,
        'utf8'
      )
      return result
    } catch (error) {
      if (error instanceof RemoteError) throw error
      const reason = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/session-lab-failed',
        `runtime probe: H1 preparation failed: ${reason}`,
        { reason: reason.slice(0, 200) }
      )
    }
  }

  /**
   * W2.3 post-restart verification: confirm the H1 Session persisted its
   * enclosure cwd and Workspace membership through a real resume, and confirm
   * the two W2.2 Sessions can cold-resume after the Desktop restart.
   * @param request - closed request; kept for symmetry with other lab methods.
   * @returns persisted directory facts and resume evidence.
   */
  @Remote
  async verifyH1(request: ProbeH1VerifyRequest): Promise<ProbeH1VerifyResult> {
    if (typeof request !== 'object' || request === null || Array.isArray(request))
      invalid('request', 'not-object')
    const statePath = join(stateDir(), 'lab', 'h1-state.json')
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
      workspaceId: string
      sessionId: string
      enclosurePath: string
      workspacePath: string
      w2SessionIds: string[]
    }
    const registry = (this.ctx as unknown as { get(name: string): unknown }).get(
      'workspaceRegistry'
    ) as
      | {
          list(): readonly { id: unknown; sessionIds?: readonly string[] }[]
        }
      | undefined
    const controller = (this.ctx as unknown as { get(name: string): unknown }).get(
      'sessionController'
    ) as
      | {
          resolveAgent(sessionId: string): Promise<{ agent?: unknown; error?: unknown }>
          projections(
            request: { sessionId: string },
            signal: AbortSignal
          ): Promise<{ values?: { workingDirectory?: unknown } }>
        }
      | undefined
    if (registry === undefined || controller === undefined) {
      throw new RemoteError(
        'runtime-probe/workspace-unavailable',
        'runtime probe: workspaceRegistry or sessionController is unavailable',
        { reason: 'service-missing' }
      )
    }
    try {
      const workspace = registry
        .list()
        .find((candidate) => String(candidate.id) === state.workspaceId)
      const enclosure = state.enclosurePath
      const exists = existsSync(enclosure)
      const stat = exists ? lstatSync(enclosure) : undefined
      const expectedReal = join(realpathSync(state.workspacePath), 'nodes', 'node-h1', 'agent')
      const realPathMatches =
        exists && realpathSync(enclosure).toLowerCase() === expectedReal.toLowerCase()
      const projBefore = await controller.projections(
        { sessionId: state.sessionId },
        new AbortController().signal
      )
      const resumed = await controller.resolveAgent(state.sessionId)
      const projAfter = await controller.projections(
        { sessionId: state.sessionId },
        new AbortController().signal
      )
      const clean = (value: unknown): string =>
        typeof value === 'string'
          ? value.startsWith(state.workspacePath)
            ? `<workspace>${value.slice(state.workspacePath.length)}`
            : value
          : '<missing>'
      const resumedAgent = (resumed as any).agent
      const resumedSession = resumedAgent?.session
      let permissionAfterResume: string | null = null
      let rawPolicy: { mode?: unknown; workspaceRoot?: unknown } | undefined
      try {
        const presets = (this.ctx as any).get?.('permissionPresets')
        if (resumedSession !== undefined && typeof presets?.current === 'function')
          permissionAfterResume = String(presets.current(resumedSession))
      } catch {
        /* record null when service unavailable */
      }
      try {
        const policyService = (this.ctx as any).get?.('sandboxPolicy')
        if (resumedSession !== undefined && typeof policyService?.resolve === 'function')
          rawPolicy = policyService.resolve({ session: resumedSession })
      } catch {
        /* record null when service unavailable */
      }
      const rawPolicyRoot =
        typeof rawPolicy?.workspaceRoot === 'string' ? rawPolicy.workspaceRoot : null
      const policyRootMatchesEnclosure =
        rawPolicyRoot !== null &&
        exists &&
        realpathSync(rawPolicyRoot).toLowerCase() === realpathSync(enclosure).toLowerCase()
      const w2Ids = (state.w2SessionIds ?? []).filter((id) => id !== state.sessionId)
      const w2ResumedIds: string[] = []
      for (const id of w2Ids) {
        const result = await controller.resolveAgent(id)
        if (result.agent !== undefined) w2ResumedIds.push(id)
      }
      const result: ProbeH1VerifyResult = {
        h1SessionId: state.sessionId,
        expectedEnclosureLabel: 'nodes/node-h1/agent',
        projectionWorkingDirectory: clean(projBefore.values?.workingDirectory),
        workingDirectoryAfterResume: clean(projAfter.values?.workingDirectory),
        workspaceMember: workspace?.sessionIds?.includes(state.sessionId) ?? false,
        enclosureExists: exists,
        enclosureIsDirectory: stat?.isDirectory() ?? false,
        enclosureIsLink: stat?.isSymbolicLink() ?? false,
        realPathMatches,
        h1Resumed: resumed.agent !== undefined,
        permissionAfterResume,
        policyModeAfterResume: typeof rawPolicy?.mode === 'string' ? rawPolicy.mode : null,
        policyRootAfterResume: rawPolicyRoot === null ? null : clean(rawPolicyRoot),
        policyRootMatchesEnclosure,
        w2ResumedIds,
      }
      writeFileSync(
        join(stateDir(), 'lab', 'h1-verify.json'),
        `${JSON.stringify(result, null, 2)}\n`,
        'utf8'
      )
      return result
    } catch (error) {
      if (error instanceof RemoteError) throw error
      const reason = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(error)
      throw new RemoteError(
        'runtime-probe/session-lab-failed',
        `runtime probe: H1 verification failed: ${reason}`,
        { reason: reason.slice(0, 200) }
      )
    }
  }

  /**
   * Run one closed probe lab step over probe-owned fixtures. The input names
   * only a step literal from the closed set; every Session, path, and command
   * is resolved by the Host from its own fixture state. Detailed evidence is
   * persisted under the probe-owned lab directory and returned as JSON.
   * @param request - closed request naming one lab step.
   * @returns the step outcome envelope and sanitized JSON facts.
   */
  @Remote
  async runLab(request: ProbeLabRequest): Promise<ProbeLabResult> {
    if (typeof request !== 'object' || request === null || Array.isArray(request))
      invalid('request', 'not-object')
    const record = request as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (key !== 'step') invalid('request', 'unknown-field')
    }
    const step = record.step
    const steps: readonly string[] = [
      'w2-session-controls',
      'w2-h1-boundary',
      'w2-session-inspect',
      'w2-scope-tools',
      'w2-scope-inspect',
      'w2-scope-fresh',
      'w3-arm-policy',
      'w3-write-matrix',
      'w3-alias-links',
      'w3-process-sandbox',
      'w3-complete-verify',
      'w3-verify-completed',
      'w5-sqlite',
    ]
    if (typeof step !== 'string' || !steps.includes(step)) {
      throw new RemoteError('runtime-probe/lab-failed', 'runtime probe: unknown lab step', {
        reason: 'unknown-step',
      })
    }
    const started = Date.now()
    const outcome = await runLabStep(this.ctx, step as ProbeLabStep)
    return {
      step: step as ProbeLabStep,
      status: outcome.status,
      summary: outcome.summary,
      resultFile: outcome.resultFile,
      resultJson: outcome.resultJson,
      durationMs: Date.now() - started,
    }
  }
}
