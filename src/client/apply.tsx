/**
 * Client plugin body of Decision Flow Canvas (DSH Desktop 0.4.0-rc.2).
 *
 * Registers the bilingual dictionaries, mounts the generated Typert Remote
 * contribution, and contributes exactly one sidebar entry and its matching
 * `main` panel. The rc.2 Client exposes a mounted generated namespace as the
 * `remote:<namespace>` Cordis service (read as `remote.decisionFlow`), so the
 * slots are owned by that injected scope. The returned disposer removes the
 * entries, panels, dictionaries, local state and Remote contribution.
 */
import * as React from 'react'
import type { FoundationStatusRequest } from '../shared/remote/types.js'
import {
  createFoundationClientApi,
  type FoundationClientApi,
  type FoundationRemoteNamespace,
} from './api.js'
import { CLIENT_LOCALE_NAMESPACE, en, zh } from './i18n.js'
import {
  createWorkflowClientApi,
  type WorkflowClientApi,
  type WorkflowRemoteNamespace,
} from './workflow-api.js'
import type { WorkbenchHostServices } from './workflow/host-services.js'
import type { SessionCatalogueLike, UiWorkspaceNavigationLike } from './workflow/native-jump.js'
import { WorkflowPanel } from './workflow/workbench.js'

/** Sidebar entry id shared by the sidebar entry and the main panel key. */
export const FOUNDATION_PANEL_ID = 'decision-flow-canvas'

type Disposer = () => void

/** Structural Client slot service used by the foundation shell. */
export interface ClientSlotsLike {
  inject(key: string, callback: () => Disposer): Disposer
  register(options: Record<string, unknown>, component: unknown): Disposer
}

/** Structural Client locale service used by the foundation shell. */
export interface ClientLocaleLike {
  bind(ns: string): (key: string, params?: Record<string, unknown>) => string
  register(ns: string, dicts: Readonly<Record<string, Readonly<Record<string, string>>>>): Disposer
}

/** Structural Client remote service used by the foundation shell. */
export interface ClientRemoteLike {
  $mount(contribution: unknown): unknown
  decisionFlow?: FoundationRemoteNamespace
}

/** Structural Cordis Client context consumed by the foundation shell. */
export interface FoundationClientContext {
  readonly locale: ClientLocaleLike
  readonly remote: ClientRemoteLike
  readonly slots: ClientSlotsLike
  get?(name: string): unknown
  inject?(
    deps: readonly string[],
    callback: (ctx: FoundationClientContext) => void
  ): Disposer | { dispose(): unknown } | void
}

function adaptSessions(service: unknown): SessionCatalogueLike | undefined {
  if (typeof service !== 'object' || service === null) return undefined
  const candidate = service as {
    refresh?: unknown
    list?: { getSnapshot?: unknown }
  }
  if (
    typeof candidate.refresh !== 'function' ||
    typeof candidate.list?.getSnapshot !== 'function'
  ) {
    return undefined
  }
  return {
    refresh: async (): Promise<void> => {
      await (candidate.refresh as () => Promise<void>).call(service)
    },
    listSnapshot: () => {
      const snapshot = (candidate.list as { getSnapshot(): unknown }).getSnapshot()
      if (typeof snapshot !== 'object' || snapshot === null) return undefined
      const record = snapshot as { ids?: unknown; byId?: unknown }
      return {
        ids: Array.isArray(record.ids)
          ? record.ids.filter((id): id is string => typeof id === 'string')
          : [],
        byId:
          typeof record.byId === 'object' && record.byId !== null
            ? (record.byId as Readonly<Record<string, unknown>>)
            : {},
      }
    },
  }
}

function adaptUiWorkspace(service: unknown): WorkbenchHostServices['uiWorkspace'] {
  if (typeof service !== 'object' || service === null) return undefined
  const candidate = service as { openSession?: unknown; pickDirectory?: unknown }
  if (typeof candidate.openSession !== 'function') return undefined
  const adapted: UiWorkspaceNavigationLike & { pickDirectory?(): Promise<string | null> } = {
    openSession: (sessionId: string): void => {
      ;(candidate.openSession as (id: string) => void).call(service, sessionId)
    },
  }
  if (typeof candidate.pickDirectory === 'function') {
    adapted.pickDirectory = (): Promise<string | null> =>
      (candidate.pickDirectory as () => Promise<string | null>).call(service)
  }
  return adapted
}

/** Static dependencies of the Client plugin body. */
export interface FoundationClientDeps {
  readonly remoteContribution: unknown
}

