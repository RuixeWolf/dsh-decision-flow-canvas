import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createFoundationHostAdapter,
  mapRawHostFailure,
  readDshVersion,
  readHostRuntimeFacts,
  resolveHostServices,
  verifyEnclosure,
  type FoundationHostServices,
  type HostRuntimeFacts,
  type HostSessionAgentLike,
  type HostSessionSummaryLike,
} from '../../../src/plugin/host/index.js'
import { createCapabilityReport } from '../../../src/shared/capability-report.js'
import type { CapabilityReport } from '../../../src/shared/capability.js'
import { appError } from '../../../src/shared/errors/error.js'

const RC2_FACTS: HostRuntimeFacts = {
  dshVersion: '0.4.0-rc.2',
  platform: 'win32',
  arch: 'x64',
  node: '24.22.3',
  electron: '44.11.5',
}

interface FakeSession {
  sessionId: string
  preset: string
  cwd: string | null
  running: boolean
  blank: boolean
  agentAvailable: boolean
  updatedAt: number
}

interface FakeWorld {
  readonly services: FoundationHostServices
  readonly calls: {
    create: number
    ensure: number
    setWorkingDirectory: number
    list: number
    state: number
  }
  readonly sessions: Map<string, FakeSession>
  readonly workspaces: { id: string; title?: string; path?: string; sessionIds: string[] }[]
  nextCreate: ((request: Record<string, unknown>) => Promise<unknown>) | null
  workingDirectorySet: ((agent: HostSessionAgentLike, path: string) => Promise<string>) | null
  sandboxResolve:
    ((session: { id?: unknown }) => { mode?: unknown; workspaceRoot?: unknown }) | null
  listError: unknown
  stateError: unknown
  readonly cwdBySession: Map<string, string>
  readonly errors: { workspaceCreate?: unknown }
  readonly initialCwd: string
}

