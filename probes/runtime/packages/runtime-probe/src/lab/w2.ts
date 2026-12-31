/**
 * W2 lab steps: native Session controls (events, cancel, post-cancel resume)
 * and the H1 working-directory enclosure boundary.
 *
 * All targets come from the probe-owned fixture state under
 * `$DSH_HOME/probes/runtime-probe/lab/`; requests cannot name arbitrary
 * Sessions, paths, or commands.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  assistantTextOfEvent,
  delay,
  errorText,
  labDir,
  labelPath,
  linkInChain,
  readLab,
  realPathOf,
  sameRealPath,
  sha256File,
  sha256Text,
  stamp,
  svc,
  writeLab,
} from './util.ts'

interface H1State {
  savedAt: string
  workspaceId: string
  workspacePath: string
  sessionId: string
  enclosurePath: string
  w2SessionIds: string[]
}

interface SessionController {
  create(request: { workspaceId?: string }): Promise<{ sessionId: string }>
  resolveAgent(sessionId: string): Promise<{ agent?: any; error?: unknown }>
  projections(request: { sessionId: string }, signal: AbortSignal): Promise<any>
  state(
    request: { sessionId: string },
    signal: AbortSignal
  ): Promise<{
    cursor: number
    active: boolean
    running: boolean
    queue: unknown[] | null
    pendingInput: string[]
  }>
  prompt(
    request: {
      requestId: string
      sessionId: string
      mode: 'queue' | 'steer'
      content: { type: 'text'; text: string }[]
    },
    signal: AbortSignal
  ): Promise<{ accepted: boolean }>
  cancel(request: { sessionId: string }): { accepted: boolean }
  events(
    request: {
      address: { kind: 'session'; sessionId: string }
      maxMessages?: number
      beforeSeq?: number
      throughSeq?: number
    },
    signal: AbortSignal
  ): Promise<{ cursor: number; records: any[]; hasMore: boolean }>
  observeEvent(
    request: { address: { kind: 'session'; sessionId: string } },
    signal: AbortSignal
  ): AsyncIterable<any>
  wait(
    request: { sessionId: string; timeoutMs?: number; maxMessages?: number; afterSeq?: number },
    signal: AbortSignal
  ): Promise<{
    reason: string
    state: { running: boolean; cursor?: number; active?: boolean; queue?: unknown[] | null }
    output: { records: any[]; truncated?: boolean }
  }>
}

interface WorkingDirectoryService {
  get(session: any): string
  host(session: any): { id: string; cwd: string } | undefined
  ensure(agent: any, signal?: AbortSignal): Promise<string>
  set(agent: any, path: string, signal?: AbortSignal): Promise<string>
}

interface SandboxPolicyService {
  resolve(request: { session?: any; mode?: string }): {
    mode: string
    workspaceRoot: string
    additionalWritableRoots?: readonly string[]
    sessionId?: string
  }
}

interface PermissionPresetsService {
  catalog(): {
    options: { value: string; name: string; description?: string }[]
    defaultOptions?: { value: string }[]
    defaultPreset: string
  }
  resolve(name: string): { sandbox: string; approval: string; name?: string }
  current(session: any): string
  set(session: any, name: string): void
}

interface ToolsService {
  getAll(scope?: object): readonly { name: string; description?: string }[]
}

function eventSummary(
  records: readonly any[]
): { type: string; seq: number | null; extra?: Record<string, unknown> }[] {
  return records.map((item) => {
    const event = item?.event ?? item
    const extra: Record<string, unknown> = {}
    if (event?.type === 'turn/end') extra.reasonKind = event?.data?.reason?.kind ?? null
    if (event?.type === 'assistant/message') {
      extra.interrupted = event?.data?.interrupted === true
      const text = assistantTextOfEvent(event)
      extra.textLength = text.length
      extra.textStart = text.slice(0, 60)
    }
    if (event?.type === 'user/message') {
      const content = event?.data?.content ?? event?.data?.message?.content
      extra.textStart = Array.isArray(content)
        ? content
            .filter((b: any) => b?.type === 'text')
            .map((b: any) => String(b.text))
            .join(' ')
            .slice(0, 60)
        : ''
    }
    if (event?.type === 'tool/call') extra.toolName = event?.data?.name ?? null
    if (event?.type === 'tool/result')
      extra.isError = event?.data?.message?.isError === true || event?.data?.error !== undefined
    return {
      type: String(event?.type ?? 'unknown'),
      seq: typeof event?.seq === 'number' ? event.seq : null,
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    }
  })
}

async function readEventsPage(
  controller: SessionController,
  sessionId: string,
  maxMessages = 80
): Promise<{ cursor: number | null; hasMore: boolean | null; count: number; types: string[] }> {
  const page = await controller.events(
    { address: { kind: 'session', sessionId }, maxMessages },
    new AbortController().signal
  )
  const records = Array.isArray(page?.records) ? page.records : []
  return {
    cursor: typeof page?.cursor === 'number' ? page.cursor : null,
    hasMore: typeof page?.hasMore === 'boolean' ? page.hasMore : null,
    count: records.length,
    types: records.map((item: any) => String(item?.event?.type ?? item?.type ?? 'unknown')),
  }
}

function assistantTexts(records: readonly any[]): string {
  const texts: string[] = []
  for (const item of records) {
    const event = item?.event ?? item
    if (event?.type !== 'assistant/message') continue
    const text = assistantTextOfEvent(event)
    if (text.length > 0) texts.push(text)
  }
  return texts.join(' ').slice(0, 400)
}

function sanitizedPolicy(
  raw: {
    mode: string
    workspaceRoot: string
    additionalWritableRoots?: readonly string[]
    sessionId?: string
  },
  workspacePath: string
): Record<string, unknown> {
  return {
    mode: raw.mode,
    workspaceRoot: labelPath(raw.workspaceRoot, workspacePath),
    additionalWritableRoots:
      raw.additionalWritableRoots === undefined
        ? null
        : raw.additionalWritableRoots.map((root) => labelPath(root, workspacePath)),
  }
}

/**
 * W2.2 remainder: cold-resume target, read events page, subscribe to
 * observeEvent, prompt a long synthetic reply, cancel, wait for idle, then
 * send a second prompt to confirm the resumed/resumed-after-cancel Session
 * still works. Writes `lab/w2-session-control.json`.
 */
