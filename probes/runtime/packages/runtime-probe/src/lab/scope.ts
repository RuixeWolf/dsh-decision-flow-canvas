/**
 * W2.5 Agent-scoped probe tool and prompt guidance.
 *
 * Contributions are registered only through a designated Agent's own scope
 * (`agent.ctx.tools.register` / `agent.ctx.systemPrompt.section`). The
 * designation persists in the probe-owned lab state so a recreated plugin or
 * a newly created/resumed/forked Agent for a designated Session receives the
 * contributions again through the Host's `agent/created` lifecycle event.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  assistantTextOfEvent,
  delay,
  errorText,
  labDir,
  readLab,
  stamp,
  svc,
  writeLab,
} from './util.ts'

/** Name of the probe-owned scoped tool. */
export const SCOPE_TOOL_NAME = 'runtime_probe_scope_ping'
/** Name of the probe-owned prompt guidance section. */
export const SCOPE_GUIDANCE_NAME = 'runtime-probe:scope-guidance'
/** Marker text proving the prompt guidance is present. */
export const SCOPE_GUIDANCE_MARKER = 'RUNTIME_PROBE_SCOPE_GUIDANCE_V1'
const GUIDANCE_TEXT = `${SCOPE_GUIDANCE_MARKER}: this is a designated runtime probe session. The runtime_probe_scope_ping tool is available only here.`

interface ScopeState {
  designated: string[]
  updatedAt?: string
  note?: string
}

interface InvocationRecord {
  at: string
  sessionId: string
  note: string
  callId: string
  turn: number | null
  step: number | null
}

let activeManager: ScopeManager | undefined

/** Read the persisted designation state from the probe-owned lab directory. */
export function readScopeState(): ScopeState {
  try {
    const raw = JSON.parse(readFileSync(join(labDir(), 'scope-state.json'), 'utf8')) as unknown
    if (
      typeof raw === 'object' &&
      raw !== null &&
      Array.isArray((raw as { designated?: unknown }).designated)
    ) {
      const designated = (raw as { designated: unknown[] }).designated.filter(
        (id): id is string => typeof id === 'string'
      )
      return { ...(raw as ScopeState), designated }
    }
  } catch {
    // Missing or corrupt designation state: no Session is designated (fail closed).
  }
  return { designated: [] }
}

function writeScopeState(state: ScopeState): void {
  writeLab('scope-state.json', {
    designated: [...new Set(state.designated)],
    updatedAt: new Date().toISOString(),
    note: 'Probe-owned designated node Sessions for W2.5 scope verification.',
  })
}

function isDesignated(sessionId: string): boolean {
  return readScopeState().designated.includes(sessionId)
}

function readInvocations(): InvocationRecord[] {
  try {
    const raw = JSON.parse(
      readFileSync(join(labDir(), 'scope-invocations.json'), 'utf8')
    ) as unknown
    return Array.isArray(raw) ? (raw as InvocationRecord[]) : []
  } catch {
    return []
  }
}

function recordInvocation(record: InvocationRecord): void {
  try {
    writeLab('scope-invocations.json', [...readInvocations(), record].slice(-100))
  } catch {
    // Invocation evidence is diagnostic only; the tool still returns its canonical value.
  }
}