function makeWorld(): FakeWorld {
  const initialCwd = '/authorized/root'
  const sessions = new Map<string, FakeSession>()
  const cwdBySession = new Map<string, string>()
  const workspaces: FakeWorld['workspaces'] = []
  const calls = { create: 0, ensure: 0, setWorkingDirectory: 0, list: 0, state: 0 }
  const world: FakeWorld = {
    services: { facts: { ...RC2_FACTS } } as unknown as FoundationHostServices,
    calls,
    sessions,
    workspaces,
    nextCreate: null,
    workingDirectorySet: null,
    sandboxResolve: null,
    listError: null,
    stateError: null,
    cwdBySession,
    errors: {},
    initialCwd,
  }
  const sessionOf = (agent: HostSessionAgentLike): FakeSession | undefined =>
    sessions.get(String(agent.session?.id))
  const services: FoundationHostServices = {
    facts: { ...RC2_FACTS },
    workspaceRegistry: {
      list: () => [...workspaces],
      get: (id: unknown) => workspaces.find((item) => item.id === String(id)),
      create: async (path: string, title?: string) => {
        if (world.errors.workspaceCreate !== undefined) throw world.errors.workspaceCreate
        const created = {
          id: `ws-${workspaces.length + 1}`,
          ...(title === undefined ? {} : { title }),
          path,
          sessionIds: [],
          defaultEnvironmentId: `env-${workspaces.length + 1}`,
        }
        workspaces.push(created)
        return created
      },
      resolveByPath: async (path: string) => workspaces.find((item) => item.path === path),
      environments: {
        mainDirectory: (id: unknown) =>
          workspaces.find((item) => `env-${workspaces.indexOf(item) + 1}` === String(id))?.path ??
          '',
      },
    } as never,
    sessionController: {
      create: async (request: { sessionId?: string; agentPreset?: string }) => {
        calls.create += 1
        if (world.nextCreate !== null)
          return world.nextCreate(request as Record<string, unknown>) as never
        const sessionId =
          typeof request.sessionId === 'string'
            ? request.sessionId
            : `session-host-${sessions.size + 1}`
        sessions.set(sessionId, {
          sessionId,
          preset: 'workspace-write',
          cwd: initialCwd,
          running: false,
          blank: true,
          agentAvailable: true,
          updatedAt: 1700000000000,
        })
        cwdBySession.set(sessionId, initialCwd)
        return { sessionId, agentPreset: request.agentPreset ?? 'standard' }
      },
      list: async () => {
        calls.list += 1
        if (world.listError !== null) throw world.listError
        const items: HostSessionSummaryLike[] = [...sessions.values()].map((session) => ({
          sessionId: session.sessionId,
          running: session.running,
          blank: session.blank,
          agentAvailable: session.agentAvailable,
          updatedAt: session.updatedAt,
          cwd: session.cwd,
        }))
        return { items }
      },
      state: async (request: { sessionId: string }) => {
        calls.state += 1
        if (world.stateError !== null) throw world.stateError
        const session = sessions.get(request.sessionId)
        if (session === undefined) throw new Error('missing')
        return { active: true, running: session.running, pendingInput: [], queue: [1] }
      },
      projections: async () => ({ kind: 'sequenced', values: {} }),
      resolveAgent: async (sessionId: string) => {
        const session = sessions.get(sessionId)
        return session === undefined
          ? { error: { code: 'session/not-found' } }
          : { agent: { id: sessionId, session: { id: sessionId } } }
      },
    } as never,
    workingDirectory: {
      get: (session: { id?: unknown }) => cwdBySession.get(String(session.id)) ?? initialCwd,
      set: async (agent: HostSessionAgentLike, path: string) => {
        calls.setWorkingDirectory += 1
        if (world.workingDirectorySet !== null) return world.workingDirectorySet(agent, path)
        const session = sessionOf(agent)
        if (session === undefined) throw new Error('agent without session')
        cwdBySession.set(session.sessionId, path)
        return path
      },
      ensure: async () => {
        calls.ensure += 1
        throw new Error('ensure must never be used as an enclosure proof')
      },
    } as never,
    permissionPresets: {
      catalog: () => ({
        options: [{ value: 'workspace-write' }, { value: 'read-only' }],
        defaultPreset: 'workspace-write',
      }),
      current: (session: { id?: unknown }) =>
        sessions.get(String(session.id))?.preset ?? 'workspace-write',
      resolve: (name: string) => ({
        sandbox: name === 'read-only' ? 'read-only' : 'workspace-write',
        approval: 'ask',
      }),
      set: (session: { id?: unknown }, name: string) => {
        const found = sessions.get(String(session.id))
        if (found === undefined) throw new Error('missing session')
        found.preset = name
      },
    } as never,
    sandboxPolicy: {
      resolve: (input: { session: { id?: unknown } }) => {
        if (world.sandboxResolve !== null) return world.sandboxResolve(input.session)
        const session = sessions.get(String(input.session.id))
        return {
          mode: session?.preset === 'read-only' ? 'read-only' : 'workspace-write',
          workspaceRoot: cwdBySession.get(String(input.session.id)) ?? initialCwd,
        }
      },
    } as never,
  }
  ;(world as { services: FoundationHostServices }).services = services
  return world
}

