/**
 * Accessible basic node detail (tasks 4.4 and 4.5).
 *
 * Shows real node fields, business phase/health, independent native Session
 * status and availability, the read-only drift warning and the explicit
 * "P2 has no P4 guard" notice. The only Session action is native navigation via
 * the host's official UI service; no embedded/custom chat is rendered.
 */
import * as React from 'react'
import type { NodeDetailDto, NodeSessionDto } from '../../shared/remote/workflow.js'
import {
  bindingKey,
  healthKey,
  nativeStatusKey,
  phaseKey,
  readonlyKey,
  type ClientMessageKey,
} from '../i18n.js'
import {
  navigateToNativeSession,
  type SessionCatalogueLike,
  type UiWorkspaceNavigationLike,
} from './native-jump.js'
import { formatTimestamp, type TranslateLike } from './ui-utils.js'

export interface NodeDetailProps {
  readonly t: TranslateLike
  readonly detail: NodeDetailDto
  readonly session: NodeSessionDto
  readonly statusError: boolean
  readonly onClose: () => void
  readonly onRefreshStatus: () => void
  readonly refreshingStatus?: boolean
  readonly sessions?: SessionCatalogueLike | undefined
  readonly uiWorkspace?: UiWorkspaceNavigationLike | undefined
  readonly jumpTimeoutMs?: number
}

function jumpDisabledReason(
  session: NodeSessionDto,
  statusError: boolean,
  navigationAvailable: boolean
): ClientMessageKey | null {
  if (session.nativeSessionId === null || session.binding === 'unbound') {
    return 'nativeJumpUnavailable_unbound'
  }
  if (session.status === 'missing') return 'nativeJumpUnavailable_missing'
  if (statusError || session.status === 'unknown') return 'nativeJumpUnavailable_unknown'
  if (session.binding !== 'bound' || !session.available) return 'nativeJumpUnavailable_unavailable'
  if (!navigationAvailable) return 'nativeJumpUnavailable_navigation'
  return null
}

