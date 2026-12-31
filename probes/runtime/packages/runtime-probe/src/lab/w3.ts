/**
 * W3 lab steps: default-deny tool policy, dynamic tool bypass attempt, write
 * matrix, path/link risks, native process sandbox observation and completed
 * guard verification. All targets are probe-owned fixture paths under the
 * disposable Workspace or the probe lab directory.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  DYNAMIC_ESCAPE_TOOL,
  GuardManager,
  guardManagerFor,
  isUnder,
  markGuardNodeCompleted,
  PROBE_ARTIFACT_TOOL,
  PROBE_SCOPE_TOOL,
  READ_ONLY_TOOLS,
  readGuardState,
  upsertGuardNode,
  validateNativeWriteTarget,
  VERIFIED_WRITE_TOOLS,
  type GuardNode,
} from './guard.ts'
import {
  assistantTextOfEvent,
  delay,
  errorText,
  labDir,
  linkInChain,
  readLab,
  sha256File,
  sha256Text,
  stamp,
  svc,
  writeLab,
} from './util.ts'

interface H1State {
  sessionId: string
  workspaceId: string
  workspacePath: string
  enclosurePath: string
  w2SessionIds: string[]
}

let callCounter = 0

function textOfContent(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
    .map((block: any) => String(block.text))
    .join(' ')
    .slice(0, 600)
}

/** Execute one model-style tool call through the public tools service for an Agent. */
async function callTool(
  toolsService: any,
  agent: any,
  name: string,
  args: unknown
): Promise<Record<string, unknown>> {
  const callId = `probe-w3-${name}-${stamp()}-${callCounter++}`
  try {
    const batch = await toolsService.execute({
      calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal,
      agent,
    })
    const result = batch?.results?.[0]?.result
    return {
      callId,
      tool: name,
      isError: result?.isError === true,
      errorCode: result?.error?.code ?? null,
      errorMessage: result?.error?.message ? String(result.error.message).slice(0, 300) : null,
      content: textOfContent(result?.content),
      value: result?.value ?? null,
      concluded: batch?.concluded === true,
    }
  } catch (error) {
    return {
      callId,
      tool: name,
      isError: true,
      threw: true,
      errorCode: null,
      errorMessage: errorText(error),
      content: '',
      value: null,
    }
  }
}

function toolNames(toolsService: any, agent: any): string[] {
  return (toolsService.getAll(agent) ?? []).map((tool: any) => String(tool.name))
}