const temporaryRoots: string[] = []
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dfc-p2-host-'))
  temporaryRoots.push(root)
  return root
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('closed enclosure verification', () => {
  it('accepts a real nested enclosure and reports a relative label', () => {
    const root = tempRoot()
    const enclosure = join(root, 'nodes', 'node-1', 'agent')
    mkdirSync(enclosure, { recursive: true })
    const check = verifyEnclosure(root, ['nodes', 'node-1', 'agent'])
    expect(check.ok).toBe(true)
    if (check.ok) {
      expect(check.label).toBe('nodes/node-1/agent')
      expect(check.realPath.toLowerCase()).toBe(enclosure.toLowerCase())
    }
  })

  it('fails closed for missing directories, invalid segments, files, links and junctions', () => {
    const root = tempRoot()
    mkdirSync(join(root, 'nodes'), { recursive: true })
    expect(verifyEnclosure(root, ['nodes', 'missing'])).toEqual({
      ok: false,
      reason: 'enclosure-missing',
      label: 'nodes/missing',
    })
    expect(verifyEnclosure(join(root, 'absent-root'), ['nodes'])).toEqual({
      ok: false,
      reason: 'enclosure-missing',
      label: null,
    })
    for (const bad of [
      ['..'],
      ['nodes', '..'],
      [''],
      ['a/b'],
      ['nodes', 'CON'],
      ['nodes', 'tail.'],
      ['nodes', 'colon:name'],
    ]) {
      const check = verifyEnclosure(root, bad)
      expect(check.ok, JSON.stringify(bad)).toBe(false)
      if (!check.ok) expect(check.reason).toBe('invalid-enclosure')
    }
    writeFileSync(join(root, 'nodes', 'not-a-dir'), 'x')
    const fileCheck = verifyEnclosure(root, ['nodes', 'not-a-dir'])
    expect(fileCheck.ok).toBe(false)
    if (!fileCheck.ok) expect(fileCheck.reason).toBe('enclosure-missing')

    const outside = tempRoot()
    mkdirSync(join(root, 'nodes', 'junction-target'), { recursive: true })
    symlinkSync(outside, join(root, 'nodes', 'escape-junction'), 'junction')
    const junction = verifyEnclosure(root, ['nodes', 'escape-junction'])
    expect(junction.ok).toBe(false)
    if (!junction.ok) expect(junction.reason).toBe('enclosure-link')

    const linkedRoot = join(tempRoot(), 'linked-root')
    symlinkSync(root, linkedRoot, 'junction')
    const rootLink = verifyEnclosure(linkedRoot, ['nodes'])
    expect(rootLink.ok).toBe(false)
    if (!rootLink.ok) expect(rootLink.reason).toBe('enclosure-link')
  })
})

