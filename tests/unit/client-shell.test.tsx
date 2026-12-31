// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as xyflowMock from '@xyflow/react'
import {
  createFoundationClientApi,
  FoundationClientError,
  type FoundationClientApi,
  type FoundationRemoteNamespace,
} from '../../src/client/api.js'
import {
  applyFoundationClient,
  FOUNDATION_PANEL_ID,
  PanelIcon,
  type ClientLocaleLike,
  type ClientRemoteLike,
  type ClientSlotsLike,
  type FoundationClientContext,
} from '../../src/client/apply.js'
import {
  buildAriaLabelConfig,
  EMPTY_EDGES,
  EMPTY_NODES,
  missingRendererStyles,
} from '../../src/client/canvas.js'
import {
  capabilityStatusKey,
  CLIENT_LOCALE_NAMESPACE,
  en,
  errorMessageKey,
  missingDictionaryKeys,
  resolveClientLocale,
  translateClient,
  zh,
  type ClientMessageKey,
} from '../../src/client/i18n.js'
import { FoundationPanel } from '../../src/client/panel.js'
import { WorkflowPanel } from '../../src/client/workflow/workbench.js'
import { FOUNDATION_STYLE_KEYS, type FoundationStatus } from '../../src/shared/remote/types.js'

vi.mock('@xyflow/react', async () => {
  const ReactModule = await import('react')
  const control = { mode: 'ok' as 'ok' | 'throw' }
  const capture = (props: Record<string, unknown>): Record<string, unknown> => ({
    nodes: Array.isArray(props.nodes) ? props.nodes.length : -1,
    edges: Array.isArray(props.edges) ? props.edges.length : -1,
    nodesDraggable: props.nodesDraggable,
    nodesConnectable: props.nodesConnectable,
    edgesReconnectable: props.edgesReconnectable,
    elementsSelectable: props.elementsSelectable,
    hasOnConnect: 'onConnect' in props,
    hasOnNodesChange: 'onNodesChange' in props,
    hasOnEdgesChange: 'onEdgesChange' in props,
    ariaLabelConfig: props.ariaLabelConfig,
    forceColorMode: props.forceColorMode,
  })
  return {
    __setFlowMode: (mode: 'ok' | 'throw') => {
      control.mode = mode
    },
    ReactFlowProvider: ({ children }: { children?: React.ReactNode }) =>
      ReactModule.createElement('div', { 'data-testid': 'stub-provider' }, children),
    ReactFlow: (props: Record<string, unknown>) => {
      if (control.mode === 'throw') throw new Error('renderer mount failed')
      return ReactModule.createElement(
        'div',
        {
          className: 'react-flow',
          'data-testid': 'stub-flow',
          'data-props': JSON.stringify(capture(props)),
        },
        props.children as React.ReactNode
      )
    },
    Background: () => ReactModule.createElement('div', { 'data-testid': 'stub-background' }),
    Controls: (props: Record<string, unknown>) =>
      ReactModule.createElement('div', {
        'data-testid': 'stub-controls',
        'data-label': String(props['aria-label'] ?? ''),
        'data-interactive': String(props.showInteractive),
      }),
  }
})

const flowControl = xyflowMock as unknown as {
  __setFlowMode: (mode: 'ok' | 'throw') => void
}

function installRendererStyles(): void {
  for (const key of FOUNDATION_STYLE_KEYS) {
    const style = document.createElement('style')
    style.setAttribute('data-plugin', 'dsh-decision-flow-canvas')
    style.setAttribute('data-path', key)
    style.textContent = `/* ${key} */`
    document.head.appendChild(style)
  }
}

function removeRendererStyles(): void {
  for (const node of document.querySelectorAll('style[data-plugin="dsh-decision-flow-canvas"]')) {
    node.remove()
  }
}

const NS = 'gen-1'

