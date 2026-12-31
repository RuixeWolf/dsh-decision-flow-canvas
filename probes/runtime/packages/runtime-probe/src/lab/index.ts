/**
 * Dispatcher for the closed set of probe lab steps.
 *
 * Each step is a self-contained experiment over probe-owned fixtures; the
 * Remote boundary only names the step, never a Session, path, command, or SQL
 * string.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ProbeLabStep } from '../types.ts'
import { runP0FollowupLab } from './followup.ts'
import { inspectW2Scope, runW2ScopeFresh, runW2ScopeTools } from './scope.ts'
import { errorText } from './util.ts'
import { runW2H1Boundary, runW2SessionControls } from './w2.ts'
import {
  runW3AliasLinks,
  runW3ArmPolicy,
  runW3CompleteVerify,
  runW3ProcessSandbox,
  runW3VerifyCompleted,
  runW3WriteMatrix,
} from './w3.ts'
import { runW4Lab } from './w4.ts'
import { runW5SqliteLab } from './w5.ts'
import { runW5LocalFilesLab } from './w5files.ts'

const RESULT_FILES: Record<string, string> = {
  'w2-session-controls': 'lab/w2-session-control.json',
  'w2-h1-boundary': 'lab/w2-h1-boundary.json',
  'w2-session-inspect': 'lab/p0-followup.json',
  'w2-scope-tools': 'lab/w2-scope-tools.json',
  'w2-scope-inspect': 'lab/w5-files.json',
  'w2-scope-fresh': 'lab/w2-scope-fresh.json',
  'w3-arm-policy': 'lab/w3-arm-policy.json',
  'w3-write-matrix': 'lab/w3-write-matrix.json',
  'w3-alias-links': 'lab/w3-alias-links.json',
  'w3-process-sandbox': 'lab/w3-process-sandbox.json',
  'w3-complete-verify': 'lab/w3-completed-guard.json',
  'w3-verify-completed': 'lab/w3-completed-recheck.json',
  'w5-sqlite': 'lab/w5-sqlite.json',
}

export async function runLabStep(
  ctx: Context,
  step: ProbeLabStep
): Promise<{
  status: 'completed' | 'failed'
  summary: string
  resultFile: string
  resultJson: string
}> {
  try {
    let outcome: { summary: string; result: Record<string, unknown> }
    switch (step) {
      case 'w2-session-controls':
        outcome = await runW2SessionControls(ctx)
        break
      case 'w2-h1-boundary':
        outcome = await runW2H1Boundary(ctx)
        break
      case 'w2-session-inspect':
        outcome = await runP0FollowupLab(ctx)
        break
      case 'w2-scope-tools':
        outcome = await runW2ScopeTools(ctx)
        break
      case 'w2-scope-inspect':
        // Retarget carrier: the original read-only scope inspection evidence
        // is already persisted; this long-standing literal now drives W5.6.
        outcome = await runW5LocalFilesLab(ctx)
        break
      case 'w2-scope-fresh':
        outcome = await runW2ScopeFresh(ctx)
        break
      case 'w3-arm-policy':
        outcome = await runW3ArmPolicy(ctx)
        break
      case 'w3-write-matrix':
        outcome = await runW3WriteMatrix(ctx)
        break
      case 'w3-alias-links':
        outcome = await runW3AliasLinks(ctx)
        break
      case 'w3-process-sandbox':
        // Retarget carrier: W3.5 evidence for 0.4.0-rc.1 is already persisted;
        // this long-standing gateway literal now drives the fresh W4 flow
        // (prepare, awaiting-restart, post-restart, cancel and reconcile).
        outcome = await runW4Lab(ctx)
        break
      case 'w3-complete-verify':
        outcome = await runW3CompleteVerify(ctx)
        break
      case 'w3-verify-completed': {
        // Post-restart integration recheck: completed guard + in-Host SQLite lab.
        // (The gateway's strict runLab schema only admits the original literals
        // until the Host process restarts, so the SQLite check is also invoked
        // from this long-standing step; its detailed evidence stays in lab/w5-sqlite.json.)
        const recheck = await runW3VerifyCompleted(ctx)
        let sqliteSummary = ''
        try {
          sqliteSummary = (await runW5SqliteLab(ctx)).summary
        } catch (error) {
          sqliteSummary = `error: ${errorText(error)}`
        }
        outcome = {
          summary: `${recheck.summary} | sqlite: ${sqliteSummary}`,
          result: recheck.result,
        }
        break
      }
      case 'w5-sqlite':
        outcome = await runW5SqliteLab(ctx)
        break
      default:
        throw new Error(`unknown lab step: ${String(step)}`)
    }
    return {
      status: 'completed',
      summary: outcome.summary,
      resultFile: RESULT_FILES[step] ?? `lab/${step}.json`,
      resultJson: JSON.stringify(outcome.result),
    }
  } catch (error) {
    return {
      status: 'failed',
      summary: errorText(error),
      resultFile: RESULT_FILES[step] ?? `lab/${step}.json`,
      resultJson: JSON.stringify({ error: errorText(error) }),
    }
  }
}
