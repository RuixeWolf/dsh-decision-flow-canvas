/**
 * Browser-safe, closed DTOs of the foundation Remote boundary.
 *
 * Every type exported here is plain JSON data: strings, numbers, booleans,
 * arrays and closed objects. No Node types, class instances, host objects,
 * raw exceptions or absolute user paths may appear in this module. The
 * module also carries the pure request validation shared by the Host handler
 * and the contract tests, and the generation guard used to reject stale Host
 * responses after a renderer reload or Host replacement.
 */

/** Version of the foundation Remote wire contract. */
export const FOUNDATION_REMOTE_SCHEMA_VERSION = 1

/** Host version this plugin build targets and gates its claims on. */
export const FOUNDATION_TARGET_HOST_VERSION = '0.4.0-rc.2'

/** Package name that identifies this plugin's Client module in the host renderer. */
export const FOUNDATION_PLUGIN_ID = 'dsh-decision-flow-canvas'

/** Stylesheet metadata keys delivered through the Client module `meta()` descriptor. */
export const FOUNDATION_STYLE_KEYS: readonly string[] = Object.freeze([
  'node_modules/@xyflow/react/dist/style.css',
  'src/client/styles/panel.css',
])

/** Closed set of read-only status views accepted by the status query. */
export const FOUNDATION_STATUS_VIEWS = ['runtime', 'capabilities', 'renderer', 'all'] as const
/** One read-only status view selector. */
export type FoundationStatusView = (typeof FOUNDATION_STATUS_VIEWS)[number]

/** Closed request of the single foundation status query. */
export interface FoundationStatusRequest {
  /** Which status view the caller is asking for; the closed response always carries every section. */
  readonly view: FoundationStatusView
}

/** Closed set of capability statuses copied from the evidence-driven report. */
export const FOUNDATION_CAPABILITY_STATES = ['yes', 'partial', 'no', 'unknown'] as const
/** One capability status value. */
export type FoundationCapabilityState = (typeof FOUNDATION_CAPABILITY_STATES)[number]

/** One capability row of the evidence-driven report, safe for display. */
export interface FoundationCapabilityEntry {
  /** Stable capability key from the shared report. */
  readonly key: string
  /** Stable capability identifier such as `CAP-03`. */
  readonly capId: string
  /** Evidence-bounded status; only executed capabilities on the tested host may be `yes`. */
  readonly status: FoundationCapabilityState
  /** Stable limitation notes recorded with the status. */
  readonly limits: readonly string[]
}

/** Runtime facts of the running DSH Host process. */
export interface FoundationRuntimeSection {
  /** Running DSH version as reported by the Host runtime, or null when unreadable. */
  readonly dshVersion: string | null
  /** Host version this build targets. */
  readonly targetHostVersion: string
  /** Whether the running Host version equals the target version. */
  readonly hostMatchesTarget: boolean
  /** Node platform of the Host process, such as `win32`. */
  readonly platform: string
  /** CPU architecture of the Host process, such as `x64`. */
  readonly arch: string
  /** Node.js version embedded in the Host process. */
  readonly node: string
  /** Electron version of the Host process, or null when not running under Electron. */
  readonly electron: string | null
}

/** Evidence-bounded summary of the shared capability report. */
export interface FoundationCapabilitySection {
  /** Host version recorded by the report. */
  readonly reportHostVersion: string
  /** Report basis label; `p0-runtime-probe` is historical rc.1 evidence, `p2-foundation` is rc.2. */
  readonly reportBasis: string
  /** Every capability entry, in report order. */
  readonly entries: readonly FoundationCapabilityEntry[]
}

