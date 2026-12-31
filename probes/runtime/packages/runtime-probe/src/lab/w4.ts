/**
 * W4 lab: durable decision wait with concludeTurn, single explicit resume
 * across a real Desktop restart, duplicate/incomplete/cancelled submissions,
 * and quiet-boundary Fork prefix/snapshot consistency.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  assistantTextOfEvent,
  errorText,
  labDir,
  readLab,
  sha256File,
  sha256Text,
  stamp,
  svc,
  writeLab,
} from './util.ts'

interface DecisionBatch {
  batchId: string
  sessionId: string
  status:
    'open' | 'submitted' | 'completed' | 'cancelled' | 'resuming' | 'awaiting-user-confirmation'
  answer: string | null
  resumeKey: string
  resumeRequestId: string
  resumeSent: boolean
  resumeConfirmed: boolean
  createdAt: string
  updatedAt: string
}
interface DecisionState {
  schemaVersion: 1
  batches: DecisionBatch[]
}

function readDecisions(): DecisionState {
  try {
    const raw = JSON.parse(
      readFileSync(join(labDir(), 'w4-decisions.json'), 'utf8')
    ) as DecisionState
    if (raw?.schemaVersion === 1 && Array.isArray(raw.batches)) return raw
  } catch {
    /* fall through */
  }
  return { schemaVersion: 1, batches: [] }
}
function writeDecisions(state: DecisionState): void {
  const target = join(labDir(), 'w4-decisions.json')
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  renameSync(temp, target)
}

function decisionTool(batchIdDefault: string): Record<string, unknown> {
  return {
    name: 'runtime_probe_decide',
    description:
      'Persist an open runtime-probe decision batch for this Session, then conclude the current turn so the user can decide. Call once with the given requestId.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['requestId'],
      properties: {
        requestId: { type: 'string', description: 'Closed synthetic decision batch id.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['status', 'batchId', 'resumeKey', 'concludeRequested'],
        properties: {
          status: { type: 'string' },
          batchId: { type: 'string' },
          resumeKey: { type: 'string' },
          concludeRequested: { type: 'boolean' },
        },
      },
      render: (_a: unknown, v: any) => [
        {
          type: 'text',
          text: `decision batch ${String(v?.batchId)} is ${String(v?.status)}; resumeKey=${String(v?.resumeKey)}`,
        },
      ],
    },
    async execute(args: unknown, exec: any): Promise<unknown> {
      const requestId = (args as any)?.requestId
      if (typeof requestId !== 'string' || !/^w4-[a-z0-9-]{1,30}$/.test(requestId))
        throw new Error('runtime_probe_decide requires a closed requestId')
      const state = readDecisions()
      const existing = state.batches.find((b) => b.batchId === requestId)
      if (existing !== undefined)
        return {
          status: existing.status,
          batchId: existing.batchId,
          resumeKey: existing.resumeKey,
          concludeRequested: true,
        }
      if (state.batches.some((b) => b.sessionId === exec?.agent?.id && b.status === 'open'))
        throw new Error('this Session already has an open probe decision batch')
      const now = new Date().toISOString()
      const batch: DecisionBatch = {
        batchId: requestId,
        sessionId: String(exec?.agent?.id ?? ''),
        status: 'open',
        answer: null,
        resumeKey: `resume-key-${requestId}`,
        resumeRequestId: `w4-resume-req-${requestId}`,
        resumeSent: false,
        resumeConfirmed: false,
        createdAt: now,
        updatedAt: now,
      }
      writeDecisions({ schemaVersion: 1, batches: [...state.batches, batch] })
      exec.concludeTurn()
      return {
        status: 'waiting',
        batchId: requestId,
        resumeKey: batch.resumeKey,
        concludeRequested: true,
      }
    },
  }
}

const decisionSurfaceDisposers: Array<() => void> = []
const decisionSurfaceAgents = new WeakSet<object>()

/**
 * Keep the disposable W4 fixture decision-only. The initial 0.4 retarget
 * showed that a standard W4 Session regained every native tool after restart
 * and could run shell/PTC calls instead of continuing the probe batch. Hide
 * inherited tools, register only the probe decision command, and deny every
 * other call with an Agent-scoped guard. Returns measured visibility for the
 * evidence record.
 */