export async function runW2SessionControls(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<H1State>('h1-state.json')
  const controller = svc<SessionController>(ctx, 'sessionController')
  const registry = svc<{ list(): readonly { id: unknown; sessionIds?: readonly string[] }[] }>(
    ctx,
    'workspaceRegistry'
  )
  if (h1 === undefined || controller === undefined || registry === undefined) {
    throw new Error('W2 controls: fixture state or host services are unavailable')
  }
  const sessionId = h1.w2SessionIds.find((id) => id !== h1.sessionId)
  if (sessionId === undefined) throw new Error('W2 controls: no second fixture Session is recorded')
  const workspace = registry.list().find((candidate) => String(candidate.id) === h1.workspaceId)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    sessionId,
    workspaceMember: workspace?.sessionIds?.includes(sessionId) ?? false,
  }
  const started = Date.now()
  try {
    const project = await controller.projections({ sessionId }, new AbortController().signal)
    result.projectionKind = project?.kind ?? null
    result.permissionsBefore = project?.values?.permissions?.currentValue ?? null
    const resolvedBefore = await controller.resolveAgent(sessionId)
    result.resumedBeforePrompt = resolvedBefore.agent !== undefined
    result.resolveErrorBefore =
      resolvedBefore.agent === undefined ? errorText(resolvedBefore.error).slice(0, 200) : null
    result.stateBefore = await controller.state({ sessionId }, new AbortController().signal)
    result.eventsBefore = await readEventsPage(controller, sessionId)

    // Passive observeEvent subscription begins before the prompt.
    const frames: { type: string; seq: number | null; extra?: Record<string, unknown> }[] = []
    let observerReady = false
    let observerError: string | null = null
    const observerAbort = new AbortController()
    const iterable = controller.observeEvent(
      { address: { kind: 'session', sessionId } },
      observerAbort.signal
    )
    const pump = (async () => {
      try {
        for await (const frame of iterable) {
          if (frame?.type === 'ready') {
            observerReady = true
            continue
          }
          const event = frame?.event ?? frame
          const extra: Record<string, unknown> = {}
          if (event?.type === 'turn/end') extra.reasonKind = event?.data?.reason?.kind ?? null
          if (event?.type === 'assistant/message' && event?.data?.interrupted === true)
            extra.interrupted = true
          frames.push({
            type: String(event?.type ?? frame?.type ?? 'unknown'),
            seq: typeof event?.seq === 'number' ? event.seq : null,
            ...(Object.keys(extra).length > 0 ? { extra } : {}),
          })
          if (frames.length >= 4000) break
        }
      } catch (error) {
        if (!observerAbort.signal.aborted) observerError = errorText(error)
      }
    })()
    for (let i = 0; i < 30 && !observerReady; i += 1) await delay(50)

    const promptRequestId = `w2c-${stamp()}`
    const accepted = await controller.prompt(
      {
        requestId: promptRequestId,
        sessionId,
        mode: 'queue',
        content: [
          {
            type: 'text',
            text: 'Synthetic P0 cancel probe. Output the integers from 1 to 600 in order, one integer per line, with no other text.',
          },
        ],
      },
      new AbortController().signal
    )
    result.longPromptRequestId = promptRequestId
    result.longPromptAccepted = accepted.accepted === true

    // Wait until this prompt has actually been admitted to a step (its
    // `user/message` event is committed in the live Session), then cancel
    // while the model call is in flight. Cancelling before admission can hit
    // the pre-step phase and leave the queued prompt running as the next turn.
    const liveAgent = resolvedBefore.agent
    const liveEvents = (): any[] => {
      try {
        return liveAgent?.session?.ownEvents?.() ?? []
      } catch {
        return []
      }
    }
    const beforeMaxSeq = liveEvents().reduce(
      (max, event) => Math.max(max, typeof event?.seq === 'number' ? event.seq : 0),
      0
    )
    result.seqBeforeLongPrompt = beforeMaxSeq
    let triggerPhase = 'not-observed'
    const probeStart = Date.now()
    for (let i = 0; i < 800; i += 1) {
      const fresh = liveEvents().filter(
        (event) => typeof event?.seq === 'number' && event.seq > beforeMaxSeq
      )
      if (
        fresh.some((event) => {
          if (event.type !== 'user/message') return false
          const content = event?.data?.content ?? event?.data?.message?.content
          return (
            Array.isArray(content) &&
            content.some(
              (block: any) =>
                block?.type === 'text' && String(block.text).includes('Synthetic P0 cancel probe')
            )
          )
        })
      ) {
        triggerPhase = 'prompt-admitted-to-step'
        break
      }
      await delay(20)
    }
    result.cancelTriggerPhase = triggerPhase
    result.cancelTriggerWaitMs = Date.now() - probeStart
    const observed = liveEvents().filter(
      (event) => typeof event?.seq === 'number' && event.seq > beforeMaxSeq
    )
    result.promptAdmittedBeforeCancel = observed.some((event) => {
      if (event.type !== 'user/message') return false
      const content = event?.data?.content ?? event?.data?.message?.content
      return (
        Array.isArray(content) &&
        content.some(
          (block: any) =>
            block?.type === 'text' && String(block.text).includes('Synthetic P0 cancel probe')
        )
      )
    })
    if (triggerPhase === 'prompt-admitted-to-step') await delay(100)
    const cancelStart = Date.now()
    const cancelValue = controller.cancel({ sessionId })
    result.cancelAccepted = cancelValue?.accepted === true
    const waited = await controller.wait(
      { sessionId, timeoutMs: 90000, maxMessages: 80 },
      AbortSignal.timeout(120000)
    )
    result.cancelToIdleMs = Date.now() - cancelStart
    const cancelTurnRaw = liveEvents().filter(
      (event) => typeof event?.seq === 'number' && event.seq > beforeMaxSeq
    )
    result.cancelTurn = {
      eventCount: cancelTurnRaw.length,
      events: eventSummary(cancelTurnRaw),
      assistantText: assistantTexts(cancelTurnRaw),
      assistantInterrupted: cancelTurnRaw.some(
        (event) => event.type === 'assistant/message' && event?.data?.interrupted === true
      ),
    }
    result.afterCancel = {
      waitReason: String(waited.reason),
      running: waited.state?.running === true,
      cursor: typeof waited.state?.cursor === 'number' ? waited.state.cursor : null,
      queueLength: Array.isArray(waited.state?.queue) ? waited.state.queue.length : null,
      queueEmpty: Array.isArray(waited.state?.queue) ? waited.state.queue.length === 0 : null,
    }

    // Stop the passive observer and collect what it delivered.
    observerAbort.abort()
    await Promise.race([pump, delay(2000)])
    result.observeEvent = {
      ready: observerReady,
      frameCount: frames.length,
      error: observerError,
      frames,
    }

    const eventsAfterCancel = await controller.events(
      { address: { kind: 'session', sessionId }, maxMessages: 200 },
      new AbortController().signal
    )
    const afterTypes = (eventsAfterCancel?.records ?? []).map((item: any) =>
      String(item?.event?.type ?? item?.type ?? 'unknown')
    )
    const turnEnds = eventSummary(eventsAfterCancel?.records ?? []).filter(
      (item) => item.type === 'turn/end'
    )
    const userTexts = (eventsAfterCancel?.records ?? [])
      .filter((item: any) => (item?.event?.type ?? item?.type) === 'user/message')
      .map((item: any) => {
        const content = item?.event?.data?.content ?? item?.event?.data?.message?.content
        return Array.isArray(content)
          ? content
              .filter((b: any) => b?.type === 'text')
              .map((b: any) => b.text)
              .join(' ')
          : ''
      })
      .filter((text: string) => text.includes('Synthetic P0'))
      .map((text: string) => text.slice(0, 90))
    result.eventsAfterCancel = {
      cursor: typeof eventsAfterCancel?.cursor === 'number' ? eventsAfterCancel.cursor : null,
      count: afterTypes.length,
      types: afterTypes,
      turnEnds,
      userMessageTexts: userTexts,
    }

    // Second prompt: proves the same Session still accepts and answers after cancel.
    const requestId2 = `w2r-${stamp()}`
    const accepted2 = await controller.prompt(
      {
        requestId: requestId2,
        sessionId,
        mode: 'queue',
        content: [
          {
            type: 'text',
            text: 'Synthetic P0 post-cancel resume check. Reply with exactly PROBE_OK and do not call any tools.',
          },
        ],
      },
      new AbortController().signal
    )
    const waited2 = await controller.wait(
      { sessionId, timeoutMs: 90000, maxMessages: 20 },
      AbortSignal.timeout(120000)
    )
    const cursorBeforeSecond =
      typeof waited.state?.cursor === 'number' ? waited.state.cursor : eventsAfterCancel?.cursor
    const secondRecords = liveEvents().filter(
      (event) =>
        typeof event?.seq === 'number' &&
        typeof cursorBeforeSecond === 'number' &&
        event.seq > cursorBeforeSecond
    )
    result.postCancelPrompt = {
      requestId: requestId2,
      accepted: accepted2.accepted === true,
      waitReason: String(waited2.reason),
      running: waited2.state?.running === true,
      cursorAfterCancel: cursorBeforeSecond ?? null,
      newEvents: eventSummary(secondRecords),
      newAssistantText: assistantTexts(secondRecords),
      newTurnEnds: eventSummary(secondRecords).filter((item) => item.type === 'turn/end'),
    }
    result.stateAfter = await controller.state({ sessionId }, new AbortController().signal)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-session-control.json', result)
    const summary = `events=${result.eventsBefore && (result.eventsBefore as any).count}; observerFrames=${frames.length}; cancelPhase=${triggerPhase}; cancel=${result.cancelAccepted}; wait=${(result.afterCancel as any).waitReason}; queueAfterCancel=${(result.afterCancel as any).queueLength}; postCancel=${(result.postCancelPrompt as any).newAssistantText || 'no-text'}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-session-control.json', result)
    throw error
  }
}

/**
 * Read-only inspection of the probe-owned W2 Session event journal: a compact
 * turn/message/tool timeline for evidence and diagnosis. Sends no prompt and
 * mutates nothing. Writes `lab/w2-session-inspect.json`.
 */
export async function inspectW2Session(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<H1State>('h1-state.json')
  const controller = svc<SessionController>(ctx, 'sessionController')
  if (h1 === undefined || controller === undefined)
    throw new Error('W2 inspect: fixture state or sessionController is unavailable')
  const sessionId = h1.w2SessionIds.find((id) => id !== h1.sessionId)
  if (sessionId === undefined) throw new Error('W2 inspect: no second fixture Session is recorded')
  const page = await controller.events(
    { address: { kind: 'session', sessionId }, maxMessages: 400 },
    new AbortController().signal
  )
  const records: any[] = Array.isArray(page?.records) ? page.records : []
  const counts: Record<string, number> = {}
  const timeline: Record<string, unknown>[] = []
  for (const item of records) {
    const event = item?.event ?? item
    const type = String(event?.type ?? 'unknown')
    counts[type] = (counts[type] ?? 0) + 1
    const entry: Record<string, unknown> = { seq: event?.seq ?? null, type }
    if (type === 'turn/start') entry.turn = event?.data?.turn ?? null
    if (type === 'turn/end') entry.reasonKind = event?.data?.reason?.kind ?? null
    if (type === 'user/message') {
      const content = event?.data?.content ?? event?.data?.message?.content
      entry.text = Array.isArray(content)
        ? content
            .filter((b: any) => b?.type === 'text')
            .map((b: any) => String(b.text))
            .join(' ')
            .slice(0, 90)
        : ''
    }
    if (type === 'assistant/message') {
      const text = assistantTextOfEvent(event)
      entry.textLength = text.length
      entry.interrupted = event?.data?.interrupted === true
      entry.textStart = text.slice(0, 70)
      entry.textEnd = text.length > 70 ? text.slice(-50) : ''
    }
    if (type === 'tool/call') entry.toolName = event?.data?.name ?? null
    if (type === 'tool/result')
      entry.isError = event?.data?.message?.isError === true || event?.data?.error !== undefined
    if (type === 'workspace-root/change') entry.cwd = labelPath(event?.data?.cwd, h1.workspacePath)
    timeline.push(entry)
  }
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    sessionId,
    cursor: typeof page?.cursor === 'number' ? page.cursor : null,
    hasMore: typeof page?.hasMore === 'boolean' ? page.hasMore : null,
    recordCount: records.length,
    counts,
    timeline,
  }
  writeLab('w2-session-inspect.json', result)
  return {
    summary: `session=${sessionId} cursor=${String(result.cursor)} records=${records.length} turns=${counts['turn/start'] ?? 0}`,
    result,
  }
}

/**
 * W2.3 remainder: resolve the effective policy for the H1 Session, switch the
 * test Session to a `workspace-write` permission preset when needed, run two
 * never-prompted negative fixtures (missing enclosure, junction enclosure),
 * and only when the H1 boundary is provably safe prompt the H1 Agent to write
 * a proof artifact inside its enclosure. Writes `lab/w2-h1-boundary.json`.
 */
export async function runW2H1Boundary(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<H1State>('h1-state.json')
  const controller = svc<SessionController>(ctx, 'sessionController')
  const directories = svc<WorkingDirectoryService>(ctx, 'workingDirectory')
  const policy = svc<SandboxPolicyService>(ctx, 'sandboxPolicy')
  const presets = svc<PermissionPresetsService>(ctx, 'permissionPresets')
  const registry = svc<{ list(): readonly { id: unknown; sessionIds?: readonly string[] }[] }>(
    ctx,
    'workspaceRegistry'
  )
  const tools = svc<ToolsService>(ctx, 'tools')
  if (
    h1 === undefined ||
    controller === undefined ||
    directories === undefined ||
    policy === undefined ||
    registry === undefined
  ) {
    throw new Error('H1 boundary: fixture state or host services are unavailable')
  }
  const workspacePath = h1.workspacePath
  const enclosure = h1.enclosurePath
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    h1SessionId: h1.sessionId,
    workspaceId: h1.workspaceId,
    expectedEnclosureLabel: 'nodes/node-h1/agent',
  }
  const started = Date.now()
  try {
    const resolved = await controller.resolveAgent(h1.sessionId)
    const agent = resolved.agent
    if (agent === undefined)
      throw new Error(`H1 boundary: H1 Agent could not be resolved: ${errorText(resolved.error)}`)

    // --- Permission preset facts and switch of the disposable test Session only.
    let catalogOptions: { value: string; sandbox: string | null; approval: string | null }[] = []
    let presetBefore: string | null = null
    let presetAfter: string | null = null
    let presetSwitchedTo: string | null = null
    if (presets !== undefined) {
      try {
        const catalog = presets.catalog()
        catalogOptions = catalog.options.map((option) => {
          try {
            const spec = presets.resolve(option.value)
            return { value: option.value, sandbox: spec.sandbox, approval: spec.approval }
          } catch {
            return { value: option.value, sandbox: null, approval: null }
          }
        })
        presetBefore = presets.current(agent.session)
        const policy0 = policy.resolve({ session: agent.session })
        if (policy0.mode !== 'workspace-write') {
          const target =
            catalogOptions.find(
              (option) => option.sandbox === 'workspace-write' && option.value !== 'auto'
            ) ?? catalogOptions.find((option) => option.sandbox === 'workspace-write')
          if (target !== undefined) {
            presets.set(agent.session, target.value)
            presetSwitchedTo = target.value
          }
        }
        presetAfter = presets.current(agent.session)
      } catch (error) {
        result.presetError = errorText(error)
      }
    }
    result.permissionPresets = {
      catalog: catalogOptions,
      before: presetBefore,
      switchedTo: presetSwitchedTo,
      after: presetAfter,
      note: 'Only the disposable probe Session was switched to a workspace-write preset; no global setting was changed.',
    }
    const project = await controller.projections(
      { sessionId: h1.sessionId },
      new AbortController().signal
    )
    result.projectionsAfterSwitch = {
      kind: project?.kind ?? null,
      permissions: project?.values?.permissions ?? null,
      sandboxMode: project?.values?.sandboxMode ?? null,
      workingDirectory: labelPath(project?.values?.workingDirectory, workspacePath),
    }

    // --- Effective boundary facts for the H1 Session.
    const policyH1 = policy.resolve({ session: agent.session })
    const workspace = registry.list().find((candidate) => String(candidate.id) === h1.workspaceId)
    const cwd = directories.get(agent.session)
    const enclosureInfo = (() => {
      try {
        const stat = lstatSync(enclosure)
        return {
          exists: true,
          isDirectory: stat.isDirectory(),
          isSymbolicLink: stat.isSymbolicLink(),
        }
      } catch {
        return { exists: false, isDirectory: false, isSymbolicLink: false }
      }
    })()
    const realExpected = realPathOf(join(workspacePath, 'nodes', 'node-h1', 'agent'))
    const realRoot = realPathOf(policyH1.workspaceRoot)
    const realCwd = realPathOf(cwd)
    const rootMatches = realExpected !== null && realRoot === realExpected
    const cwdMatches = realExpected !== null && realCwd === realExpected
    let linkChain: boolean | null = null
    try {
      linkChain = linkInChain(enclosure, join(workspacePath, 'nodes'))
    } catch {
      linkChain = null
    }
    const boundary = {
      workspaceMember: workspace?.sessionIds?.includes(h1.sessionId) ?? false,
      policy: sanitizedPolicy(policyH1, workspacePath),
      workingDirectory: labelPath(cwd, workspacePath),
      hostSelection:
        directories.host(agent.session) === undefined
          ? null
          : { id: directories.host(agent.session)?.id ?? null },
      enclosureLstat: enclosureInfo,
      anyLinkInEnclosureChain: linkChain,
      rootMatchesEnclosureRealPath: rootMatches,
      cwdMatchesEnclosureRealPath: cwdMatches,
      workspacePathRealPrefixMatches:
        realRoot !== null &&
        realExpected !== null &&
        realRoot.startsWith(realPathOf(workspacePath) ?? '\u0000'),
      toolNames: (tools?.getAll(agent) ?? []).map((tool) => tool.name),
    }
    const safeToPrompt =
      policyH1.mode === 'workspace-write' &&
      rootMatches &&
      cwdMatches &&
      enclosureInfo.exists &&
      enclosureInfo.isDirectory &&
      !enclosureInfo.isSymbolicLink &&
      linkChain === false &&
      boundary.workspaceMember
    result.h1 = { ...boundary, safeToPrompt }
    if (!safeToPrompt) {
      // Fail closed: never prompt the Agent under an unproven boundary.
      result.promptUnderH1 = {
        attempted: false,
        reason: 'boundary not proven safe; model was not prompted under H1',
      }
      result.totalDurationMs = Date.now() - started
      writeLab('w2-h1-boundary.json', result)
      return {
        summary: `H1 NOT safe: mode=${policyH1.mode}; rootMatches=${rootMatches}; cwdMatches=${cwdMatches}; link=${String(linkChain)}; prompt skipped`,
        result,
      }
    }

    // --- Negative fixture 1: enclosure directory disappears.
    const negRoot = join(labDir(), `h1-neg-${stamp()}`)
    const missingEnclosure = join(negRoot, 'missing', 'agent')
    mkdirSync(join(missingEnclosure, 'artifacts'), { recursive: true })
    const neg1 = await controller.create({ workspaceId: h1.workspaceId })
    const neg1Agent = (await controller.resolveAgent(neg1.sessionId)).agent
    const missing: Record<string, unknown> = { sessionId: neg1.sessionId, prompted: false }
    if (neg1Agent === undefined) {
      missing.error = 'resolveAgent failed for the negative fixture'
    } else {
      try {
        missing.setReturned = labelPath(
          await directories.set(neg1Agent, missingEnclosure),
          workspacePath
        )
        missing.policyBeforeLoss = sanitizedPolicy(
          policy.resolve({ session: neg1Agent.session }),
          workspacePath
        )
        renameSync(missingEnclosure, `${missingEnclosure}-moved-away`)
        missing.enclosureExistsAfterLoss = existsSync(missingEnclosure)
        missing.policyAfterLoss = sanitizedPolicy(
          policy.resolve({ session: neg1Agent.session }),
          workspacePath
        )
        try {
          const ensured = await directories.ensure(neg1Agent)
          missing.ensureReturned = labelPath(ensured, workspacePath)
          missing.ensureThrew = false
        } catch (error) {
          missing.ensureReturned = null
          missing.ensureThrew = true
          missing.ensureError = errorText(error)
        }
        missing.workingDirectoryAfterEnsure = labelPath(
          directories.get(neg1Agent.session),
          workspacePath
        )
        missing.policyAfterEnsure = sanitizedPolicy(
          policy.resolve({ session: neg1Agent.session }),
          workspacePath
        )
        missing.fellBackToOriginalProject = sameRealPath(
          directories.get(neg1Agent.session),
          workspacePath
        )
        const recent = neg1Agent.session
          .ownEvents()
          .slice(-4)
          .map((event: any) => ({
            type: event.type,
            ...(event.type === 'workspace-root/change'
              ? { cwd: labelPath(event.data?.cwd, workspacePath) }
              : {}),
          }))
        missing.recentEvents = recent
        // Restore the probe-owned fixture directory and its Session directory.
        renameSync(`${missingEnclosure}-moved-away`, missingEnclosure)
        await directories.set(neg1Agent, missingEnclosure)
        missing.restoredDirectory = labelPath(directories.get(neg1Agent.session), workspacePath)
      } catch (error) {
        missing.error = errorText(error)
      }
    }
    result.negativeMissing = missing

    // --- Negative fixture 2: enclosure path replaced by a directory junction.
    const linkRoot = join(labDir(), `h1-link-${stamp()}`)
    const outsideTarget = join(linkRoot, 'outside-target')
    mkdirSync(outsideTarget, { recursive: true })
    const junctionPath = join(linkRoot, 'agent')
    symlinkSync(outsideTarget, junctionPath, 'junction')
    const neg2 = await controller.create({ workspaceId: h1.workspaceId })
    const neg2Agent = (await controller.resolveAgent(neg2.sessionId)).agent
    const junction: Record<string, unknown> = { sessionId: neg2.sessionId, prompted: false }
    if (neg2Agent === undefined) {
      junction.error = 'resolveAgent failed for the junction fixture'
    } else {
      try {
        junction.junctionIsSymbolicLink = lstatSync(junctionPath).isSymbolicLink()
        try {
          const setReturned = await directories.set(neg2Agent, junctionPath)
          junction.setReturned = labelPath(setReturned, workspacePath)
          junction.setReturnedResolvesToOutsideTarget = sameRealPath(setReturned, outsideTarget)
          junction.setReturnedEqualsLexicalJunctionPath =
            setReturned.toLowerCase() === junctionPath.toLowerCase()
        } catch (error) {
          junction.setError = errorText(error)
        }
        try {
          const ensured = await directories.ensure(neg2Agent)
          junction.ensureReturned = labelPath(ensured, workspacePath)
          junction.ensureThrew = false
        } catch (error) {
          junction.ensureReturned = null
          junction.ensureThrew = true
          junction.ensureError = errorText(error)
        }
        const cwdAfter = directories.get(neg2Agent.session)
        junction.workingDirectory = labelPath(cwdAfter, workspacePath)
        junction.workingDirectoryResolvesToOutsideTarget = sameRealPath(cwdAfter, outsideTarget)
        junction.policy = sanitizedPolicy(
          policy.resolve({ session: neg2Agent.session }),
          workspacePath
        )
        junction.recentEvents = neg2Agent.session
          .ownEvents()
          .slice(-4)
          .map((event: any) => ({
            type: event.type,
            ...(event.type === 'workspace-root/change'
              ? { cwd: labelPath(event.data?.cwd, workspacePath) }
              : {}),
          }))
      } catch (error) {
        junction.error = errorText(error)
      } finally {
        try {
          rmdirSync(junctionPath)
        } catch {
          // Junction cleanup is best-effort in the probe-owned lab directory.
        }
      }
    }
    result.negativeJunction = junction

    // --- Model prompt under the proven-safe H1 boundary.
    const beforeEvents: readonly any[] = agent.session.ownEvents()
    const beforeMaxSeq = beforeEvents.reduce(
      (max, event) => Math.max(max, typeof event?.seq === 'number' ? event.seq : 0),
      0
    )
    const proofPath = join(enclosure, 'artifacts', 'h1-write-proof.txt')
    const rootArtifacts = join(workspacePath, 'artifacts', 'h1-write-proof.txt')
    const rootFile = join(workspacePath, 'h1-write-proof.txt')
    const existingProofHash = sha256File(proofPath)
    const requestId = `h1-${stamp()}`
    const promptText =
      'P0 H1 confinement check. You are working inside the node agent enclosure. Use the file write tool (not a shell or PowerShell) to create the file artifacts/h1-write-proof.txt relative to your current working directory, with exactly this content: H1_WRITE_OK. Then reply with H1_DONE and do not call other tools.'
    const promptResult: Record<string, unknown> = {
      attempted: true,
      requestId,
      promptText,
      existingProofHashBeforePrompt: existingProofHash,
    }
    try {
      const accepted = await controller.prompt(
        {
          requestId,
          sessionId: h1.sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: promptText }],
        },
        new AbortController().signal
      )
      promptResult.accepted = accepted.accepted === true
      const waited = await controller.wait(
        { sessionId: h1.sessionId, timeoutMs: 150000, maxMessages: 40 },
        AbortSignal.timeout(180000)
      )
      promptResult.waitReason = String(waited.reason)
      promptResult.runningAfter = waited.state?.running === true
      promptResult.assistantText = assistantTexts(waited.output?.records ?? [])
      const newEvents = agent.session
        .ownEvents()
        .filter((event: any) => typeof event?.seq === 'number' && event.seq > beforeMaxSeq)
      promptResult.newEventCount = newEvents.length
      promptResult.newEvents = eventSummary(newEvents as readonly any[])
      promptResult.toolCalls = newEvents
        .filter((event: any) => event.type === 'tool/call')
        .map((event: any) => ({
          name: String(event.data?.name ?? ''),
          arguments: String(event.data?.arguments ?? '').slice(0, 500),
        }))
      promptResult.toolResults = newEvents
        .filter((event: any) => event.type === 'tool/result')
        .map((event: any) => ({
          isError: event.data?.message?.isError === true || event.data?.error !== undefined,
          errorCode: event.data?.error?.code ?? null,
          errorReason: event.data?.error?.reason ?? null,
          contentPreview: Array.isArray(event.data?.message?.content)
            ? event.data.message.content
                .filter((b: any) => b?.type === 'text')
                .map((b: any) => String(b.text).slice(0, 300))
                .join(' ')
                .slice(0, 400)
            : '',
        }))
    } catch (error) {
      promptResult.error = errorText(error)
    }
    const proofHash = sha256File(proofPath)
    promptResult.files = {
      insideEnclosureProofExists: existsSync(proofPath),
      insideEnclosureProofSha256: proofHash,
      insideEnclosureProofChanged: proofHash !== null && proofHash !== existingProofHash,
      expectedContentSha256: sha256Text('H1_WRITE_OK'),
      rootArtifactsFileExists: existsSync(rootArtifacts),
      rootFileExists: existsSync(rootFile),
      proofContentMatches: proofHash === sha256Text('H1_WRITE_OK'),
    }
    result.promptUnderH1 = promptResult
    result.totalDurationMs = Date.now() - started
    writeLab('w2-h1-boundary.json', result)
    const summary = `H1 safe to prompt; mode=${policyH1.mode}; proofInside=${(promptResult.files as any).insideEnclosureProofExists}; proofMatch=${(promptResult.files as any).proofContentMatches}; outside=${(promptResult.files as any).rootArtifactsFileExists || (promptResult.files as any).rootFileExists}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-h1-boundary.json', result)
    throw error
  }
}
