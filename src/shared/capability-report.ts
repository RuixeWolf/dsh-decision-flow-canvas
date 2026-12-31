import type {
  CapabilityAssessment,
  CapabilityId,
  CapabilityKey,
  CapabilityReport,
} from './capability.js'
import type { CapabilityStatus } from './vocabulary.js'

const REPORT = 'docs/development/RUNTIME-REPORT.md'
const REPORT_RC2 = 'docs/development/P2-FOUNDATION-REPORT.md'
const EVIDENCE = 'docs/development/evidence/runtime-probe'
const RETARGET = `${EVIDENCE}/retarget-0.4.0-rc.1`
const GO = `${EVIDENCE}/p0-go`
const EVIDENCE_RC2 = 'docs/development/evidence/p2-foundation'
const RC2_HOST_CHECK = `${EVIDENCE_RC2}/host-check.json`
const RC2_CLIENT_DOM = `${EVIDENCE_RC2}/client-dom-check.json`
const RC2_LIFECYCLE = `${EVIDENCE_RC2}/lifecycle-check.json`

function assessment(
  key: CapabilityKey,
  capId: CapabilityId,
  status: CapabilityStatus,
  evidenceRefs: readonly string[],
  limits: readonly string[]
): CapabilityAssessment {
  return Object.freeze({
    key,
    capId,
    status,
    evidenceRefs: Object.freeze([...evidenceRefs]),
    limits: Object.freeze([...limits]),
  })
}

/**
 * Historical rc.1 capability snapshot produced by the P0 runtime probe. It is
 * kept only as scoped history: it is never used as evidence for the rc.2
 * target and is not returned by {@link createCapabilityReport}.
 */