describe('foundation Host service resolution and gating', () => {
  it('reads sanitized runtime facts and tolerates unreadable installation anchors', () => {
    const previous = process.env['DSH_INSTALL_DIR']
    const facts = readHostRuntimeFacts()
    expect(facts.platform).toBe(process.platform)
    expect(facts.arch).toBe(process.arch)
    expect(facts.node).toBe(process.versions.node)
    expect(facts.electron).toBe(process.versions.electron ?? null)
    try {
      const dir = tempRoot()
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: '@deepseek-ai/dsh', version: '9.9.9-test' })
      )
      process.env['DSH_INSTALL_DIR'] = dir
      expect(readDshVersion()).toBe('9.9.9-test')
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'other-package', version: '1.0.0' })
      )
      expect(readDshVersion()).toBeNull()
      writeFileSync(join(dir, 'package.json'), '{ not json')
      expect(readDshVersion()).toBeNull()
      process.env['DSH_INSTALL_DIR'] = join(dir, 'missing')
      expect(readDshVersion()).toBeNull()
    } finally {
      if (previous === undefined) delete process.env['DSH_INSTALL_DIR']
      else process.env['DSH_INSTALL_DIR'] = previous
    }
  })

  it('maps raw failures with allowlisted operation parameters only', () => {
    const existing = appError('PERMISSION_DENIED', { operation: 'applyReadOnly' })
    expect(mapRawHostFailure('readSession', existing)).toBe(existing)
    const denied = mapRawHostFailure(
      'readSession',
      Object.assign(new Error('forbidden C:\\secret'), { code: 'EACCES' })
    )
    expect(denied.code).toBe('PERMISSION_DENIED')
    expect(denied.params).toEqual({ operation: 'readSession' })
    const unknown = mapRawHostFailure('readSession', 'raw failure C:\\Users\\secret', 'session-1')
    expect(unknown.code).toBe('NATIVE_OUTCOME_UNKNOWN')
    expect(unknown.params).toEqual({ operation: 'readSession', sessionRef: 'session-1' })
    expect(mapRawHostFailure('readSession', 'denied').code).toBe('PERMISSION_DENIED')
    expect(JSON.stringify([denied.params, unknown.params])).not.toContain('secret')
  })

  it('resolves public services through ctx.get and leaves absent services undefined', () => {
    const world = makeWorld()
    const ctx = {
      get: (name: string) =>
        name === 'workspaceRegistry'
          ? (world.services as never as Record<string, unknown>)['workspaceRegistry']
          : undefined,
    }
    const resolved = resolveHostServices(ctx, RC2_FACTS)
    expect(resolved.workspaceRegistry).toBeDefined()
    expect(resolved.sessionController).toBeUndefined()
    expect(resolved.facts).toEqual(RC2_FACTS)
    const none = resolveHostServices(null, RC2_FACTS)
    expect(none.workspaceRegistry).toBeUndefined()
    expect(() => (none as never as { get(): void }).get()).toThrow()
    const throwing = {
      get: () => {
        throw new Error('denied')
      },
    }
    expect(resolveHostServices(throwing, RC2_FACTS).sessionController).toBeUndefined()
  })

  it('fails closed when a capability is unverified, the host version differs or a service is missing', async () => {
    const world = makeWorld()
    const report = createCapabilityReport()

    const unverified: CapabilityReport = {
      ...report,
      capabilities: report.capabilities.map((entry) =>
        entry.key === 'host.sessions' ? { ...entry, status: 'unknown' } : entry
      ),
    }
    const gated = createFoundationHostAdapter(world.services, unverified)
    const unverifiedResult = await gated.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(unverifiedResult.ok).toBe(false)
    if (!unverifiedResult.ok) {
      expect(unverifiedResult.error.code).toBe('CAPABILITY_UNAVAILABLE')
      expect(unverifiedResult.error.params).toMatchObject({
        capability: 'host.sessions',
        reason: 'capability_not_verified',
      })
    }
    expect(world.calls.create).toBe(0)

    const wrongVersionServices = {
      ...world.services,
      facts: { ...RC2_FACTS, dshVersion: '0.4.0-rc.3' },
    }
    const versionGated = createFoundationHostAdapter(wrongVersionServices, report)
    const versionResult = await versionGated.listWorkspaces()
    expect(versionResult.ok).toBe(false)
    if (!versionResult.ok)
      expect(versionResult.error.params).toMatchObject({ reason: 'host_version_unverified' })

    const missing = createFoundationHostAdapter({ facts: RC2_FACTS }, report)
    const missingResult = await missing.listWorkspaces()
    expect(missingResult.ok).toBe(false)
    if (!missingResult.ok)
      expect(missingResult.error.params).toMatchObject({ reason: 'service_unavailable' })
  })
})

