/**
 * Disposable P2 foundation Host check bundle (not part of the product package).
 *
 * On activation it exercises the product's real rc.2 Host adapter primitives
 * against the running DSH Desktop Host: workspace list/register/main-directory,
 * link-escape rejection, separated Session create + read-only enclosure
 * preparation, Session list/state and read-only recheck. It writes a
 * sanitized result under `$DSH_HOME/probes/p2-foundation/` and never deletes
 * user data. The product `foundation-plugin-runtime` change uses it as the
 * rc.2 evidence source; it is excluded from the product `files` whitelist.
 */
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  createFoundationHostAdapter,
  provisionFoundationSession,
  resolveHostServices,
  verifyEnclosure,
} from '../../dist/plugin/host/index.js'
import { createCapabilityReport } from '../../dist/shared/capability-report.js'

const OUT_DIR = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'probes', 'p2-foundation')

function candidateReport(hostVersion) {
  const base = createCapabilityReport()
  return {
    ...base,
    hostVersion,
    basis: 'p2-foundation',
    capabilities: base.capabilities.map((entry) =>
      entry.key === 'host.environment' || entry.key === 'host.sessions'
        ? {
            ...entry,
            status: 'yes',
            evidenceRefs: ['docs/development/P2-FOUNDATION-REPORT.md'],
            limits: [
              'rc.2 foundation check (candidate report supplied by the disposable verification bundle).',
            ],
          }
        : entry
    ),
  }
}

function errorText(error) {
  const message =
    typeof error === 'object' && error !== null
      ? (error.message ?? error.code ?? '')
      : String(error)
  return String(message).slice(0, 200)
}

