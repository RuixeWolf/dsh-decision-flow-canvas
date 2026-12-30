import type {
  CapabilityAssessment,
  CapabilityId,
  CapabilityKey,
  CapabilityReport,
} from './capability.js';
import type { CapabilityStatus } from './vocabulary.js';

const REPORT = 'docs/development/RUNTIME-REPORT.md';
const EVIDENCE = 'docs/development/evidence/runtime-probe';
const RETARGET = `${EVIDENCE}/retarget-0.4.0-rc.1`;
const GO = `${EVIDENCE}/p0-go`;

function assessment(
  key: CapabilityKey,
  capId: CapabilityId,
  status: CapabilityStatus,
  evidenceRefs: readonly string[],
  limits: readonly string[],
): CapabilityAssessment {
  return Object.freeze({
    key,
    capId,
    status,
    evidenceRefs: Object.freeze([...evidenceRefs]),
    limits: Object.freeze([...limits]),
  });
}

/**
 * Static, evidence-driven capability snapshot for DeepSeek Harness Desktop
 * 0.4.0-rc.1 (Windows x64). It deliberately keeps P0 partial and unverified
 * capabilities below "yes"; flags may only be promoted when new evidence is
 * recorded in RUNTIME-REPORT.md and reviewed.
 */
const P0_STATIC_REPORT: CapabilityReport = Object.freeze({
  hostVersion: '0.4.0-rc.1',
  platform: 'win32-x64',
  basis: 'p0-runtime-probe',
  capabilities: Object.freeze([
    assessment(
      'host.environment',
      'CAP-01',
      'yes',
      [REPORT, `${RETARGET}/observations.md`],
      ['Only DSH Desktop 0.4.0-rc.1 on Windows x64 (Node 24.22.3, Electron 44.11.5, ABI 149) was probed.'],
    ),
    assessment(
      'host.bundleLifecycle',
      'CAP-02',
      'yes',
      [REPORT, `${RETARGET}/tarball-installed-state.json`, `${RETARGET}/state-final.sanitized.json`],
      ['Probe bundle installation and removal only; product plugin packaging is out of scope for P1.'],
    ),
    assessment(
      'host.sessions',
      'CAP-03',
      'yes',
      [REPORT, `${RETARGET}/integrated-final-w2-prompt-lab.json`, `${RETARGET}/integrated-final-w2-scope-tools.json`],
      ['Probe workspace and synthetic prompts only; only the queue mode was exercised.'],
    ),
    assessment(
      'host.scopedToolsPrompts',
      'CAP-04',
      'yes',
      [REPORT, `${GO}/cap04-after-native-ui-scope-tools.json`],
      ['Probe-path and local-machine evidence only; ordinary sessions must stay free of plugin tools.'],
    ),
    assessment(
      'host.durableWaitResume',
      'CAP-05',
      'yes',
      [REPORT, `${RETARGET}/integrated-final-postrestart-w4-decisions.json`, `${GO}/followup-hook-v2-pending-restart.json`],
      ['Probe scope only; the branch where a resume marker was confirmed as sent was not exercised.'],
    ),
    assessment(
      'host.safeBoundaryFork',
      'CAP-06',
      'partial',
      [REPORT, `${GO}/cap06-extra-boundary-forks.json`, `${RETARGET}/w4-fork.json`],
      [
        'Only quiescent, committed boundaries are verified; open-turn, streaming and cancelling cut points are not verified.',
        'Fork does not imply product copy semantics until a later change implements and verifies them.',
      ],
    ),
    assessment(
      'host.nativeJump',
      'CAP-07',
      'yes',
      [REPORT, `${RETARGET}/w2-native-jump-h1.png`],
      ['Native jump opens the real Session only; it does not imply embedded conversation support.'],
    ),
    assessment(
      'host.embeddedConversation',
      'CAP-07',
      'unknown',
      [],
      ['No public embedding component or service with synchronized history, streaming and permissions was verified.'],
    ),
    assessment(
      'host.writeGuard',
      'CAP-08',
      'yes',
      [REPORT, `${RETARGET}/w3-completed-recheck.json`, `${RETARGET}/integrated-final-w3-write-matrix.json`],
      [
        'Restricted H1 probe tool surface only; this is not an OS-level absolute isolation guarantee.',
        'TOCTOU between host guard and tool body remains a residual risk.',
      ],
    ),
    assessment(
      'host.sqlite',
      'CAP-09',
      'yes',
      [REPORT, `${RETARGET}/w5-sqlite-restart.json`],
      ['Host built-in driver verified in the probe only; P1 does not implement SQLite persistence.'],
    ),
    assessment(
      'host.remoteApi',
      'CAP-10',
      'partial',
      [REPORT, `${GO}/renderer-reload-reconnect.json`, `${GO}/anonymous-method-boundary.json`],
      [
        'Authenticated malformed or unavailable request error paths remain unverified.',
        'Real network interruption and automatic reconnect remain unverified.',
      ],
    ),
    assessment(
      'host.nativeDelete',
      'CAP-11',
      'partial',
      [REPORT, `${RETARGET}/w5-sqlite.json`, `${GO}/cap11-external-removal-detection-v2.json`],
      [
        'Only non-active probe-owned Session deletion and external removal detection were probed; active-session safe deletion and cache consistency remain unverified.',
        'Deferred to a later change; P1 does not implement native delete or archive.',
      ],
    ),
    assessment(
      'host.installUpdate',
      'CAP-12',
      'partial',
      [REPORT, `${GO}/cap12-native-binding-migration.json`, `${GO}/cap12-native-binding-second-open.json`],
      [
        'Only a same-package synthetic probe upgrade and synthetic-binding migration were observed; real product history and native Session binding upgrade remain unverified.',
        'Deferred to a later change; P1 does not implement install, update or uninstall.',
      ],
    ),
    assessment(
      'host.filePreviewExport',
      'CAP-13',
      'yes',
      [REPORT, `${RETARGET}/w5-files.json`],
      ['Probe text/JSON preview, metadata fallback and export subset only; not a completed product file system.'],
    ),
  ]),
});

/** Returns the frozen P0-evidence-driven report for DSH Desktop 0.4.0-rc.1. */
export function createP0CapabilityReport(): CapabilityReport {
  return P0_STATIC_REPORT;
}