function sampleStatus(generation = NS): FoundationStatus {
  return {
    schemaVersion: 1,
    generation,
    capturedAt: '2026-12-30T09:00:00.000Z',
    pluginVersion: '0.1.0',
    runtime: {
      dshVersion: '0.4.0-rc.2',
      targetHostVersion: '0.4.0-rc.2',
      hostMatchesTarget: true,
      platform: 'win32',
      arch: 'x64',
      node: '24.22.3',
      electron: '44.11.5',
    },
    capabilities: {
      reportHostVersion: '0.4.0-rc.2',
      reportBasis: 'p2-foundation',
      entries: [
        { key: 'host.sessions', capId: 'CAP-03', status: 'yes', limits: ['rc.2 only'] },
        {
          key: 'host.safeBoundaryFork',
          capId: 'CAP-06',
          status: 'partial',
          limits: ['historical rc.1 only'],
        },
      ],
    },
    renderer: {
      graphRenderer: 'react-flow',
      pinnedVersion: '13.1.0',
      styleKeys: ['node_modules/@xyflow/react/dist/style.css', 'src/client/styles/panel.css'],
      canvasMode: 'empty-compatibility-canvas',
      nodeDragging: false,
      nodeConnecting: false,
      businessEdges: false,
    },
  }
}

function translate(locale: 'en' | 'zh') {
  return (key: string, params?: Record<string, unknown>): string =>
    translateClient(locale, key as ClientMessageKey, params as Record<string, string | number>)
}

describe('bilingual Client dictionaries', () => {
  it('keeps zh-CN and en dictionaries balanced, non-empty and distinct where translated', () => {
    expect(missingDictionaryKeys(zh, en)).toEqual([])
    const keys = Object.keys(zh)
    expect(keys.length).toBeGreaterThan(40)
    for (const key of keys) {
      expect(typeof zh[key as ClientMessageKey], key).toBe('string')
      expect(zh[key as ClientMessageKey].length, key).toBeGreaterThan(0)
      expect(en[key as ClientMessageKey].length, key).toBeGreaterThan(0)
    }
    expect(zh.title).toBe('决策流画布')
    expect(en.title).toBe('Decision Flow Canvas')
    expect(zh.canvasHint).toContain('空画布')
    expect(en.canvasHint).toContain('Empty canvas')
    expect(missingDictionaryKeys({ a: '1' }, { a: '1', b: '2' })).toEqual(['b'])
    expect(missingDictionaryKeys({ a: '1', b: '2' }, { a: '1' })).toEqual(['b'])
  })

  it('resolves host locale ids, substitutes parameter values verbatim and maps status/error keys', () => {
    expect(resolveClientLocale('zh')).toBe('zh')
    expect(resolveClientLocale('zh-CN')).toBe('zh')
    expect(resolveClientLocale('en')).toBe('en')
    expect(resolveClientLocale('en-US')).toBe('en')
    expect(resolveClientLocale(null)).toBe('en')
    expect(translateClient('en', 'zoomIn')).toBe('Zoom in')
    expect(translateClient('zh', 'zoomIn')).toBe('放大')
    expect(translateClient('en', 'status_yes')).toBe('Available (verified)')
    expect(translateClient('zh', 'status_partial')).toBe('部分可用')
    expect(translateClient('fr', 'title')).toBe('Decision Flow Canvas')
    expect(capabilityStatusKey('yes')).toBe('status_yes')
    expect(capabilityStatusKey('partial')).toBe('status_partial')
    expect(capabilityStatusKey('no')).toBe('status_no')
    expect(capabilityStatusKey('unknown')).toBe('status_unknown')
    expect(capabilityStatusKey('weird')).toBe('status_unknown')
    expect(errorMessageKey('decision-flow/capability-unavailable')).toBe('error_capability')
    expect(errorMessageKey('decision-flow/invalid-request')).toBe('error_invalid')
    expect(errorMessageKey('decision-flow/host-unavailable')).toBe('error_host_unavailable')
    expect(errorMessageKey('decision-flow/host-error')).toBe('error_host_error')
    expect(errorMessageKey('decision-flow/stale-response')).toBe('error_stale')
    expect(errorMessageKey('decision-flow/unavailable')).toBe('error_unavailable')
    expect(errorMessageKey('anything-else')).toBe('error_unexpected')
    // User-provided parameter values are inserted verbatim, never translated.
    const withParam = translateClient('zh', 'subtitle', { note: 'User Content 123' } as never)
    expect(withParam).toBe(zh.subtitle)
  })
})