function installDecisionSurface(agent: any): Record<string, unknown> {
  const tools = agent?.ctx?.tools ?? agent?.ctx?.get?.('tools')
  const out: Record<string, unknown> = {}
  if (tools === undefined) return { installed: false, error: 'agent.ctx.tools unavailable' }
  if (agent !== null && typeof agent === 'object' && decisionSurfaceAgents.has(agent)) {
    const names = (tools.getAll(agent) ?? []).map((tool: any) => String(tool?.name ?? tool))
    return {
      installed: names.includes('runtime_probe_decide'),
      reused: true,
      visibleTools: names,
      allowedTools: ['runtime_probe_decide'],
      unhiddenToolsDeniedByGuard: names.filter((n: string) => n !== 'runtime_probe_decide'),
    }
  }
  try {
    if (typeof tools.get !== 'function' || tools.get('runtime_probe_decide', agent) === undefined) {
      const disposeRegister = tools.register(decisionTool('w4-batch-1'))
      if (typeof disposeRegister === 'function') decisionSurfaceDisposers.push(disposeRegister)
      out.registered = true
    } else {
      out.alreadyRegistered = true
    }
  } catch (error) {
    out.registerError = errorText(error)
  }
  try {
    if (typeof tools.restrict === 'function') {
      // restrict() filters inherited host tools only; probe tools registered on
      // the Agent scope remain visible. An empty allowlist therefore leaves
      // exactly the probe-owned decision command on this disposable Agent.
      const disposeRestrict = tools.restrict({ allow: [] })
      if (typeof disposeRestrict === 'function') decisionSurfaceDisposers.push(disposeRestrict)
      out.restricted = true
    } else {
      out.restrictError = 'tools.restrict unavailable'
    }
  } catch (error) {
    out.restrictError = errorText(error)
  }
  try {
    if (typeof tools.guard === 'function') {
      const disposeGuard = tools.guard((exec: any) => {
        const name = String(exec?.name ?? '')
        if (name === 'runtime_probe_decide') return undefined
        return `tool "${name}" is denied by the W4 probe decision-only fixture guard`
      })
      if (typeof disposeGuard === 'function') decisionSurfaceDisposers.push(disposeGuard)
      out.guardInstalled = true
    } else {
      out.guardError = 'tools.guard unavailable'
    }
  } catch (error) {
    out.guardError = errorText(error)
  }
  try {
    const names = (tools.getAll(agent) ?? []).map((tool: any) => String(tool?.name ?? tool))
    out.visibleTools = names
    out.decisionToolListed = names.includes('runtime_probe_decide')
    out.allowedTools = ['runtime_probe_decide']
    out.unhiddenToolsDeniedByGuard = names.filter((name: string) => name !== 'runtime_probe_decide')
  } catch (error) {
    out.visibilityError = errorText(error)
  }
  // 0.4.0-rc.1 keeps host-dynamic cua_run_code outside restrict(), so it may
  // stay listed; the decision-only guard explicitly denies every tool except
  // runtime_probe_decide, including any unhidden dynamic tool.
  out.installed =
    out.decisionToolListed === true && out.guardInstalled === true && out.restricted === true
  if (out.installed === true) decisionSurfaceAgents.add(agent)
  return out
}

function summaryEvents(events: readonly any[]): {
  events: any[]
  assistantText: string
  toolCalls: any[]
  toolResults: any[]
} {
  const out: any[] = []
  const toolCalls: any[] = []
  const toolResults: any[] = []
  for (const event of events) {
    const type = String(event?.type ?? 'unknown')
    const entry: Record<string, unknown> = { seq: event?.seq ?? null, type }
    if (type === 'turn/end') entry.reasonKind = event?.data?.reason?.kind ?? null
    if (type === 'tool/call') {
      entry.toolName = event?.data?.name ?? null
      toolCalls.push({
        name: event?.data?.name ?? null,
        arguments: String(event?.data?.arguments ?? '').slice(0, 200),
      })
    }
    if (type === 'tool/result') {
      const isError = event?.data?.message?.isError === true || event?.data?.error !== undefined
      entry.isError = isError
      const dataKeys = Object.keys(event?.data ?? {})
      entry.dataKeys = dataKeys
      toolResults.push({
        isError,
        dataKeys,
        content: Array.isArray(event?.data?.message?.content)
          ? event.data.message.content
              .filter((b: any) => b?.type === 'text')
              .map((b: any) => String(b.text))
              .join(' ')
              .slice(0, 300)
          : '',
      })
    }
    out.push(entry)
  }
  return {
    events: out,
    assistantText: events
      .filter((e) => e.type === 'assistant/message')
      .map((e) => assistantTextOfEvent(e))
      .filter(Boolean)
      .join(' ')
      .slice(0, 300),
    toolCalls,
    toolResults,
  }
}