export async function apply(ctx) {
  const runId = new Date().toISOString().replace(/[:.]/g, '-')
  const services = resolveHostServices(ctx)
  const facts = services.facts
  const adapter = createFoundationHostAdapter(services, candidateReport('0.4.0-rc.2'))
  const out = {
    schemaVersion: 1,
    runId,
    capturedAt: new Date().toISOString(),
    host: {
      dshVersion: facts.dshVersion,
      platform: facts.platform,
      arch: facts.arch,
      node: facts.node,
      electron: facts.electron,
    },
    services: {
      workspaceRegistry: services.workspaceRegistry !== undefined,
      sessionController: services.sessionController !== undefined,
      workingDirectory: services.workingDirectory !== undefined,
      permissionPresets: services.permissionPresets !== undefined,
      sandboxPolicy: services.sandboxPolicy !== undefined,
    },
    steps: {},
  }
  const step = async (name, fn) => {
    try {
      out.steps[name] = await fn()
    } catch (error) {
      out.steps[name] = { error: errorText(error) }
    }
  }
  try {
    const workspaceDir = join(OUT_DIR, 'workspace')
    mkdirSync(join(workspaceDir, 'nodes', 'node-p2-foundation-check', 'agent', 'artifacts'), {
      recursive: true,
    })
    mkdirSync(join(workspaceDir, 'nodes', 'node-p2-foundation-check', 'agent', 'work'), {
      recursive: true,
    })
    mkdirSync(join(workspaceDir, 'nodes', 'node-p2-foundation-check', 'inputs'), {
      recursive: true,
    })

    let workspaceId = null
    await step('listWorkspacesBefore', async () => {
      const result = await adapter.listWorkspaces()
      return result.ok
        ? { ok: true, count: result.value.length }
        : { ok: false, code: result.error.code }
    })
    await step('registerWorkspace', async () => {
      const result = await adapter.registerWorkspace(
        workspaceDir,
        'Decision Flow P2 foundation check'
      )
      if (!result.ok) return { ok: false, code: result.error.code }
      workspaceId = result.value.workspaceId
      return {
        ok: true,
        created: result.value.created,
        hasMainDirectory: result.value.hasMainDirectory,
        sessionCount: result.value.sessionCount,
      }
    })
    if (workspaceId === null)
      throw new Error('workspace registration did not produce a workspace id')
    out.workspaceId = workspaceId
    await step('workspaceMainDirectoryMatches', () => {
      const result = adapter.workspaceMainDirectory(workspaceId)
      if (!result.ok) return { ok: false, code: result.error.code }
      return {
        ok: true,
        matches:
          realpathSync(result.value).toLowerCase() === realpathSync(workspaceDir).toLowerCase(),
      }
    })
    await step('enclosureLinkRejected', () => {
      const outside = join(OUT_DIR, 'outside-target')
      mkdirSync(outside, { recursive: true })
      const link = join(workspaceDir, 'nodes', 'link-escape')
      if (!existsSync(link)) symlinkSync(outside, link, 'junction')
      const check = verifyEnclosure(workspaceDir, ['nodes', 'link-escape'])
      return { rejected: !check.ok, reason: check.ok ? null : check.reason }
    })
    let sessionId = null
    await step('provisionSession', async () => {
      const outcome = await provisionFoundationSession(adapter, {
        workspaceId,
        suggestedSessionId: null,
        agentPreset: null,
        authorizedRoot: workspaceDir,
        enclosureSegments: ['nodes', 'node-p2-foundation-check', 'agent'],
      })
      sessionId = outcome.sessionId
      if (outcome.status === 'ready') {
        const p = outcome.preparation
        return {
          status: outcome.status,
          sessionId: outcome.sessionId,
          created: outcome.created,
          enclosureLabel: p.enclosureLabel,
          readOnlyApplied: p.readOnlyApplied,
          readOnlyVerified: p.readOnlyVerified,
          workingDirectoryVerified: p.workingDirectoryVerified,
          sandboxRootVerified: p.sandboxRootVerified,
          promptSent: p.promptSent,
        }
      }
      return {
        status: outcome.status,
        sessionId: outcome.sessionId,
        created: outcome.created,
        stage: outcome.stage,
        reason: outcome.reason,
        preparation: outcome.preparation,
      }
    })
    await step('listSessionsAfter', async () => {
      const result = await adapter.listSessions()
      if (!result.ok) return { ok: false, code: result.error.code }
      const found = result.value.find((item) => item.sessionId === sessionId) ?? null
      return { ok: true, total: result.value.length, sessionListed: found !== null, session: found }
    })
    await step('readSessionState', async () => {
      if (sessionId === null) return { ok: false, code: 'NO_SESSION' }
      const result = await adapter.readSessionState(sessionId)
      return result.ok ? { ok: true, state: result.value } : { ok: false, code: result.error.code }
    })
    await step('applyReadOnlyOnExisting', async () => {
      if (sessionId === null) return { ok: false, code: 'NO_SESSION' }
      const result = await adapter.applyReadOnly(sessionId)
      if (!result.ok) return { ok: false, code: result.error.code }
      return {
        ok: true,
        alreadyReadOnlyVerified: result.value === null,
        notReadyReason: result.value === null ? null : result.value.reason,
      }
    })
    await step('prepareRecheck', async () => {
      if (sessionId === null) return { ok: false, code: 'NO_SESSION' }
      const result = await adapter.prepareExistingSession({
        sessionId,
        authorizedRoot: workspaceDir,
        enclosureSegments: ['nodes', 'node-p2-foundation-check', 'agent'],
      })
      if (!result.ok) return { ok: false, code: result.error.code }
      if (!result.value.ready) return { ok: false, ready: false, reason: result.value.reason }
      return {
        ok: true,
        ready: true,
        enclosureLabel: result.value.enclosureLabel,
        readOnlyVerified: result.value.readOnlyVerified,
        workingDirectoryVerified: result.value.workingDirectoryVerified,
        sandboxRootVerified: result.value.sandboxRootVerified,
      }
    })
  } catch (error) {
    out.fatal = errorText(error)
  }
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, `host-check-${runId}.json`), JSON.stringify(out, null, 2))
  writeFileSync(join(OUT_DIR, 'host-check-latest.json'), JSON.stringify(out, null, 2))
}
