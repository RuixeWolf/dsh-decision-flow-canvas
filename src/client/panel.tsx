/**
 * Foundation self-check panel rendered in the `main` slot.
 *
 * It queries the read-only foundation status through the injected Client API,
 * renders runtime, capability and renderer facts, and always mounts the empty
 * React Flow compatibility canvas. All visible text comes from the bilingual
 * dictionaries through the slot-injected `t`.
 */
import * as React from 'react'
import type { FoundationStatus } from '../shared/remote/types.js'
import { FoundationClientError, type FoundationClientApi } from './api.js'
import { FoundationCanvas, type CanvasTranslate } from './canvas.js'
import { capabilityStatusKey, errorMessageKey } from './i18n.js'

/** Structural theme snapshot used only to resolve the active color scheme. */
export interface ThemeLikeSnapshot {
  readonly active: { readonly colorScheme: 'light' | 'dark' }
}

/** Structural `useTheme` standard slot prop. */
export type UseThemeLike = <T>(selector: (snapshot: ThemeLikeSnapshot) => T) => T

/** Props injected into the panel by the slot registration. */
export interface FoundationPanelProps {
  readonly t: CanvasTranslate
  readonly foundation: FoundationClientApi
  readonly useTheme?: UseThemeLike
}

type StatusState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly value: FoundationStatus }
  | { readonly kind: 'error'; readonly code: string }

const LIGHT_THEME: ThemeLikeSnapshot = { active: { colorScheme: 'light' } }

function errorCodeOf(error: unknown): string {
  if (error instanceof FoundationClientError) return error.code
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return 'decision-flow/host-error'
}

function Row({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}): React.ReactElement {
  return (
    <div className="dfc-row">
      <dt className="dfc-row-label">{label}</dt>
      <dd className="dfc-row-value">{value}</dd>
    </div>
  )
}

/**
 * Renders the Decision Flow Canvas foundation self-check page.
 * @param props - slot-injected translator, Client API and optional theme hook.
 * @returns the React element of the panel.
 */
export function FoundationPanel({
  t,
  foundation,
  useTheme,
}: FoundationPanelProps): React.ReactElement {
  const themeHook: UseThemeLike = useTheme ?? ((selector) => selector(LIGHT_THEME))
  const colorScheme = themeHook((snapshot) =>
    snapshot.active.colorScheme === 'dark' ? 'dark' : 'light'
  )
  const [state, setState] = React.useState<StatusState>({ kind: 'loading' })
  const [busy, setBusy] = React.useState(false)
  const activeRef = React.useRef(true)
  const startedRef = React.useRef(false)

  const load = React.useCallback((): void => {
    if (!activeRef.current) return
    setBusy(true)
    foundation.fetchStatus('all').then(
      (value) => {
        if (!activeRef.current) return
        setState({ kind: 'ready', value })
        setBusy(false)
      },
      (error: unknown) => {
        if (!activeRef.current) return
        setState({ kind: 'error', code: errorCodeOf(error) })
        setBusy(false)
      }
    )
  }, [foundation])

  React.useEffect(() => {
    activeRef.current = true
    if (!startedRef.current) {
      startedRef.current = true
      load()
    }
    return () => {
      activeRef.current = false
    }
  }, [load])

  let statusBody: React.ReactElement
  if (state.kind === 'loading') {
    statusBody = (
      <p className="dfc-muted" data-testid="dfc-status-loading">
        {t('loading')}
      </p>
    )
  } else if (state.kind === 'error') {
    statusBody = (
      <p
        className="dfc-error"
        role="alert"
        data-testid="dfc-status-error"
        data-dfc-error-code={state.code}
      >
        {t('failed')}: {t(errorMessageKey(state.code))} <code>{state.code}</code>
      </p>
    )
  } else {
    const { runtime, capabilities, renderer } = state.value
    statusBody = (
      <div data-testid="dfc-status-ready" data-dfc-generation={state.value.generation}>
        <section className="dfc-card" data-testid="dfc-runtime" aria-label={t('runtimeHeading')}>
          <h3 className="dfc-card-title">{t('runtimeHeading')}</h3>
          <dl className="dfc-rows">
            <Row label={t('hostVersion')} value={runtime.dshVersion ?? t('unknownValue')} />
            <Row label={t('targetHostVersion')} value={runtime.targetHostVersion} />
            <Row
              label={t('hostMatchesTarget')}
              value={runtime.hostMatchesTarget ? t('yes') : t('no')}
            />
            <Row label={t('platformArch')} value={`${runtime.platform} / ${runtime.arch}`} />
            <Row label={t('nodeVersion')} value={runtime.node} />
            <Row label={t('electronVersion')} value={runtime.electron ?? t('none')} />
          </dl>
        </section>
        <section
          className="dfc-card"
          data-testid="dfc-capabilities"
          aria-label={t('capabilitiesHeading')}
        >
          <h3 className="dfc-card-title">{t('capabilitiesHeading')}</h3>
          <dl className="dfc-rows">
            <Row label={t('reportHostVersion')} value={capabilities.reportHostVersion} />
            <Row label={t('reportBasis')} value={capabilities.reportBasis} />
          </dl>
          <ul className="dfc-caps">
            {capabilities.entries.map((entry) => (
              <li
                key={entry.key}
                className="dfc-cap"
                data-dfc-capability={entry.key}
                data-dfc-capability-status={entry.status}
              >
                <span className="dfc-cap-key">{entry.key}</span>
                <span className="dfc-cap-id">{entry.capId}</span>
                <span className={`dfc-badge dfc-badge-${entry.status}`}>
                  {t(capabilityStatusKey(entry.status))}
                </span>
                <span className="dfc-cap-limits">{entry.limits.join(' · ')}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="dfc-card" data-testid="dfc-renderer" aria-label={t('rendererHeading')}>
          <h3 className="dfc-card-title">{t('rendererHeading')}</h3>
          <dl className="dfc-rows">
            <Row label={t('graphRenderer')} value={renderer.graphRenderer} />
            <Row label={t('pinnedVersion')} value={renderer.pinnedVersion} />
            <Row label={t('canvasMode')} value={renderer.canvasMode} />
            <Row label={t('styleKeys')} value={renderer.styleKeys.join(', ')} />
          </dl>
        </section>
      </div>
    )
  }

  return (
    <div className="dfc-panel" data-testid="dfc-panel">
      <div className="dfc-header">
        <div>
          <h2 className="dfc-title">{t('title')}</h2>
          <p className="dfc-subtitle">{t('subtitle')}</p>
        </div>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-refresh"
          disabled={busy}
          onClick={load}
        >
          {busy ? t('refreshing') : t('refresh')}
        </button>
      </div>
      <section className="dfc-card" data-testid="dfc-status" aria-label={t('statusSection')}>
        <h3 className="dfc-card-title">{t('statusSection')}</h3>
        {statusBody}
      </section>
      <section
        className="dfc-card"
        data-testid="dfc-canvas-section"
        aria-label={t('canvasHeading')}
      >
        <h3 className="dfc-card-title">{t('canvasHeading')}</h3>
        <p className="dfc-muted">{t('canvasHint')}</p>
        <FoundationCanvas t={t} colorScheme={colorScheme} />
      </section>
    </div>
  )
}
