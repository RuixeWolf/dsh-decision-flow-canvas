/**
 * One opened workflow: authoritative metadata, read-only board, root creation
 * or recovery surface, accessible node detail and native Session status
 * polling (tasks 2.4, 3.5, 4.3, 4.4, 4.5).
 */
import * as React from 'react'
import type {
  BoardProjectionDto,
  NodeDetailDto,
  NodeSessionDto,
  NodeSessionStatusDto,
  RootStateDto,
} from '../../shared/remote/workflow.js'
import { gateModeKey, lifecycleKey } from '../i18n.js'
import type { WorkflowClientApi } from '../workflow-api.js'
import { WorkflowBoard } from './board.js'
import type { WorkbenchHostServices } from './host-services.js'
import { NodeDetail } from './node-detail.js'
import { RootCreate } from './root-create.js'
import {
  errorInfo,
  errorText,
  formatTimestamp,
  type ErrorInfo,
  type TranslateLike,
} from './ui-utils.js'

export interface WorkflowViewProps {
  readonly t: TranslateLike
  readonly api: WorkflowClientApi
  readonly workflowId: string
  readonly workspaceId: string
  readonly workspaceTitle?: string | undefined
  readonly host?: WorkbenchHostServices | undefined
  readonly colorScheme: 'light' | 'dark'
  readonly pollIntervalMs?: number
  readonly jumpTimeoutMs?: number
  readonly onBack: () => void
}

type DetailState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly value: NodeDetailDto }
  | { readonly kind: 'error'; readonly error: ErrorInfo }