/** Static facts about the graph renderer wired into the Client bundle. */
export interface FoundationRendererSection {
  /** Pinned graph renderer family. */
  readonly graphRenderer: 'react-flow'
  /** Pinned renderer package version bundled by this build. */
  readonly pinnedVersion: '13.1.0'
  /** Stylesheet metadata keys registered through the module `meta()` descriptor. */
  readonly styleKeys: readonly string[]
  /** The foundation canvas is an empty compatibility canvas, not a product board. */
  readonly canvasMode: 'empty-compatibility-canvas'
  /** Node dragging is disabled in the foundation shell. */
  readonly nodeDragging: false
  /** Node connecting is disabled in the foundation shell. */
  readonly nodeConnecting: false
  /** No business edge can be created from the foundation shell. */
  readonly businessEdges: false
}

/** Closed read-only status returned by the foundation Remote query. */
export interface FoundationStatus {
  /** Wire schema version of this response. */
  readonly schemaVersion: 1
  /** Identity of the serving Host service activation; changes after Host reload or replacement. */
  readonly generation: string
  /** Capture time as an ISO-8601 timestamp. */
  readonly capturedAt: string
  /** Version of the installed plugin package. */
  readonly pluginVersion: string
  /** Runtime facts of the Host process. */
  readonly runtime: FoundationRuntimeSection
  /** Evidence-bounded capability summary. */
  readonly capabilities: FoundationCapabilitySection
  /** Graph renderer facts for the Client shell. */
  readonly renderer: FoundationRendererSection
}

/** Machine reason of a rejected status request. */
export type FoundationStatusRequestRejection =
  'not-object' | 'unknown-field' | 'missing-field' | 'invalid-view'

/** Result of validating an untrusted status request. */
export type FoundationStatusRequestValidation =
  | { readonly ok: true; readonly value: FoundationStatusRequest }
  | {
      readonly ok: false
      readonly reason: FoundationStatusRequestRejection
      /** Safe field name of the offending or unknown key, never a raw value. */
      readonly field: string
    }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validates the closed status request. Unknown fields, missing fields and
 * values outside the closed view set are rejected with a safe field name.
 * @param input - untrusted request payload.
 * @returns the accepted request or a machine rejection descriptor.
 */
export function validateFoundationStatusRequest(input: unknown): FoundationStatusRequestValidation {
  if (!isPlainRecord(input)) return { ok: false, reason: 'not-object', field: '$' }
  const keys = Object.keys(input)
  for (const key of keys) {
    if (key !== 'view') return { ok: false, reason: 'unknown-field', field: key.slice(0, 40) }
  }
  if (!Object.hasOwn(input, 'view')) return { ok: false, reason: 'missing-field', field: 'view' }
  const view = input.view
  if (typeof view !== 'string' || !(FOUNDATION_STATUS_VIEWS as readonly string[]).includes(view)) {
    return { ok: false, reason: 'invalid-view', field: 'view' }
  }
  return { ok: true, value: { view: view as FoundationStatusView } }
}

/** Result of comparing a previous Host generation with a newly observed one. */
export type GenerationCheck =
  | { readonly status: 'fresh'; readonly generation: string }
  | { readonly status: 'same'; readonly generation: string }
  | { readonly status: 'regressed'; readonly previous: string; readonly current: string }

/**
 * Compares Host service generations within one Client scope. The first
 * accepted response is fresh; a response from the same generation is
 * unchanged. Once a generation has been accepted, a response from any other
 * generation (for example a late answer from a replaced Host) is stale and
 * must never be presented as a fresh success; the scope must be remounted by
 * the host before accepting the replacement Host's generation.
 * @param previous - generation of the last accepted response, or null before the first response.
 * @param next - generation carried by the newly received response.
 * @returns whether the response is fresh, unchanged, or stale.
 */
export function checkFoundationGeneration(previous: string | null, next: string): GenerationCheck {
  if (previous === null) return { status: 'fresh', generation: next }
  if (previous === next) return { status: 'same', generation: next }
  return { status: 'regressed', previous, current: next }
}

// P2 workflow Remote DTOs are part of the same public `./types` subpath.
export * from './workflow.js'