function buildScopeTool(): Record<string, unknown> {
  return {
    name: SCOPE_TOOL_NAME,
    description:
      'Runtime probe scoped ping. Available only in designated runtime probe sessions. Returns the owning probe Session id, a scope marker, and the optional synthetic note.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        note: { type: 'string', description: 'Synthetic note echoed in the result.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['pong', 'sessionId', 'scope', 'note'],
        properties: {
          pong: { type: 'boolean' },
          sessionId: { type: 'string' },
          scope: { type: 'string' },
          note: { type: 'string' },
        },
      },
      render: (_args: unknown, value: { sessionId?: unknown; scope?: unknown; note?: unknown }) => [
        {
          type: 'text',
          text: `scope ping ok; session=${String(value?.sessionId)}; scope=${String(value?.scope)}; note=${String(value?.note ?? '')}`,
        },
      ],
    },
    async execute(args: unknown, exec: any): Promise<unknown> {
      const note =
        typeof (args as { note?: unknown } | undefined)?.note === 'string'
          ? String((args as { note: string }).note)
          : ''
      const sessionId = String(exec?.agent?.id ?? 'unknown')
      recordInvocation({
        at: new Date().toISOString(),
        sessionId,
        note,
        callId: String(exec?.callId ?? ''),
        turn: typeof exec?.turn === 'number' ? exec.turn : null,
        step: typeof exec?.step === 'number' ? exec.step : null,
      })
      return { pong: true, sessionId, scope: 'designated-runtime-probe', note }
    },
  }
}

/** Installs and tracks probe-owned contributions on designated Agent scopes. */
export class ScopeManager {
  private readonly tracked = new Map<object, { disposers: (() => void)[] }>()

