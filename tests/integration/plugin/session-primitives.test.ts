import { describe, expect, it } from 'vitest'
import type {
  FoundationCreateSessionRequest,
  FoundationCreateSessionResult,
  FoundationHostPort,
  FoundationPreparationRequest,
  FoundationPreparationResult,
} from '../../../src/application/ports/foundation-host.js'
import { provisionFoundationSession } from '../../../src/plugin/host/session-primitives.js'
import { createCapabilityReport } from '../../../src/shared/capability-report.js'
import { appError, type AppResult } from '../../../src/shared/errors/error.js'
import { err, ok } from '../../../src/shared/result.js'

interface FakePortState {
  createCalls: number
  prepareCalls: number
  createResult: AppResult<FoundationCreateSessionResult>
  prepareResult: AppResult<FoundationPreparationResult>
}

function fakePort(initial: Partial<FakePortState> = {}): {
  port: FoundationHostPort
  state: FakePortState
} {
  const state: FakePortState = {
    createCalls: 0,
    prepareCalls: 0,
    createResult: ok({
      status: 'created',
      sessionId: 'session-real-1',
      agentPreset: null,
      usedSuggestedId: false,
    }),
    prepareResult: ok({
      ready: true,
      sessionId: 'session-real-1',
      enclosureLabel: 'nodes/node-1/agent',
      readOnlyApplied: true,
      readOnlyVerified: true,
      workingDirectoryVerified: true,
      sandboxRootVerified: true,
      promptSent: false,
    }),
    ...initial,
  }
  const port: FoundationHostPort = {
    capabilities: () => createCapabilityReport(),
    listWorkspaces: async () => ok([]),
    workspaceMainDirectory: () => ok('/authorized/root'),
    registerWorkspace: async () =>
      err(appError('NATIVE_OUTCOME_UNKNOWN', { operation: 'registerWorkspace', sessionRef: null })),
    createSession: async (_request: FoundationCreateSessionRequest) => {
      state.createCalls += 1
      return state.createResult
    },
    listSessions: async () => ok([]),
    readSessionState: async () =>
      err(appError('NATIVE_OUTCOME_UNKNOWN', { operation: 'readSessionState', sessionRef: null })),
    readSessionPosture: async () => ok('unverified'),
    applyReadOnly: async () => ok(null),
    prepareExistingSession: async (request: FoundationPreparationRequest) => {
      state.prepareCalls += 1
      const result = state.prepareResult
      if (result.ok && result.value.ready && result.value.sessionId !== request.sessionId) {
        return ok({ ...result.value, sessionId: request.sessionId })
      }
      return result
    },
  }
  return { port, state }
}

const REQUEST = {
  workspaceId: 'ws-1',
  suggestedSessionId: 'session-suggested',
  agentPreset: null,
  authorizedRoot: '/authorized/root',
  enclosureSegments: ['nodes', 'node-1', 'agent'],
}

describe('foundation Session primitives (combined verification helper)', () => {
  it('creates once with the actual host identity and reports ready only after preparation succeeds', async () => {
    const { port, state } = fakePort()
    const outcome = await provisionFoundationSession(port, REQUEST)
    expect(state.createCalls).toBe(1)
    expect(state.prepareCalls).toBe(1)
    expect(outcome).toEqual({
      status: 'ready',
      sessionId: 'session-real-1',
      created: true,
      preparation: {
        ready: true,
        sessionId: 'session-real-1',
        enclosureLabel: 'nodes/node-1/agent',
        readOnlyApplied: true,
        readOnlyVerified: true,
        workingDirectoryVerified: true,
        sandboxRootVerified: true,
        promptSent: false,
      },
    })
  })

  it('records an error-attached Session ID but does not prepare it and never retries creation', async () => {
    const { port, state } = fakePort({
      createResult: ok({
        status: 'created-with-error',
        sessionId: 'session-attached-9',
        reason: 'workspace-attach-failed',
      }),
    })
    const outcome = await provisionFoundationSession(port, REQUEST)
    expect(outcome).toEqual({
      status: 'not-ready',
      sessionId: 'session-attached-9',
      created: true,
      stage: 'create',
      reason: 'workspace-attach-failed',
      preparation: null,
    })
    expect(state.createCalls).toBe(1)
    expect(state.prepareCalls).toBe(0)
  })

  it('does not report ready or retry on unknown, failed or gated creation outcomes', async () => {
    const cases: readonly [AppResult<FoundationCreateSessionResult>, string][] = [
      [ok({ status: 'unknown', sessionId: null, reason: 'unknown-outcome' }), 'unknown-outcome'],
      [ok({ status: 'failed', sessionId: null, reason: 'permission-denied' }), 'permission-denied'],
      [
        err(
          appError('CAPABILITY_UNAVAILABLE', {
            capability: 'host.sessions',
            operation: 'createSession',
            reason: 'capability_not_verified',
          })
        ),
        'CAPABILITY_UNAVAILABLE',
      ],
    ]
    for (const [createResult, reason] of cases) {
      const { port, state } = fakePort({ createResult })
      const outcome = await provisionFoundationSession(port, REQUEST)
      expect(outcome).toEqual({
        status: 'not-ready',
        sessionId: null,
        created: false,
        stage: 'create',
        reason,
        preparation: null,
      })
      expect(state.createCalls).toBe(1)
      expect(state.prepareCalls).toBe(0)
    }
  })

  it('returns a not-ready outcome when preparation is not ready or fails', async () => {
    const notReady = fakePort({
      prepareResult: ok({
        ready: false,
        sessionId: 'session-real-1',
        enclosureLabel: 'nodes/node-1/agent',
        readOnlyApplied: true,
        reason: 'working-directory-mismatch',
      }),
    })
    const outcome = await provisionFoundationSession(notReady.port, REQUEST)
    expect(outcome).toEqual({
      status: 'not-ready',
      sessionId: 'session-real-1',
      created: true,
      stage: 'prepare',
      reason: 'working-directory-mismatch',
      preparation: {
        ready: false,
        sessionId: 'session-real-1',
        enclosureLabel: 'nodes/node-1/agent',
        readOnlyApplied: true,
        reason: 'working-directory-mismatch',
      },
    })
    expect(notReady.state.createCalls).toBe(1)
    expect(notReady.state.prepareCalls).toBe(1)

    const failed = fakePort({
      prepareResult: err(appError('PERMISSION_DENIED', { operation: 'applyReadOnly' })),
    })
    const failedOutcome = await provisionFoundationSession(failed.port, REQUEST)
    expect(failedOutcome).toEqual({
      status: 'not-ready',
      sessionId: 'session-real-1',
      created: true,
      stage: 'prepare',
      reason: 'PERMISSION_DENIED',
      preparation: null,
    })
    expect(failed.state.createCalls).toBe(1)
    expect(failed.state.prepareCalls).toBe(1)
  })
})