async function runForkConsistency(ctx: Context): Promise<Record<string, unknown>> {
  const h1 = readLab<any>('h1-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  const result: Record<string, unknown> = { capturedAt: new Date().toISOString() }
  if (h1 === undefined || controller === undefined)
    return { error: 'fixture state or sessionController unavailable' }
  try {
    const resolved = await controller.resolveAgent(h1.sessionId)
    const agent = resolved.agent
    if (agent === undefined) return { error: 'H1 agent unavailable' }
    const ownEvents: any[] = agent.session.ownEvents()
    const maxSeq = ownEvents.reduce((m, e) => Math.max(m, Number(e?.seq ?? 0)), 0)
    const normalize = (events: readonly any[]) =>
      events.map((e) => ({ seq: e.seq, type: e.type, time: e.time, data: e.data }))
    const sourceBefore = sha256Text(
      JSON.stringify(normalize(ownEvents.filter((e) => e.seq <= maxSeq)))
    )
    const snapshot = readLab<any>('w3-frozen-snapshot.json')
    const artifactsDir = join(h1.enclosurePath, 'artifacts')
    const currentFileHashes = (snapshot?.files ?? []).map((f: any) => ({
      path: f.path,
      sha256: f.path.startsWith('artifacts/')
        ? sha256File(join(artifactsDir, String(f.path).slice('artifacts/'.length)))
        : sha256File(join(h1.enclosurePath, String(f.path))),
    }))
    const snapshotMatches =
      JSON.stringify(currentFileHashes) ===
      JSON.stringify((snapshot?.files ?? []).map((f: any) => ({ path: f.path, sha256: f.sha256 })))
    const forked = await controller.fork({ sessionId: h1.sessionId, atSeq: maxSeq })
    const childId = String(forked.sessionId)
    const childResolved = await controller.resolveAgent(childId)
    const childAgent = childResolved.agent
    // ownEvents() lists only events owned by the child's own log segment;
    // the inherited prefix is read through snapshotEvents().
    const childEvents: any[] = (childAgent?.session?.snapshotEvents?.() ??
      childAgent?.session?.ownEvents?.() ??
      []) as any[]
    const childPrefix = childEvents.filter((e) => Number(e?.seq ?? 0) <= maxSeq)
    const childPrefixHash = sha256Text(JSON.stringify(normalize(childPrefix)))
    const sourceAfterEvents: any[] = agent.session.ownEvents()
    const sourceAfter = sha256Text(
      JSON.stringify(normalize(sourceAfterEvents.filter((e) => e.seq <= maxSeq)))
    )
    const hashesAfterFork = (snapshot?.files ?? []).map((f: any) => ({
      path: f.path,
      sha256: f.path.startsWith('artifacts/')
        ? sha256File(join(artifactsDir, String(f.path).slice('artifacts/'.length)))
        : sha256File(join(h1.enclosurePath, String(f.path))),
    }))
    Object.assign(result, {
      sourceSessionId: h1.sessionId,
      childSessionId: childId,
      distinctChild: childId !== h1.sessionId,
      atSeq: maxSeq,
      boundary: 'latest committed event of quiescent source (inclusive)',
      sourceEventCount: ownEvents.length,
      childEventCount: childEvents.length,
      childCopiedPrefixCount: childPrefix.length,
      sourcePrefixHash: sourceBefore,
      childPrefixHash,
      prefixMatches:
        sourceBefore === childPrefixHash &&
        childPrefix.length === ownEvents.filter((e) => e.seq <= maxSeq).length,
      sourceEventsUnchangedAfterFork: sourceBefore === sourceAfter,
      sourceEventCountAfter: sourceAfterEvents.length,
      frozenSnapshotHashBefore: snapshot?.snapshotHash ?? null,
      fileHashesBefore: currentFileHashes,
      snapshotFilesMatchSnapshotRecord: snapshotMatches,
      snapshotFilesUnchangedAfterFork:
        JSON.stringify(hashesAfterFork) === JSON.stringify(currentFileHashes),
      childResolved: childAgent !== undefined,
      childSeedEventTypes: childEvents.filter((e) => e.seq > maxSeq).map((e) => e.type),
    })
    result.consistent =
      result.prefixMatches === true &&
      result.sourceEventsUnchangedAfterFork === true &&
      result.snapshotFilesMatchSnapshotRecord === true &&
      result.snapshotFilesUnchangedAfterFork === true
  } catch (error) {
    result.error = errorText(error)
    result.consistent = false
  }
  writeLab('w4-fork.json', result)
  return result
}

async function prepare(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const h1 = readLab<any>('h1-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  if (h1 === undefined || controller === undefined)
    throw new Error('W4 prepare: fixture state or sessionController unavailable')
  const fork = await runForkConsistency(ctx)
  const created = await controller.create({ workspaceId: h1.workspaceId })
  const sessionId = String(created.sessionId)
  const resolved = await controller.resolveAgent(sessionId)
  const agent = resolved.agent
  if (agent === undefined) throw new Error('W4 prepare: new Agent unavailable')
  const decisionSurface = installDecisionSurface(agent)
  if (decisionSurface.installed !== true)
    throw new Error(
      `W4 prepare: decision-only tool surface failed: ${JSON.stringify(decisionSurface)}`
    )
  const beforeMax = (agent.session.ownEvents() ?? []).reduce(
    (m: number, e: any) => Math.max(m, Number(e?.seq ?? 0)),
    0
  )
  const promptText =
    'P0 durable decision wait probe. Call the runtime_probe_decide tool with requestId "w4-batch-1". After the tool returns, do not call any other tools and do not write any text.'
  const accepted = await controller.prompt(
    {
      requestId: `w4-prep-${stamp()}`,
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
  const newEvents = (agent.session.ownEvents() ?? []).filter(
    (e: any) => Number(e?.seq ?? 0) > beforeMax
  )
  const sum = summaryEvents(newEvents)
  const decisions = readDecisions()
  const batch = decisions.batches.find((b) => b.batchId === 'w4-batch-1')
  const result: Record<string, unknown> = {
    phase: 'awaiting-restart',
    preparedAt: new Date().toISOString(),
    hostPid: process.pid,
    sessionId,
    batchId: 'w4-batch-1',
    decisionSurface,
    batchStateAfterTool: batch ?? null,
    forkConsistency: fork,
    modelCall: {
      promptText,
      accepted: accepted.accepted === true,
      waitReason: String(waited.reason),
      runningAfter: waited.state?.running === true,
      eventCount: newEvents.length,
      ...sum,
    },
    openBatchPersisted: batch?.status === 'open' && batch?.resumeKey === 'resume-key-w4-batch-1',
    concludedTurn:
      sum.events.some((e) => e.type === 'turn/end' && e.reasonKind === 'completed') &&
      sum.toolCalls.some((c) => c.name === 'runtime_probe_decide'),
    eventCountAtPrepare: (agent.session.ownEvents() ?? []).length,
    turnStartsAtPrepare: (agent.session.ownEvents() ?? []).filter(
      (e: any) => e.type === 'turn/start'
    ).length,
    assistantMessagesAtPrepare: (agent.session.ownEvents() ?? []).filter(
      (e: any) => e.type === 'assistant/message'
    ).length,
  }
  writeLab('w4-state.json', result)
  const summary = `session=${sessionId}; modelToolCall=${sum.toolCalls.map((c) => c.name).join(',') || 'none'}; batch=${batch?.status ?? 'missing'}; wait=${waited.reason}; turnEnd=${sum.events
    .filter((e) => e.type === 'turn/end')
    .map((e) => e.reasonKind)
    .join(',')}; forkConsistent=${(fork as any).consistent}`
  return { summary, result }
}

async function submitBatch(
  ctx: Context,
  batchId: string,
  answer: string
): Promise<Record<string, unknown>> {
  const controller = svc<any>(ctx, 'sessionController')
  if (controller === undefined) return { accepted: false, reason: 'service-missing' }
  const state = readDecisions()
  const batch = state.batches.find((b) => b.batchId === batchId)
  if (batch === undefined) return { accepted: false, reason: 'missing' }
  if (!['approve', 'reject'].includes(answer))
    return { accepted: false, reason: 'incomplete-submission', batchStatus: batch.status }
  if (batch.status !== 'open')
    return { accepted: false, reason: `not-open:${batch.status}`, resumeSent: false }
  // Atomic synchronous transition before any await: concurrent/duplicate submissions see submitted.
  batch.status = 'submitted'
  batch.answer = answer
  batch.updatedAt = new Date().toISOString()
  writeDecisions(state)
  try {
    const accepted = await controller.prompt(
      {
        requestId: batch.resumeRequestId,
        sessionId: batch.sessionId,
        mode: 'queue',
        content: [
          {
            type: 'text',
            text: `Decision batch ${batchId} submitted with complete selection: ${answer}. Continue exactly once and reply W4_RESUMED_OK.`,
          },
        ],
      },
      new AbortController().signal
    )
    const latest = readDecisions()
    const record = latest.batches.find((b) => b.batchId === batchId)
    if (record !== undefined) {
      record.resumeSent = true
      record.updatedAt = new Date().toISOString()
      writeDecisions(latest)
    }
    return {
      accepted: true,
      sent: true,
      promptAccepted: accepted.accepted === true,
      resumeRequestId: batch.resumeRequestId,
    }
  } catch (error) {
    return { accepted: true, sent: false, error: errorText(error) }
  }
}

async function postRestart(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const prev = readLab<any>('w4-state.json')
  const controller = svc<any>(ctx, 'sessionController')
  if (prev === undefined || controller === undefined)
    throw new Error('W4 post-restart: state or service unavailable')
  const result: Record<string, unknown> = {
    phase: 'post-restart',
    capturedAt: new Date().toISOString(),
    hostPid: process.pid,
    preparedHostPid: prev.hostPid,
    sessionId: prev.sessionId,
    batchId: prev.batchId,
  }
  try {
    const resolved = await controller.resolveAgent(prev.sessionId)
    const agent = resolved.agent
    if (agent === undefined)
      throw new Error(`W4 resumed Agent unavailable: ${errorText(resolved.error)}`)
    // The 0.4.0-rc.1 retarget must explicitly rebuild the decision-only
    // surface after a cold restart; otherwise the standard Agent reverts to
    // all native tools and may explore the machine instead of replying.
    const decisionSurface = installDecisionSurface(agent)
    result.decisionSurfaceAfterRestart = decisionSurface
    if (decisionSurface.installed !== true)
      throw new Error(
        `W4 post-restart: decision-only tool surface failed: ${JSON.stringify(decisionSurface)}`
      )
    const eventsBefore = (agent.session.ownEvents() ?? []) as any[]
    const beforeCount = eventsBefore.length
    const beforeMax = eventsBefore.reduce((m, e) => Math.max(m, Number(e?.seq ?? 0)), 0)
    const restoreControlEvents = eventsBefore
      .slice(Number(prev.eventCountAtPrepare ?? eventsBefore.length))
      .map((e: any) => ({ seq: e.seq, type: e.type }))
    const beforeTurnStarts = eventsBefore.filter((e: any) => e.type === 'turn/start').length
    const beforeAssistantMessages = eventsBefore.filter(
      (e: any) => e.type === 'assistant/message'
    ).length
    const stateAtRestart = readDecisions()
    const batchAtRestart = stateAtRestart.batches.find((b) => b.batchId === prev.batchId)
    result.afterRestart = {
      agentResumed: true,
      eventCountBeforeSubmit: beforeCount,
      preparedEventCount: prev.eventCountAtPrepare,
      restoreControlEvents,
      turnStartsBeforeSubmit: beforeTurnStarts,
      assistantMessagesBeforeSubmit: beforeAssistantMessages,
      noAutomaticContinuation:
        beforeTurnStarts === Number(prev.turnStartsAtPrepare ?? 1) &&
        beforeAssistantMessages === Number(prev.assistantMessagesAtPrepare ?? 1),
      batchStatus: batchAtRestart?.status ?? null,
      batchStillOpen: batchAtRestart?.status === 'open',
      resumeSentBeforeSubmit: batchAtRestart?.resumeSent === true,
    }
    // Incomplete submission is rejected without a state transition.
    const incomplete = await submitBatch(ctx, prev.batchId, 'incomplete')
    const afterIncomplete = readDecisions().batches.find((b) => b.batchId === prev.batchId)
    result.incompleteSubmission = {
      response: incomplete,
      batchStatusAfter: afterIncomplete?.status,
      stillOpen: afterIncomplete?.status === 'open',
    }
    // Concurrent duplicate complete submissions: at most one sends the resume prompt.
    const [first, second] = await Promise.all([
      submitBatch(ctx, prev.batchId, 'approve'),
      submitBatch(ctx, prev.batchId, 'approve'),
    ])
    result.concurrentSubmissions = {
      first,
      second,
      exactlyOneSent: [first, second].filter((r) => r.sent === true).length === 1,
    }
    const waited = await controller.wait(
      { sessionId: prev.sessionId, timeoutMs: 120000, maxMessages: 20 },
      AbortSignal.timeout(150000)
    )
    const afterEvents = ((agent.session.ownEvents() ?? []) as any[]).filter(
      (e) => Number(e?.seq ?? 0) > beforeMax
    )
    const sum = summaryEvents(afterEvents)
    result.resumeOutcome = {
      waitReason: String(waited.reason),
      runningAfter: waited.state?.running === true,
      newEventCount: afterEvents.length,
      ...sum,
      userResumePromptCount: sum.events.filter((e) => e.type === 'user/message').length,
      turnStarts: sum.events.filter((e) => e.type === 'turn/start').length,
      turnEnds: sum.events.filter((e) => e.type === 'turn/end').map((e: any) => e.reasonKind),
      resumedExactlyOnce:
        String(waited.reason) === 'idle' &&
        waited.state?.running !== true &&
        sum.events.filter((e) => e.type === 'turn/start').length === 1 &&
        sum.events.filter((e) => e.type === 'turn/end' && e.reasonKind === 'completed').length ===
          1 &&
        sum.assistantText.trim() === 'W4_RESUMED_OK',
    }
    // Third duplicate after completion does nothing.
    const late = await submitBatch(ctx, prev.batchId, 'approve')
    result.lateDuplicate = late
    // Finalize state.
    const finalState = readDecisions()
    const record = finalState.batches.find((b) => b.batchId === prev.batchId)
    if (record !== undefined) {
      record.resumeConfirmed = (result.resumeOutcome as any).resumedExactlyOnce === true
      record.status = record.resumeConfirmed ? 'completed' : 'submitted'
      record.updatedAt = new Date().toISOString()
      writeDecisions(finalState)
    }
    result.finalBatch = readDecisions().batches.find((b) => b.batchId === prev.batchId) ?? null
    result.assistantReply = (result.resumeOutcome as any).assistantText
    result.totalNewEventsAfterRestart = afterEvents.length
    result.phase =
      (result.resumeOutcome as any).resumedExactlyOnce === true ? 'done' : 'post-restart-incomplete'
    writeLab('w4-state.json', { ...prev, ...result })
    const ro = result.resumeOutcome as any
    const summary = `resumed=${result.afterRestart && (result.afterRestart as any).agentResumed}; stillOpenAfterRestart=${(result.afterRestart as any).batchStillOpen}; incompleteRejected=${(result.incompleteSubmission as any).stillOpen}; exactlyOneResumeSent=${(result.concurrentSubmissions as any).exactlyOneSent}; turns=${ro.turnStarts}; reply=${ro.assistantText || 'none'}; status=${String((result.finalBatch as any)?.status)}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    writeLab('w4-state.json', { ...prev, ...result })
    throw error
  }
}

/** Carrier entry used by the existing runLab literal through the Host dispatcher. */
export async function runW4Lab(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const existing = readLab<any>('w4-state.json')
  if (existing === undefined || existing.phase === 'done') {
    if (existing?.phase === 'done') {
      if (existing.cancelCase === undefined) {
        // Cancelled-batch case (W4.2): obtain a fresh open batch through the
        // real tool, cancel it durably, then prove submission is refused and
        // produces no resume prompt or new turn.
        const controller = svc<any>(ctx, 'sessionController')
        const cancelCase: Record<string, unknown> = { capturedAt: new Date().toISOString() }
        try {
          if (controller === undefined) throw new Error('sessionController unavailable')
          const resolved = await controller.resolveAgent(existing.sessionId)
          const agent = resolved.agent
          if (agent === undefined)
            throw new Error('W4 session could not be resumed for cancel case')
          const decisionSurface = installDecisionSurface(agent)
          cancelCase.decisionSurface = decisionSurface
          if (decisionSurface.installed !== true)
            throw new Error(
              `W4 cancel case: decision-only tool surface failed: ${JSON.stringify(decisionSurface)}`
            )
          const before = (agent.session.ownEvents() ?? []) as any[]
          const beforeMax = before.reduce((m, e) => Math.max(m, Number(e?.seq ?? 0)), 0)
          const accepted = await controller.prompt(
            {
              requestId: `w4-cancel-${stamp()}`,
              sessionId: existing.sessionId,
              mode: 'queue',
              content: [
                {
                  type: 'text',
                  text: 'P0 cancelled decision probe. Call the runtime_probe_decide tool with requestId "w4-batch-cancel". After the tool returns, do not call any other tools and do not write any text.',
                },
              ],
            },
            new AbortController().signal
          )
          const waited = await controller.wait(
            { sessionId: existing.sessionId, timeoutMs: 120000, maxMessages: 20 },
            AbortSignal.timeout(150000)
          )
          const newEvents = ((agent.session.ownEvents() ?? []) as any[]).filter(
            (e) => Number(e?.seq ?? 0) > beforeMax
          )
          const sum = summaryEvents(newEvents)
          const batch = readDecisions().batches.find((b) => b.batchId === 'w4-batch-cancel')
          Object.assign(cancelCase, {
            promptAccepted: accepted.accepted === true,
            waitReason: String(waited.reason),
            toolCalled: sum.toolCalls.some((c) => c.name === 'runtime_probe_decide'),
            toolCalls: sum.toolCalls.map((c) => c.name),
            toolResults: sum.toolResults.map((r) => ({ isError: r.isError, content: r.content })),
            eventCount: newEvents.length,
            turnEnds: sum.events.filter((e) => e.type === 'turn/end').map((e) => e.reasonKind),
            batchStatusAfterTool: batch?.status ?? null,
          })
          if (batch?.status === 'open') {
            const state = readDecisions()
            const record = state.batches.find((b) => b.batchId === 'w4-batch-cancel')!
            record.status = 'cancelled'
            record.updatedAt = new Date().toISOString()
            writeDecisions(state)
            const eventsBeforeSubmit = ((agent.session.ownEvents() ?? []) as any[]).length
            const submit = await submitBatch(ctx, 'w4-batch-cancel', 'approve')
            await new Promise((r) => setTimeout(r, 1200))
            const eventsAfterSubmit = ((agent.session.ownEvents() ?? []) as any[]).length
            cancelCase.cancelTransition = {
              status: readDecisions().batches.find((b) => b.batchId === 'w4-batch-cancel')?.status,
              updatedAt: readDecisions().batches.find((b) => b.batchId === 'w4-batch-cancel')
                ?.updatedAt,
            }
            cancelCase.submitAfterCancel = submit
            cancelCase.eventsBeforeSubmit = eventsBeforeSubmit
            cancelCase.eventsAfterSubmit = eventsAfterSubmit
            cancelCase.noResumeAfterCancel =
              submit.accepted === false &&
              submit.sent !== true &&
              eventsBeforeSubmit === eventsAfterSubmit &&
              readDecisions().batches.find((b) => b.batchId === 'w4-batch-cancel')?.resumeSent ===
                false
          }
          cancelCase.passed =
            cancelCase.toolCalled === true &&
            cancelCase.batchStatusAfterTool === 'open' &&
            (cancelCase.cancelTransition as any)?.status === 'cancelled' &&
            cancelCase.noResumeAfterCancel === true
        } catch (error) {
          cancelCase.error = errorText(error)
          cancelCase.passed = false
        }
        existing.cancelCase = cancelCase
        writeLab('w4-state.json', existing)
        writeLab('w4-cancel-case.json', cancelCase)
        return {
          summary: `W4 already verified; cancel case passed=${String(cancelCase.passed)} toolCalled=${String(cancelCase.toolCalled)} batchAfterTool=${String(cancelCase.batchStatusAfterTool)} status=${String((cancelCase.cancelTransition as any)?.status)} submit=${JSON.stringify(cancelCase.submitAfterCancel)} noResume=${String(cancelCase.noResumeAfterCancel)}`,
          result: existing,
        }
      }
      if (existing.reconcile === undefined || (existing.reconcile as any).phase === 'preparing') {
        // W4.3 controlled unknown-outcome fixture: persist a resuming intent
        // AFTER the batch is open, then inject a fault by NOT calling the
        // native prompt API (simulating process loss before send confirmation).
        const controller = svc<any>(ctx, 'sessionController')
        const reconcile: Record<string, unknown> = {
          phase: 'preparing',
          capturedAt: new Date().toISOString(),
          hostPid: process.pid,
          batchId: 'w4-batch-reconcile',
        }
        try {
          if (controller === undefined) throw new Error('sessionController unavailable')
          const resolved = await controller.resolveAgent(existing.sessionId)
          const agent = resolved.agent
          if (agent === undefined) throw new Error('W4 session unavailable for reconcile fixture')
          const decisionSurface = installDecisionSurface(agent)
          reconcile.decisionSurface = decisionSurface
          if (decisionSurface.installed !== true)
            throw new Error(
              `W4 reconcile fixture: decision-only tool surface failed: ${JSON.stringify(decisionSurface)}`
            )
          const before = (agent.session.ownEvents() ?? []) as any[]
          const beforeMax = before.reduce((m, e) => Math.max(m, Number(e?.seq ?? 0)), 0)
          const accepted = await controller.prompt(
            {
              requestId: `w4-reconcile-prep-${stamp()}`,
              sessionId: existing.sessionId,
              mode: 'queue',
              content: [
                {
                  type: 'text',
                  text: 'P0 reconcile fixture. Call the runtime_probe_decide tool with requestId "w4-batch-reconcile". After the tool returns, do not call any other tools and do not write any text.',
                },
              ],
            },
            new AbortController().signal
          )
          const waited = await controller.wait(
            { sessionId: existing.sessionId, timeoutMs: 120000, maxMessages: 20 },
            AbortSignal.timeout(150000)
          )
          const newEvents = ((agent.session.ownEvents() ?? []) as any[]).filter(
            (e) => Number(e?.seq ?? 0) > beforeMax
          )
          const sum = summaryEvents(newEvents)
          const state = readDecisions()
          const batch = state.batches.find((b) => b.batchId === 'w4-batch-reconcile')
          Object.assign(reconcile, {
            promptAccepted: accepted.accepted === true,
            waitReason: String(waited.reason),
            toolCalled: sum.toolCalls.some((c) => c.name === 'runtime_probe_decide'),
            toolResults: sum.toolResults.map((r) => ({ isError: r.isError, content: r.content })),
            turnEnds: sum.events
              .filter((e: any) => e.type === 'turn/end')
              .map((e: any) => e.reasonKind),
            batchStatusAfterTool: batch?.status ?? null,
            eventsAtIntent: ((agent.session.ownEvents() ?? []) as any[]).length,
          })
          if (batch?.status === 'open') {
            // Durable intent transition, deliberately no native send call.
            batch.status = 'resuming'
            batch.resumeSent = true
            batch.resumeConfirmed = false
            batch.updatedAt = new Date().toISOString()
            writeDecisions(state)
            reconcile.faultInjected = 'skipped-native-prompt-after-durable-intent'
            reconcile.intentPersisted = {
              status: 'resuming',
              resumeRequestId: batch.resumeRequestId,
              resumeSent: true,
              resumeConfirmed: false,
              updatedAt: batch.updatedAt,
            }
            reconcile.uniqueMarkerText = `Decision batch w4-batch-reconcile submitted with complete selection: approve. Continue exactly once and reply W4_RESUMED_OK.`
            reconcile.phase = 'prepared-awaiting-restart'
          }
        } catch (error) {
          reconcile.error = errorText(error)
        }
        existing.reconcile = reconcile
        writeLab('w4-state.json', existing)
        writeLab('w4-reconcile.json', reconcile)
        return {
          summary: `W4 reconcile fixture phase=${String(reconcile.phase)} toolCalled=${String(reconcile.toolCalled)} batchAfterTool=${String(reconcile.batchStatusAfterTool)} intent=${JSON.stringify(reconcile.intentPersisted)} fault=${String(reconcile.faultInjected)}`,
          result: existing,
        }
      }
      if ((existing.reconcile as any).phase === 'prepared-awaiting-restart') {
        if ((existing.reconcile as any).hostPid === process.pid)
          return {
            summary:
              'W4 reconcile fixture prepared; awaiting a Desktop restart before history reconciliation.',
            result: existing,
          }
        // Post-restart reconciliation: read native history for the unique
        // marker before any send decision; never blindly resend or create a
        // duplicate Session. If no marker is found, stay awaiting user confirmation.
        const controller = svc<any>(ctx, 'sessionController')
        const reconcile = existing.reconcile as Record<string, unknown>
        const outcome: Record<string, unknown> = {
          checkedAt: new Date().toISOString(),
          hostPid: process.pid,
        }
        try {
          const resolved = await controller.resolveAgent(existing.sessionId)
          const agent = resolved.agent
          if (agent === undefined) throw new Error('W4 session unavailable for reconciliation')
          const events: any[] = (agent.session.ownEvents() ?? []) as any[]
          const markerText = String(reconcile.uniqueMarkerText ?? '')
          const markerRequestId = 'w4-resume-req-w4-batch-reconcile'
          const matchingEventSeqs = events
            .filter((event) => {
              if (event?.type !== 'user/message') return false
              const raw = JSON.stringify(event?.data ?? {})
              // Only the reconcile batch's unique request id counts. A generic
              // prompt-text match produced a false positive on 0.4.0-rc.1
              // because the earlier legitimate w4-batch-1 resume prompt also
              // contains "submitted with complete selection: approve".
              return raw.includes(markerRequestId)
            })
            .map((event: any) => Number(event.seq))
          const markerFound = matchingEventSeqs.length > 0
          const state = readDecisions()
          const batch = state.batches.find((b) => b.batchId === 'w4-batch-reconcile')
          let statusAfter: string | null = batch?.status ?? null
          if (batch !== undefined) {
            if (markerFound) {
              batch.status = 'completed'
              batch.resumeConfirmed = true
              batch.updatedAt = new Date().toISOString()
              statusAfter = 'completed'
            } else {
              batch.status = 'awaiting-user-confirmation'
              batch.resumeConfirmed = false
              batch.updatedAt = new Date().toISOString()
              statusAfter = 'awaiting-user-confirmation'
            }
            writeDecisions(state)
          }
          Object.assign(outcome, {
            agentResumed: true,
            eventCountAfterRestart: events.length,
            eventsAtIntent: reconcile.eventsAtIntent,
            uniqueMarkerChecked: markerRequestId,
            matchingEventSeqs,
            markerFound,
            noBlindResend: true,
            noNativePromptCalled: true,
            noDuplicateSessionCreated: true,
            sameSessionId: agent.id === existing.sessionId,
            statusAfter,
            resumeConfirmed: batch?.resumeConfirmed ?? false,
          })
          reconcile.result = outcome
          reconcile.phase = 'verified'
        } catch (error) {
          outcome.error = errorText(error)
          reconcile.result = outcome
          reconcile.phase = 'error'
        }
        existing.reconcile = reconcile
        writeLab('w4-state.json', existing)
        writeLab('w4-reconcile.json', reconcile)
        return {
          summary: `W4 reconcile post-restart markerFound=${String((reconcile.result as any)?.markerFound)} statusAfter=${String((reconcile.result as any)?.statusAfter)} noBlindResend=${String((reconcile.result as any)?.noBlindResend)} sameSession=${String((reconcile.result as any)?.sameSessionId)} events=${String((reconcile.result as any)?.eventsAtIntent)}→${String((reconcile.result as any)?.eventCountAfterRestart)}`,
          result: existing,
        }
      }
      return {
        summary:
          'W4 already verified in a previous Host process: ' +
          String(existing.assistantReply ?? '') +
          '; cancelCase passed=' +
          String(existing.cancelCase?.passed),
        result: existing,
      }
    }
    return prepare(ctx)
  }
  if (existing.hostPid === process.pid) {
    // Refresh only the read-only Fork consistency measurement (the decision
    // batch stays exactly as prepared; no additional prompt is sent).
    existing.forkConsistency = await runForkConsistency(ctx)
    writeLab('w4-state.json', existing)
    return {
      summary: `W4 prepared in this Host process; awaiting a Desktop restart before post-restart verification. batch=${String(existing.batchStateAfterTool?.status ?? '')}; forkConsistent=${(existing.forkConsistency as any)?.consistent}`,
      result: existing,
    }
  }
  return postRestart(ctx)
}
