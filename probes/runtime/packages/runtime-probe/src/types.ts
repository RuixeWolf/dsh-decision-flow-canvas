/**
 * Public boundary types of the disposable runtime probe Remote contract.
 *
 * Exported through the `./types` subpath so the official Typert generator can
 * recognize every Remote boundary type as a public consumer-safe type.
 */

/** Runtime versions copied from the live Host process, never from a developer shell. */
export interface RuntimeVersions {
  node: string
  electron: string | null
  chrome: string | null
  v8: string
  modules: string
  openssl: string | null
  uv: string | null
  napi: string | null
  zlib: string | null
}

/** Sanitized facts about the running DSH Host. */
export interface RuntimeHostFacts {
  dshVersion: string | null
  platform: string
  arch: string
  pid: number
  executableName: string
  isPackaged: boolean
}

/** Probe-owned storage summary. */
export interface RuntimeProbeStorage {
  stateFile: string
  stateStatus: 'ok' | 'missing' | 'unreadable'
  markerCount: number
  lastRequestIds: string[]
}

/** Read-only report returned by the probe query. */
export interface RuntimeProbeReport {
  schemaVersion: number
  packageName: string
  probeVersion: string
  capturedAt: string
  host: RuntimeHostFacts
  versions: RuntimeVersions
  storage: RuntimeProbeStorage
  notes: string[]
}

/** Closed input of the idempotent marker command. */
export interface ProbeMarkerRequest {
  requestId: string
  label: string
}

/** Structured result of the idempotent marker command. */
export interface ProbeMarkerResult {
  requestId: string
  markerId: string
  status: 'recorded' | 'replayed'
  acceptedAt: string
  total: number
  stateFile: string
}

/** Request to create the disposable P0 test Workspace fixture. */
export interface ProbeWorkspaceRequest {
  runId: string
}

/** Result of the disposable P0 test Workspace fixture creation. */
export interface ProbeWorkspaceResult {
  workspaceId: string
  title: string
  pathLabel: string
  totalWorkspaces: number
}

/** Request for the W2.1 native Session creation experiment. */
export interface ProbeSessionsRequest {
  runId: string | null
}

/** One Session observed after creation. */
export interface ProbeSessionRecord {
  sessionId: string
  cwd: string | null
  agentPreset: string | null
  inNativeList: boolean
  inWorkspace: boolean
  blank: boolean
}

/** Structured result of the W2.1 native Session creation experiment. */
export interface ProbeSessionsResult {
  workspaceId: string
  workspacePathLabel: string
  sessionIds: string[]
  distinct: boolean
  sessions: ProbeSessionRecord[]
  totalNativeListed: number
}

/** Request for the W2.1/W2.2 prompt and wait experiment. */
export interface ProbePromptLabRequest {
  runId: string | null
}

/** Per-Session outcome of one synthetic prompt, wait and read. */
export interface ProbePromptLabSession {
  sessionId: string
  projectionSummary: string
  stateSummaryBefore: string
  promptAccepted: boolean
  waitReason: string
  runningAfter: boolean
  recordCount: number
  recordTypes: string[]
  assistantText: string
  error: string | null
}

/** Structured result of the synthetic prompt-and-wait experiment. */
export interface ProbePromptLabResult {
  sessions: ProbePromptLabSession[]
  totalDurationMs: number
}

/** Request for the H1 working-directory enclosure experiment. */
export interface ProbeH1Request {
  runId: string | null
}

/** Result of preparing the H1 enclosure before the required Desktop restart. */
export interface ProbeH1Result {
  sessionId: string
  workspaceId: string
  enclosureLabel: string
  workingDirectoryAfter: string
  inWorkspace: boolean
  agentPreset: string | null
  nodeDirectories: string[]
  restartRequired: boolean
}

/** Request for post-restart H1 verification. */
export interface ProbeH1VerifyRequest {
  runId: string | null
}

/** Closed set of probe-owned lab experiment steps. */
export type ProbeLabStep =
  | 'w2-session-controls'
  | 'w2-h1-boundary'
  | 'w2-session-inspect'
  | 'w2-scope-tools'
  | 'w2-scope-inspect'
  | 'w2-scope-fresh'
  | 'w3-arm-policy'
  | 'w3-write-matrix'
  | 'w3-alias-links'
  | 'w3-process-sandbox'
  | 'w3-complete-verify'
  | 'w3-verify-completed'
  | 'w5-sqlite'

/** Request to run one closed probe lab step. */
export interface ProbeLabRequest {
  step: ProbeLabStep
}

/** Structured result envelope of one lab step; detailed facts are persisted under the probe-owned lab directory. */
export interface ProbeLabResult {
  step: ProbeLabStep
  status: 'completed' | 'failed'
  summary: string
  resultFile: string
  resultJson: string
  durationMs: number
}

/** Post-restart verification facts for the H1 enclosure and W2.2 cold resume. */
export interface ProbeH1VerifyResult {
  h1SessionId: string
  expectedEnclosureLabel: string
  projectionWorkingDirectory: string
  workingDirectoryAfterResume: string
  workspaceMember: boolean
  enclosureExists: boolean
  enclosureIsDirectory: boolean
  enclosureIsLink: boolean
  realPathMatches: boolean
  h1Resumed: boolean
  permissionAfterResume: string | null
  policyModeAfterResume: string | null
  policyRootAfterResume: string | null
  policyRootMatchesEnclosure: boolean
  w2ResumedIds: string[]
}
