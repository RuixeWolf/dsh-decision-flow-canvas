/** P0 follow-up hooks: live external-removal detection on a probe-owned Session. */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { errorText, labDir, readLab, stamp, svc, writeLab } from './util.ts'

function sessionsRoot(): string {
  return join(labDir(), '..', '..', '..', 'sessions')
}

function removeAndRestore(sessionId: string): Record<string, unknown> {
  const sessions = sessionsRoot()
  if (sessions === undefined || !existsSync(sessions))
    return { ok: false, reason: 'sessions root unavailable' }
  for (const ws of readdirSync(sessions)) {
    const original = join(sessions, ws, sessionId)
    if (!existsSync(original)) continue
    const parked = `${original}.p0-externally-removed`
    let moved = false
    try {
      renameSync(original, parked)
      moved = true
      return {
        ok: true,
        workspaceBucket: ws,
        parked: `${sessionId}.p0-externally-removed`,
        originalAbsentAfterMove: !existsSync(original),
        parkedExists: existsSync(parked),
      }
    } catch (error) {
      return { ok: false, workspaceBucket: ws, moved, error: errorText(error).slice(0, 300) }
    }
  }
  return { ok: false, reason: 'session directory not found' }
}

export async function runP0FollowupLab(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const controller = svc<any>(ctx, 'sessionController')
  const h1 = readLab<any>('h1-state.json')
  if (controller === undefined || h1 === undefined)
    throw new Error('P0 follow-up: sessionController or fixture state unavailable')
  const state = readLab<any>('p0-followup.json') ?? { phase: 'start' }
  const result: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    hostPid: process.pid,
    probeVersion: '3.0.0',
  }
  if (state.phase === 'start') {
    const created = await controller.create({ workspaceId: h1.workspaceId })
    const sessionId = String(created.sessionId)
    const before = await controller.list({}, new AbortController().signal)
    const listedBefore = (before?.items ?? []).some(
      (item: any) => String(item.sessionId) === sessionId
    )
    const accepted = await controller.prompt(
      {
        requestId: `p0-followup-${stamp()}`,
        sessionId,
        mode: 'queue',
        content: [
          {
            type: 'text',
            text: 'P0 lifecycle probe. Reply with exactly P0_FOLLOWUP_READY and call no tools.',
          },
        ],
      },
      new AbortController().signal
    )
    const waited = await controller.wait(
      { sessionId, timeoutMs: 120000, maxMessages: 20 },
      AbortSignal.timeout(150000)
    )
    const resolved = await controller.resolveAgent(sessionId)
    Object.assign(result, {
      phase: 'prepared-awaiting-external-removal',
      sessionId,
      workspaceId: h1.workspaceId,
      promptAccepted: accepted.accepted === true,
      waitReason: String(waited.reason),
      runningAfter: waited.state?.running === true,
      listedBefore,
      resolvedBefore: resolved.agent !== undefined,
    })
    writeLab('p0-followup.json', { ...state, ...result })
    return {
      summary: `P0 follow-up prepared session=${sessionId} wait=${String(waited.reason)} listedBefore=${listedBefore}; click again to physically detach its log and query detection`,
      result,
    }
  }
  if (state.phase === 'prepared-awaiting-external-removal') {
    const sessionId = String(state.sessionId)
    const moved = removeAndRestore(sessionId)
    let listAfter: string[] | null = null
    let listError: string | null = null
    try {
      const listed = await controller.list({}, new AbortController().signal)
      listAfter = (listed?.items ?? []).map((item: any) => String(item.sessionId))
    } catch (error) {
      listError = errorText(error).slice(0, 300)
    }
    let resolveAfter: Record<string, unknown> = {}
    try {
      const r = await controller.resolveAgent(sessionId)
      resolveAfter = {
        agentPresent: r.agent !== undefined,
        error: r.error === undefined ? null : String(errorText(r.error)).slice(0, 300),
      }
    } catch (error) {
      resolveAfter = { agentPresent: false, error: errorText(error).slice(0, 300) }
    }
    // Restore the probe-owned log directory immediately after observing detection.
    let restored = false
    if (moved.ok === true) {
      const sessions = sessionsRoot()
      for (const ws of readdirSync(sessions)) {
        const original = join(sessions, ws, sessionId)
        const parked = `${original}.p0-externally-removed`
        if (existsSync(parked)) {
          renameSync(parked, original)
          restored = existsSync(original) && !existsSync(parked)
          break
        }
      }
    }
    Object.assign(result, {
      phase: 'verified',
      sessionId,
      externalMove: moved,
      listedBefore: state.listedBefore === true,
      listedAfterExternalRemoval: listAfter === null ? null : listAfter.includes(sessionId),
      listError,
      resolveAfterExternalRemoval: resolveAfter,
      restoredProbeOwnedLog: restored,
      detectedMissing:
        moved.ok === true &&
        (listAfter === null
          ? listError !== null
          : !listAfter.includes(sessionId) || resolveAfter.agentPresent === false),
    })
    writeLab('p0-followup.json', { ...state, ...result })
    return {
      summary: `externalRemoval moved=${String(moved.ok)} listedAfter=${String(result.listedAfterExternalRemoval)} listError=${String(listError)} resolveAgentPresent=${String(resolveAfter.agentPresent)} detectedMissing=${String(result.detectedMissing)} restored=${restored}`,
      result,
    }
  }
  if (state.phase === 'verified' && state.cap06 === undefined) {
    // CAP-06 follow-up: compare native Fork prefixes at more than one safely
    // committed turn/end boundary of the current probe-owned H1.
    const resolved = await controller.resolveAgent(h1.sessionId)
    const agent = resolved.agent
    if (agent === undefined) throw new Error('P0 CAP-06 follow-up: H1 agent unavailable')
    const sourceEvents: any[] = agent.session.ownEvents()
    const ends = sourceEvents
      .filter((e: any) => e.type === 'turn/end' && e.data?.reason?.kind === 'completed')
      .map((e: any) => Number(e.seq))
      .sort((a: number, b: number) => a - b)
    const maxSeq = sourceEvents.reduce((m: number, e: any) => Math.max(m, Number(e?.seq ?? 0)), 0)
    const boundaries = [...new Set([...ends.slice(-2), maxSeq])].filter((n) => n > 0).slice(-2)
    const norm = (events: any[]) =>
      events.map((e: any) => ({ seq: e.seq, type: e.type, time: e.time, data: e.data }))
    const hash = (events: any[]) =>
      createHash('sha256')
        .update(JSON.stringify(norm(events)))
        .digest('hex')
    const checks: Record<string, unknown>[] = []
    for (const atSeq of boundaries) {
      try {
        const sourcePrefix = sourceEvents.filter((e: any) => Number(e.seq) <= atSeq)
        const forked = await controller.fork({ sessionId: h1.sessionId, atSeq })
        const childId = String(forked.sessionId)
        const childResolved = await controller.resolveAgent(childId)
        const childEvents: any[] =
          childResolved.agent?.session?.snapshotEvents?.() ??
          childResolved.agent?.session?.ownEvents?.() ??
          []
        const childPrefix = childEvents.filter((e: any) => Number(e.seq) <= atSeq)
        checks.push({
          atSeq,
          sourceEventCount: sourceEvents.length,
          sourcePrefixCount: sourcePrefix.length,
          childSessionId: childId,
          distinct: childId !== h1.sessionId,
          childResolved: childResolved.agent !== undefined,
          childPrefixCount: childPrefix.length,
          sourcePrefixHash: hash(sourcePrefix),
          childPrefixHash: hash(childPrefix),
          prefixMatches:
            hash(sourcePrefix) === hash(childPrefix) && sourcePrefix.length === childPrefix.length,
        })
      } catch (error) {
        checks.push({ atSeq, error: errorText(error).slice(0, 300), prefixMatches: false })
      }
    }
    Object.assign(result, {
      phase: 'verified',
      cap06: {
        sourceSessionId: h1.sessionId,
        completedTurnEndSeqs: ends,
        boundaries,
        checks,
        allMatched: checks.every((c: any) => c.prefixMatches === true),
      },
    })
    writeLab('p0-followup.json', { ...state, ...result })
    return {
      summary: `CAP-06 extra Fork checks=${checks.length} allMatched=${String((result.cap06 as any).allMatched)} boundaries=${boundaries.join(',')}`,
      result,
    }
  }
  Object.assign(result, { phase: state.phase, alreadyVerified: true, previous: state })
  return {
    summary: `P0 follow-up already verified session=${String(state.sessionId)} detectedMissing=${String(state.detectedMissing)}`,
    result,
  }
}
