/**
 * Real DSH Desktop 0.4.0-rc.2 foundation Host adapter.
 *
 * Implements the project-owned `FoundationHostPort` using only public Cordis
 * services resolved structurally from the plugin context. Every operation is
 * capability-gated against the evidence-driven report and the running host
 * version, maps raw host failures to stable error codes (raw values stay as
 * private causes only) and never falls back to private host files, databases
 * or internal imports. The Session create and prepare steps are separate
 * so a caller can persist the actual host-issued ID before hardening.
 */
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { requireHostCapability } from '../../application/capability-gate.js'
import type {
  FoundationCreateSessionRequest,
  FoundationCreateSessionResult,
  FoundationHostPort,
  FoundationPreparationFailureReason,
  FoundationPreparationNotReady,
  FoundationPreparationRequest,
  FoundationPreparationResult,
  FoundationRegisteredWorkspace,
  FoundationSessionStateView,
  FoundationSessionSummary,
  FoundationWorkspaceSummary,
} from '../../application/ports/foundation-host.js'
import type { CapabilityKey, CapabilityReport } from '../../shared/capability.js'
import { appError, type AppError, type AppResult } from '../../shared/errors/error.js'
import { err, ok } from '../../shared/result.js'
import type { HostOperation, ReadOnlyPosture } from '../../shared/vocabulary.js'
import { verifyEnclosure } from './enclosure.js'
import type {
  FoundationHostServices,
  HostPermissionPresets,
  HostSandboxPolicy,
  HostSessionAgentLike,
  HostSessionController,
  HostSessionLike,
  HostWorkingDirectory,
  HostWorkspaceLike,
  HostWorkspaceRegistry,
} from './host-runtime.js'

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const PERMISSION_PATTERN = /permission|denied|forbidden|eacces|eperm|unauthori[sz]ed/i
const READ_ONLY_PRESET = 'read-only'

type GateServiceName =
  | 'workspaceRegistry'
  | 'sessionController'
  | 'workingDirectory'
  | 'permissionPresets'
  | 'sandboxPolicy'

function gateError(
  report: CapabilityReport,
  services: FoundationHostServices,
  capability: CapabilityKey,
  operation: HostOperation,
  required: readonly GateServiceName[]
): AppError | null {
  const capabilityResult = requireHostCapability(report, capability, operation)
  if (!capabilityResult.ok) return capabilityResult.error
  if (services.facts.dshVersion === null || services.facts.dshVersion !== report.hostVersion) {
    return appError('CAPABILITY_UNAVAILABLE', {
      capability,
      operation,
      reason: 'host_version_unverified',
    })
  }
  for (const name of required) {
    if (services[name] === undefined) {
      return appError('CAPABILITY_UNAVAILABLE', {
        capability,
        operation,
        reason: 'service_unavailable',
      })
    }
  }
  return null
}

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const record = error as { code?: unknown; name?: unknown }
  if (typeof record.code === 'string' && record.code.length > 0) return record.code
  if (typeof record.name === 'string' && record.name.length > 0) return record.name
  return null
}

function isPermissionError(error: unknown): boolean {
  const code = errorCodeOf(error)
  if (code !== null && PERMISSION_PATTERN.test(code)) return true
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && PERMISSION_PATTERN.test(message)) return true
  }
  if (typeof error === 'string' && PERMISSION_PATTERN.test(error)) return true
  return false
}

/**
 * Maps a raw host failure to the stable P1 error catalogue. Host messages are
 * never copied into parameters; the raw value is retained only as the private
 * internal cause for diagnostics.
 */
export function mapRawHostFailure(
  operation: HostOperation,
  error: unknown,
  sessionRef: string | null = null
): AppError {
  if (error instanceof Error && error.name === 'AppError') return error as AppError
  if (isPermissionError(error)) return appError('PERMISSION_DENIED', { operation }, error)
  return appError('NATIVE_OUTCOME_UNKNOWN', { operation, sessionRef }, error)
}