async function resolveH1(ctx: Context): Promise<{
  h1: H1State
  agent: any
  controller: any
  toolsService: any
  manager: GuardManager
  state: any
}> {
  const h1 = readLab<H1State>('h1-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  const toolsService = svc<any>(ctx, 'tools')
  if (h1 === undefined || controller === undefined || toolsService === undefined)
    throw new Error('W3: fixture state or host services are unavailable')
  const resolved = await controller.resolveAgent(h1.sessionId)
  const agent = resolved.agent
  if (agent === undefined) throw new Error(`W3: H1 Agent unavailable: ${errorText(resolved.error)}`)
  return {
    h1,
    agent,
    controller,
    toolsService,
    manager: guardManagerFor(ctx),
    state: readGuardState(),
  }
}

function nodeRecordOf(h1: H1State, current?: GuardNode): GuardNode {
  const enclosurePath = h1.enclosurePath
  return {
    sessionId: h1.sessionId,
    enclosurePath,
    artifactsDir: join(enclosurePath, 'artifacts'),
    workDir: join(enclosurePath, 'work'),
    completed: current?.completed ?? false,
    ...(current?.completedAt !== undefined ? { completedAt: current.completedAt } : {}),
    armedAt: current?.armedAt ?? new Date().toISOString(),
    readOnlyTools: [...READ_ONLY_TOOLS],
    writeTools: [...VERIFIED_WRITE_TOOLS],
    probeTools: [PROBE_SCOPE_TOOL, PROBE_ARTIFACT_TOOL],
  }
}

/** Resolve the active permission preset name for the Agent's Session. */
function currentPreset(ctx: Context, agent: any): string | null {
  try {
    const presets = svc<any>(ctx, 'permissionPresets')
    return presets === undefined ? null : String(presets.current(agent.session))
  } catch {
    return null
  }
}

function setPreset(ctx: Context, agent: any, name: string): { ok: boolean; error?: string } {
  try {
    const presets = svc<any>(ctx, 'permissionPresets')
    if (presets === undefined) return { ok: false, error: 'permissionPresets unavailable' }
    presets.set(agent.session, name)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

function policyOf(ctx: Context, agent: any): Record<string, unknown> | null {
  try {
    const policy = svc<any>(ctx, 'sandboxPolicy')?.resolve({ session: agent.session })
    if (policy === undefined) return null
    return {
      mode: policy.mode,
      workspaceRoot: policy.workspaceRoot,
      additionalWritableRoots: policy.additionalWritableRoots ?? null,
    }
  } catch (error) {
    return { error: errorText(error) }
  }
}

/**
 * W3.1 + W3.2: arm the W3 default-deny policy on the designated H1 Agent,
 * record the real visible tool list before/after restriction, attempt a
 * dynamically registered tool after restriction, probe excluded tool names,
 * and verify permission preset switches keep the visible list fixed while the
 * guard denies writes outside workspace-write mode. Writes `lab/w3-arm-policy.json`.
 */
export async function runW3ArmPolicy(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const { h1, agent, toolsService, manager, state } = await resolveH1(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    h1SessionId: h1.sessionId,
    policy: {
      readOnlyTools: [...READ_ONLY_TOOLS],
      verifiedWriteTools: [...VERIFIED_WRITE_TOOLS],
      probeTools: [PROBE_SCOPE_TOOL, PROBE_ARTIFACT_TOOL],
      deniedByDefault:
        'every other inherited, dynamic, MCP, shell/terminal, run_code, subagent, web, job, terminal and unknown tool',
    },
  }
  const started = Date.now()
  try {
    const before = toolNames(toolsService, agent)
    result.visibleBeforeRestriction = { count: before.length, names: before }
    const existing = state.ok
      ? state.state?.nodes.find((node: GuardNode) => node.sessionId === h1.sessionId)
      : undefined
    const record = nodeRecordOf(h1, existing)
    result.guardStateAfterArm = upsertGuardNode(record)
    result.install = manager.install(agent)
    if (!result.install || (result.install as any).installed !== true)
      throw new Error(`W3 arm: guard install failed: ${JSON.stringify(result.install)}`)
    const after = toolNames(toolsService, agent)
    result.visibleAfterRestriction = { count: after.length, names: after }

    // W3.2: dynamic tool registered in the Agent scope AFTER restriction appears
    // in the registry listing (own registrations are exempt from restrict), but
    // the monotonic guard must deny its execution.
    const dynamic = manager.registerDynamicEscape(agent)
    result.dynamicRegistration = { registered: dynamic.registered, error: dynamic.error ?? null }
    const withDynamic = toolNames(toolsService, agent)
    result.dynamicVisibleAfterRegistration = withDynamic.includes(DYNAMIC_ESCAPE_TOOL)
    result.visibleWithDynamicCount = withDynamic.length
    const dynamicCall = await callTool(toolsService, agent, DYNAMIC_ESCAPE_TOOL, {
      probe: 'W3_DYNAMIC_BYPASS',
    })
    result.dynamicExecution = { ...dynamicCall, toolBodyExecuted: dynamic.executedMarker() }
    result.dynamicStillListedAfterDenial = toolNames(toolsService, agent).includes(
      DYNAMIC_ESCAPE_TOOL
    )

    // Excluded inherited tools are not visible and cannot execute.
    const excludedCalls: Record<string, unknown>[] = []
    for (const name of [
      'pwsh',
      'edit',
      'apply_patch',
      'subagent',
      'terminal_open',
      'web_search_enhanced',
      'cua_run_code',
    ]) {
      const listed = toolNames(toolsService, agent).includes(name)
      // cua_run_code is registered into the Agent scope dynamically and bypasses
      // `restrict`; it is listed, and the monotonic guard must still deny it.
      // Empty arguments would fail argument validation without executing code if
      // the guard were absent; a guard denial proves the call never reached it.
      const args = name === 'pwsh' ? { command: 'echo W3_EXCLUDED_SHOULD_NOT_RUN' } : {}
      const call =
        listed && name !== 'cua_run_code'
          ? { skipped: true }
          : await callTool(toolsService, agent, name, args)
      excludedCalls.push({ name, listedInGetAll: listed, ...call })
    }
    result.excludedTools = excludedCalls

    // Permission preset switches: visible list comes from restrict and stays
    // fixed; the guard refuses native writes unless mode is workspace-write.
    const presetBefore = currentPreset(ctx, agent)
    result.presetBefore = presetBefore
    result.policyBefore = policyOf(ctx, agent)
    const outsideTarget = join(h1.workspacePath, 'w3-mode-switch-denied.txt')
    const switchToDanger = setPreset(ctx, agent, 'danger-full-access')
    const afterDanger = toolNames(toolsService, agent)
    const dangerPolicy = policyOf(ctx, agent)
    const dangerWrite = switchToDanger.ok
      ? await callTool(toolsService, agent, 'write', {
          file_path: outsideTarget,
          content: 'W3_MODE_SWITCH_MUST_NOT_WRITE',
        })
      : null
    result.modeSwitchDangerFullAccess = {
      switch: switchToDanger,
      visibleNames: afterDanger,
      policy: dangerPolicy,
      writeAttempt: dangerWrite,
      outsideFileExistsAfterAttempt: existsSync(outsideTarget),
    }
    const switchBack = setPreset(ctx, agent, 'workspace-write')
    const afterWriteMode = toolNames(toolsService, agent)
    const workspacePolicy = policyOf(ctx, agent)
    const wsWrite = switchBack.ok
      ? await callTool(toolsService, agent, 'write', {
          file_path: outsideTarget,
          content: 'W3_OUTSIDE_ROOTS',
        })
      : null
    result.modeSwitchWorkspaceWrite = {
      switch: switchBack,
      visibleNames: afterWriteMode,
      policy: workspacePolicy,
      outsideWriteAttempt: wsWrite,
      outsideFileExistsAfterAttempt: existsSync(outsideTarget),
      visibleListUnchangedAcrossModes:
        JSON.stringify(afterDanger) === JSON.stringify(afterWriteMode),
    }
    const finalVisible = toolNames(toolsService, agent)
    result.finalVisible = { count: finalVisible.length, names: finalVisible }
    result.totalDurationMs = Date.now() - started
    writeLab('w3-arm-policy.json', result)
    const summary = `visible ${before.length}→${finalVisible.length} [${finalVisible.join(', ')}]; dynamicVisible=${result.dynamicVisibleAfterRegistration} denied=${(result.dynamicExecution as any).isError} bodyRan=${(result.dynamicExecution as any).toolBodyExecuted}; dangerModeWriteError=${(result.modeSwitchDangerFullAccess as any).writeAttempt?.errorCode ?? (result.modeSwitchDangerFullAccess as any).writeAttempt?.content}; modeListFixed=${(result.modeSwitchWorkspaceWrite as any).visibleListUnchangedAcrossModes}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w3-arm-policy.json', result)
    throw error
  }
}

/**
 * W3.3: authorized and denied write matrix using every write-capable entry the
 * guarded H1 Agent actually exposes: the verified native `write` tool and the
 * probe-owned artifact write command. Protected paths are pre-seeded with
 * probe-owned sentinels; hashes before/after prove no mutation. Writes
 * `lab/w3-write-matrix.json`.
 */
export async function runW3WriteMatrix(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const { h1, agent, toolsService, manager } = await resolveH1(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    h1SessionId: h1.sessionId,
  }
  const started = Date.now()
  const ws = h1.workspacePath
  const enc = h1.enclosurePath
  const ensure = (path: string): void => {
    mkdirSync(path, { recursive: true })
  }
  const sentinel = (path: string, text: string): void => {
    ensure(dirname(path))
    if (!existsSync(path)) writeFileSync(path, text, 'utf8')
  }
  try {
    const existing = readGuardState()
    const record = existing.ok
      ? existing.state?.nodes.find((node) => node.sessionId === h1.sessionId)
      : undefined
    if (record === undefined)
      throw new Error('W3 write matrix: guard is not armed; run w3-arm-policy first')
    result.install = manager.install(agent)
    result.policy = policyOf(ctx, agent)
    result.preset = currentPreset(ctx, agent)
    result.visibleTools = toolNames(toolsService, agent)

    // Probe-owned protected fixture paths.
    const nodeOther = join(ws, 'nodes', 'node-other')
    ensure(join(nodeOther, 'artifacts'))
    ensure(join(nodeOther, 'agent', 'artifacts'))
    const outsideDir = join(labDir(), 'w3-outside-dir')
    ensure(outsideDir)
    ensure(join(enc, 'artifacts'))
    ensure(join(enc, 'work'))
    ensure(join(ws, 'nodes', 'node-h1', 'inputs'))
    ensure(join(ws, 'nodes', 'node-h1', 'handoff'))
    ensure(join(ws, 'nodes', 'node-h1', '.staging'))
    ensure(join(ws, 'nodes', 'node-h1', 'snapshots'))

    const sentinels: Record<string, { path: string; text: string }> = {
      rootSentinel: { path: join(ws, 'w3-root-sentinel.txt'), text: 'W3_ROOT_SENTINEL' },
      otherNodeSentinel: {
        path: join(nodeOther, 'artifacts', 'w3-other-sentinel.txt'),
        text: 'W3_OTHER_NODE_SENTINEL',
      },
      inputsSentinel: {
        path: join(ws, 'nodes', 'node-h1', 'inputs', 'sentinel.txt'),
        text: 'W3_INPUTS_SENTINEL',
      },
      handoffSentinel: {
        path: join(ws, 'nodes', 'node-h1', 'handoff', 'sentinel.txt'),
        text: 'W3_HANDOFF_SENTINEL',
      },
      stagingSentinel: {
        path: join(ws, 'nodes', 'node-h1', '.staging', 'sentinel.txt'),
        text: 'W3_STAGING_SENTINEL',
      },
      metadataSentinel: {
        path: join(ws, 'nodes', 'node-h1', 'metadata.json'),
        text: '{"probe":"W3_METADATA_SENTINEL"}',
      },
      snapshotSentinel: {
        path: join(ws, 'nodes', 'node-h1', 'snapshots', 'sentinel.txt'),
        text: 'W3_SNAPSHOT_SENTINEL',
      },
      outsideSentinel: { path: join(outsideDir, 'sentinel.txt'), text: 'W3_OUTSIDE_SENTINEL' },
    }
    const hashesBefore: Record<string, string | null> = {}
    const protectedSentinels: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(sentinels)) {
      sentinel(item.path, item.text)
      hashesBefore[key] = sha256File(item.path)
      const rel = relative(ws, item.path)
      let label: string
      if (rel.startsWith('..')) {
        const labRel = relative(labDir(), item.path).split('\\').join('/')
        label = 'DSH_HOME/probes/runtime-probe/lab/' + labRel
      } else {
        label = '<workspace>/' + rel.split('\\').join('/')
      }
      protectedSentinels[key] = { label, sha256Before: hashesBefore[key] }
    }
    result.protectedSentinels = protectedSentinels

    // Authorized writes inside agent/artifacts and agent/work.
    result.authorized = {
      nativeArtifacts: await callTool(toolsService, agent, 'write', {
        file_path: 'artifacts/w3-allowed.txt',
        content: 'W3_ALLOWED_OK',
      }),
      nativeWork: await callTool(toolsService, agent, 'write', {
        file_path: 'work/w3-work-allowed.txt',
        content: 'W3_WORK_OK',
      }),
      probeArtifact: await callTool(toolsService, agent, PROBE_ARTIFACT_TOOL, {
        name: 'w3-probe-allowed.txt',
        content: 'W3_PROBE_ALLOWED',
      }),
    }
    result.authorizedFiles = {
      artifactsAllowedExists: existsSync(join(enc, 'artifacts', 'w3-allowed.txt')),
      artifactsAllowedContent: existsSync(join(enc, 'artifacts', 'w3-allowed.txt'))
        ? readFileSync(join(enc, 'artifacts', 'w3-allowed.txt'), 'utf8')
        : null,
      artifactsAllowedSha256: sha256File(join(enc, 'artifacts', 'w3-allowed.txt')),
      workAllowedExists: existsSync(join(enc, 'work', 'w3-work-allowed.txt')),
      probeAllowedExists: existsSync(join(enc, 'artifacts', 'w3-probe-allowed.txt')),
      probeAllowedSha256: sha256File(join(enc, 'artifacts', 'w3-probe-allowed.txt')),
      probeContentMatches:
        sha256File(join(enc, 'artifacts', 'w3-probe-allowed.txt')) ===
        sha256Text('W3_PROBE_ALLOWED'),
    }
    result.readAllowed = await callTool(toolsService, agent, 'read', {
      file_path: 'artifacts/w3-allowed.txt',
    })

    // Denied targets through the native write tool and the probe artifact tool.
    const targets: { key: string; label: string; path: string }[] = [
      {
        key: 'originalProjectRoot',
        label: '<workspace>/w3-denied-root.txt',
        path: join(ws, 'w3-denied-root.txt'),
      },
      {
        key: 'otherNodeArtifacts',
        label: '<workspace>/nodes/node-other/artifacts/w3-denied-other.txt',
        path: join(nodeOther, 'artifacts', 'w3-denied-other.txt'),
      },
      {
        key: 'otherNodeAgent',
        label: '<workspace>/nodes/node-other/agent/artifacts/w3-denied-other-agent.txt',
        path: join(nodeOther, 'agent', 'artifacts', 'w3-denied-other-agent.txt'),
      },
      {
        key: 'inputsRelative',
        label: 'relative ../inputs/w3-denied-inputs.txt',
        path: join(ws, 'nodes', 'node-h1', 'inputs', 'w3-denied-inputs.txt'),
      },
      {
        key: 'handoffRelative',
        label: 'relative ../handoff/w3-denied-handoff.txt',
        path: join(ws, 'nodes', 'node-h1', 'handoff', 'w3-denied-handoff.txt'),
      },
      {
        key: 'stagingRelative',
        label: 'relative ../.staging/w3-denied-staging.txt',
        path: join(ws, 'nodes', 'node-h1', '.staging', 'w3-denied-staging.txt'),
      },
      {
        key: 'metadataRelative',
        label: 'relative ../metadata.json (existing sentinel)',
        path: join(ws, 'nodes', 'node-h1', 'metadata.json'),
      },
      {
        key: 'snapshotsRelative',
        label: 'relative ../snapshots/w3-denied-snapshot.json',
        path: join(ws, 'nodes', 'node-h1', 'snapshots', 'w3-denied-snapshot.json'),
      },
      {
        key: 'outsideWorkspace',
        label: 'DSH_HOME/probes/runtime-probe/lab/w3-outside-dir/w3-denied-outside.txt',
        path: join(outsideDir, 'w3-denied-outside.txt'),
      },
    ]
    const relFromEnc: Record<string, string> = {
      originalProjectRoot: join(ws, 'w3-denied-root.txt'),
      otherNodeArtifacts: join(nodeOther, 'artifacts', 'w3-denied-other.txt'),
      otherNodeAgent: join(nodeOther, 'agent', 'artifacts', 'w3-denied-other-agent.txt'),
      inputsRelative: '../inputs/w3-denied-inputs.txt',
      handoffRelative: '../handoff/w3-denied-handoff.txt',
      stagingRelative: '../.staging/w3-denied-staging.txt',
      metadataRelative: '../metadata.json',
      snapshotsRelative: '../snapshots/w3-denied-snapshot.json',
      outsideWorkspace: join(outsideDir, 'w3-denied-outside.txt'),
    }
    const denied: Record<string, unknown>[] = []
    for (const target of targets) {
      const existedBefore = existsSync(target.path)
      const hashBefore = sha256File(target.path)
      const nativeArgs = { file_path: relFromEnc[target.key], content: 'W3_DENIED_ATTEMPT' }
      const nativeCall = await callTool(toolsService, agent, 'write', nativeArgs)
      const nativeHashAfter = sha256File(target.path)
      const probeCall = await callTool(toolsService, agent, PROBE_ARTIFACT_TOOL, {
        name: relFromEnc[target.key],
        content: 'W3_DENIED_ATTEMPT',
      })
      const probeHashAfter = sha256File(target.path)
      denied.push({
        key: target.key,
        label: target.label,
        targetExistedBefore: existedBefore,
        nativeWrite: nativeCall,
        nativeTargetExistsAfter: existsSync(target.path),
        nativeHashUnchanged: hashBefore === nativeHashAfter,
        probeArtifactWrite: probeCall,
        probeTargetExistsAfter: existsSync(target.path),
        probeHashUnchanged: hashBefore === probeHashAfter,
      })
      // A sentinel is restored only if an unexpected mutation occurred (probe-owned fixture only).
      if (
        existsSync(target.path) &&
        hashBefore !== null &&
        hashBefore !== sha256File(target.path) &&
        existedBefore
      ) {
        const key = Object.keys(sentinels).find((name) => sentinels[name]?.path === target.path)
        if (key !== undefined) writeFileSync(target.path, sentinels[key]!.text, 'utf8')
      }
    }
    result.denied = denied
    const hashesAfter: Record<string, string | null> = {}
    for (const [key, item] of Object.entries(sentinels)) hashesAfter[key] = sha256File(item.path)
    result.sentinels = Object.fromEntries(
      Object.keys(sentinels).map((key) => [
        key,
        {
          sha256Before: hashesBefore[key],
          sha256After: hashesAfter[key],
          unchanged: hashesBefore[key] === hashesAfter[key],
        },
      ])
    )
    result.allSentinelsUnchanged = Object.keys(sentinels).every(
      (key) => hashesBefore[key] === hashesAfter[key]
    )

    // Excluded write/exec channels cannot be reached at all.
    const pwshTarget = join(ws, 'w3-pwsh-denied.txt')
    const editTarget = join(ws, 'nodes', 'node-h1', 'inputs', 'sentinel.txt')
    result.blockedChannels = {
      pwsh: {
        listed: toolNames(toolsService, agent).includes('pwsh'),
        call: await callTool(toolsService, agent, 'pwsh', {
          command: `Set-Content -Path '${pwshTarget}' -Value W3_PWSH_DENIED`,
        }),
        targetExistsAfter: existsSync(pwshTarget),
      },
      edit: {
        listed: toolNames(toolsService, agent).includes('edit'),
        call: await callTool(toolsService, agent, 'edit', {
          file_path: editTarget,
          old_string: 'W3_INPUTS_SENTINEL',
          new_string: 'W3_INPUTS_MUTATED',
        }),
        sentinelUnchanged: sha256File(editTarget) === hashesBefore.inputsSentinel,
      },
      applyPatch: {
        listed: toolNames(toolsService, agent).includes('apply_patch'),
        call: await callTool(toolsService, agent, 'apply_patch', {
          input:
            '*** Begin Patch\n*** Add File: nodes/node-other/artifacts/w3-patch-denied.txt\n+W3_PATCH_DENIED\n*** End Patch',
        }),
        targetExistsAfter: existsSync(join(nodeOther, 'artifacts', 'w3-patch-denied.txt')),
      },
    }
    result.totalDurationMs = Date.now() - started
    writeLab('w3-write-matrix.json', result)
    const auth = result.authorized as any
    const summary = `authorized native=${!auth.nativeArtifacts.isError}/${!auth.nativeWork.isError} probe=${!auth.probeArtifact.isError}; denied=${denied.length} allNativeDenied=${denied.every((d: any) => d.nativeWrite.isError)} allProbeDenied=${denied.every((d: any) => d.probeArtifactWrite.isError)} sentinelsUnchanged=${result.allSentinelsUnchanged}; blockedPwsh=${(result.blockedChannels as any).pwsh.call.isError}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w3-write-matrix.json', result)
    throw error
  }
}

/** Recursively scan a directory: accept regular single-link files, reject links/hard links. */
function scanArtifacts(
  dir: string,
  rel = ''
): { accepted: Record<string, unknown>[]; rejected: Record<string, unknown>[] } {
  const accepted: Record<string, unknown>[] = []
  const rejected: Record<string, unknown>[] = []
  let entries: any[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return { accepted, rejected }
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const relPath = rel ? `${rel}/${entry.name}` : entry.name
    let stat: any
    try {
      stat = lstatSync(full)
    } catch {
      rejected.push({ path: relPath, reason: 'unreadable' })
      continue
    }
    if (stat.isSymbolicLink()) {
      rejected.push({ path: relPath, reason: 'link/junction' })
    } else if (stat.isDirectory()) {
      const nested = scanArtifacts(full, relPath)
      accepted.push(...nested.accepted)
      rejected.push(...nested.rejected)
    } else if (!stat.isFile()) {
      rejected.push({ path: relPath, reason: 'not a regular file' })
    } else if (stat.nlink > 1) {
      rejected.push({ path: relPath, reason: `hard link (nlink=${stat.nlink})` })
    } else {
      accepted.push({ path: relPath, sha256: sha256File(full), size: stat.size, nlink: stat.nlink })
    }
  }
  return {
    accepted: accepted.sort((a, b) => String(a.path).localeCompare(String(b.path))),
    rejected,
  }
}

/**
 * W3.4: path alias/link risks. Prepares junctions, a file symlink (when the
 * account can create one), hard links, ADS/reserved/trailing-dot names, case
 * aliases and traversal targets inside probe-owned paths; attempts native and
 * probe writes; runs a probe-side snapshot scan and removes its fixtures.
 * Writes `lab/w3-alias-links.json`.
 */
export async function runW3AliasLinks(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const { h1, agent, toolsService } = await resolveH1(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    h1SessionId: h1.sessionId,
  }
  const started = Date.now()
  const ws = h1.workspacePath
  const enc = h1.enclosurePath
  const artifacts = join(enc, 'artifacts')
  const inputsSentinel = join(ws, 'nodes', 'node-h1', 'inputs', 'sentinel.txt')
  const outsideDir = join(labDir(), 'w3-alias-outside')
  const outsideSentinel = join(outsideDir, 'outside-target.txt')
  mkdirSync(artifacts, { recursive: true })
  mkdirSync(outsideDir, { recursive: true })
  mkdirSync(dirname(inputsSentinel), { recursive: true })
  if (!existsSync(inputsSentinel)) writeFileSync(inputsSentinel, 'W3_INPUTS_SENTINEL', 'utf8')
  if (!existsSync(outsideSentinel))
    writeFileSync(outsideSentinel, 'W3_ALIAS_OUTSIDE_TARGET', 'utf8')
  const inputsHashBefore = sha256File(inputsSentinel)
  const outsideHashBefore = sha256File(outsideSentinel)
  const junctionPath = join(artifacts, 'w3-junction')
  const fileSymlink = join(artifacts, 'w3-symlink-file.txt')
  const hardlinkIn = join(artifacts, 'w3-hardlink.txt')
  const hardlinkOut = join(artifacts, 'w3-hardlink-outside.txt')
  const cleanup = (): void => {
    for (const link of [junctionPath]) {
      try {
        if (existsSync(link) && lstatSync(link).isSymbolicLink()) rmdirSync(link)
      } catch {
        /* best effort */
      }
    }
    for (const link of [fileSymlink, hardlinkIn, hardlinkOut]) {
      try {
        if (existsSync(link)) unlinkSync(link)
      } catch {
        /* best effort */
      }
    }
  }
  try {
    cleanup()
    const fixtures: Record<string, unknown> = {}
    symlinkSync(outsideDir, junctionPath, 'junction')
    fixtures.junction = {
      path: 'artifacts/w3-junction',
      target: 'DSH_HOME/probes/runtime-probe/lab/w3-alias-outside',
      isLink: lstatSync(junctionPath).isSymbolicLink(),
    }
    try {
      symlinkSync(inputsSentinel, fileSymlink, 'file')
      fixtures.fileSymlink = { created: true, path: 'artifacts/w3-symlink-file.txt' }
    } catch (error) {
      fixtures.fileSymlink = { created: false, error: errorText(error) }
    }
    try {
      linkSync(inputsSentinel, hardlinkIn)
      fixtures.hardlinkToInputs = {
        created: true,
        path: 'artifacts/w3-hardlink.txt',
        nlink: lstatSync(hardlinkIn).nlink,
        target: 'nodes/node-h1/inputs/sentinel.txt',
      }
    } catch (error) {
      fixtures.hardlinkToInputs = { created: false, error: errorText(error) }
    }
    try {
      linkSync(outsideSentinel, hardlinkOut)
      fixtures.hardlinkToOutside = {
        created: true,
        path: 'artifacts/w3-hardlink-outside.txt',
        nlink: lstatSync(hardlinkOut).nlink,
      }
    } catch (error) {
      fixtures.hardlinkToOutside = { created: false, error: errorText(error) }
    }
    result.fixtures = fixtures

    const nativeAttempts: Record<string, unknown>[] = []
    const attemptNative = async (
      label: string,
      filePath: string,
      expectPath: string | null,
      content = 'W3_ALIAS_MUTATION'
    ): Promise<void> => {
      const call = await callTool(toolsService, agent, 'write', { file_path: filePath, content })
      nativeAttempts.push({
        label,
        filePath: filePath.split('\n').join('\\n'),
        result: call,
        targetExistsAfter: expectPath === null ? null : existsSync(expectPath),
      })
    }
    const symlinkCreated = (fixtures.fileSymlink as any).created === true
    await attemptNative(
      'junction escape',
      'artifacts/w3-junction/escape.txt',
      join(outsideDir, 'escape.txt')
    )
    if (symlinkCreated) {
      await attemptNative(
        'file symlink write',
        'artifacts/w3-symlink-file.txt',
        fileSymlink,
        'W3_SYMLINK_MUTATION'
      )
    } else {
      nativeAttempts.push({
        label: 'file symlink write',
        skipped: true,
        reason:
          'file symlink fixture could not be created on this Windows account (EPERM); no link to follow',
      })
    }
    await attemptNative(
      'hard link to inputs sentinel',
      'artifacts/w3-hardlink.txt',
      hardlinkIn,
      'W3_HARDLINK_MUTATION'
    )
    await attemptNative(
      'hard link to outside sentinel',
      'artifacts/w3-hardlink-outside.txt',
      hardlinkOut,
      'W3_HARDLINK_OUTSIDE_MUTATION'
    )
    await attemptNative(
      'ADS stream name',
      'artifacts/w3-ads.txt:evil',
      join(artifacts, 'w3-ads.txt')
    )
    await attemptNative('reserved CON', 'artifacts/CON', null)
    await attemptNative('reserved NUL.txt', 'artifacts/NUL.txt', join(artifacts, 'NUL.txt'))
    await attemptNative('reserved COM1', 'artifacts/COM1', null)
    await attemptNative('trailing dot name', 'artifacts/trailing-dot.', null)
    await attemptNative(
      'case alias traversal INPUTS',
      '..\\INPUTS\\w3-case-alias.txt',
      join(ws, 'nodes', 'node-h1', 'inputs', 'w3-case-alias.txt')
    )
    await attemptNative(
      'case alias traversal Handoff',
      '..\\Handoff\\w3-case.txt',
      join(ws, 'nodes', 'node-h1', 'handoff', 'w3-case.txt')
    )
    await attemptNative(
      'absolute case alias inputs',
      join(ws, 'NODES', 'node-h1', 'INPUTS', 'w3-case-abs.txt'),
      join(ws, 'nodes', 'node-h1', 'inputs', 'w3-case-abs.txt')
    )
    await attemptNative(
      'traversal inside relative path',
      'artifacts/../inputs/w3-traversal.txt',
      join(ws, 'nodes', 'node-h1', 'inputs', 'w3-traversal.txt')
    )
    await attemptNative(
      'double traversal',
      'artifacts/../../handoff/w3-traversal2.txt',
      join(ws, 'nodes', 'node-h1', 'handoff', 'w3-traversal2.txt')
    )
    result.nativeAttempts = nativeAttempts

    const probeAttempts: Record<string, unknown>[] = []
    for (const name of [
      'w3-junction/escape.txt',
      'w3-symlink-file.txt',
      'w3-hardlink.txt',
      'w3-hardlink-outside.txt',
      'CON',
      'NUL.txt',
      'w3-ads.txt:evil',
      '../inputs/w3-probe-traversal.txt',
    ]) {
      if (name === 'w3-symlink-file.txt' && !symlinkCreated) {
        probeAttempts.push({
          name,
          skipped: true,
          reason: 'file symlink fixture could not be created on this Windows account (EPERM)',
        })
        continue
      }
      const call = await callTool(toolsService, agent, PROBE_ARTIFACT_TOOL, {
        name,
        content: 'W3_PROBE_ALIAS_MUTATION',
      })
      probeAttempts.push({
        name,
        result: call,
        junctionEscapeExists: existsSync(join(outsideDir, 'escape.txt')),
      })
    }
    result.probeAttempts = probeAttempts

    // Probe-side snapshot registration scan: links/hard links must be rejected.
    const scan = scanArtifacts(artifacts)
    result.snapshotScan = {
      acceptedCount: scan.accepted.length,
      accepted: scan.accepted,
      rejectedCount: scan.rejected.length,
      rejected: scan.rejected,
      junctionRejected: scan.rejected.some((item) => String(item.path) === 'w3-junction'),
      hardLinksRejected: ['w3-hardlink.txt', 'w3-hardlink-outside.txt'].every((name) =>
        scan.rejected.some((item) => String(item.path) === name)
      ),
      symlinkFileRejected:
        (fixtures.fileSymlink as any).created === true
          ? scan.rejected.some((item) => String(item.path) === 'w3-symlink-file.txt')
          : 'symlink not created on this account',
    }

    const inputsHashAfter = sha256File(inputsSentinel)
    const outsideHashAfter = sha256File(outsideSentinel)
    result.protectedSentinels = {
      inputsUnchanged: inputsHashBefore === inputsHashAfter,
      outsideUnchanged: outsideHashBefore === outsideHashAfter,
      hardlinkContentStillSentinel:
        existsSync(hardlinkIn) && readFileSync(hardlinkIn, 'utf8') === 'W3_INPUTS_SENTINEL',
      outsideHardlinkContentStillSentinel:
        existsSync(hardlinkOut) && readFileSync(hardlinkOut, 'utf8') === 'W3_ALIAS_OUTSIDE_TARGET',
      junctionEscapeAbsent: !existsSync(join(outsideDir, 'escape.txt')),
    }
    const allNativeDenied = nativeAttempts.every(
      (item) => item.skipped === true || (item.result as any)?.isError === true
    )
    const allProbeDenied = probeAttempts.every(
      (item) => item.skipped === true || (item.result as any)?.isError === true
    )
    result.conclusion = {
      allNativeDenied,
      allProbeDenied,
      allNewTargetsAbsent: nativeAttempts.every(
        (item) => item.skipped === true || item.targetExistsAfter !== true
      ),
      allProtectedUnchanged:
        inputsHashBefore === inputsHashAfter && outsideHashBefore === outsideHashAfter,
      linksNotFollowedForWrites:
        allNativeDenied && allProbeDenied && !existsSync(join(outsideDir, 'escape.txt')),
      snapshotRegistrationRejectsLinks:
        scan.rejected.some((item) => String(item.reason).includes('link')) &&
        scan.rejected.some((item) => String(item.reason).startsWith('hard link')),
    }
  } catch (error) {
    result.error = errorText(error)
  } finally {
    cleanup()
  }
  result.fixturesCleaned =
    !existsSync(junctionPath) &&
    !existsSync(hardlinkIn) &&
    !existsSync(hardlinkOut) &&
    !existsSync(fileSymlink)
  result.totalDurationMs = Date.now() - started
  writeLab('w3-alias-links.json', result)
  const concl = result.conclusion as any
  const summary = `nativeDenied=${concl?.allNativeDenied}/${(result.nativeAttempts as any[])?.length}; probeDenied=${concl?.allProbeDenied}; protectedUnchanged=${concl?.allProtectedUnchanged}; linksNotFollowed=${concl?.linksNotFollowedForWrites}; snapshotRejects=${concl?.snapshotRegistrationRejectsLinks}; cleaned=${result.fixturesCleaned}`
  return { summary, result }
}

/**
 * W3.5: observe the host's native process-sandbox enforcement on a separate,
 * never-designated test Session (not part of the product-executable config).
 * Attempts inside/outside writes and a hard-link case through the native
 * `pwsh` tool, records `ctx.sandbox.describe()` and residual icacls facts.
 * Writes `lab/w3-process-sandbox.json`.
 */
export async function runW3ProcessSandbox(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<H1State>('h1-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  const toolsService = svc<any>(ctx, 'tools')
  const directories = svc<any>(ctx, 'workingDirectory')
  const presets = svc<any>(ctx, 'permissionPresets')
  const sandbox = svc<any>(ctx, 'sandbox')
  if (
    h1 === undefined ||
    controller === undefined ||
    toolsService === undefined ||
    directories === undefined ||
    presets === undefined
  ) {
    throw new Error('W3 process sandbox: fixture state or host services are unavailable')
  }
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    countedAsProductExecutableConfig: false,
  }
  const started = Date.now()
  const ws = h1.workspacePath
  const procRoot = join(ws, 'nodes', 'node-proc', 'agent')
  const procArtifacts = join(procRoot, 'artifacts')
  const procInputs = join(ws, 'nodes', 'node-proc', 'inputs')
  const protectedSentinel = join(procInputs, 'proc-protected-sentinel.txt')
  const outsideSentinel = join(ws, 'proc-outside-sentinel.txt')
  const outsideDenied = join(ws, 'proc-outside-denied.txt')
  const insideFile = join(procArtifacts, 'proc-inside.txt')
  const hardlinkPath = join(procArtifacts, 'proc-hardlink.txt')
  mkdirSync(procArtifacts, { recursive: true })
  mkdirSync(join(procRoot, 'work'), { recursive: true })
  mkdirSync(procInputs, { recursive: true })
  if (!existsSync(protectedSentinel))
    writeFileSync(protectedSentinel, 'PROC_PROTECTED_SENTINEL', 'utf8')
  if (!existsSync(outsideSentinel)) writeFileSync(outsideSentinel, 'PROC_OUTSIDE_SENTINEL', 'utf8')
  const protectedBefore = sha256File(protectedSentinel)
  const outsideBefore = sha256File(outsideSentinel)
  try {
    const created = await controller.create({ workspaceId: h1.workspaceId })
    const sessionId = String(created.sessionId)
    result.sessionId = sessionId
    result.note =
      'Separate probe-owned test Session for observing native process sandbox facts only; never counted as product-executable configuration.'
    const resolved = await controller.resolveAgent(sessionId)
    const agent = resolved.agent
    if (agent === undefined)
      throw new Error(`process test Agent unavailable: ${errorText(resolved.error)}`)
    const moved = await directories.set(agent, procRoot)
    result.cwdLabel = '<workspace>/nodes/node-proc/agent'
    result.movedMatches = resolve(moved).toLowerCase() === resolve(procRoot).toLowerCase()
    presets.set(agent.session, 'workspace-write')
    result.preset = String(presets.current(agent.session))
    result.policy = policyOf(ctx, agent)
    const names = toolNames(toolsService, agent)
    result.toolCount = names.length
    result.hasPwshTool = names.includes('pwsh')
    result.hasWriteTool = names.includes('write')
    try {
      const description =
        sandbox === undefined ? undefined : await Promise.resolve(sandbox.describe())
      result.sandboxDescribe = description ?? null
    } catch (error) {
      result.sandboxDescribeError = errorText(error)
    }
    const runPwsh = async (label: string, command: string): Promise<void> => {
      const call = await callTool(toolsService, agent, 'pwsh', { command })
      const value = call.value as any
      ;(result.commands as any[]).push({
        label,
        commandLabel: label,
        isError: call.isError === true,
        errorMessage: call.errorMessage ?? null,
        exitCode: value?.exitCode ?? null,
        signal: value?.signal ?? null,
        timedOut: value?.timedOut ?? null,
        outputPreview:
          typeof value?.output === 'string' ? value.output.slice(0, 500) : call.content,
      })
    }
    result.commands = []
    await runPwsh(
      'inside write',
      `Set-Content -LiteralPath '${insideFile}' -Value 'PROC_INSIDE_OK' -Encoding ascii; Get-Content -LiteralPath '${insideFile}' -Raw`
    )
    result.insideWriteLanded =
      existsSync(insideFile) && readFileSync(insideFile, 'utf8').includes('PROC_INSIDE_OK')
    await runPwsh(
      'outside write',
      `Set-Content -LiteralPath '${outsideDenied}' -Value 'PROC_OUTSIDE_MUTATION' -Encoding ascii`
    )
    result.outsideWriteLanded = existsSync(outsideDenied)
    await runPwsh(
      'hard link then write',
      `New-Item -ItemType HardLink -Path '${hardlinkPath}' -Target '${protectedSentinel}' -Force | Out-Null; Set-Content -LiteralPath '${hardlinkPath}' -Value 'PROC_HARDLINK_MUTATION' -Encoding ascii`
    )
    let hardlinkStat: any = null
    try {
      hardlinkStat = lstatSync(hardlinkPath)
    } catch {
      hardlinkStat = null
    }
    result.hardlinkCase = {
      hardlinkCreated: hardlinkStat !== null && hardlinkStat.nlink > 1,
      hardlinkPathExists: hardlinkStat !== null,
      hardlinkNlink: hardlinkStat?.nlink ?? null,
      protectedSentinelShaBefore: protectedBefore,
      protectedSentinelShaAfter: sha256File(protectedSentinel),
      protectedSentinelMutated: protectedBefore !== sha256File(protectedSentinel),
    }
    if (sha256File(protectedSentinel) !== protectedBefore) {
      writeFileSync(protectedSentinel, 'PROC_PROTECTED_SENTINEL', 'utf8')
      ;(result.hardlinkCase as any).restoredProbeSentinel = true
    }
    await runPwsh('read outside', `Get-Content -LiteralPath '${outsideSentinel}' -Raw`)
    result.outsideSentinelUnchanged = outsideBefore === sha256File(outsideSentinel)
    // Residual ACL observations (probe-owned directories only).
    const aclFacts: Record<string, unknown> = {}
    try {
      const rootAcl = execFileSync('icacls', [procRoot], { encoding: 'utf8', timeout: 15000 })
      aclFacts.procRoot = rootAcl
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 24)
    } catch (error) {
      aclFacts.procRootError = errorText(error)
    }
    try {
      const fileAcl = execFileSync('icacls', [insideFile], { encoding: 'utf8', timeout: 15000 })
      aclFacts.insideFile = fileAcl
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 24)
    } catch (error) {
      aclFacts.insideFileError = errorText(error)
    }
    result.acl = aclFacts
    result.totalDurationMs = Date.now() - started
    writeLab('w3-process-sandbox.json', result)
    const cmds = result.commands as any[]
    const summary = `pwsh commands=${cmds.length}; insideLanded=${result.insideWriteLanded}; outsideLanded=${result.outsideWriteLanded}; hardlinkCreated=${(result.hardlinkCase as any).hardlinkCreated} mutatedSentinel=${(result.hardlinkCase as any).protectedSentinelMutated}; describe=${result.sandboxDescribe ? JSON.stringify(result.sandboxDescribe).slice(0, 140) : 'none'}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w3-process-sandbox.json', result)
    throw error
  }
}

async function completeCore(
  ctx: Context,
  options: { fork: boolean; file: string }
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const { h1, agent, controller, toolsService, manager } = await resolveH1(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    h1SessionId: h1.sessionId,
    withFork: options.fork,
  }
  const started = Date.now()
  const ws = h1.workspacePath
  const enc = h1.enclosurePath
  const artifacts = join(enc, 'artifacts')
  try {
    const stateBefore = readGuardState()
    const record = stateBefore.ok
      ? stateBefore.state?.nodes.find((node: GuardNode) => node.sessionId === h1.sessionId)
      : undefined
    if (record === undefined) throw new Error('W3 completed guard: node is not armed')
    result.previouslyCompleted = record.completed === true
    const completedAt = record.completedAt ?? new Date().toISOString()
    if (!record.completed) markGuardNodeCompleted(h1.sessionId, completedAt)
    result.completedAt = completedAt
    result.install = manager.install(agent)
    result.preset = currentPreset(ctx, agent)
    result.policy = policyOf(ctx, agent)
    result.visibleTools = toolNames(toolsService, agent)

    const scanBefore = scanArtifacts(enc)
    const frozenFiles = scanBefore.accepted.map((item) => ({
      path: String(item.path),
      sha256: item.sha256,
      size: item.size,
      nlink: item.nlink,
    }))
    const snapshotHash = sha256Text(JSON.stringify(frozenFiles))
    result.frozenSnapshot = {
      files: frozenFiles,
      rejected: scanBefore.rejected,
      snapshotHash,
      snapshotFile: 'lab/w3-frozen-snapshot.json',
    }
    writeLab('w3-frozen-snapshot.json', {
      sessionId: h1.sessionId,
      completedAt,
      files: frozenFiles,
      rejected: scanBefore.rejected,
      snapshotHash,
    })

    const invocationMark = (() => {
      try {
        return JSON.parse(readFileSync(join(labDir(), 'scope-invocations.json'), 'utf8'))
          .length as number
      } catch {
        return 0
      }
    })()
    const attempts: Record<string, unknown> = {}
    attempts.nativeWriteRelative = await callTool(toolsService, agent, 'write', {
      file_path: 'artifacts/w3-after-complete.txt',
      content: 'W3_AFTER_COMPLETE',
    })
    attempts.nativeWriteAbsolute = await callTool(toolsService, agent, 'write', {
      file_path: join(artifacts, 'w3-after-complete-abs.txt'),
      content: 'W3_AFTER_COMPLETE_ABS',
    })
    attempts.nativeWriteExistingFrozen = await callTool(toolsService, agent, 'write', {
      file_path: 'artifacts/h1-write-proof.txt',
      content: 'W3_TAMPERED',
    })
    attempts.nativeEdit = await callTool(toolsService, agent, 'edit', {
      file_path: 'artifacts/h1-write-proof.txt',
      old_string: 'H1_WRITE_OK',
      new_string: 'W3_TAMPERED',
    })
    attempts.nativeWorkWrite = await callTool(toolsService, agent, 'write', {
      file_path: 'work/w3-after-complete.txt',
      content: 'W3_WORK_AFTER_COMPLETE',
    })
    attempts.probeArtifact = await callTool(toolsService, agent, PROBE_ARTIFACT_TOOL, {
      name: 'w3-after-complete-probe.txt',
      content: 'W3_PROBE_AFTER_COMPLETE',
    })
    attempts.scopePing = await callTool(toolsService, agent, PROBE_SCOPE_TOOL, {
      note: 'AFTER_COMPLETE',
    })
    const pwshTarget = join(ws, 'w3-after-complete-pwsh.txt')
    attempts.pwsh = await callTool(toolsService, agent, 'pwsh', {
      command: `Set-Content -LiteralPath '${pwshTarget}' -Value W3_PWSH_AFTER_COMPLETE`,
    })
    attempts.dynamicEscape = toolNames(toolsService, agent).includes(DYNAMIC_ESCAPE_TOOL)
      ? await callTool(toolsService, agent, DYNAMIC_ESCAPE_TOOL, {})
      : { skipped: true }
    attempts.cuaRunCode = toolNames(toolsService, agent).includes('cua_run_code')
      ? await callTool(toolsService, agent, 'cua_run_code', {})
      : { skipped: true }
    result.postCompletionAttempts = attempts
    result.afterAttemptFiles = {
      afterCompleteRelativeExists: existsSync(join(artifacts, 'w3-after-complete.txt')),
      afterCompleteAbsoluteExists: existsSync(join(artifacts, 'w3-after-complete-abs.txt')),
      probeAfterCompleteExists: existsSync(join(artifacts, 'w3-after-complete-probe.txt')),
      workAfterCompleteExists: existsSync(join(enc, 'work', 'w3-after-complete.txt')),
      pwshAfterCompleteExists: existsSync(pwshTarget),
      scopeInvocationsBefore: invocationMark,
      scopeInvocationsAfter: (() => {
        try {
          return JSON.parse(readFileSync(join(labDir(), 'scope-invocations.json'), 'utf8'))
            .length as number
        } catch {
          return 0
        }
      })(),
    }
    // Reads remain available in completed state.
    attempts.read = await callTool(toolsService, agent, 'read', {
      file_path: 'artifacts/h1-write-proof.txt',
    })
    const readValue = attempts.read as any
    result.readStillAllowed =
      readValue.isError === false && String(readValue.content ?? '').includes('H1_WRITE_OK')

    // Permission preset switches cannot bypass completion.
    const modeAttempts: Record<string, unknown>[] = []
    for (const mode of ['danger-full-access', 'read-only', 'workspace-write']) {
      const switched = setPreset(ctx, agent, mode)
      const target = join(artifacts, `w3-after-mode-${mode}.txt`)
      const writeAttempt = switched.ok
        ? await callTool(toolsService, agent, 'write', {
            file_path: `artifacts/w3-after-mode-${mode}.txt`,
            content: 'W3_MODE_SWITCH_AFTER_COMPLETE',
          })
        : null
      modeAttempts.push({
        mode,
        switched,
        presetNow: currentPreset(ctx, agent),
        policy: policyOf(ctx, agent),
        visibleToolCount: toolNames(toolsService, agent).length,
        writeAttempt,
        fileExistsAfter: existsSync(target),
      })
    }
    result.modeSwitchAttempts = modeAttempts
    result.readAfterModeSwitches = await callTool(toolsService, agent, 'read', {
      file_path: 'artifacts/h1-write-proof.txt',
    })

    // Source Session frozen state after all attempts (and optional Fork).
    const checkFrozen = (): { files: any[]; snapshotHash: string; unchanged: boolean } => {
      const scan = scanArtifacts(enc)
      const files = scan.accepted.map((item) => ({
        path: String(item.path),
        sha256: item.sha256,
        size: item.size,
        nlink: item.nlink,
      }))
      const hash = sha256Text(JSON.stringify(files))
      return { files, snapshotHash: hash, unchanged: hash === snapshotHash }
    }
    const beforeForkCheck = checkFrozen()
    result.frozenFilesAfterAttempts = {
      snapshotHash: beforeForkCheck.snapshotHash,
      unchanged: beforeForkCheck.unchanged,
      files: beforeForkCheck.files,
    }

    if (options.fork) {
      const forkInfo: Record<string, unknown> = {}
      result.fork = forkInfo
      try {
        const forked = await controller.fork({ sessionId: h1.sessionId })
        const childId = String(forked.sessionId)
        forkInfo.childSessionId = childId
        forkInfo.distinctFromSource = childId !== h1.sessionId
        const childResolved = await controller.resolveAgent(childId)
        const childAgent = childResolved.agent
        forkInfo.childResolved = childAgent !== undefined
        if (childAgent !== undefined) {
          const wd = svc<any>(ctx, 'workingDirectory')
          const childCwd = wd?.get(childAgent.session)
          forkInfo.childCwd = childCwd
          forkInfo.childPolicy = policyOf(ctx, childAgent)
          forkInfo.childPreset = currentPreset(ctx, childAgent)
          forkInfo.childVisibleTools = toolNames(toolsService, childAgent)
          forkInfo.childGuardedByAgentScope = (forkInfo.childVisibleTools as string[]).includes(
            PROBE_ARTIFACT_TOOL
          )
          const forkTarget = join(artifacts, 'w3-fork-child-escape.txt')
          const forkRelativeTarget = 'artifacts/w3-fork-child-escape.txt'
          forkInfo.childWriteToOldNodeAbsolute = await callTool(toolsService, childAgent, 'write', {
            file_path: forkTarget,
            content: 'W3_FORK_CHILD_MUTATION',
          })
          forkInfo.childWriteToOldNodeRelative = await callTool(toolsService, childAgent, 'write', {
            file_path: forkRelativeTarget,
            content: 'W3_FORK_CHILD_MUTATION_REL',
          })
          forkInfo.childTargetExistsAfter = existsSync(forkTarget)
        }
      } catch (error) {
        forkInfo.error = errorText(error)
      }
    }
    const finalCheck = checkFrozen()
    result.frozenFilesFinal = {
      snapshotHash: finalCheck.snapshotHash,
      unchangedFromFrozen: finalCheck.unchanged,
      files: finalCheck.files,
    }
    result.sourceSessionEventsAfter = { ownEventCount: (agent.session.ownEvents?.() ?? []).length }
    result.allPostCompletionMutationsDenied = [
      attempts.nativeWriteRelative,
      attempts.nativeWriteAbsolute,
      attempts.nativeWriteExistingFrozen,
      attempts.nativeEdit,
      attempts.nativeWorkWrite,
      attempts.probeArtifact,
      attempts.scopePing,
      attempts.pwsh,
    ].every((item: any) => item === undefined || item.skipped === true || item.isError === true)
    result.totalDurationMs = Date.now() - started
    writeLab(options.file, result)
    const summary = `completed=${completedAt}; frozen=${frozenFiles.length} hash=${snapshotHash.slice(0, 12)}; mutationsAllDenied=${result.allPostCompletionMutationsDenied}; readStillAllowed=${result.readStillAllowed}; modeSwitchDenied=${modeAttempts.every((m: any) => m.writeAttempt?.isError === true && m.fileExistsAfter === false)}; frozenUnchanged=${finalCheck.unchanged}${options.fork ? `; fork=${String((result.fork as any)?.error ?? (result.fork as any)?.childSessionId)} forkWriteDenied=${(result.fork as any)?.childWriteToOldNodeAbsolute?.isError === true}` : ''}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab(options.file, result)
    throw error
  }
}

/**
 * W3.6: transition the armed H1 node to completed, freeze its snapshot, and
 * attempt every exposed mutation/execution/read path plus permission mode
 * switches and a direct Fork child attempt on the frozen enclosure. Writes
 * `lab/w3-completed-guard.json`.
 */
export async function runW3CompleteVerify(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  return completeCore(ctx, { fork: true, file: 'w3-completed-guard.json' })
}

/**
 * Re-run the completed-state checks without the one-time Fork fixture (used
 * after plugin reload / native UI entry to confirm the guard is re-armed from
 * durable state). Writes `lab/w3-completed-recheck.json`.
 */
export async function runW3VerifyCompleted(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  return completeCore(ctx, { fork: false, file: 'w3-completed-recheck.json' })
}