const RC1_HISTORICAL_REPORT: CapabilityReport = Object.freeze({
  hostVersion: '0.4.0-rc.1',
  platform: 'win32-x64',
  basis: 'p0-runtime-probe',
  capabilities: Object.freeze([
    assessment(
      'host.environment',
      'CAP-01',
      'yes',
      [REPORT, `${RETARGET}/observations.md`],
      [
        'Only DSH Desktop 0.4.0-rc.1 on Windows x64 (Node 24.22.3, Electron 44.11.5, ABI 149) was probed.',
      ]
    ),
    assessment(
      'host.bundleLifecycle',
      'CAP-02',
      'yes',
      [
        REPORT,
        `${RETARGET}/tarball-installed-state.json`,
        `${RETARGET}/state-final.sanitized.json`,
      ],
      [
        'Probe bundle installation and removal only; product plugin packaging is out of scope for P1.',
      ]
    ),
    assessment(
      'host.sessions',
      'CAP-03',
      'yes',
      [
        REPORT,
        `${RETARGET}/integrated-final-w2-prompt-lab.json`,
        `${RETARGET}/integrated-final-w2-scope-tools.json`,
      ],
      ['Probe workspace and synthetic prompts only; only the queue mode was exercised.']
    ),
    assessment(
      'host.scopedToolsPrompts',
      'CAP-04',
      'yes',
      [REPORT, `${GO}/cap04-after-native-ui-scope-tools.json`],
      [
        'Probe-path and local-machine evidence only; ordinary sessions must stay free of plugin tools.',
      ]
    ),
    assessment(
      'host.durableWaitResume',
      'CAP-05',
      'yes',
      [
        REPORT,
        `${RETARGET}/integrated-final-postrestart-w4-decisions.json`,
        `${GO}/followup-hook-v2-pending-restart.json`,
      ],
      [
        'Probe scope only; the branch where a resume marker was confirmed as sent was not exercised.',
      ]
    ),
    assessment(
      'host.safeBoundaryFork',
      'CAP-06',
      'partial',
      [REPORT, `${GO}/cap06-extra-boundary-forks.json`, `${RETARGET}/w4-fork.json`],
      [
        'Only quiescent, committed boundaries are verified; open-turn, streaming and cancelling cut points are not verified.',
        'Fork does not imply product copy semantics until a later change implements and verifies them.',
      ]
    ),
    assessment(
      'host.nativeJump',
      'CAP-07',
      'yes',
      [REPORT, `${RETARGET}/w2-native-jump-h1.png`],
      ['Native jump opens the real Session only; it does not imply embedded conversation support.']
    ),
    assessment(
      'host.embeddedConversation',
      'CAP-07',
      'unknown',
      [],
      [
        'No public embedding component or service with synchronized history, streaming and permissions was verified.',
      ]
    ),
    assessment(
      'host.writeGuard',
      'CAP-08',
      'yes',
      [
        REPORT,
        `${RETARGET}/w3-completed-recheck.json`,
        `${RETARGET}/integrated-final-w3-write-matrix.json`,
      ],
      [
        'Restricted H1 probe tool surface only; this is not an OS-level absolute isolation guarantee.',
        'TOCTOU between host guard and tool body remains a residual risk.',
      ]
    ),
    assessment(
      'host.sqlite',
      'CAP-09',
      'yes',
      [REPORT, `${RETARGET}/w5-sqlite-restart.json`],
      ['Host built-in driver verified in the probe only; P1 does not implement SQLite persistence.']
    ),
    assessment(
      'host.remoteApi',
      'CAP-10',
      'partial',
      [REPORT, `${GO}/renderer-reload-reconnect.json`, `${GO}/anonymous-method-boundary.json`],
      [
        'Authenticated malformed or unavailable request error paths remain unverified.',
        'Real network interruption and automatic reconnect remain unverified.',
      ]
    ),
    assessment(
      'host.nativeDelete',
      'CAP-11',
      'partial',
      [REPORT, `${RETARGET}/w5-sqlite.json`, `${GO}/cap11-external-removal-detection-v2.json`],
      [
        'Only non-active probe-owned Session deletion and external removal detection were probed; active-session safe deletion and cache consistency remain unverified.',
        'Deferred to a later change; P1 does not implement native delete or archive.',
      ]
    ),
    assessment(
      'host.installUpdate',
      'CAP-12',
      'partial',
      [
        REPORT,
        `${GO}/cap12-native-binding-migration.json`,
        `${GO}/cap12-native-binding-second-open.json`,
      ],
      [
        'Only a same-package synthetic probe upgrade and synthetic-binding migration were observed; real product history and native Session binding upgrade remain unverified.',
        'Deferred to a later change; P1 does not implement install, update or uninstall.',
      ]
    ),
    assessment(
      'host.filePreviewExport',
      'CAP-13',
      'yes',
      [REPORT, `${RETARGET}/w5-files.json`],
      [
        'Probe text/JSON preview, metadata fallback and export subset only; not a completed product file system.',
      ]
    ),
  ]),
})

/**
 * Evidence-bounded capability snapshot for the current target, DSH Desktop
 * 0.4.0-rc.2 (Windows x64). Only capabilities that were actually executed on
 * rc.2 in `foundation-plugin-runtime` may be marked `yes`; everything else is
 * kept `unknown` or `partial` with its limits recorded. Historical rc.1
 * evidence is labelled as such and never used alone to claim rc.2 support.
 */
