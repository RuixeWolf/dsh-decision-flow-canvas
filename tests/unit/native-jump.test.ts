import { describe, expect, it, vi } from 'vitest'
import {
  navigateToNativeSession,
  type SessionCatalogueLike,
  type UiWorkspaceNavigationLike,
} from '../../src/client/workflow/native-jump.js'

function fakeCatalogue(initialIds: string[] = []) {
  const state = { ids: [...initialIds], refreshCalls: 0, onRefresh: null as null | (() => void) }
  const sessions: SessionCatalogueLike = {
    refresh: async () => {
      state.refreshCalls += 1
      state.onRefresh?.()
    },
    listSnapshot: () => ({
      ids: [...state.ids],
      byId: Object.fromEntries(state.ids.map((id) => [id, { id }])),
    }),
  }
  return { state, sessions }
}

function fakeNavigation() {
  const opened: string[] = []
  let throws = false
  const uiWorkspace: UiWorkspaceNavigationLike = {
    openSession: (id: string) => {
      if (throws) throw new Error('navigation failed')
      opened.push(id)
    },
  }
  return {
    opened,
    uiWorkspace,
    setThrows: (value: boolean) => {
      throws = value
    },
  }
}

describe('client-only native Session navigation', () => {
  it('refreshes the catalogue, confirms the exact ID and opens that same Session', async () => {
    const { state, sessions } = fakeCatalogue(['session-a', 'session-target'])
    const navigation = fakeNavigation()
    const result = await navigateToNativeSession(
      { sessions, uiWorkspace: navigation.uiWorkspace },
      'session-target'
    )
    expect(result).toEqual({ ok: true })
    expect(state.refreshCalls).toBe(1)
    expect(navigation.opened).toEqual(['session-target'])
    // No create/prompt surface exists on the dependencies: only refresh + openSession were called.
    expect(Object.keys(sessions).sort()).toEqual(['listSnapshot', 'refresh'])
  })

  it('waits for a freshly created Session to appear after refresh, using the exact ID', async () => {
    const { state, sessions } = fakeCatalogue([])
    const navigation = fakeNavigation()
    let polls = 0
    let nowValue = 0
    state.onRefresh = () => {
      // The Session shows up only on a later poll after refresh.
    }
    const result = await navigateToNativeSession(
      {
        sessions,
        uiWorkspace: navigation.uiWorkspace,
        timeoutMs: 500,
        pollIntervalMs: 50,
        now: () => nowValue,
        sleep: async (ms) => {
          polls += 1
          nowValue += ms
          if (polls === 3) state.ids.push('session-new')
        },
      },
      'session-new'
    )
    expect(result).toEqual({ ok: true })
    expect(state.refreshCalls).toBe(1)
    expect(polls).toBe(3)
    expect(navigation.opened).toEqual(['session-new'])
  })

  it('reports a timeout and never opens when the target never enters the catalogue', async () => {
    const { state, sessions } = fakeCatalogue(['session-other'])
    const navigation = fakeNavigation()
    let time = 0
    const result = await navigateToNativeSession(
      {
        sessions,
        uiWorkspace: navigation.uiWorkspace,
        timeoutMs: 200,
        pollIntervalMs: 100,
        now: () => time,
        sleep: async (ms) => {
          time += ms
        },
      },
      'session-missing'
    )
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(state.refreshCalls).toBe(1)
    expect(navigation.opened).toEqual([])
  })

  it('reports refresh failure, missing navigation and open failure explicitly without fallback', async () => {
    const { sessions } = fakeCatalogue(['session-target'])
    const navigation = fakeNavigation()
    const refreshFailed = await navigateToNativeSession(
      {
        sessions: {
          refresh: async () => {
            throw new Error('catalogue failed')
          },
          listSnapshot: sessions.listSnapshot,
        },
        uiWorkspace: navigation.uiWorkspace,
      },
      'session-target'
    )
    expect(refreshFailed).toEqual({ ok: false, reason: 'refresh_failed' })
    expect(navigation.opened).toEqual([])

    const unavailable = await navigateToNativeSession({ sessions }, 'session-target')
    expect(unavailable).toEqual({ ok: false, reason: 'unavailable' })
    const noCatalogue = await navigateToNativeSession(
      { uiWorkspace: navigation.uiWorkspace },
      'session-target'
    )
    expect(noCatalogue).toEqual({ ok: false, reason: 'unavailable' })
    const emptyId = await navigateToNativeSession(
      { sessions, uiWorkspace: navigation.uiWorkspace },
      ''
    )
    expect(emptyId).toEqual({ ok: false, reason: 'unavailable' })

    navigation.setThrows(true)
    const openFailed = await navigateToNativeSession(
      { sessions, uiWorkspace: navigation.uiWorkspace },
      'session-target'
    )
    expect(openFailed).toEqual({ ok: false, reason: 'open_failed' })
  })

  it('can be observed with spies proving only refresh and openSession are invoked', async () => {
    const refresh = vi.fn(async () => undefined)
    const openSession = vi.fn()
    const sessions: SessionCatalogueLike = {
      refresh,
      listSnapshot: () => ({ ids: ['session-1'], byId: {} }),
    }
    const result = await navigateToNativeSession(
      { sessions, uiWorkspace: { openSession } },
      'session-1'
    )
    expect(result).toEqual({ ok: true })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(openSession).toHaveBeenCalledTimes(1)
    expect(openSession).toHaveBeenCalledWith('session-1')
  })
})
