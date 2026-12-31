import type { CapabilityStatus } from './vocabulary.js'

export const CAPABILITY_KEYS = [
  'host.environment',
  'host.bundleLifecycle',
  'host.sessions',
  'host.scopedToolsPrompts',
  'host.durableWaitResume',
  'host.safeBoundaryFork',
  'host.nativeJump',
  'host.embeddedConversation',
  'host.writeGuard',
  'host.sqlite',
  'host.remoteApi',
  'host.nativeDelete',
  'host.installUpdate',
  'host.filePreviewExport',
] as const
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number]

export const CAPABILITY_IDS = [
  'CAP-01',
  'CAP-02',
  'CAP-03',
  'CAP-04',
  'CAP-05',
  'CAP-06',
  'CAP-07',
  'CAP-08',
  'CAP-09',
  'CAP-10',
  'CAP-11',
  'CAP-12',
  'CAP-13',
] as const
export type CapabilityId = (typeof CAPABILITY_IDS)[number]

export interface CapabilityAssessment {
  readonly key: CapabilityKey
  readonly capId: CapabilityId
  readonly status: CapabilityStatus
  /** Relative evidence references; never absolute paths. */
  readonly evidenceRefs: readonly string[]
  /** Stable, explicit limits; must not be empty for partial/no/unknown. */
  readonly limits: readonly string[]
}

export interface CapabilityReport {
  readonly hostVersion: string
  readonly platform: 'win32-x64'
  readonly basis: 'p0-runtime-probe' | 'p2-foundation'
  readonly capabilities: readonly CapabilityAssessment[]
}
