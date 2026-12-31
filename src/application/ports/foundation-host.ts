import type { CapabilityReport } from '../../shared/capability.js'
import type { AppResult } from '../../shared/errors/error.js'
import type { ReadOnlyPosture } from '../../shared/vocabulary.js'

/**
 * Project-owned ports of the foundation Host integration (P2).
 *
 * These DTOs carry host-issued identities and observed state only; raw host
 * exceptions, absolute user paths and user content never appear in them. The
 * real rc.2 implementation lives in `src/plugin/host/`; the pure orchestration
 * and tests use this interface directly.
 */

/** Workspace facts derived from the public workspace registry. */
export interface FoundationWorkspaceSummary {
  readonly workspaceId: string
  readonly title: string | null
  /** Number of sessions attributed to the workspace by the host registry. */
  readonly sessionCount: number
}

/** Result of registering an existing directory or finding its workspace. */
export interface FoundationRegisteredWorkspace extends FoundationWorkspaceSummary {
  /** True when this call created the workspace; false when the directory was already registered. */
  readonly created: boolean
  /** True when the workspace main directory could be resolved through the public service. */
  readonly hasMainDirectory: boolean
}

/** One row of the passive Session list. */
export interface FoundationSessionSummary {
  readonly sessionId: string
  readonly running: boolean
  readonly blank: boolean
  readonly agentAvailable: boolean
  readonly updatedAt: number
  /** Working directory reported by the host list, or null when absent. */
  readonly cwd: string | null
}

/** Passive Session state; never resumes an Agent. */
export interface FoundationSessionStateView {
  readonly active: boolean
  readonly running: boolean
  readonly pendingInput: readonly string[]
  readonly queueSize: number | null
}

/** Input of the separated create step. */
export interface FoundationCreateSessionRequest {
  readonly workspaceId: string
  /**
   * Optional suggested identity for a blank-session reuse. The host decides
   * whether to reuse it; the returned identity is authoritative.
   */
  readonly suggestedSessionId: string | null
  readonly agentPreset: string | null
}

/** Clean creation outcome using the identity the host actually returned. */
export interface FoundationSessionCreated {
  readonly status: 'created'
  readonly sessionId: string
  readonly agentPreset: string | null
  readonly usedSuggestedId: boolean
}

/**
 * The host error named a created session. The identity is retained for
 * recovery, never discarded and never replaced by the suggested identity.
 */
export interface FoundationSessionCreatedWithError {
  readonly status: 'created-with-error'
  readonly sessionId: string
  readonly reason: 'workspace-attach-failed' | 'host-error'
}

/** Creation outcome is unknown; the caller must reconcile and never call create again. */
export interface FoundationSessionUnknown {
  readonly status: 'unknown'
  readonly sessionId: null
  readonly reason: 'unknown-outcome'
}

/** Creation was explicitly rejected before a Session existed. */
export interface FoundationSessionFailed {
  readonly status: 'failed'
  readonly sessionId: null
  readonly reason: 'permission-denied' | 'host-rejected'
}

/** Outcome of the separated create step. It never retries creation. */
export type FoundationCreateSessionResult =
  | FoundationSessionCreated
  | FoundationSessionCreatedWithError
  | FoundationSessionUnknown
  | FoundationSessionFailed

/** Input of the separated prepare step for an existing Session. */
export interface FoundationPreparationRequest {
  readonly sessionId: string
  /** Absolute path of the authorized root. Resolved and verified Host-side, never from Remote input. */
  readonly authorizedRoot: string
  /** Relative directory segments of the node's closed agent enclosure below the root. */
  readonly enclosureSegments: readonly string[]
}

/** Closed reasons why preparation does not report ready. */
export type FoundationPreparationFailureReason =
  | 'invalid-enclosure'
  | 'enclosure-missing'
  | 'enclosure-link'
  | 'enclosure-outside-root'
  | 'session-not-found'
  | 'read-only-unavailable'
  | 'read-only-not-applied'
  | 'working-directory-not-applied'
  | 'working-directory-mismatch'
  | 'sandbox-root-mismatch'
  | 'host-rejected'

/** Preparation reported ready after read-only, directory and sandbox verification. */
export interface FoundationPreparationReady {
  readonly ready: true
  readonly sessionId: string
  /** Relative enclosure label; no absolute user path leaves the Host. */
  readonly enclosureLabel: string
  readonly readOnlyApplied: true
  readonly readOnlyVerified: true
  readonly workingDirectoryVerified: true
  /** Whether the host sandbox policy also reported the enclosure as its workspace root. */
  readonly sandboxRootVerified: boolean
  readonly promptSent: false
}

/** Preparation did not report ready; the Session stays in an explicit incomplete state. */
export interface FoundationPreparationNotReady {
  readonly ready: false
  readonly sessionId: string
  readonly enclosureLabel: string | null
  readonly readOnlyApplied: boolean
  readonly reason: FoundationPreparationFailureReason
}

/** Result of the separated prepare step. */
export type FoundationPreparationResult = FoundationPreparationReady | FoundationPreparationNotReady

/** Combined foundation-level outcome: create once, then prepare only a clean creation. */
export type FoundationProvisionOutcome =
  | {
      readonly status: 'ready'
      readonly sessionId: string
      readonly created: true
      readonly preparation: FoundationPreparationReady
    }
  | {
      readonly status: 'not-ready'
      readonly sessionId: string | null
      readonly created: boolean
      readonly stage: 'create' | 'prepare'
      readonly reason: string
      readonly preparation: FoundationPreparationResult | null
    }

/**
 * Foundation Host integration port. Every operation gates on the capability
 * report and returns project-owned results; raw host failures are mapped to
 * stable error codes with safe parameters.
 */
export interface FoundationHostPort {
  capabilities(): CapabilityReport
  listWorkspaces(): Promise<AppResult<readonly FoundationWorkspaceSummary[]>>
  workspaceMainDirectory(workspaceId: string): AppResult<string>
  registerWorkspace(
    directory: string,
    title: string | null
  ): Promise<AppResult<FoundationRegisteredWorkspace>>
  createSession(
    request: FoundationCreateSessionRequest
  ): Promise<AppResult<FoundationCreateSessionResult>>
  listSessions(): Promise<AppResult<readonly FoundationSessionSummary[]>>
  readSessionState(sessionId: string): Promise<AppResult<FoundationSessionStateView>>
  /**
   * Reads the effective read-only posture of an already live Session without
   * creating or resuming anything. Callers only invoke this after the passive
   * list reported a live Agent for the Session.
   */
  readSessionPosture(sessionId: string): Promise<AppResult<ReadOnlyPosture>>
  applyReadOnly(sessionId: string): Promise<AppResult<FoundationPreparationNotReady | null>>
  prepareExistingSession(
    request: FoundationPreparationRequest
  ): Promise<AppResult<FoundationPreparationResult>>
}