describe('foundation Client API generation and error guards', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function namespaceWith(
    handler: (request: unknown) => Promise<Awaited<ReturnType<FoundationRemoteNamespace['status']>>>
  ): FoundationRemoteNamespace {
    return { status: handler as FoundationRemoteNamespace['status'] }
  }

  it('accepts the first and same generation and rejects a late regressing response as stale', async () => {
    let generation = 'gen-1'
    let mode: 'ok' | 'regress' | 'throw' | 'error' = 'ok'
    const calls: unknown[] = []
    const namespace = namespaceWith(async (request) => {
      calls.push(request)
      if (mode === 'throw') throw new Error('transport closed C:\\Users\\secret')
      if (mode === 'error') {
        return {
          ok: false,
          error: { code: 'decision-flow/capability-unavailable', details: { capability: 'x' } },
        } as never
      }
      return { ok: true, value: sampleStatus(mode === 'regress' ? 'gen-0' : generation) }
    })
    let stale = 0
    const api = createFoundationClientApi({
      namespace: () => namespace,
      onStale: () => {
        stale += 1
      },
    })
    expect(api.lastGeneration()).toBeNull()
    await expect(api.fetchStatus('all')).resolves.toMatchObject({ generation: 'gen-1' })
    expect(calls).toEqual([{ view: 'all' }])
    expect(api.lastGeneration()).toBe('gen-1')
    await expect(api.fetchStatus('runtime')).resolves.toMatchObject({ generation: 'gen-1' })
    expect(api.lastGeneration()).toBe('gen-1')

    mode = 'regress'
    await expect(api.fetchStatus('all')).rejects.toMatchObject({
      code: 'decision-flow/stale-response',
    })
    expect(stale).toBe(1)
    expect(api.lastGeneration()).toBe('gen-1')

    // Within the same Client scope any other generation (old or new) is
    // rejected; the host remounts the scope with a new api instance instead.
    generation = 'gen-2'
    mode = 'ok'
    await expect(api.fetchStatus('all')).rejects.toMatchObject({
      code: 'decision-flow/stale-response',
    })
    expect(api.lastGeneration()).toBe('gen-1')
    const remounted = createFoundationClientApi({ namespace: () => namespace })
    await expect(remounted.fetchStatus('all')).resolves.toMatchObject({ generation: 'gen-2' })
    expect(remounted.lastGeneration()).toBe('gen-2')
  })

  it('rejects late responses after dispose and never shows them as fresh success', async () => {
    let resolvePending: ((value: unknown) => void) | undefined
    const namespace = namespaceWith(
      () =>
        new Promise((resolve) => {
          resolvePending = resolve as never
        }) as never
    )
    let stale = 0
    const api = createFoundationClientApi({
      namespace: () => namespace,
      onStale: () => {
        stale += 1
      },
    })
    const pending = api.fetchStatus('all')
    api.dispose()
    resolvePending?.({ ok: true, value: sampleStatus('gen-1') })
    await expect(pending).rejects.toMatchObject({ code: 'decision-flow/stale-response' })
    expect(stale).toBe(1)
    await expect(api.fetchStatus('all')).rejects.toMatchObject({
      code: 'decision-flow/stale-response',
    })
    expect(api.lastGeneration()).toBeNull()
  })

  it('fails explicitly when the namespace is unmounted, the call throws, returns an error or malformed data', async () => {
    const unmounted = createFoundationClientApi({ namespace: () => undefined })
    await expect(unmounted.fetchStatus('all')).rejects.toMatchObject({
      code: 'decision-flow/unavailable',
    })

    let behavior: 'throw' | 'error' | 'malformed' | 'unknown-code' = 'throw'
    const namespace = namespaceWith(async () => {
      if (behavior === 'throw') throw new Error('C:\\Users\\secret raw host stack')
      if (behavior === 'error')
        return { ok: false, error: { code: 'decision-flow/host-error' } } as never
      if (behavior === 'unknown-code')
        return { ok: false, error: { code: 'gateway/internal', details: { secret: 'x' } } } as never
      return { ok: true, value: { schemaVersion: 2, generation: 'x' } } as never
    })
    const api = createFoundationClientApi({ namespace: () => namespace })
    for (const mode of ['throw', 'error', 'malformed', 'unknown-code'] as const) {
      behavior = mode
      const caught = await api.fetchStatus('all').catch((error: unknown) => error)
      expect(caught).toBeInstanceOf(FoundationClientError)
      expect((caught as FoundationClientError).code).toBe('decision-flow/host-error')
      expect(String((caught as Error).message)).not.toContain('secret')
      expect(String((caught as Error).message)).not.toContain('C:')
    }
    expect(api.lastGeneration()).toBeNull()
  })
})