export function NodeDetail({
  t,
  detail,
  session,
  statusError,
  onClose,
  onRefreshStatus,
  refreshingStatus = false,
  sessions,
  uiWorkspace,
  jumpTimeoutMs,
}: NodeDetailProps): React.ReactElement {
  const [jumpBusy, setJumpBusy] = React.useState(false)
  const [jumpMessage, setJumpMessage] = React.useState<ClientMessageKey | null>(null)
  const navigationAvailable = sessions !== undefined && uiWorkspace !== undefined
  const effectiveSession: NodeSessionDto = statusError
    ? {
        ...session,
        status: 'unknown',
        available: false,
        drift: false,
      }
    : session
  const disabledReason = jumpDisabledReason(effectiveSession, statusError, navigationAvailable)

  const jump = async (): Promise<void> => {
    if (jumpBusy || disabledReason !== null || effectiveSession.nativeSessionId === null) return
    setJumpBusy(true)
    setJumpMessage(null)
    const result = await navigateToNativeSession(
      {
        sessions,
        uiWorkspace,
        ...(jumpTimeoutMs === undefined ? {} : { timeoutMs: jumpTimeoutMs }),
      },
      effectiveSession.nativeSessionId
    )
    if (result.ok) {
      setJumpMessage('jumpOpened')
    } else {
      setJumpMessage(
        result.reason === 'refresh_failed'
          ? 'jumpFailedRefresh'
          : result.reason === 'timeout'
            ? 'jumpFailedTimeout'
            : result.reason === 'open_failed'
              ? 'jumpFailedOpen'
              : 'nativeJumpUnavailable_navigation'
      )
    }
    setJumpBusy(false)
  }

  const node = detail.node
  return (
    <aside className="dfc-detail" data-testid="dfc-node-detail" aria-label={t('detailHeading')}>
      <div className="dfc-detail-head">
        <h3 className="dfc-card-title">{t('detailHeading')}</h3>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-detail-close"
          aria-label={t('detailClose')}
          onClick={onClose}
        >
          ✕ {t('close')}
        </button>
      </div>
      <h4 className="dfc-detail-title" data-testid="dfc-detail-title">
        {node.title}
      </h4>
      <section className="dfc-detail-section" aria-label={t('detailGoal')}>
        <h5 className="dfc-detail-subtitle">{t('detailGoal')}</h5>
        <p className="dfc-detail-text" data-testid="dfc-detail-goal">
          {node.goal}
        </p>
      </section>
      <section className="dfc-detail-section" aria-label={t('detailConstraints')}>
        <h5 className="dfc-detail-subtitle">{t('detailConstraints')}</h5>
        {node.constraints.length === 0 ? (
          <p className="dfc-muted">{t('noConstraints')}</p>
        ) : (
          <ul className="dfc-detail-constraints">
            {node.constraints.map((constraint, index) => (
              <li key={index}>{constraint}</li>
            ))}
          </ul>
        )}
      </section>
      <dl className="dfc-rows">
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('detailStage')}</dt>
          <dd className="dfc-row-value" data-testid="dfc-detail-stage">
            {detail.stageName ?? t('stageNone')}
          </dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('phaseLabel')}</dt>
          <dd className="dfc-row-value" data-testid="dfc-detail-phase">
            {t(phaseKey(node.phase))}
          </dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('healthLabel')}</dt>
          <dd className="dfc-row-value" data-testid="dfc-detail-health">
            {t(healthKey(node.health))}
          </dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('created')}</dt>
          <dd className="dfc-row-value">{formatTimestamp(detail.createdAt)}</dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('updated')}</dt>
          <dd className="dfc-row-value">{formatTimestamp(detail.updatedAt)}</dd>
        </div>
      </dl>

      <section className="dfc-detail-section dfc-detail-session" aria-label={t('detailSession')}>
        <div className="dfc-detail-session-head">
          <h5 className="dfc-detail-subtitle">{t('detailSession')}</h5>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-detail-refresh"
            disabled={refreshingStatus}
            onClick={onRefreshStatus}
          >
            {t('sessionStatusRefresh')}
          </button>
        </div>
        {statusError ? (
          <p className="dfc-error" role="alert" data-testid="dfc-detail-status-error">
            {t('sessionStatusError')}
          </p>
        ) : null}
        <dl className="dfc-rows">
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('detailNativeId')}</dt>
            <dd className="dfc-row-value">
              <code data-testid="dfc-detail-native-id">
                {effectiveSession.nativeSessionId ?? '—'}
              </code>
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('bindingLabel')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-detail-binding">
              {t(bindingKey(effectiveSession.binding))}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('sessionLabel')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-detail-native-status">
              {t(nativeStatusKey(effectiveSession.status))}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('sessionAvailabilityLabel')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-detail-session-availability">
              {effectiveSession.available ? t('sessionAvailable') : t('sessionUnavailable')}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('detailReadOnly')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-detail-readonly">
              {t(readonlyKey(effectiveSession.readOnly))}
            </dd>
          </div>
        </dl>
        {effectiveSession.drift ? (
          <p className="dfc-warning" role="alert" data-testid="dfc-detail-drift">
            {t('readOnlyDriftWarning')}
          </p>
        ) : null}
        <p className="dfc-muted" data-testid="dfc-detail-guard-notice">
          {t('guardNotice')}
        </p>
        <div className="dfc-form-actions">
          <button
            type="button"
            className="dfc-button dfc-button-primary"
            data-testid="dfc-native-jump"
            disabled={disabledReason !== null || jumpBusy}
            onClick={() => void jump()}
          >
            {jumpBusy ? t('jumping') : t('nativeJump')}
          </button>
        </div>
        {disabledReason !== null ? (
          <p className="dfc-muted" data-testid="dfc-native-jump-reason">
            {t(disabledReason)}
          </p>
        ) : null}
        {jumpMessage !== null ? (
          <p
            className={jumpMessage === 'jumpOpened' ? 'dfc-status-ok' : 'dfc-error'}
            role="status"
            data-testid="dfc-native-jump-result"
          >
            {t(jumpMessage)}
          </p>
        ) : null}
      </section>
      <p className="dfc-muted" data-testid="dfc-detail-future">
        {t('futureActionsUnavailable')}
      </p>
    </aside>
  )
}