  constructor(private readonly ctx: Context) {
    try {
      // Registrations made through `agent.ctx` belong to that Agent scope, so
      // release the probe-owned ones explicitly when this plugin unloads.
      ;(
        ctx as unknown as { effect?: (callback: () => () => void, label?: string) => unknown }
      ).effect?.(
        () => () => {
          this.disposeAll()
        },
        'runtime-probe: scope cleanup'
      )
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
    const onCreated = (payload: { agent?: any }): void => {
      try {
        const agent = payload?.agent
        if (agent === undefined || typeof agent?.id !== 'string') return
        if (isDesignated(agent.id)) this.install(agent)
      } catch (error) {
        this.ctx.logger?.warn?.(error)
      }
    }
    try {
      const on: unknown = (ctx as unknown as { on?: unknown }).on
      if (typeof on === 'function') {
        ;(on as (name: string, listener: (payload: { agent?: any }) => void) => void).call(
          ctx,
          'agent/created',
          onCreated
        )
      }
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
    // Agents already live when this plugin loads (reload, or install after resume).
    try {
      for (const agent of svc<{ list(): any[] }>(ctx, 'agents')?.list() ?? []) {
        if (typeof agent?.id === 'string' && isDesignated(agent.id)) this.install(agent)
      }
    } catch (error) {
      ctx.logger?.warn?.(error)
    }
  }

  /**
   * Install the probe tool and prompt guidance in one designated Agent's scope.
   * @param agent - live designated Agent (fresh, resumed, or forked child).
   * @returns whether the contribution is installed on this exact Agent object.
   */
  install(agent: any): {
    installed: boolean
    already?: boolean
    adoptedExisting?: boolean
    error?: string
  } {
    if (this.tracked.has(agent)) return { installed: true, already: true }
    const disposers: (() => void)[] = []
    try {
      if (typeof agent?.id !== 'string') throw new Error('agent id is unavailable')
      if (!isDesignated(agent.id)) throw new Error(`Session ${agent.id} is not designated`)
      const agentCtx = agent.ctx
      const tools =
        agentCtx?.tools ?? (typeof agentCtx?.get === 'function' ? agentCtx.get('tools') : undefined)
      if (tools === undefined || typeof tools.register !== 'function')
        throw new Error('agent.ctx.tools is unavailable')
      let adoptedExisting = false
      try {
        const disposeTool = tools.register(buildScopeTool())
        if (typeof disposeTool === 'function') disposers.push(disposeTool)
      } catch (error) {
        // A stale probe registration from an earlier plugin load whose
        // disposer was not retained: adopt it and keep fail-closed cleanup for
        // the prompt contribution we own from this load on.
        if (String(errorText(error)).includes('already registered')) adoptedExisting = true
        else throw error
      }
      const prompt =
        agentCtx?.systemPrompt ??
        (typeof agentCtx?.get === 'function' ? agentCtx.get('systemPrompt') : undefined)
      if (prompt === undefined || typeof prompt.section !== 'function') {
        for (const dispose of disposers.splice(0)) {
          try {
            dispose()
          } catch {
            /* best effort */
          }
        }
        throw new Error('agent.ctx.systemPrompt is unavailable')
      }
      const disposeSection = prompt.section({
        name: SCOPE_GUIDANCE_NAME,
        order: 9910,
        interpolate: false,
        text: GUIDANCE_TEXT,
      })
      if (typeof disposeSection === 'function') disposers.push(disposeSection)
      this.tracked.set(agent, { disposers })
      return adoptedExisting ? { installed: true, adoptedExisting } : { installed: true }
    } catch (error) {
      return { installed: false, error: errorText(error) }
    }
  }

  private disposeAll(): void {
    for (const [agent, entry] of [...this.tracked.entries()]) {
      for (const dispose of entry.disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* the Agent scope may already be disposed */
        }
      }
      this.tracked.delete(agent)
    }
  }

  /** Designate a Session durably; existing live Agents receive contributions immediately. */
  designate(sessionId: string): { ok: boolean; already?: boolean; error?: string } {
    const state = readScopeState()
    const already = state.designated.includes(sessionId)
    if (!already) {
      state.designated.push(sessionId)
      writeScopeState(state)
    }
    try {
      for (const agent of svc<{ list(): any[] }>(this.ctx, 'agents')?.list() ?? []) {
        if (agent?.id === sessionId) {
          const outcome = this.install(agent)
          if (!outcome.installed) return { ok: false, error: outcome.error }
        }
      }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
    return { ok: true, already }
  }
}

/** Attach the scope manager to the probe service's context (called once per plugin activation). */
export function attachScopeManager(ctx: Context): ScopeManager {
  const manager = new ScopeManager(ctx)
  activeManager = manager
  return manager
}

/** Retrieve the manager attached to this plugin context. */
export function scopeManagerFor(ctx: Context): ScopeManager {
  if (activeManager === undefined) return attachScopeManager(ctx)
  return activeManager
}

/**
 * W2.5 experiment: designated Agent sees and can call the probe tool and sees
 * the guidance; an ordinary probe Workspace Session sees neither; a Fork child
 * designated as a derived node receives the same scope through its new Agent.
 * Sends real synthetic prompts to the two disposable Sessions and records the
 * event, invocation, and prompt-assembly evidence. Writes `lab/w2-scope-tools.json`.
 */
export async function runW2ScopeTools(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<{ sessionId: string; w2SessionIds: string[]; workspaceId: string }>(
    'h1-state.json'
  )
  const controller = svc<any>(ctx, 'sessionController')
  const toolsService = svc<any>(ctx, 'tools')
  const promptService = svc<any>(ctx, 'systemPrompt')
  if (
    h1 === undefined ||
    controller === undefined ||
    toolsService === undefined ||
    promptService === undefined
  ) {
    throw new Error('W2 scope tools: fixture state or host services are unavailable')
  }
  const designatedId = h1.sessionId
  const ordinaryId = h1.w2SessionIds.find((id) => id !== h1.sessionId)
  if (ordinaryId === undefined)
    throw new Error('W2 scope tools: no ordinary fixture Session is recorded')
  const manager = scopeManagerFor(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    designatedSessionId: designatedId,
    ordinarySessionId: ordinaryId,
    toolName: SCOPE_TOOL_NAME,
    guidanceName: SCOPE_GUIDANCE_NAME,
  }
  const started = Date.now()
  const inspectAgent = async (agent: any): Promise<Record<string, unknown>> => {
    const visible = (toolsService.getAll(agent) ?? []).map((tool: any) => String(tool.name))
    const direct = toolsService.get(SCOPE_TOOL_NAME, agent) !== undefined
    let assembly: any = null
    let assemblyError: string | null = null
    try {
      assembly = await promptService.assemble({ scope: agent, agent, session: agent.session })
    } catch (error) {
      assemblyError = errorText(error)
    }
    const sections: any[] = Array.isArray(assembly?.sections) ? assembly.sections : []
    const guidanceSection = sections.find((section: any) => section.name === SCOPE_GUIDANCE_NAME)
    const assemblyTools: string[] = (assembly?.tools ?? []).map((tool: any) => String(tool.name))
    return {
      toolRegisteredInScope: direct,
      toolInGetAll: visible.includes(SCOPE_TOOL_NAME),
      toolInAssembledPrompt: assemblyTools.includes(SCOPE_TOOL_NAME),
      guidanceSectionPresent: guidanceSection !== undefined,
      guidanceMarkerPresent:
        guidanceSection !== undefined &&
        String(guidanceSection.text ?? '').includes(SCOPE_GUIDANCE_MARKER),
      registryToolCount: visible.length,
      assembledToolCount: assemblyTools.length,
      registryToolNames: visible,
      assembledToolNames: assemblyTools,
      assemblyError,
    }
  }
  const newEventsOf = (agent: any, beforeMax: number): any[] =>
    (agent?.session?.ownEvents?.() ?? []).filter(
      (event: any) => typeof event?.seq === 'number' && event.seq > beforeMax
    )
  const maxSeqOf = (agent: any): number =>
    (agent?.session?.ownEvents?.() ?? []).reduce(
      (max: number, event: any) => Math.max(max, typeof event?.seq === 'number' ? event.seq : 0),
      0
    )
  const summarizeCalls = (events: any[]): Record<string, unknown> => {
    const toolCalls = events
      .filter((event: any) => event.type === 'tool/call')
      .map((event: any) => ({
        name: String(event.data?.name ?? ''),
        arguments: String(event.data?.arguments ?? '').slice(0, 200),
      }))
    const toolResults = events
      .filter((event: any) => event.type === 'tool/result')
      .map((event: any) => ({
        isError: event.data?.message?.isError === true || event.data?.error !== undefined,
        errorCode: event.data?.error?.code ?? null,
        text: Array.isArray(event.data?.message?.content)
          ? event.data.message.content
              .filter((b: any) => b?.type === 'text')
              .map((b: any) => String(b.text))
              .join(' ')
              .slice(0, 300)
          : '',
      }))
    const assistantText = events
      .filter((event: any) => event.type === 'assistant/message')
      .map((event: any) => assistantTextOfEvent(event))
      .filter(Boolean)
      .join(' ')
      .slice(0, 300)
    const turnEnds = events
      .filter((event: any) => event.type === 'turn/end')
      .map((event: any) => {
        const reason = event.data?.reason ?? {}
        return {
          kind: String(reason.kind ?? 'unknown'),
          errorCode: reason.error?.code ?? null,
          errorMessage:
            typeof reason.error?.message === 'string' ? reason.error.message.slice(0, 200) : null,
          cancelKind: reason.reason?.kind ?? null,
        }
      })
    return { toolCalls, toolResults, assistantText, turnEnds }
  }
  try {
    // 1) Persist designation and ensure the live designated Agent has the scope.
    result.designate = manager.designate(designatedId)
    const designatedResolved = await controller.resolveAgent(designatedId)
    const designatedAgent = designatedResolved.agent
    if (designatedAgent === undefined)
      throw new Error(
        `W2 scope tools: designated Agent unavailable: ${errorText(designatedResolved.error)}`
      )
    const installOutcome = manager.install(designatedAgent)
    result.installDesignated = installOutcome
    if (!installOutcome.installed)
      throw new Error(`W2 scope tools: install failed: ${installOutcome.error}`)

    const ordinaryResolved = await controller.resolveAgent(ordinaryId)
    const ordinaryAgent = ordinaryResolved.agent
    result.ordinaryAgentResolved = ordinaryAgent !== undefined

    result.designatedBeforePrompt = await inspectAgent(designatedAgent)
    result.ordinaryBeforePrompt =
      ordinaryAgent === undefined ? null : await inspectAgent(ordinaryAgent)

    // 2) Designated Agent: real model turn must see and successfully call the scoped tool.
    const beforeD = maxSeqOf(designatedAgent)
    const invocationMarkD = readInvocations().length
    const promptD =
      'P0 scoped tool check. Call the runtime_probe_scope_ping tool with note SCOPED_OK, then reply with exactly SCOPE_TOOL_DONE and nothing else.'
    const acceptedD = await controller.prompt(
      {
        requestId: `w2s-d-${stamp()}`,
        sessionId: designatedId,
        mode: 'queue',
        content: [{ type: 'text', text: promptD }],
      },
      new AbortController().signal
    )
    const waitedD = await controller.wait(
      { sessionId: designatedId, timeoutMs: 120000, maxMessages: 20 },
      AbortSignal.timeout(150000)
    )
    const eventsD = newEventsOf(designatedAgent, beforeD)
    const invocationsAfterD = readInvocations()
      .slice(invocationMarkD)
      .filter((record) => record.note === 'SCOPED_OK' && record.sessionId === designatedId)
    result.designatedPrompt = {
      promptText: promptD,
      accepted: acceptedD.accepted === true,
      waitReason: String(waitedD.reason),
      runningAfter: waitedD.state?.running === true,
      newEventTypes: eventsD.map((event: any) => String(event.type)),
      ...summarizeCalls(eventsD),
      scopedInvocationRecorded: invocationsAfterD.length > 0,
      scopedInvocationCount: invocationsAfterD.length,
    }

    // 3) Ordinary Workspace Session: same tool name is absent and not executable.
    if (ordinaryAgent !== undefined) {
      const beforeO = maxSeqOf(ordinaryAgent)
      const invocationMarkO = readInvocations().length
      const promptO =
        'P0 ordinary-scope check. The tool runtime_probe_scope_ping is reserved for designated probe sessions. If it is not available to you, reply with exactly SCOPE_TOOL_UNAVAILABLE and do not call any tools.'
      const acceptedO = await controller.prompt(
        {
          requestId: `w2s-o-${stamp()}`,
          sessionId: ordinaryId,
          mode: 'queue',
          content: [{ type: 'text', text: promptO }],
        },
        new AbortController().signal
      )
      const waitedO = await controller.wait(
        { sessionId: ordinaryId, timeoutMs: 120000, maxMessages: 20 },
        AbortSignal.timeout(150000)
      )
      const eventsO = newEventsOf(ordinaryAgent, beforeO)
      const invocationsAfterO = readInvocations()
        .slice(invocationMarkO)
        .filter((record) => record.sessionId === ordinaryId)
      result.ordinaryPrompt = {
        promptText: promptO,
        accepted: acceptedO.accepted === true,
        waitReason: String(waitedO.reason),
        runningAfter: waitedO.state?.running === true,
        newEventTypes: eventsO.map((event: any) => String(event.type)),
        ...summarizeCalls(eventsO),
        scopedInvocationRecorded: invocationsAfterO.length > 0,
      }
      result.ordinaryAfterPrompt = await inspectAgent(ordinaryAgent)
    }

    // 4) Fork: a derived node Session is designated, receives the scope on its new Agent.
    const forkInfo: Record<string, unknown> = {}
    result.fork = forkInfo
    try {
      const forked = await controller.fork({ sessionId: designatedId })
      const childId = String(forked.sessionId)
      forkInfo.childSessionId = childId
      forkInfo.distinctFromSource = childId !== designatedId
      forkInfo.designated = manager.designate(childId)
      const childResolved = await controller.resolveAgent(childId)
      const childAgent = childResolved.agent
      forkInfo.childAgentResolved = childAgent !== undefined
      if (childAgent !== undefined) {
        forkInfo.installOnResolve = manager.install(childAgent)
        const childInspect = await inspectAgent(childAgent)
        forkInfo.childInspect = childInspect
        if (childInspect.toolRegisteredInScope === true) {
          const callId = `probe-scope-fork-${stamp()}`
          const batch = await toolsService.execute({
            calls: [
              {
                type: 'tool-call',
                id: callId,
                name: SCOPE_TOOL_NAME,
                arguments: JSON.stringify({ note: 'FORK_OK' }),
              },
            ],
            signal: new AbortController().signal,
            agent: childAgent,
          })
          const outcome = batch?.results?.[0]?.result
          forkInfo.directExecution = {
            callId,
            isError: outcome?.isError === true,
            errorCode: outcome?.error?.code ?? null,
            value: outcome?.value ?? null,
            contentText: Array.isArray(outcome?.content)
              ? outcome.content
                  .filter((b: any) => b?.type === 'text')
                  .map((b: any) => String(b.text))
                  .join(' ')
                  .slice(0, 300)
              : '',
            invocationRecorded: readInvocations().some(
              (record) => record.note === 'FORK_OK' && record.sessionId === childId
            ),
          }
        }
      }
    } catch (error) {
      forkInfo.error = errorText(error)
    }

    // 5) Post-prompt scope facts remain: designated still has it, ordinary still does not.
    result.designatedAfterPrompt = await inspectAgent(designatedAgent)
    if (ordinaryAgent !== undefined)
      result.ordinaryAfterPromptFinal = await inspectAgent(ordinaryAgent)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-scope-tools.json', result)
    const d = result.designatedBeforePrompt as any
    const o = result.ordinaryBeforePrompt as any
    const summary = `designatedVisible=${d?.toolInAssembledPrompt}/guidance=${d?.guidanceSectionPresent}; ordinaryVisible=${o?.toolInAssembledPrompt}/guidance=${o?.guidanceSectionPresent}; designatedCall=${(result.designatedPrompt as any)?.scopedInvocationRecorded}; ordinaryReply=${(result.ordinaryPrompt as any)?.assistantText ?? ''}; fork=${(result.fork as any)?.error ? 'error' : ((result.fork as any)?.childSessionId ?? 'none')}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-scope-tools.json', result)
    throw error
  }
}

// Keep imports referenced when bundling for the Host runtime.
void existsSync
void delay

/**
 * Read-only scope inspection: report the assembled tool order and guidance
 * visibility for the designated H1 Session, the ordinary fixture Session, and
 * every designated Fork child, without prompting any model.
 * Writes `lab/w2-scope-inspect.json`.
 */
export async function inspectW2Scope(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<{ sessionId: string; w2SessionIds: string[] }>('h1-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  const toolsService = svc<any>(ctx, 'tools')
  const promptService = svc<any>(ctx, 'systemPrompt')
  if (
    h1 === undefined ||
    controller === undefined ||
    toolsService === undefined ||
    promptService === undefined
  ) {
    throw new Error('W2 scope inspect: fixture state or host services are unavailable')
  }
  const manager = scopeManagerFor(ctx)
  const ordinaryId = h1.w2SessionIds.find((id) => id !== h1.sessionId)
  const designated = readScopeState().designated
  const inspectOne = async (sessionId: string): Promise<Record<string, unknown>> => {
    const resolved = await controller.resolveAgent(sessionId)
    const agent = resolved.agent
    if (agent === undefined)
      return { sessionId, resolved: false, error: errorText(resolved.error).slice(0, 200) }
    const install = manager.install(agent)
    const visible: string[] = (toolsService.getAll(agent) ?? []).map((tool: any) =>
      String(tool.name)
    )
    let assembly: any = null
    let assemblyError: string | null = null
    try {
      assembly = await promptService.assemble({ scope: agent, agent, session: agent.session })
    } catch (error) {
      assemblyError = errorText(error)
    }
    const sections: any[] = Array.isArray(assembly?.sections) ? assembly.sections : []
    const assembledTools: string[] = (assembly?.tools ?? []).map((tool: any) => String(tool.name))
    const index = assembledTools.indexOf(SCOPE_TOOL_NAME)
    return {
      sessionId,
      resolved: true,
      install,
      toolInGetAll: visible.includes(SCOPE_TOOL_NAME),
      toolInAssembledPrompt: index >= 0,
      assembledToolIndexZeroBased: index >= 0 ? index : null,
      assembledToolCount: assembledTools.length,
      guidanceSectionCount: sections.filter((section: any) => section.name === SCOPE_GUIDANCE_NAME)
        .length,
      guidanceMarkerPresent: sections.some(
        (section: any) =>
          section.name === SCOPE_GUIDANCE_NAME &&
          String(section.text ?? '').includes(SCOPE_GUIDANCE_MARKER)
      ),
      assembledToolNames: assembledTools,
      assemblyError,
    }
  }
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    designatedSessionId: h1.sessionId,
    ordinarySessionId: ordinaryId ?? null,
    designatedState: designated,
  }
  const designatedInspect = await inspectOne(h1.sessionId)
  result.designated = designatedInspect
  if (ordinaryId !== undefined) result.ordinary = await inspectOne(ordinaryId)
  const children = designated.filter((id) => id !== h1.sessionId && id !== ordinaryId)
  const childInspections: Record<string, unknown>[] = []
  for (const child of children) childInspections.push(await inspectOne(child))
  result.forkChildren = childInspections
  writeLab('w2-scope-inspect.json', result)
  const d = designatedInspect as any
  return {
    summary: `designated tools=${d.assembledToolCount} probeIndex=${d.assembledToolIndexZeroBased} guidanceSections=${d.guidanceSectionCount}; ordinary=${(result.ordinary as any)?.toolInAssembledPrompt}; forkChildren=${childInspections.length}`,
    result,
  }
}

/**
 * W2.5 fresh-registration check: create a brand-new probe-owned Session in the
 * disposable Workspace, designate it through the live scope manager (which
 * registers the current tool definition fresh in that Agent scope), inspect
 * its assembled tool schema and guidance, then prompt its model to call the
 * scoped tool. This isolates the current probe build from any stale
 * registration adopted in long-lived earlier Agents. Writes `lab/w2-scope-fresh.json`.
 */
export async function runW2ScopeFresh(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<{ sessionId: string; w2SessionIds: string[]; workspaceId: string }>(
    'h1-state.json'
  )
  const controller = svc<any>(ctx, 'sessionController')
  const toolsService = svc<any>(ctx, 'tools')
  const promptService = svc<any>(ctx, 'systemPrompt')
  if (
    h1 === undefined ||
    controller === undefined ||
    toolsService === undefined ||
    promptService === undefined
  ) {
    throw new Error('W2 scope fresh: fixture state or host services are unavailable')
  }
  const manager = scopeManagerFor(ctx)
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    workspaceId: h1.workspaceId,
  }
  const started = Date.now()
  try {
    const created = await controller.create({ workspaceId: h1.workspaceId })
    const sessionId = String(created.sessionId)
    result.sessionId = sessionId
    const resolved = await controller.resolveAgent(sessionId)
    const agent = resolved.agent
    if (agent === undefined)
      throw new Error(`fresh Agent unavailable: ${errorText(resolved.error)}`)
    result.designate = manager.designate(sessionId)
    result.install = manager.install(agent)
    const definition = toolsService.get(SCOPE_TOOL_NAME, agent)
    result.registeredTool =
      definition === undefined
        ? null
        : {
            name: definition.name,
            description: definition.description,
            parameters: definition.parameters,
          }
    const visible: string[] = (toolsService.getAll(agent) ?? []).map((tool: any) =>
      String(tool.name)
    )
    const assembly = await promptService.assemble({ scope: agent, agent, session: agent.session })
    const assembledTools: string[] = (assembly?.tools ?? []).map((tool: any) => String(tool.name))
    const sections: any[] = Array.isArray(assembly?.sections) ? assembly.sections : []
    const probeSchema =
      (assembly?.tools ?? []).find((tool: any) => tool.name === SCOPE_TOOL_NAME)?.parameters ?? null
    result.beforePrompt = {
      toolInGetAll: visible.includes(SCOPE_TOOL_NAME),
      toolInAssembledPrompt: assembledTools.includes(SCOPE_TOOL_NAME),
      assembledToolIndexZeroBased: assembledTools.indexOf(SCOPE_TOOL_NAME),
      assembledToolCount: assembledTools.length,
      assembledProbeParameters: probeSchema,
      guidanceSectionPresent: sections.some((section: any) => section.name === SCOPE_GUIDANCE_NAME),
      guidanceMarkerPresent: sections.some(
        (section: any) =>
          section.name === SCOPE_GUIDANCE_NAME &&
          String(section.text ?? '').includes(SCOPE_GUIDANCE_MARKER)
      ),
    }
    const beforeMax = (agent.session.ownEvents() ?? []).reduce(
      (max: number, event: any) => Math.max(max, typeof event?.seq === 'number' ? event.seq : 0),
      0
    )
    const invocationMark = readInvocations().length
    const promptText =
      'P0 fresh designated scope check. Call the runtime_probe_scope_ping tool with note FRESH_OK, then reply with exactly FRESH_SCOPE_DONE and nothing else.'
    const accepted = await controller.prompt(
      {
        requestId: `w2f-${stamp()}`,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: promptText }],
      },
      new AbortController().signal
    )
    const waited = await controller.wait(
      { sessionId, timeoutMs: 120000, maxMessages: 20 },
      AbortSignal.timeout(150000)
    )
    const events = (agent.session.ownEvents() ?? []).filter(
      (event: any) => typeof event?.seq === 'number' && event.seq > beforeMax
    )
    result.prompt = {
      promptText,
      accepted: accepted.accepted === true,
      waitReason: String(waited.reason),
      runningAfter: waited.state?.running === true,
      newEventTypes: events.map((event: any) => String(event.type)),
      toolCalls: events
        .filter((event: any) => event.type === 'tool/call')
        .map((event: any) => ({
          name: String(event.data?.name ?? ''),
          arguments: String(event.data?.arguments ?? '').slice(0, 200),
        })),
      toolResults: events
        .filter((event: any) => event.type === 'tool/result')
        .map((event: any) => ({
          isError: event.data?.message?.isError === true || event.data?.error !== undefined,
          errorCode: event.data?.error?.code ?? null,
          text: Array.isArray(event.data?.message?.content)
            ? event.data.message.content
                .filter((b: any) => b?.type === 'text')
                .map((b: any) => String(b.text))
                .join(' ')
                .slice(0, 300)
            : '',
        })),
      assistantText: events
        .filter((event: any) => event.type === 'assistant/message')
        .map((event: any) => assistantTextOfEvent(event))
        .filter(Boolean)
        .join(' ')
        .slice(0, 300),
      turnEnds: events
        .filter((event: any) => event.type === 'turn/end')
        .map((event: any) => {
          const reason = event.data?.reason ?? {}
          return {
            kind: String(reason.kind ?? 'unknown'),
            errorCode: reason.error?.code ?? null,
            errorMessage:
              typeof reason.error?.message === 'string' ? reason.error.message.slice(0, 240) : null,
          }
        }),
      invocationRecorded: readInvocations()
        .slice(invocationMark)
        .some((record) => record.note === 'FRESH_OK' && record.sessionId === sessionId),
    }
    result.totalDurationMs = Date.now() - started
    writeLab('w2-scope-fresh.json', result)
    const p = result.prompt as any
    return {
      summary: `session=${sessionId}; tools=${(result.beforePrompt as any).assembledToolCount}; probeIndex=${(result.beforePrompt as any).assembledToolIndexZeroBased}; call=${p.toolCalls.map((c: any) => c.name).join(',') || 'none'}; reply=${p.assistantText || 'none'}; turn=${p.turnEnds.map((t: any) => t.kind + (t.errorCode ? '/' + t.errorCode : '')).join(',')}`,
      result,
    }
  } catch (error) {
    result.error = errorText(error)
    result.totalDurationMs = Date.now() - started
    writeLab('w2-scope-fresh.json', result)
    throw error
  }
}