export function WorkflowView({
  t,
  api,
  workflowId,
  workspaceId,
  workspaceTitle,
  host,
  colorScheme,
  pollIntervalMs = 5000,
  jumpTimeoutMs,
  onBack,
}: WorkflowViewProps): React.ReactElement {
  const [projection, setProjection] = React.useState<BoardProjectionDto | null>(null)
  const [loadState, setLoadState] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = React.useState<ErrorInfo | null>(null)
  const [rootState, setRootState] = React.useState<RootStateDto | null>(null)
  const [reconcileError, setReconcileError] = React.useState<ErrorInfo | null>(null)
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null)
  const [detailState, setDetailState] = React.useState<DetailState>({ kind: 'idle' })
  const [visibleIds, setVisibleIds] = React.useState<readonly string[]>([])
  const [statuses, setStatuses] = React.useState<Readonly<Record<string, NodeSessionStatusDto>>>({})
  const [statusError, setStatusError] = React.useState(false)
  const [statusBusy, setStatusBusy] = React.useState(false)
  const [statusTick, setStatusTick] = React.useState(0)
  const [detailTick, setDetailTick] = React.useState(0)
  const [reloadTick, setReloadTick] = React.useState(0)
  const loadCounter = React.useRef(0)
  const detailCounter = React.useRef(0)
  const selectedRef = React.useRef<string | null>(null)
  selectedRef.current = selectedNodeId

  React.useEffect(() => {
    let cancelled = false
    const token = loadCounter.current + 1
    loadCounter.current = token
    setLoadState('loading')
    setLoadError(null)
    setReconcileError(null)
    const run = async (): Promise<void> => {
      try {
        let nextProjection = await api.openWorkflow({ workflowId, workspaceId })
        try {
          const reconciled = await api.reconcileRoot({ workflowId, workspaceId })
          if (!cancelled && loadCounter.current === token) setRootState(reconciled)
          if (nextProjection.rootNodeId !== null) {
            nextProjection = await api.openWorkflow({ workflowId, workspaceId })
          }
        } catch (caught) {
          if (!cancelled && loadCounter.current === token) setReconcileError(errorInfo(caught))
        }
        if (cancelled || loadCounter.current !== token) return
        setProjection(nextProjection)
        setLoadState('ready')
        if (!nextProjection.nodes.some((node) => node.nodeId === selectedRef.current)) {
          setSelectedNodeId(null)
        }
      } catch (caught) {
        if (cancelled || loadCounter.current !== token) return
        setLoadError(errorInfo(caught))
        setLoadState('error')
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [api, workflowId, workspaceId, reloadTick])

  const selectedForDetail = selectedNodeId
  React.useEffect(() => {
    if (selectedForDetail === null) {
      setDetailState({ kind: 'idle' })
      return
    }
    let cancelled = false
    const token = detailCounter.current + 1
    detailCounter.current = token
    setDetailState({ kind: 'loading' })
    api
      .getNodeDetail({ workflowId, workspaceId, nodeId: selectedForDetail })
      .then((detail) => {
        if (cancelled || detailCounter.current !== token) return
        setDetailState({ kind: 'ready', value: detail })
      })
      .catch((caught: unknown) => {
        if (cancelled || detailCounter.current !== token) return
        setDetailState({ kind: 'error', error: errorInfo(caught) })
      })
    return () => {
      cancelled = true
    }
  }, [api, workflowId, workspaceId, selectedForDetail, detailTick])

  const visibleKey = visibleIds.join(',')

  React.useEffect(() => {
    if (projection === null) return
    const nodeIds = visibleKey.length === 0 ? [] : visibleKey.split(',')
    if (nodeIds.length === 0) {
      setStatuses({})
      setStatusError(false)
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | null = null
    const fetchStatuses = async (): Promise<void> => {
      try {
        const result = await api.getSessionStatuses({ workflowId, workspaceId, nodeIds })
        if (cancelled) return
        const next: Record<string, NodeSessionStatusDto> = {}
        for (const status of result.statuses) next[status.nodeId] = status
        setStatuses(next)
        setStatusError(false)
      } catch {
        if (cancelled) return
        setStatuses({})
        setStatusError(true)
      } finally {
        if (!cancelled) setStatusBusy(false)
      }
    }
    const start = (): void => {
      if (timer !== null) return
      void fetchStatuses()
      timer = setInterval(
        () => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
            void fetchStatuses()
          }
        },
        Math.max(20, pollIntervalMs)
      )
    }
    const stop = (): void => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') stop()
      else start()
    }
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') start()
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      cancelled = true
      stop()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [api, projection, visibleKey, workflowId, workspaceId, pollIntervalMs, statusTick])

  const manualRefreshStatuses = (): void => {
    setStatusBusy(true)
    setStatusTick((value) => value + 1)
    if (selectedNodeId !== null) {
      const nodeId = selectedNodeId
      api
        .getNodeDetail({ workflowId, workspaceId, nodeId })
        .then((detail) => {
          if (selectedRef.current === nodeId) setDetailState({ kind: 'ready', value: detail })
        })
        .catch(() => {
          // A transient detail refresh failure keeps the previous detail; the
          // status poll surfaces its own explicit error.
        })
    }
  }

  const reload = (): void => {
    setReloadTick((value) => value + 1)
  }

  const handleVisibleIds = (ids: readonly string[]): void => {
    setVisibleIds((current) => (current.join(',') === ids.join(',') ? current : ids))
  }

  const closeDetail = (): void => {
    const closedId = selectedNodeId
    setSelectedNodeId(null)
    if (typeof document !== 'undefined') {
      setTimeout(() => {
        if (closedId !== null) {
          const nodeButton = document.querySelector(
            `[data-node-id="${closedId}"] .dfc-node-button`
          ) as HTMLElement | null
          if (nodeButton !== null) {
            nodeButton.focus()
            return
          }
        }
        const search = document.querySelector(
          '[data-testid="dfc-node-search"]'
        ) as HTMLElement | null
        search?.focus()
      }, 0)
    }
  }

  const header =
    projection !== null ? (
      <header className="dfc-workflow-head" data-testid="dfc-workflow-header">
        <div className="dfc-section-head">
          <div>
            <button
              type="button"
              className="dfc-button"
              data-testid="dfc-back-to-list"
              aria-label={t('workflowHeaderBack')}
              onClick={onBack}
            >
              ← {t('back')}
            </button>
            <h2 className="dfc-title" data-testid="dfc-workflow-title">
              {projection.workflow.title}
            </h2>
            <p className="dfc-muted">
              {t('workspaceLabel')}: {workspaceTitle ?? projection.workflow.workspaceId}{' '}
              <code>{projection.workflow.workspaceId}</code>
            </p>
            <p className="dfc-muted">
              {t('workRoot')}:{' '}
              <code data-testid="dfc-work-root">{projection.workflow.workRoot}</code>
            </p>
          </div>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-workflow-refresh"
            onClick={reload}
          >
            {t('refreshStatus')}
          </button>
        </div>
        {projection.workflow.description.length > 0 ? (
          <p className="dfc-detail-text" data-testid="dfc-workflow-description">
            {projection.workflow.description}
          </p>
        ) : null}
        <dl className="dfc-rows dfc-workflow-meta">
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('lifecycleLabel')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-workflow-lifecycle">
              {t(lifecycleKey(projection.workflow.lifecycle))}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('implementationDefault')}</dt>
            <dd className="dfc-row-value">
              {t(gateModeKey(projection.workflow.implementationMode))}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('acceptanceDefault')}</dt>
            <dd className="dfc-row-value">{t(gateModeKey(projection.workflow.acceptanceMode))}</dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('stagesLabel')}</dt>
            <dd className="dfc-row-value" data-testid="dfc-workflow-stages">
              {projection.stages.length === 0
                ? t('noStages')
                : projection.stages.map((stage) => stage.name).join(' → ')}
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('modified')}</dt>
            <dd className="dfc-row-value">{formatTimestamp(projection.workflow.modifiedAt)}</dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('created')}</dt>
            <dd className="dfc-row-value">{formatTimestamp(projection.workflow.createdAt)}</dd>
          </div>
        </dl>
        {reconcileError !== null ? (
          <p className="dfc-error" role="alert" data-testid="dfc-reconcile-error">
            {t('rootReconcile')}: {errorText(t, reconcileError)}
          </p>
        ) : null}
      </header>
    ) : null

  if (loadState === 'loading' && projection === null) {
    return (
      <section className="dfc-card" data-testid="dfc-workflow-loading" role="status">
        <p className="dfc-muted">{t('loadingShort')}</p>
      </section>
    )
  }
  if (loadState === 'error' || projection === null) {
    return (
      <section className="dfc-card" data-testid="dfc-workflow-error" role="alert">
        <p className="dfc-error">
          {t('loadGraphFailed')}: {loadError !== null ? errorText(t, loadError) : t('unknownValue')}
        </p>
        <div className="dfc-form-actions">
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-workflow-retry"
            onClick={reload}
          >
            {t('reload')}
          </button>
          <button type="button" className="dfc-button" onClick={onBack}>
            {t('back')}
          </button>
        </div>
      </section>
    )
  }

  const rootNode =
    projection.rootNodeId === null
      ? null
      : (projection.nodes.find((node) => node.nodeId === projection.rootNodeId) ?? null)
  const needsRootSurface = rootNode === null || rootNode.phase !== 'draft'
  const selectedStatus: NodeSessionStatusDto | undefined =
    selectedNodeId === null ? undefined : statuses[selectedNodeId]

  let detailBlock: React.ReactElement | null = null
  if (selectedNodeId !== null) {
    if (detailState.kind === 'ready') {
      const effectiveSession: NodeSessionDto = statusError
        ? {
            ...(selectedStatus ?? detailState.value.session),
            status: 'unknown',
            available: false,
            drift: false,
          }
        : (selectedStatus ?? detailState.value.session)
      detailBlock = (
        <NodeDetail
          t={t}
          detail={detailState.value}
          session={effectiveSession}
          statusError={statusError}
          onClose={closeDetail}
          onRefreshStatus={manualRefreshStatuses}
          refreshingStatus={statusBusy}
          sessions={host?.sessions}
          uiWorkspace={host?.uiWorkspace}
          {...(jumpTimeoutMs === undefined ? {} : { jumpTimeoutMs })}
        />
      )
    } else if (detailState.kind === 'loading') {
      detailBlock = (
        <aside className="dfc-detail" data-testid="dfc-detail-loading" role="status">
          <p className="dfc-muted">{t('loadingShort')}</p>
        </aside>
      )
    } else if (detailState.kind === 'error') {
      detailBlock = (
        <aside className="dfc-detail" data-testid="dfc-detail-error" role="alert">
          <p className="dfc-error">
            {t('detailLoadFailed')}: {errorText(t, detailState.error)}
          </p>
          <div className="dfc-form-actions">
            <button
              type="button"
              className="dfc-button"
              onClick={() => {
                setDetailTick((value) => value + 1)
              }}
            >
              {t('retry')}
            </button>
            <button type="button" className="dfc-button" onClick={closeDetail}>
              {t('close')}
            </button>
          </div>
        </aside>
      )
    }
  }

  return (
    <div className="dfc-workflow" data-testid="dfc-workflow-view">
      {header}
      <div className="dfc-workflow-layout">
        <div className="dfc-workflow-main">
          {needsRootSurface ? (
            <RootCreate
              t={t}
              api={api}
              workflowId={workflowId}
              workspaceId={workspaceId}
              stages={projection.stages}
              rootState={rootState}
              onStateChange={setRootState}
              onRootReady={reload}
            />
          ) : (
            <WorkflowBoard
              t={t}
              projection={projection}
              statuses={statuses}
              statusError={statusError}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              onClearSelection={closeDetail}
              onCreateRoot={reload}
              onVisibleNodeIdsChange={handleVisibleIds}
              colorScheme={colorScheme}
            />
          )}
        </div>
        {detailBlock}
      </div>
    </div>
  )
}