function createShellHarness(
  options: {
    mountError?: boolean
    services?: Readonly<Record<string, unknown>>
    getError?: boolean
  } = {}
) {
  const events: string[] = []
  const dictionaries: {
    ns: string
    dicts: Readonly<Record<string, Readonly<Record<string, string>>>>
  }[] = []
  const slots = new Map<string, { options: Record<string, unknown>; component: unknown }>()
  const state = {
    locale: 'en' as 'en' | 'zh',
    unmountRemote: 0,
    injectDisposed: 0,
    namespaceAvailable: true,
  }
  const t = (key: string, params?: Record<string, unknown>): string =>
    translateClient(
      state.locale,
      key as ClientMessageKey,
      params as Record<string, string | number>
    )
  const namespace: FoundationRemoteNamespace = {
    status: async () => {
      if (!state.namespaceAvailable) throw new Error('unmounted')
      return { ok: true, value: sampleStatus() }
    },
  }
  const locale: ClientLocaleLike = {
    bind: () => t,
    register: (ns, dicts) => {
      events.push(`locale.register:${ns}`)
      dictionaries.push({ ns, dicts })
      return () => {
        events.push('locale.dispose')
      }
    },
  }
  const remote: ClientRemoteLike = {
    $mount: async (contribution: unknown) => {
      events.push(`remote.mount:${String(contribution)}`)
      if (options.mountError === true) throw new Error('mount rejected')
      return () => {
        state.unmountRemote += 1
        events.push('remote.unmount')
      }
    },
  }
  const serverSlots: ClientSlotsLike = {
    inject: (key, callback) => {
      events.push(`slots.inject:${key}`)
      const disposer = callback()
      return () => {
        events.push(`slots.inject.dispose:${key}`)
        disposer()
      }
    },
    register: (opts, component) => {
      const slotKey = `${String(opts.name)}:${String(opts.key ?? opts.id)}`
      events.push(`slots.register:${slotKey}`)
      slots.set(slotKey, { options: opts, component })
      return () => {
        events.push(`slots.unregister:${slotKey}`)
        slots.delete(slotKey)
      }
    },
  }
  const injectedContext: FoundationClientContext = {
    locale: { bind: () => t, register: () => () => undefined },
    remote: {
      $mount: remote.$mount,
      ...(state.namespaceAvailable ? { decisionFlow: namespace } : {}),
    },
    slots: serverSlots,
    get: (name: string) => {
      if (options.getError === true) throw new Error('raw secret service lookup')
      return options.services?.[name]
    },
  }
  const ctx: FoundationClientContext = {
    locale,
    remote,
    slots: serverSlots,
    get: (name: string) => {
      if (options.getError === true) throw new Error('raw secret service lookup')
      return options.services?.[name]
    },
    inject: (deps, callback) => {
      events.push(`inject:${deps.join('+')}`)
      callback(injectedContext)
      return {
        dispose: () => {
          state.injectDisposed += 1
          events.push('inject.dispose')
        },
      }
    },
  }
  return { ctx, state, events, dictionaries, slots, injectedContext }
}

