/**
 * Client-side Remote access of the foundation shell.
 *
 * The Client never touches a database, filesystem or generic HTTP surface;
 * it calls only the generated `remote.decisionFlow.status` query. Responses
 * carry the serving Host generation. A late response from a disposed scope
 * or a regressing generation is rejected as stale instead of being shown as a
 * fresh success.
 */
import {
  checkFoundationGeneration,
  type FoundationStatus,
  type FoundationStatusRequest,
  type FoundationStatusView,
} from '../shared/remote/types.js'

/** Structural RemoteError shape returned in the failure branch of a generated call. */
export interface FoundationRemoteFailure {
  readonly code: string
  readonly details?: Readonly<Record<string, unknown>>
}

/** Structural RemoteResult returned by the generated Client contribution. */
export type FoundationRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: FoundationRemoteFailure }

/** Structural generated namespace for the read-only foundation query. */
export interface FoundationRemoteNamespace {
  status(request: FoundationStatusRequest): Promise<FoundationRemoteResult<FoundationStatus>>
}

/** Stable client error codes, including the local unavailable/stale guards. */
export type FoundationClientErrorCode =
  | 'decision-flow/capability-unavailable'
  | 'decision-flow/invalid-request'
  | 'decision-flow/host-unavailable'
  | 'decision-flow/host-error'
  | 'decision-flow/stale-response'
  | 'decision-flow/unavailable'

/** Sanitized error raised by the client API; carries only a stable code. */
export class FoundationClientError extends Error {
  readonly code: FoundationClientErrorCode

  constructor(code: FoundationClientErrorCode) {
    super(code)
    this.name = 'FoundationClientError'
    this.code = code
  }
}

const KNOWN_CODES: readonly FoundationClientErrorCode[] = [
  'decision-flow/capability-unavailable',
  'decision-flow/invalid-request',
  'decision-flow/host-unavailable',
  'decision-flow/host-error',
  'decision-flow/stale-response',
]

function safeCode(code: unknown): FoundationClientErrorCode {
  return typeof code === 'string' && (KNOWN_CODES as readonly string[]).includes(code)
    ? (code as FoundationClientErrorCode)
    : 'decision-flow/host-error'
}

/** Public Client API consumed by the panel component and its tests. */
export interface FoundationClientApi {
  /** Queries the Host status through the generated Remote namespace. */
  fetchStatus(view: FoundationStatusView): Promise<FoundationStatus>
  /** Generation of the last accepted response, or null before the first. */
  lastGeneration(): string | null
  /** Marks this Client scope disposed; later responses are rejected as stale. */
  dispose(): void
}

/** Dependencies of the client API factory. */
export interface FoundationClientApiDeps {
  /** Resolves the mounted generated namespace; undefined while not yet available. */
  readonly namespace: () => FoundationRemoteNamespace | undefined
  /** Optional observer for tests; called when a response is rejected as stale. */
  readonly onStale?: () => void
}

function isWellFormedStatus(value: unknown): value is FoundationStatus {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record['schemaVersion'] === 1 &&
    typeof record['generation'] === 'string' &&
    record['generation'].length > 0 &&
    typeof record['capturedAt'] === 'string' &&
    typeof record['pluginVersion'] === 'string' &&
    typeof record['runtime'] === 'object' &&
    record['runtime'] !== null &&
    typeof record['capabilities'] === 'object' &&
    record['capabilities'] !== null &&
    typeof record['renderer'] === 'object' &&
    record['renderer'] !== null
  )
}

/**
 * Creates the foundation Client API bound to one plugin scope.
 * @param deps - namespace resolver and stale observer.
 * @returns the Client API whose generation state is private to this scope.
 */
export function createFoundationClientApi(deps: FoundationClientApiDeps): FoundationClientApi {
  let generation: string | null = null
  let disposed = false
  const api: FoundationClientApi = {
    async fetchStatus(view: FoundationStatusView): Promise<FoundationStatus> {
      if (disposed) throw new FoundationClientError('decision-flow/stale-response')
      const namespace = deps.namespace()
      if (namespace === undefined) throw new FoundationClientError('decision-flow/unavailable')
      let result: FoundationRemoteResult<FoundationStatus>
      try {
        result = await namespace.status({ view })
      } catch {
        if (disposed) {
          deps.onStale?.()
          throw new FoundationClientError('decision-flow/stale-response')
        }
        throw new FoundationClientError('decision-flow/host-error')
      }
      if (disposed) {
        deps.onStale?.()
        throw new FoundationClientError('decision-flow/stale-response')
      }
      if (!result.ok) {
        if (result.error.code === 'decision-flow/stale-response') deps.onStale?.()
        throw new FoundationClientError(safeCode(result.error.code))
      }
      if (!isWellFormedStatus(result.value)) {
        throw new FoundationClientError('decision-flow/host-error')
      }
      const next = result.value.generation
      if (next === undefined) throw new FoundationClientError('decision-flow/host-error')
      const check = checkFoundationGeneration(generation, next)
      if (check.status === 'regressed') {
        deps.onStale?.()
        throw new FoundationClientError('decision-flow/stale-response')
      }
      generation = next
      return result.value
    },
    lastGeneration(): string | null {
      return generation
    },
    dispose(): void {
      disposed = true
      generation = null
    },
  }
  return api
}