function recoverSessionId(error: unknown): string | null {
  const candidates: unknown[] = []
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>
    candidates.push(record['sessionId'])
    for (const nested of ['details', 'data', 'params', 'cause']) {
      const value = record[nested]
      if (typeof value === 'object' && value !== null) {
        candidates.push((value as Record<string, unknown>)['sessionId'])
      }
    }
    const message = record['message']
    if (typeof message === 'string') {
      const match = /session[_-]?id["'=:\s]+([A-Za-z0-9][A-Za-z0-9._:-]{5,127})/i.exec(message)
      if (match?.[1] !== undefined) candidates.push(match[1])
    }
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && SAFE_ID.test(candidate)) return candidate
  }
  return null
}

function isAttachFailure(error: unknown): boolean {
  const code = errorCodeOf(error)
  if (code !== null && /workspace-attach-failed|attach-failed|attach_failed/i.test(code))
    return true
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && /attach/i.test(message) && /fail|workspace/i.test(message)) {
      return true
    }
  }
  return false
}

function normalizeForCompare(value: string): string {
  const stripped = value.replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? stripped.toLowerCase() : stripped
}

function workspaceMainDirectoryOf(
  registry: HostWorkspaceRegistry,
  workspace: HostWorkspaceLike
): string | undefined {
  try {
    if (
      registry.environments !== undefined &&
      typeof registry.environments.mainDirectory === 'function' &&
      workspace.defaultEnvironmentId !== undefined
    ) {
      const main = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
      if (typeof main === 'string' && main.length > 0) return main
    }
  } catch {
    // Fall through to the workspace path field when the environment store cannot resolve it.
  }
  return typeof workspace.path === 'string' && workspace.path.length > 0
    ? workspace.path
    : undefined
}

function summarizeWorkspace(workspace: HostWorkspaceLike): FoundationWorkspaceSummary {
  return {
    workspaceId: String(workspace.id),
    title: typeof workspace.title === 'string' ? workspace.title : null,
    sessionCount: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.length : 0,
  }
}

type ReadOnlyAttempt =
  | { readonly status: 'applied' }
  | {
      readonly status: 'not-ready'
      readonly reason: 'read-only-unavailable' | 'read-only-not-applied'
    }
  | { readonly status: 'error'; readonly error: AppError }

function applyReadOnlyToSession(
  presets: HostPermissionPresets,
  policy: HostSandboxPolicy,
  session: HostSessionLike
): ReadOnlyAttempt {
  try {
    const catalog = presets.catalog()
    const options = Array.isArray(catalog.options) ? catalog.options : []
    const available = options.some((option) => option?.value === READ_ONLY_PRESET)
    if (!available) return { status: 'not-ready', reason: 'read-only-unavailable' }
    presets.set(session, READ_ONLY_PRESET)
    const current = presets.current(session)
    if (current !== READ_ONLY_PRESET)
      return { status: 'not-ready', reason: 'read-only-not-applied' }
    const resolved = policy.resolve({ session })
    if (resolved?.mode !== READ_ONLY_PRESET)
      return { status: 'not-ready', reason: 'read-only-not-applied' }
    return { status: 'applied' }
  } catch (error) {
    if (isPermissionError(error)) {
      return {
        status: 'error',
        error: appError('PERMISSION_DENIED', { operation: 'applyReadOnly' }, error),
      }
    }
    return { status: 'not-ready', reason: 'read-only-not-applied' }
  }
}

function notReady(
  sessionId: string,
  reason: FoundationPreparationFailureReason,
  readOnlyApplied: boolean,
  enclosureLabel: string | null
): FoundationPreparationNotReady {
  return { ready: false, sessionId, enclosureLabel, readOnlyApplied, reason }
}