const RC2_REPORT: CapabilityReport = Object.freeze({
  hostVersion: '0.4.0-rc.2',
  platform: 'win32-x64',
  basis: 'p2-foundation',
  capabilities: Object.freeze([
    assessment(
      'host.environment',
      'CAP-01',
      'yes',
      [REPORT_RC2, RC2_HOST_CHECK],
      [
        'Verified on DSH Desktop 0.4.0-rc.2, Windows x64: Node 24.22.3, Electron 44.11.5 (runtime facts captured inside the Host process).',
      ]
    ),
    assessment(
      'host.bundleLifecycle',
      'CAP-02',
      'partial',
      [REPORT_RC2, RC2_CLIENT_DOM, RC2_LIFECYCLE],
      [
        'rc.2 verified: official plugin-manager install of the linked local bundle, Host/Client activation, disable (contributions removed), re-enable (restored once, new Host generation), page reload and product uninstall (contributions removed) followed by reinstall.',
        'Packed tarball install was attempted but failed on a profile node_modules symlink EPERM and is not claimed. Desktop restart-survival was not executed on rc.2 because restarting the running Desktop would terminate the active implementation session.',
      ]
    ),
    assessment(
      'host.sessions',
      'CAP-03',
      'yes',
      [REPORT_RC2, RC2_HOST_CHECK],
      [
        'rc.2 verified with one disposable blank native Session in a disposable probe Workspace: host-issued ID, read-only sandbox mode, verified node enclosure working directory and passive list/state reads.',
        'No prompt, Agent turn or streaming response was sent on rc.2; fork, deletion and cross-platform behaviour were not re-executed.',
      ]
    ),
    assessment(
      'host.scopedToolsPrompts',
      'CAP-04',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2 in this change; only historical rc.1 probe evidence exists and is not a compatibility claim for rc.2.',
      ]
    ),
    assessment(
      'host.durableWaitResume',
      'CAP-05',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2 in this change; only historical rc.1 probe evidence exists and is not a compatibility claim for rc.2.',
      ]
    ),
    assessment(
      'host.safeBoundaryFork',
      'CAP-06',
      'partial',
      [REPORT_RC2, `${RETARGET}/w4-fork.json`],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2; the cited fork evidence is historical rc.1 probe evidence (quiescent, committed boundaries only) and is not a compatibility claim for rc.2.',
        'Fork does not imply product copy semantics until a later change implements and verifies them.',
      ]
    ),
    assessment(
      'host.nativeJump',
      'CAP-07',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2; native jump UI is not part of this change. Historical rc.1 evidence only, not a compatibility claim for rc.2.',
      ]
    ),
    assessment(
      'host.embeddedConversation',
      'CAP-07',
      'unknown',
      [],
      [
        'No public embedding component or service with synchronized history, streaming and permissions was verified on rc.2.',
      ]
    ),
    assessment(
      'host.writeGuard',
      'CAP-08',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2; only historical rc.1 probe evidence exists. The P4 write guard is not part of this change.',
      ]
    ),
    assessment(
      'host.sqlite',
      'CAP-09',
      'unknown',
      [],
      [
        'The host built-in SQLite driver was not re-probed on DSH Desktop 0.4.0-rc.2 in this change; historical rc.1 evidence only. The foundation Host plugin creates no database.',
      ]
    ),
    assessment(
      'host.remoteApi',
      'CAP-10',
      'partial',
      [REPORT_RC2, RC2_CLIENT_DOM],
      [
        'rc.2 verified: a typed read-only Remote query roundtrips from the Client panel through the official gateway, and a fresh Host generation is served after reload and re-enable.',
        'Invalid-request rejection, stale-generation rejection and reconnect behaviour are covered by unit/contract tests, not by live network-interruption probes.',
      ]
    ),
    assessment(
      'host.nativeDelete',
      'CAP-11',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2; no native delete is implemented in this change. Historical rc.1 evidence covers non-active probe-owned Sessions only.',
      ]
    ),
    assessment(
      'host.installUpdate',
      'CAP-12',
      'unknown',
      [],
      [
        'A real product update/migration was not executed on DSH Desktop 0.4.0-rc.2; only bundle install/enable/disable/uninstall and pack checks were performed. Historical rc.1 synthetic upgrade evidence only.',
      ]
    ),
    assessment(
      'host.filePreviewExport',
      'CAP-13',
      'unknown',
      [],
      [
        'Not re-executed on DSH Desktop 0.4.0-rc.2 in this change; P2 implements no product file preview/export. Historical rc.1 probe evidence only.',
      ]
    ),
  ]),
})

/** Returns the frozen historical rc.1 P0 capability snapshot (scoped history). */
export function createRc1HistoricalCapabilityReport(): CapabilityReport {
  return RC1_HISTORICAL_REPORT
}

/**
 * Returns the frozen historical rc.1 snapshot. Kept as the P1 library name;
 * new code that reports the current target must use {@link createCapabilityReport}.
 */
export function createP0CapabilityReport(): CapabilityReport {
  return RC1_HISTORICAL_REPORT
}

/** Returns the frozen, evidence-bounded capability report for DSH Desktop 0.4.0-rc.2. */
export function createCapabilityReport(): CapabilityReport {
  return RC2_REPORT
}