describe('workspace and Session integration port', () => {
  it('lists, registers existing directories, resolves main directories and sanitizes host failures', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const root = tempRoot()
    const before = await adapter.listWorkspaces()
    expect(before.ok).toBe(true)
    if (before.ok) expect(before.value).toEqual([])

    const created = await adapter.registerWorkspace(root, 'Probe workspace')
    expect(created.ok).toBe(true)
    if (created.ok) {
      expect(created.value).toMatchObject({
        workspaceId: 'ws-1',
        title: 'Probe workspace',
        created: true,
        hasMainDirectory: true,
        sessionCount: 0,
      })
    }
    const existing = await adapter.registerWorkspace(root, 'Ignored title')
    expect(existing.ok).toBe(true)
    if (existing.ok)
      expect(existing.value).toMatchObject({
        workspaceId: 'ws-1',
        created: false,
        hasMainDirectory: true,
      })
    expect(world.workspaces).toHaveLength(1)

    const mainDirectory = adapter.workspaceMainDirectory('ws-1')
    expect(mainDirectory).toEqual({ ok: true, value: root })
    expect(adapter.workspaceMainDirectory('ws-missing').ok).toBe(false)
    expect((await adapter.registerWorkspace('relative/path', null)).ok).toBe(false)
    expect((await adapter.registerWorkspace(join(root, 'missing-dir'), null)).ok).toBe(false)

    const raw = new Error('EACCES: C:\\Users\\secret\\workspace denied')
    world.errors.workspaceCreate = raw
    const otherRoot = tempRoot()
    const failed = await adapter.registerWorkspace(otherRoot, null)
    expect(failed.ok).toBe(false)
    if (!failed.ok) {
      const mapped = mapRawHostFailure('registerWorkspace', raw)
      expect(failed.error.code).toBe(mapped.code)
      expect(JSON.stringify(failed.error.params)).not.toContain('secret')
      expect(JSON.stringify(failed.error.params)).not.toContain('C:')
      expect(String(failed.error.getInternalCause())).toContain('EACCES')
    }
  })

  it('uses the host-returned Session ID even when it differs from the suggested identity', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    world.nextCreate = async (_request) => {
      world.sessions.set('session-actual-42', {
        sessionId: 'session-actual-42',
        preset: 'workspace-write',
        cwd: world.initialCwd,
        running: false,
        blank: true,
        agentAvailable: true,
        updatedAt: 1,
      })
      return { sessionId: 'session-actual-42', agentPreset: 'research' }
    }
    const result = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: 'session-suggested',
      agentPreset: null,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value).toEqual({
        status: 'created',
        sessionId: 'session-actual-42',
        agentPreset: 'research',
        usedSuggestedId: false,
      })
      if (result.value.status === 'created')
        expect(result.value.sessionId).not.toBe('session-suggested')
    }
    expect(world.calls.create).toBe(1)
    expect(world.sessions.has('session-suggested')).toBe(false)
  })

  it('reuses a suggested blank identity when the host reports it', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const result = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: 'session-blank-suggested',
      agentPreset: null,
    })
    expect(result.ok).toBe(true)
    if (result.ok && result.value.status === 'created') {
      expect(result.value.sessionId).toBe('session-blank-suggested')
      expect(result.value.usedSuggestedId).toBe(true)
      expect(result.value.agentPreset).toBe('standard')
    }
  })

  it('retains a created Session ID carried by a host error and never treats unknown outcomes as not created', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    world.nextCreate = async () => {
      const error = Object.assign(new Error('workspace attach failed after session creation'), {
        code: 'session/workspace-attach-failed',
        details: { sessionId: 'session-attached-7' },
      })
      throw error
    }
    const attached = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(attached.ok).toBe(true)
    if (attached.ok) {
      expect(attached.value).toEqual({
        status: 'created-with-error',
        sessionId: 'session-attached-7',
        reason: 'workspace-attach-failed',
      })
    }
    expect(world.calls.create).toBe(1)
    // No fallback second create is attempted after an error-attached identity.
    expect(world.sessions.size).toBe(0)

    world.nextCreate = async () => {
      throw Object.assign(new Error('permission denied: cannot create for C:\\Users\\secret'), {
        code: 'permission/denied',
      })
    }
    const denied = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(denied.ok).toBe(true)
    if (denied.ok)
      expect(denied.value).toEqual({
        status: 'failed',
        sessionId: null,
        reason: 'permission-denied',
      })
    expect(world.calls.create).toBe(2)

    world.nextCreate = async () => {
      throw new Error('socket closed while creating C:\\Users\\secret')
    }
    const unknown = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(unknown.ok).toBe(true)
    if (unknown.ok) {
      expect(unknown.value).toEqual({
        status: 'unknown',
        sessionId: null,
        reason: 'unknown-outcome',
      })
      expect(JSON.stringify(unknown.value)).not.toContain('secret')
    }
    expect(world.calls.create).toBe(3)

    world.nextCreate = async () => ({ sessionId: '' })
    const malformed = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(malformed.ok).toBe(true)
    if (malformed.ok) expect(malformed.value.status).toBe('unknown')
    expect(world.calls.create).toBe(4)

    expect(
      (
        await adapter.createSession({
          workspaceId: '',
          suggestedSessionId: null,
          agentPreset: null,
        })
      ).ok
    ).toBe(false)
    expect(
      (
        await adapter.createSession({
          workspaceId: 'ws-1',
          suggestedSessionId: 'bad id!',
          agentPreset: null,
        })
      ).ok
    ).toBe(false)
    expect(world.calls.create).toBe(4)
  })

  it('reads the passive Session list and state with sanitized host failures', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    const listed = await adapter.listSessions()
    expect(listed.ok).toBe(true)
    if (listed.ok) {
      expect(listed.value).toEqual([
        {
          sessionId: 'session-host-1',
          running: false,
          blank: true,
          agentAvailable: true,
          updatedAt: 1700000000000,
          cwd: world.initialCwd,
        },
      ])
    }
    const state = await adapter.readSessionState('session-host-1')
    expect(state).toEqual({
      ok: true,
      value: { active: true, running: false, pendingInput: [], queueSize: 1 },
    })
    expect((await adapter.readSessionState('')).ok).toBe(false)
    expect((await adapter.readSessionState('missing')).ok).toBe(false)
    expect((await adapter.listSessions()).ok).toBe(true)
    expect(world.calls.list).toBe(2)

    const raw = new Error('permission denied C:\\Users\\secret')
    world.listError = Object.assign(raw, { code: 'permission/denied' })
    const listFailed = await adapter.listSessions()
    expect(listFailed.ok).toBe(false)
    if (!listFailed.ok) {
      expect(listFailed.error.code).toBe('PERMISSION_DENIED')
      expect(JSON.stringify(listFailed.error.params)).not.toContain('secret')
    }
    world.stateError = raw
    const stateFailed = await adapter.readSessionState('session-host-1')
    expect(stateFailed.ok).toBe(false)
    if (!stateFailed.ok) {
      expect(stateFailed.error.code).toBe('PERMISSION_DENIED')
      expect(JSON.stringify(stateFailed.error.params)).not.toContain('secret')
    }
    const unknown = await (async () => {
      world.stateError = new Error('boom C:\\Users\\secret')
      return adapter.readSessionState('session-host-1')
    })()
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.error.code).toBe('NATIVE_OUTCOME_UNKNOWN')
      expect(JSON.stringify(unknown.error.params)).not.toContain('secret')
    }
  })

  it('observes read-only posture of a live Session without creating one, and fails closed on drift, invalid ids or missing services', async () => {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    expect((await adapter.readSessionPosture('')).ok).toBe(false)
    expect((await adapter.readSessionPosture('bad id!')).ok).toBe(false)
    expect(await adapter.readSessionPosture('missing-session')).toEqual({
      ok: true,
      value: 'unverified',
    })
    expect(world.calls.create).toBe(0)
    await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    expect(world.calls.create).toBe(1)
    const sessions = world.sessions as Map<string, { preset: string }>
    // The fake Session starts workspace-write, so posture is observed as not read-only.
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'not_read_only',
    })
    sessions.get('session-host-1')!.preset = 'read-only'
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'read_only',
    })
    // Policy drift is surfaced even while the permission label still says read-only.
    world.sandboxResolve = () => ({ mode: 'workspace-write', workspaceRoot: world.initialCwd })
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'not_read_only',
    })
    world.sandboxResolve = () => ({ mode: 'read-only', workspaceRoot: world.initialCwd })
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'read_only',
    })
    // Host lookup failures stay unverified instead of claiming drift or read-only.
    const controller = world.services.sessionController as unknown as {
      resolveAgent: (id: string) => Promise<unknown>
    }
    const originalResolve = controller.resolveAgent
    controller.resolveAgent = async () => {
      throw new Error('raw host secret C:\\Users\\secret')
    }
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'unverified',
    })
    controller.resolveAgent = async () => ({ agent: undefined })
    expect(await adapter.readSessionPosture('session-host-1')).toEqual({
      ok: true,
      value: 'unverified',
    })
    controller.resolveAgent = originalResolve
    // Missing optional services fail closed with a gated capability error.
    const { permissionPresets: _presets, sandboxPolicy: _policy, ...rest } = world.services
    const gated = createFoundationHostAdapter(
      { ...rest, facts: world.services.facts },
      createCapabilityReport()
    )
    const gatedResult = await gated.readSessionPosture('session-host-1')
    expect(gatedResult.ok).toBe(false)
    if (!gatedResult.ok) expect(gatedResult.error.code).toBe('CAPABILITY_UNAVAILABLE')
  })
})