describe('Client shell apply / slot / lifecycle', () => {
  it('exposes the workflow API and lazily adapts optional host services for the workbench', async () => {
    const sessionsService = {
      refresh: vi.fn(async () => undefined),
      list: {
        getSnapshot: () => ({ ids: ['s1', 7], byId: { s1: { id: 's1' } } }),
      },
    }
    const uiWorkspace = {
      openSession: vi.fn(),
      pickDirectory: vi.fn(async () => '/tmp/empty'),
    }
    const harness = createShellHarness({ services: { sessions: sessionsService, uiWorkspace } })
    const disposer = await applyFoundationClient(harness.ctx, { remoteContribution: 'CONTRIB' })
    const main = harness.slots.get(`main:${FOUNDATION_PANEL_ID}`)
    const injected = (
      main?.options.inject as () => {
        foundation: FoundationClientApi
        workflow: { createRoot: unknown; listWorkflows: unknown }
        host: {
          sessions?: { refresh(): Promise<void>; listSnapshot(): unknown }
          uiWorkspace?: { openSession(id: string): void; pickDirectory?(): Promise<string | null> }
        }
      }
    )()
    expect(typeof injected.workflow.createRoot).toBe('function')
    expect(typeof injected.workflow.listWorkflows).toBe('function')
    expect(injected.host.sessions).toBeDefined()
    await injected.host.sessions?.refresh()
    expect(sessionsService.refresh).toHaveBeenCalledTimes(1)
    expect(injected.host.sessions?.listSnapshot()).toEqual({
      ids: ['s1'],
      byId: { s1: { id: 's1' } },
    })
    injected.host.uiWorkspace?.openSession('s1')
    expect(uiWorkspace.openSession).toHaveBeenCalledWith('s1')
    expect(await injected.host.uiWorkspace?.pickDirectory?.()).toBe('/tmp/empty')
    await disposer()
    expect(injected.host.sessions).toBeUndefined()
    expect(injected.host.uiWorkspace).toBeUndefined()
  })

  it('fails closed when optional host services are malformed or lookups throw', async () => {
    const malformed = createShellHarness({
      services: { sessions: { refresh: 'no', list: {} }, uiWorkspace: { openSession: 42 } },
    })
    const disposerA = await applyFoundationClient(malformed.ctx, { remoteContribution: 'CONTRIB' })
    const injectedA = (
      malformed.slots.get(`main:${FOUNDATION_PANEL_ID}`)?.options.inject as () => {
        host: { sessions?: unknown; uiWorkspace?: unknown }
      }
    )()
    expect(injectedA.host.sessions).toBeUndefined()
    expect(injectedA.host.uiWorkspace).toBeUndefined()
    await disposerA()

    const throwing = createShellHarness({ getError: true })
    const disposerB = await applyFoundationClient(throwing.ctx, { remoteContribution: 'CONTRIB' })
    const injectedB = (
      throwing.slots.get(`main:${FOUNDATION_PANEL_ID}`)?.options.inject as () => {
        host: { sessions?: unknown; uiWorkspace?: unknown }
      }
    )()
    expect(injectedB.host.sessions).toBeUndefined()
    expect(injectedB.host.uiWorkspace).toBeUndefined()
    await disposerB()
  })

  it('mounts the Remote contribution, registers dictionaries and exactly one sidebar entry plus matching main panel', async () => {
    const harness = createShellHarness()
    const disposer = await applyFoundationClient(harness.ctx, { remoteContribution: 'CONTRIB' })
    expect(harness.events.slice(0, 3)).toEqual([
      'locale.register:decisionFlowCanvas',
      'remote.mount:CONTRIB',
      'inject:remote:decisionFlow',
    ])
    expect(harness.dictionaries).toHaveLength(1)
    expect(harness.dictionaries[0]?.ns).toBe(CLIENT_LOCALE_NAMESPACE)
    expect(harness.dictionaries[0]?.dicts['en']).toBe(en)
    expect(harness.dictionaries[0]?.dicts['zh']).toBe(zh)
    expect([...harness.slots.keys()].sort()).toEqual([
      `main:${FOUNDATION_PANEL_ID}`,
      `sidebar.panellist:${FOUNDATION_PANEL_ID}`,
    ])
    const sidebar = harness.slots.get(`sidebar.panellist:${FOUNDATION_PANEL_ID}`)
    const main = harness.slots.get(`main:${FOUNDATION_PANEL_ID}`)
    expect(FOUNDATION_PANEL_ID).toBe('decision-flow-canvas')
    expect(sidebar?.component).toBe(PanelIcon)
    expect(sidebar?.options).toMatchObject({
      name: 'sidebar.panellist',
      id: FOUNDATION_PANEL_ID,
      order: 60,
      locale: CLIENT_LOCALE_NAMESPACE,
    })
    const label = sidebar?.options.label as () => string
    expect(label()).toBe('Decision Flow Canvas')
    harness.state.locale = 'zh'
    expect(label()).toBe('决策流画布')
    expect(main?.component).toBe(WorkflowPanel)
    expect(main?.options).toMatchObject({
      name: 'main',
      key: FOUNDATION_PANEL_ID,
      locale: CLIENT_LOCALE_NAMESPACE,
    })
    // The main panel injects the Client API backed by the generated namespace.
    const injected = (main?.options.inject as () => { foundation: FoundationClientApi })()
    await expect(injected.foundation.fetchStatus('all')).resolves.toMatchObject({
      generation: 'gen-1',
    })
    expect(injected.foundation.lastGeneration()).toBe('gen-1')

    // PanelIcon is decorative and inherits host color.
    expect(PanelIcon({ size: 20 })).toMatchObject({
      props: { 'aria-hidden': 'true', width: 20, height: 20 },
    })

    await disposer()
    expect(harness.slots.size).toBe(0)
    expect(harness.state.injectDisposed).toBe(1)
    expect(harness.state.unmountRemote).toBe(1)
    expect(harness.events).toContain('locale.dispose')
    expect(harness.events).toContain('remote.unmount')
    expect(
      harness.events.filter((event) => event === 'slots.unregister:main:decision-flow-canvas')
    ).toHaveLength(1)
    // Disposal is idempotent; the Remote contribution is unmounted only once.
    await disposer()
    expect(harness.state.unmountRemote).toBe(1)
    await expect(injected.foundation.fetchStatus('all')).rejects.toMatchObject({
      code: 'decision-flow/stale-response',
    })
  })

  it('disposes dictionaries and does not register slots when mounting the Remote contribution fails', async () => {
    const harness = createShellHarness({ mountError: true })
    await expect(
      applyFoundationClient(harness.ctx, { remoteContribution: 'CONTRIB' })
    ).rejects.toThrow('mount rejected')
    // The dictionary registration was rolled back through its disposer.
    expect(harness.events).toEqual([
      'locale.register:decisionFlowCanvas',
      'remote.mount:CONTRIB',
      'locale.dispose',
    ])
    expect(harness.slots.size).toBe(0)
  })
})