/** Sidebar glyph; decorative, inherits currentColor from the host slot. */
export function PanelIcon({ size }: { readonly size?: number }): React.ReactElement {
  const edge = typeof size === 'number' && size > 0 ? size : 18
  return (
    <svg
      width={edge}
      height={edge}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="7" height="6" rx="2" />
      <rect x="14" y="4" width="7" height="6" rx="2" />
      <rect x="8.5" y="14" width="7" height="6" rx="2" />
      <path d="M10 7h4M12 10v4" />
    </svg>
  )
}

function disposeInjected(
  injected: ReturnType<NonNullable<FoundationClientContext['inject']>>
): void {
  if (typeof injected === 'function') injected()
  else if (injected !== undefined && injected !== null && typeof injected.dispose === 'function') {
    injected.dispose()
  }
}

/**
 * Applies the Decision Flow Canvas Client shell to a Cordis Client context.
 * @param ctx - Client plugin context.
 * @param deps - generated Remote contribution.
 * @returns an async disposer that removes every contribution of this plugin.
 */
export async function applyFoundationClient(
  ctx: FoundationClientContext,
  deps: FoundationClientDeps
): Promise<() => Promise<void>> {
  const t = ctx.locale.bind(CLIENT_LOCALE_NAMESPACE)
  const disposeLocale = ctx.locale.register(CLIENT_LOCALE_NAMESPACE, { zh, en })
  let unmountRemote: (() => unknown) | undefined
  try {
    const mounted: unknown = await ctx.remote.$mount(deps.remoteContribution)
    if (typeof mounted === 'function') unmountRemote = mounted as () => unknown
  } catch (error) {
    disposeLocale()
    throw error
  }
  const state: {
    disposed: boolean
    api: FoundationClientApi | null
    workflow: WorkflowClientApi | null
    cleanups: Disposer[]
    host: WorkbenchHostServices | null
  } = { disposed: false, api: null, workflow: null, cleanups: [], host: null }
  // The generated namespace is registered as the `remote:<namespace>` Cordis
  // service once the contribution is mounted; the slots live in that scope.
  const injected = ctx.inject?.(['remote:decisionFlow'], (remoteCtx) => {
    const readService = (name: string): unknown => {
      for (const candidate of [remoteCtx, ctx]) {
        try {
          const provider = (candidate as { get?: (key: string) => unknown }).get
          if (typeof provider === 'function') {
            const service = provider.call(candidate, name)
            if (service !== undefined && service !== null) return service
          }
        } catch {
          // Optional host Client services are resolved lazily; absent ones fail closed.
        }
      }
      return undefined
    }
    const host: WorkbenchHostServices = {
      get sessions() {
        return state.disposed ? undefined : adaptSessions(readService('sessions'))
      },
      get uiWorkspace() {
        return state.disposed ? undefined : adaptUiWorkspace(readService('uiWorkspace'))
      },
    }
    state.host = host
    const api = createFoundationClientApi({
      namespace: (): FoundationRemoteNamespace | undefined => {
        if (state.disposed) return undefined
        const namespace = remoteCtx.remote.decisionFlow
        if (namespace === undefined) return undefined
        return {
          status: (request: FoundationStatusRequest) => namespace.status(request),
        }
      },
    })
    const workflowApi = createWorkflowClientApi((): WorkflowRemoteNamespace | undefined => {
      if (state.disposed) return undefined
      const namespace = remoteCtx.remote.decisionFlow
      if (namespace === undefined) return undefined
      return namespace as unknown as WorkflowRemoteNamespace
    })
    state.api = api
    state.workflow = workflowApi
    state.cleanups.push(
      remoteCtx.slots.inject('sidebar.panellist', () =>
        remoteCtx.slots.register(
          {
            name: 'sidebar.panellist',
            id: FOUNDATION_PANEL_ID,
            order: 60,
            locale: CLIENT_LOCALE_NAMESPACE,
            label: () => t('panel'),
          },
          PanelIcon
        )
      ),
      remoteCtx.slots.inject('main', () =>
        remoteCtx.slots.register(
          {
            name: 'main',
            key: FOUNDATION_PANEL_ID,
            locale: CLIENT_LOCALE_NAMESPACE,
            inject: () => ({ foundation: api, workflow: workflowApi, host }),
          },
          WorkflowPanel
        )
      )
    )
  })
  return async (): Promise<void> => {
    if (state.disposed) return
    state.disposed = true
    state.api?.dispose()
    state.host = null
    for (const cleanup of state.cleanups.reverse()) {
      try {
        cleanup()
      } catch {
        // A cleanup that already ran through scope disposal is harmless here.
      }
    }
    state.cleanups.length = 0
    try {
      disposeInjected(injected)
    } finally {
      disposeLocale()
      if (unmountRemote !== undefined) await unmountRemote()
    }
  }
}