/**
 * Creates the rc.2 foundation adapter. The report is captured at creation so
 * every call gates on the same evidence-bounded capability snapshot.
 * @param services - resolved public Host services and runtime facts.
 * @param report - evidence-driven capability report used for gating.
 * @returns the project-owned foundation Host port.
 */
export function createFoundationHostAdapter(
  services: FoundationHostServices,
  report: CapabilityReport
): FoundationHostPort {
  const adapter: FoundationHostPort = {
    capabilities(): CapabilityReport {
      return report
    },

    async listWorkspaces(): Promise<AppResult<readonly FoundationWorkspaceSummary[]>> {
      const gate = gateError(report, services, 'host.environment', 'listWorkspaces', [
        'workspaceRegistry',
      ])
      if (gate !== null) return err(gate)
      const registry = services.workspaceRegistry as HostWorkspaceRegistry
      try {
        return ok(registry.list().map(summarizeWorkspace))
      } catch (error) {
        return err(mapRawHostFailure('listWorkspaces', error))
      }
    },

    workspaceMainDirectory(workspaceId: string): AppResult<string> {
      const gate = gateError(report, services, 'host.environment', 'workspaceMainDirectory', [
        'workspaceRegistry',
      ])
      if (gate !== null) return err(gate)
      if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 128) {
        return err(appError('INVALID_REQUEST', { field: 'workspaceId', reason: 'schema_invalid' }))
      }
      const registry = services.workspaceRegistry as HostWorkspaceRegistry
      try {
        const listed = registry.list()
        const workspace =
          listed.find((candidate) => String(candidate.id) === workspaceId) ??
          (typeof registry.get === 'function' ? registry.get(workspaceId) : undefined)
        if (workspace === undefined) {
          return err(
            appError('INVALID_REQUEST', { field: 'workspaceId', reason: 'schema_invalid' })
          )
        }
        const directory = workspaceMainDirectoryOf(registry, workspace)
        if (directory === undefined) {
          return err(
            appError('NATIVE_OUTCOME_UNKNOWN', {
              operation: 'workspaceMainDirectory',
              sessionRef: null,
            })
          )
        }
        return ok(directory)
      } catch (error) {
        return err(mapRawHostFailure('workspaceMainDirectory', error))
      }
    },

    async registerWorkspace(
      directory: string,
      title: string | null
    ): Promise<AppResult<FoundationRegisteredWorkspace>> {
      const gate = gateError(report, services, 'host.environment', 'registerWorkspace', [
        'workspaceRegistry',
      ])
      if (gate !== null) return err(gate)
      if (typeof directory !== 'string' || directory.length === 0 || !isAbsolute(directory)) {
        return err(appError('INVALID_REQUEST', { field: 'directory', reason: 'schema_invalid' }))
      }
      if (title !== null && (typeof title !== 'string' || title.length > 120)) {
        return err(appError('INVALID_REQUEST', { field: 'title', reason: 'schema_invalid' }))
      }
      try {
        const stat = statSync(directory)
        if (!stat.isDirectory()) {
          return err(appError('INVALID_REQUEST', { field: 'directory', reason: 'schema_invalid' }))
        }
      } catch {
        return err(appError('INVALID_REQUEST', { field: 'directory', reason: 'schema_invalid' }))
      }
      const registry = services.workspaceRegistry as HostWorkspaceRegistry
      try {
        const existing = await registry.resolveByPath(directory)
        if (existing !== undefined && existing !== null) {
          const main = workspaceMainDirectoryOf(registry, existing)
          return ok({
            ...summarizeWorkspace(existing),
            created: false,
            hasMainDirectory: main !== undefined,
          })
        }
        const created = await registry.create(directory, title ?? undefined)
        const main = workspaceMainDirectoryOf(registry, created)
        return ok({
          ...summarizeWorkspace(created),
          created: true,
          hasMainDirectory: main !== undefined,
        })
      } catch (error) {
        return err(mapRawHostFailure('registerWorkspace', error))
      }
    },

    async createSession(
      request: FoundationCreateSessionRequest
    ): Promise<AppResult<FoundationCreateSessionResult>> {
      const gate = gateError(report, services, 'host.sessions', 'createSession', [
        'sessionController',
      ])
      if (gate !== null) return err(gate)
      if (typeof request.workspaceId !== 'string' || request.workspaceId.length === 0) {
        return err(appError('INVALID_REQUEST', { field: 'workspaceId', reason: 'schema_invalid' }))
      }
      if (
        request.suggestedSessionId !== null &&
        (typeof request.suggestedSessionId !== 'string' ||
          !SAFE_ID.test(request.suggestedSessionId))
      ) {
        return err(
          appError('INVALID_REQUEST', { field: 'suggestedSessionId', reason: 'schema_invalid' })
        )
      }
      if (
        request.agentPreset !== null &&
        (typeof request.agentPreset !== 'string' || !SAFE_ID.test(request.agentPreset))
      ) {
        return err(appError('INVALID_REQUEST', { field: 'agentPreset', reason: 'schema_invalid' }))
      }
      const controller = services.sessionController as HostSessionController
      const hostRequest: { workspaceId: string; sessionId?: string; agentPreset?: string } = {
        workspaceId: request.workspaceId,
      }
      if (request.suggestedSessionId !== null) hostRequest.sessionId = request.suggestedSessionId
      if (request.agentPreset !== null) hostRequest.agentPreset = request.agentPreset
      try {
        const created = await controller.create(hostRequest)
        const sessionId = created?.sessionId
        if (typeof sessionId === 'string' && sessionId.length > 0) {
          return ok({
            status: 'created',
            sessionId,
            agentPreset:
              typeof created.agentPreset === 'string' ? created.agentPreset : request.agentPreset,
            usedSuggestedId:
              request.suggestedSessionId !== null && sessionId === request.suggestedSessionId,
          })
        }
        return ok({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
      } catch (error) {
        const recovered = recoverSessionId(error)
        if (recovered !== null) {
          return ok({
            status: 'created-with-error',
            sessionId: recovered,
            reason: isAttachFailure(error) ? 'workspace-attach-failed' : 'host-error',
          })
        }
        if (isPermissionError(error)) {
          return ok({ status: 'failed', sessionId: null, reason: 'permission-denied' })
        }
        return ok({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' })
      }
    },

    async listSessions(): Promise<AppResult<readonly FoundationSessionSummary[]>> {
      const gate = gateError(report, services, 'host.sessions', 'listSessions', [
        'sessionController',
      ])
      if (gate !== null) return err(gate)
      const controller = services.sessionController as HostSessionController
      try {
        const listed = await controller.list({}, new AbortController().signal)
        const items = Array.isArray(listed?.items) ? listed.items : []
        const summaries: FoundationSessionSummary[] = []
        for (const item of items) {
          if (typeof item?.sessionId !== 'string' || item.sessionId.length === 0) continue
          summaries.push({
            sessionId: item.sessionId,
            running: item.running === true,
            blank: item.blank === true,
            agentAvailable: item.agentAvailable === true,
            updatedAt:
              typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
                ? item.updatedAt
                : 0,
            cwd: typeof item.cwd === 'string' && item.cwd.length > 0 ? item.cwd : null,
          })
        }
        return ok(summaries)
      } catch (error) {
        return err(mapRawHostFailure('listSessions', error))
      }
    },

    async readSessionState(sessionId: string): Promise<AppResult<FoundationSessionStateView>> {
      const gate = gateError(report, services, 'host.sessions', 'readSessionState', [
        'sessionController',
      ])
      if (gate !== null) return err(gate)
      if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 128) {
        return err(appError('INVALID_REQUEST', { field: 'sessionId', reason: 'schema_invalid' }))
      }
      const controller = services.sessionController as HostSessionController
      try {
        const state = await controller.state({ sessionId }, new AbortController().signal)
        const pendingInput = Array.isArray(state?.pendingInput)
          ? state.pendingInput.filter((item): item is string => typeof item === 'string')
          : []
        return ok({
          active: state?.active === true,
          running: state?.running === true,
          pendingInput,
          queueSize: Array.isArray(state?.queue) ? state.queue.length : null,
        })
      } catch (error) {
        return err(mapRawHostFailure('readSessionState', error, sessionId))
      }
    },

    async readSessionPosture(sessionId: string): Promise<AppResult<ReadOnlyPosture>> {
      const gate = gateError(report, services, 'host.sessions', 'readSessionState', [
        'sessionController',
        'permissionPresets',
        'sandboxPolicy',
      ])
      if (gate !== null) return err(gate)
      if (typeof sessionId !== 'string' || !SAFE_ID.test(sessionId)) {
        return err(appError('INVALID_REQUEST', { field: 'sessionId', reason: 'schema_invalid' }))
      }
      const controller = services.sessionController as HostSessionController
      try {
        const resolved = await controller.resolveAgent(sessionId)
        const session = resolved?.agent?.session
        if (session === undefined || session === null) return ok('unverified')
        const presets = services.permissionPresets as HostPermissionPresets
        const policy = services.sandboxPolicy as HostSandboxPolicy
        const current = presets.current(session)
        const resolvedPolicy = policy.resolve({ session })
        if (current === READ_ONLY_PRESET && resolvedPolicy?.mode === READ_ONLY_PRESET) {
          return ok('read_only')
        }
        return ok('not_read_only')
      } catch {
        return ok('unverified')
      }
    },

    async applyReadOnly(
      sessionId: string
    ): Promise<AppResult<FoundationPreparationNotReady | null>> {
      const gate = gateError(report, services, 'host.sessions', 'applyReadOnly', [
        'sessionController',
        'permissionPresets',
        'sandboxPolicy',
      ])
      if (gate !== null) return err(gate)
      if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 128) {
        return err(appError('INVALID_REQUEST', { field: 'sessionId', reason: 'schema_invalid' }))
      }
      const controller = services.sessionController as HostSessionController
      try {
        const resolved = await controller.resolveAgent(sessionId)
        const session = resolved?.agent?.session
        if (session === undefined || session === null) {
          return ok(notReady(sessionId, 'session-not-found', false, null))
        }
        const attempt = applyReadOnlyToSession(
          services.permissionPresets as HostPermissionPresets,
          services.sandboxPolicy as HostSandboxPolicy,
          session
        )
        if (attempt.status === 'applied') return ok(null)
        if (attempt.status === 'error') return err(attempt.error)
        return ok(notReady(sessionId, attempt.reason, false, null))
      } catch (error) {
        return err(mapRawHostFailure('applyReadOnly', error, sessionId))
      }
    },

    async prepareExistingSession(
      request: FoundationPreparationRequest
    ): Promise<AppResult<FoundationPreparationResult>> {
      const gate = gateError(report, services, 'host.sessions', 'setWorkingDirectory', [
        'sessionController',
        'workingDirectory',
        'permissionPresets',
        'sandboxPolicy',
      ])
      if (gate !== null) return err(gate)
      if (
        typeof request.sessionId !== 'string' ||
        request.sessionId.length === 0 ||
        request.sessionId.length > 128
      ) {
        return err(appError('INVALID_REQUEST', { field: 'sessionId', reason: 'schema_invalid' }))
      }
      const controller = services.sessionController as HostSessionController
      const directories = services.workingDirectory as HostWorkingDirectory
      const presets = services.permissionPresets as HostPermissionPresets
      const policy = services.sandboxPolicy as HostSandboxPolicy
      const sessionId = request.sessionId
      let readOnlyApplied: boolean
      try {
        // Step 1: resolve the live Session and make it read-only immediately.
        const resolved = await controller.resolveAgent(sessionId)
        const agent: HostSessionAgentLike | undefined = resolved?.agent
        const session: HostSessionLike | undefined = agent?.session
        if (agent === undefined || session === undefined) {
          return ok(notReady(sessionId, 'session-not-found', false, null))
        }
        const attempt = applyReadOnlyToSession(presets, policy, session)
        if (attempt.status === 'error') return err(attempt.error)
        if (attempt.status === 'not-ready') {
          return ok(notReady(sessionId, attempt.reason, false, null))
        }
        readOnlyApplied = true

        // Step 2: verify the closed enclosure below the authorized root.
        const enclosure = verifyEnclosure(request.authorizedRoot, request.enclosureSegments)
        if (!enclosure.ok) {
          return ok(notReady(sessionId, enclosure.reason, readOnlyApplied, enclosure.label))
        }

        // Step 3: bind the working directory to the verified real path.
        let moved: unknown
        try {
          moved = await directories.set(agent, enclosure.realPath)
        } catch (error) {
          if (isPermissionError(error)) {
            return err(appError('PERMISSION_DENIED', { operation: 'setWorkingDirectory' }, error))
          }
          return ok(
            notReady(sessionId, 'working-directory-not-applied', readOnlyApplied, enclosure.label)
          )
        }
        if (
          typeof moved !== 'string' ||
          normalizeForCompare(moved) !== normalizeForCompare(enclosure.realPath)
        ) {
          return ok(
            notReady(sessionId, 'working-directory-mismatch', readOnlyApplied, enclosure.label)
          )
        }

        // Step 4: re-verify the directory, read-only preset and sandbox policy.
        let currentDirectory: unknown
        try {
          currentDirectory = directories.get(session)
        } catch {
          return ok(
            notReady(sessionId, 'working-directory-not-applied', readOnlyApplied, enclosure.label)
          )
        }
        if (
          typeof currentDirectory !== 'string' ||
          normalizeForCompare(currentDirectory) !== normalizeForCompare(enclosure.realPath)
        ) {
          return ok(
            notReady(sessionId, 'working-directory-mismatch', readOnlyApplied, enclosure.label)
          )
        }
        if (presets.current(session) !== READ_ONLY_PRESET) {
          return ok(notReady(sessionId, 'read-only-not-applied', readOnlyApplied, enclosure.label))
        }
        const resolvedPolicy = policy.resolve({ session })
        if (resolvedPolicy?.mode !== READ_ONLY_PRESET) {
          return ok(notReady(sessionId, 'read-only-not-applied', readOnlyApplied, enclosure.label))
        }
        let sandboxRootVerified = false
        if (
          typeof resolvedPolicy.workspaceRoot === 'string' &&
          resolvedPolicy.workspaceRoot.length > 0
        ) {
          let policyRoot = resolvedPolicy.workspaceRoot
          try {
            // Resolve through the public filesystem only for comparison with the canonical enclosure.
            policyRoot = normalizeForCompare(policyRoot)
          } catch {
            return ok(
              notReady(sessionId, 'sandbox-root-mismatch', readOnlyApplied, enclosure.label)
            )
          }
          if (policyRoot !== normalizeForCompare(enclosure.realPath)) {
            return ok(
              notReady(sessionId, 'sandbox-root-mismatch', readOnlyApplied, enclosure.label)
            )
          }
          sandboxRootVerified = true
        }
        return ok({
          ready: true,
          sessionId,
          enclosureLabel: enclosure.label,
          readOnlyApplied: true,
          readOnlyVerified: true,
          workingDirectoryVerified: true,
          sandboxRootVerified,
          promptSent: false,
        })
      } catch (error) {
        if (isPermissionError(error)) {
          return err(appError('PERMISSION_DENIED', { operation: 'setWorkingDirectory' }, error))
        }
        return err(mapRawHostFailure('setWorkingDirectory', error, sessionId))
      }
    },
  }
  return adapter
}

/** Creates a fresh Host service generation identifier. */
export function freshGenerationId(): string {
  return randomUUID()
}