describe('Session read-only enclosure preparation', () => {
  async function preparedWorld(): Promise<{ world: FakeWorld; root: string; sessionId: string }> {
    const world = makeWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const root = tempRoot()
    mkdirSync(join(root, 'nodes', 'node-1', 'agent'), { recursive: true })
    const created = await adapter.createSession({
      workspaceId: 'ws-1',
      suggestedSessionId: null,
      agentPreset: null,
    })
    if (!created.ok || created.value.status !== 'created') throw new Error('setup create failed')
    return { world, root, sessionId: created.value.sessionId }
  }

  it('reports ready only after read-only, enclosure binding and policy re-verification; never calls ensure()', async () => {
    const { world, root, sessionId } = await preparedWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const result = await adapter.prepareExistingSession({
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'node-1', 'agent'],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value).toEqual({
        ready: true,
        sessionId,
        enclosureLabel: 'nodes/node-1/agent',
        readOnlyApplied: true,
        readOnlyVerified: true,
        workingDirectoryVerified: true,
        sandboxRootVerified: true,
        promptSent: false,
      })
    }
    expect(world.calls.ensure).toBe(0)
    expect(world.calls.setWorkingDirectory).toBe(1)
    expect(world.sessions.get(sessionId)?.preset).toBe('read-only')
    expect(world.cwdBySession.get(sessionId)?.toLowerCase()).toBe(
      join(root, 'nodes', 'node-1', 'agent').toLowerCase()
    )
    // The composed adapter exposes no prompt sending surface at all.
    expect(Object.keys(adapter).sort()).toEqual([
      'applyReadOnly',
      'capabilities',
      'createSession',
      'listSessions',
      'listWorkspaces',
      'prepareExistingSession',
      'readSessionPosture',
      'readSessionState',
      'registerWorkspace',
      'workspaceMainDirectory',
    ])
  })

  it('keeps the Session read-only but not ready when the enclosure is missing or escapes through a junction', async () => {
    const { world, root, sessionId } = await preparedWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const missing = await adapter.prepareExistingSession({
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'missing', 'agent'],
    })
    expect(missing.ok).toBe(true)
    if (missing.ok && !missing.value.ready) {
      expect(missing.value.reason).toBe('enclosure-missing')
      expect(missing.value.readOnlyApplied).toBe(true)
    }
    expect(world.sessions.get(sessionId)?.preset).toBe('read-only')
    expect(world.calls.setWorkingDirectory).toBe(0)

    const outside = tempRoot()
    symlinkSync(outside, join(root, 'nodes', 'escape'), 'junction')
    const linked = await adapter.prepareExistingSession({
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'escape'],
    })
    expect(linked.ok).toBe(true)
    if (linked.ok) {
      expect(linked.value.ready).toBe(false)
      if (!linked.value.ready) expect(linked.value.reason).toBe('enclosure-link')
    }
    expect(world.calls.setWorkingDirectory).toBe(0)
    expect(world.calls.ensure).toBe(0)
  })

  it('does not report ready when read-only preset availability or verification fails', async () => {
    const { world, root, sessionId } = await preparedWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())

    const originalCatalog = world.services.permissionPresets!.catalog
    ;(world.services.permissionPresets as { catalog: () => unknown }).catalog = () => ({
      options: [{ value: 'workspace-write' }],
    })
    const unavailable = await adapter.prepareExistingSession({
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'node-1', 'agent'],
    })
    expect(unavailable.ok).toBe(true)
    if (unavailable.ok && !unavailable.value.ready) {
      expect(unavailable.value.reason).toBe('read-only-unavailable')
      expect(unavailable.value.readOnlyApplied).toBe(false)
    }
    expect(world.calls.setWorkingDirectory).toBe(0)
    ;(world.services.permissionPresets as { catalog: typeof originalCatalog }).catalog =
      originalCatalog

    const originalResolve = world.services.sandboxPolicy!.resolve
    ;(world.services.sandboxPolicy as { resolve: () => unknown }).resolve = () => ({
      mode: 'workspace-write',
      workspaceRoot: root,
    })
    const notApplied = await adapter.prepareExistingSession({
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'node-1', 'agent'],
    })
    expect(notApplied.ok).toBe(true)
    if (notApplied.ok && !notApplied.value.ready) {
      expect(notApplied.value.reason).toBe('read-only-not-applied')
      expect(notApplied.value.readOnlyApplied).toBe(false)
    }
    ;(world.services.sandboxPolicy as { resolve: typeof originalResolve }).resolve = originalResolve
    expect((await adapter.applyReadOnly('missing-session')).ok).toBe(true)
    const missingReady = await adapter.prepareExistingSession({
      sessionId: 'missing-session',
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'node-1', 'agent'],
    })
    expect(missingReady.ok).toBe(true)
    if (missingReady.ok && !missingReady.value.ready)
      expect(missingReady.value.reason).toBe('session-not-found')
  })

  it('fails closed on a working-directory fallback, mismatch, permission error or sandbox-root mismatch', async () => {
    const { world, root, sessionId } = await preparedWorld()
    const adapter = createFoundationHostAdapter(world.services, createCapabilityReport())
    const request = {
      sessionId,
      authorizedRoot: root,
      enclosureSegments: ['nodes', 'node-1', 'agent'],
    }

    world.workingDirectorySet = async () => world.initialCwd
    const fallback = await adapter.prepareExistingSession(request)
    expect(fallback.ok).toBe(true)
    if (fallback.ok && !fallback.value.ready) {
      expect(fallback.value.reason).toBe('working-directory-mismatch')
      expect(fallback.value.readOnlyApplied).toBe(true)
    }

    world.workingDirectorySet = async () => {
      throw Object.assign(new Error('EACCES C:\\Users\\secret'), { code: 'EACCES' })
    }
    const denied = await adapter.prepareExistingSession(request)
    expect(denied.ok).toBe(false)
    if (!denied.ok) {
      expect(denied.error.code).toBe('PERMISSION_DENIED')
      expect(JSON.stringify(denied.error.params)).not.toContain('secret')
    }

    world.workingDirectorySet = async (agent, path) => {
      world.cwdBySession.set(String(agent.session?.id), path)
      return path
    }
    world.sandboxResolve = () => ({ mode: 'read-only', workspaceRoot: world.initialCwd })
    const wrongRoot = await adapter.prepareExistingSession(request)
    expect(wrongRoot.ok).toBe(true)
    if (wrongRoot.ok && !wrongRoot.value.ready) {
      expect(wrongRoot.value.reason).toBe('sandbox-root-mismatch')
      expect(wrongRoot.value.readOnlyApplied).toBe(true)
    }

    world.sandboxResolve = () => ({ mode: 'workspace-write', workspaceRoot: root })
    const modeLost = await adapter.prepareExistingSession(request)
    expect(modeLost.ok).toBe(true)
    if (modeLost.ok && !modeLost.value.ready)
      expect(modeLost.value.reason).toBe('read-only-not-applied')

    world.sandboxResolve = () => ({ mode: 'read-only' })
    const rootless = await adapter.prepareExistingSession(request)
    expect(rootless.ok).toBe(true)
    if (rootless.ok) {
      expect(rootless.value.ready).toBe(true)
      if (rootless.value.ready) expect(rootless.value.sandboxRootVerified).toBe(false)
    }
    expect(world.calls.ensure).toBe(0)
  })
})