describe('FoundationCanvas empty compatibility canvas and panel', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true
    flowControl.__setFlowMode('ok')
    removeRendererStyles()
    installRendererStyles()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    removeRendererStyles()
    flowControl.__setFlowMode('ok')
    container.remove()
  })

  async function renderPanel(
    api: FoundationClientApi,
    locale: 'en' | 'zh' = 'en',
    theme: 'light' | 'dark' = 'dark'
  ): Promise<void> {
    const useTheme = <T,>(
      selector: (snapshot: { active: { colorScheme: 'light' | 'dark' } }) => T
    ): T => selector({ active: { colorScheme: theme } })
    await act(async () => {
      root.render(
        React.createElement(FoundationPanel, { t: translate(locale), foundation: api, useTheme })
      )
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('keeps the canvas empty, non-editable and inaccessible to business relationships with localized labels', () => {
    expect(EMPTY_NODES).toHaveLength(0)
    expect(EMPTY_EDGES).toHaveLength(0)
    expect(Object.isFrozen(EMPTY_NODES)).toBe(true)
    expect(Object.isFrozen(EMPTY_EDGES)).toBe(true)
    const enLabels = buildAriaLabelConfig(translate('en'))
    expect(enLabels['controls.ariaLabel']).toBe('Canvas controls')
    expect(enLabels['controls.zoomIn.ariaLabel']).toBe('Zoom in')
    expect(enLabels['controls.fitView.ariaLabel']).toBe('Fit view')
    expect(enLabels['node.a11yDescription.default']).toBe('A node on the empty canvas.')
    const zhLabels = buildAriaLabelConfig(translate('zh'))
    expect(zhLabels['controls.ariaLabel']).toBe('画布控制')
    expect(zhLabels['controls.zoomIn.ariaLabel']).toBe('放大')
    expect(zhLabels['controls.fitView.ariaLabel']).toBe('适应视图')
  })

  it('renders runtime/capability/renderer status, the empty canvas and localized strings', async () => {
    let calls = 0
    const api: FoundationClientApi = {
      fetchStatus: vi.fn(async () => {
        calls += 1
        return sampleStatus()
      }),
      lastGeneration: () => 'gen-1',
      dispose: () => undefined,
    }
    await renderPanel(api, 'en', 'dark')
    expect(calls).toBe(1)
    expect(
      container
        .querySelector('[data-testid="dfc-status-ready"]')
        ?.getAttribute('data-dfc-generation')
    ).toBe('gen-1')
    expect(container.querySelector('[data-testid="dfc-runtime"]')?.textContent).toContain(
      '0.4.0-rc.2'
    )
    expect(container.querySelector('[data-testid="dfc-runtime"]')?.textContent).toContain(
      'win32 / x64'
    )
    expect(container.querySelector('[data-testid="dfc-runtime"]')?.textContent).toContain('44.11.5')
    const caps = container.querySelector('[data-testid="dfc-capabilities"]')?.textContent ?? ''
    expect(caps).toContain('host.sessions')
    expect(caps).toContain('CAP-03')
    expect(caps).toContain('Available (verified)')
    expect(caps).toContain('Partially available')
    expect(caps).toContain('historical rc.1 only')
    expect(container.querySelector('[data-testid="dfc-renderer"]')?.textContent).toContain(
      'react-flow'
    )
    expect(container.querySelector('[data-testid="dfc-renderer"]')?.textContent).toContain('13.1.0')

    const flow = container.querySelector('[data-testid="stub-flow"]')
    const props = JSON.parse(flow?.getAttribute('data-props') ?? '{}') as Record<string, unknown>
    expect(props).toMatchObject({
      nodes: 0,
      edges: 0,
      nodesDraggable: false,
      nodesConnectable: false,
      edgesReconnectable: false,
      elementsSelectable: false,
      hasOnConnect: false,
      hasOnNodesChange: false,
      hasOnEdgesChange: false,
      forceColorMode: 'dark',
    })
    const aria = props.ariaLabelConfig as Record<string, string>
    expect(aria['controls.zoomIn.ariaLabel']).toBe('Zoom in')
    expect(aria['edge.a11yDescription.default']).toBe('An edge on the empty canvas.')
    const controls = container.querySelector('[data-testid="stub-controls"]')
    expect(controls?.getAttribute('data-label')).toBe('Canvas controls')
    expect(controls?.getAttribute('data-interactive')).toBe('false')
    expect(container.querySelector('[data-testid="stub-background"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="dfc-canvas"]')?.getAttribute('aria-label')).toBe(
      'Empty Decision Flow Canvas compatibility canvas'
    )

    // Refresh button re-queries the Host status on demand.
    const refresh = container.querySelector('[data-testid="dfc-refresh"]') as HTMLButtonElement
    expect(refresh.textContent).toBe('Refresh status')
    await act(async () => {
      refresh.click()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(calls).toBe(2)
  })

  it('renders Chinese copy and host light color scheme from the provided theme hook', async () => {
    const api: FoundationClientApi = {
      fetchStatus: async () => sampleStatus(),
      lastGeneration: () => 'gen-1',
      dispose: () => undefined,
    }
    await renderPanel(api, 'zh', 'light')
    expect(container.querySelector('.dfc-title')?.textContent).toBe('决策流画布')
    expect(container.querySelector('[data-testid="dfc-status-ready"]')?.textContent).toContain(
      '运行时'
    )
    expect(container.querySelector('[data-testid="dfc-status-ready"]')?.textContent).toContain(
      '可用（已实测）'
    )
    expect(container.querySelector('[data-testid="dfc-refresh"]')?.textContent).toBe('刷新状态')
    const props = JSON.parse(
      container.querySelector('[data-testid="stub-flow"]')?.getAttribute('data-props') ?? '{}'
    ) as Record<string, unknown>
    expect(props.forceColorMode).toBe('light')
    expect((props.ariaLabelConfig as Record<string, string>)['controls.zoomIn.ariaLabel']).toBe(
      '放大'
    )
    expect(
      container.querySelector('[data-testid="stub-controls"]')?.getAttribute('data-label')
    ).toBe('画布控制')
  })

  it('renders an explicit localized alert with the stable error code and supports retry', async () => {
    let attempt = 0
    const api: FoundationClientApi = {
      fetchStatus: async () => {
        attempt += 1
        if (attempt === 1) throw new FoundationClientError('decision-flow/stale-response')
        return sampleStatus('gen-2')
      },
      lastGeneration: () => null,
      dispose: () => undefined,
    }
    await renderPanel(api, 'en', 'dark')
    const alert = container.querySelector('[role="alert"]')
    expect(alert?.getAttribute('data-testid')).toBe('dfc-status-error')
    expect(alert?.getAttribute('data-dfc-error-code')).toBe('decision-flow/stale-response')
    expect(alert?.textContent).toContain('Status query failed')
    expect(alert?.textContent).toContain('a stale response was rejected')
    expect(alert?.textContent).not.toContain('C:\\')
    const refresh = container.querySelector('[data-testid="dfc-refresh"]') as HTMLButtonElement
    await act(async () => {
      refresh.click()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(
      container
        .querySelector('[data-testid="dfc-status-ready"]')
        ?.getAttribute('data-dfc-generation')
    ).toBe('gen-2')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('reports a localized unavailable state when injected styles are missing, and recovers once installed', async () => {
    removeRendererStyles()
    expect(missingRendererStyles()).toEqual([...FOUNDATION_STYLE_KEYS])
    const api: FoundationClientApi = {
      fetchStatus: async () => sampleStatus(),
      lastGeneration: () => 'gen-1',
      dispose: () => undefined,
    }
    await renderPanel(api, 'en', 'dark')
    const unavailable = container.querySelector('[data-testid="dfc-canvas-unavailable"]')
    expect(unavailable).not.toBeNull()
    expect(unavailable?.getAttribute('role')).toBe('alert')
    expect(unavailable?.getAttribute('data-dfc-renderer-state')).toBe('unavailable')
    expect(unavailable?.textContent).toContain('The graph renderer or its styles are unavailable')
    expect(unavailable?.textContent).toContain('Missing styles')
    expect(unavailable?.textContent).toContain('node_modules/@xyflow/react/dist/style.css')
    expect(unavailable?.textContent).toContain('src/client/styles/panel.css')
    expect(container.querySelector('[data-testid="stub-flow"]')).toBeNull()

    // A late style installation (module reload) is observed and clears the alert.
    await act(async () => {
      installRendererStyles()
      await Promise.resolve()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.querySelector('[data-testid="dfc-canvas-unavailable"]')).toBeNull()
    expect(container.querySelector('[data-testid="stub-flow"]')).not.toBeNull()
    expect(missingRendererStyles()).toEqual([])
  })

  it('reports renderer mount failure instead of a blank success', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      flowControl.__setFlowMode('throw')
      const api: FoundationClientApi = {
        fetchStatus: async () => sampleStatus(),
        lastGeneration: () => 'gen-1',
        dispose: () => undefined,
      }
      await renderPanel(api, 'zh', 'dark')
      await act(async () => {
        await Promise.resolve()
      })
      const unavailable = container.querySelector('[data-testid="dfc-canvas-unavailable"]')
      expect(unavailable).not.toBeNull()
      expect(unavailable?.textContent).toContain('图形渲染器或样式不可用')
      expect(unavailable?.textContent).toContain('React Flow 画布挂载失败')
      expect(container.querySelector('[data-testid="stub-flow"]')).toBeNull()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
