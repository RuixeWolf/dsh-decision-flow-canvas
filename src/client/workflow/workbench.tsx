/**
 * P2 workflow workbench (task 2.3 and the entry to 2.4/3.5/4.x): cross-
 * Workspace workflow list with real loading/empty/error states, the creation
 * flow and one opened workflow. Uses only host theme tokens and localizes all
 * visible strings through the slot translator; user content stays verbatim.
 */
import * as React from 'react'
import type { WorkflowListItemDto, WorkspaceOptionDto } from '../../shared/remote/workflow.js'
import { lifecycleKey } from '../i18n.js'
import type { UseThemeLike } from '../panel.js'
import type { WorkflowClientApi } from '../workflow-api.js'
import type { WorkbenchHostServices } from './host-services.js'
import {
  errorInfo,
  errorText,
  formatTimestamp,
  type ErrorInfo,
  type TranslateLike,
} from './ui-utils.js'
import { WorkflowCreate } from './workflow-create.js'
import { WorkflowView } from './workflow-view.js'

export interface WorkflowPanelProps {
  readonly t: TranslateLike
  readonly workflow: WorkflowClientApi
  readonly host?: WorkbenchHostServices | undefined
  readonly useTheme?: UseThemeLike | undefined
  readonly pollIntervalMs?: number
  readonly jumpTimeoutMs?: number
}

const LIGHT_THEME = { active: { colorScheme: 'light' as const } }

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'create' }
  | { readonly kind: 'workflow'; readonly workflowId: string; readonly workspaceId: string }

type SortKey = 'modifiedDesc' | 'modifiedAsc' | 'titleAsc' | 'titleDesc'

export interface WorkflowListViewProps {
  readonly t: TranslateLike
  readonly api: WorkflowClientApi
  readonly workspaceOptions: readonly WorkspaceOptionDto[]
  readonly workspaceError: ErrorInfo | null
  readonly onRetryWorkspaces: () => void
  readonly onOpen: (item: WorkflowListItemDto) => void
  readonly onCreate: () => void
}

function sortItems(
  items: readonly WorkflowListItemDto[],
  sort: SortKey
): readonly WorkflowListItemDto[] {
  const modified = (item: WorkflowListItemDto): string => item.modifiedAt ?? ''
  const title = (item: WorkflowListItemDto): string => item.title ?? ''
  const compare = (left: string, right: string): number =>
    left < right ? -1 : left > right ? 1 : 0
  return [...items].sort((left, right) => {
    if (sort === 'titleAsc')
      return (
        compare(title(left).toLowerCase(), title(right).toLowerCase()) ||
        compare(left.workflowId, right.workflowId)
      )
    if (sort === 'titleDesc')
      return (
        compare(title(right).toLowerCase(), title(left).toLowerCase()) ||
        compare(left.workflowId, right.workflowId)
      )
    if (sort === 'modifiedAsc')
      return compare(modified(left), modified(right)) || compare(left.workflowId, right.workflowId)
    return compare(modified(right), modified(left)) || compare(left.workflowId, right.workflowId)
  })
}

export function WorkflowListView({
  t,
  api,
  workspaceOptions,
  workspaceError,
  onRetryWorkspaces,
  onOpen,
  onCreate,
}: WorkflowListViewProps): React.ReactElement {
  const [items, setItems] = React.useState<readonly WorkflowListItemDto[] | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<ErrorInfo | null>(null)
  const [reloadTick, setReloadTick] = React.useState(0)
  const [search, setSearch] = React.useState('')
  const [workspaceFilter, setWorkspaceFilter] = React.useState('')
  const [lifecycleFilter, setLifecycleFilter] = React.useState('')
  const [sort, setSort] = React.useState<SortKey>('modifiedDesc')

  React.useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    api
      .listWorkflows()
      .then((result) => {
        if (cancelled) return
        setItems(result.workflows)
        setLoading(false)
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setItems(null)
        setLoadError(errorInfo(caught))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, reloadTick])

  const workspaceTitle = (workspaceId: string): string =>
    workspaceOptions.find((option) => option.workspaceId === workspaceId)?.title ??
    t('groupUnknownWorkspace')

  const filtered = React.useMemo(() => {
    if (items === null) return []
    const needle = search.trim().toLowerCase()
    return sortItems(
      items.filter((item) => {
        if (workspaceFilter !== '' && item.workspaceId !== workspaceFilter) return false
        if (lifecycleFilter !== '' && item.lifecycle !== lifecycleFilter) return false
        if (needle.length > 0 && !(item.title ?? '').toLowerCase().includes(needle)) return false
        return true
      }),
      sort
    )
  }, [items, search, workspaceFilter, lifecycleFilter, sort])

  const clearFilters = (): void => {
    setSearch('')
    setWorkspaceFilter('')
    setLifecycleFilter('')
  }
  const filtersActive = search.trim().length > 0 || workspaceFilter !== '' || lifecycleFilter !== ''

  const groups = React.useMemo(() => {
    const byWorkspace = new Map<string, WorkflowListItemDto[]>()
    for (const item of filtered) {
      const list = byWorkspace.get(item.workspaceId) ?? []
      list.push(item)
      byWorkspace.set(item.workspaceId, list)
    }
    return [...byWorkspace.entries()].sort(
      (left, right) =>
        workspaceTitle(left[0]).localeCompare(workspaceTitle(right[0])) ||
        left[0].localeCompare(right[0])
    )
  }, [filtered, workspaceOptions, t])

  let body: React.ReactElement
  if (loading) {
    body = (
      <p className="dfc-muted" data-testid="dfc-workflows-loading" role="status">
        {t('loadingWorkflows')}
      </p>
    )
  } else if (loadError !== null) {
    body = (
      <div className="dfc-error-block" data-testid="dfc-workflows-error" role="alert">
        <p className="dfc-error">
          {t('loadWorkflowsFailed')}: {errorText(t, loadError)}
        </p>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-workflows-retry"
          onClick={() => setReloadTick((value) => value + 1)}
        >
          {t('retry')}
        </button>
      </div>
    )
  } else if (items !== null && items.length === 0) {
    body = (
      <div className="dfc-empty" data-testid="dfc-workflows-empty">
        <h4 className="dfc-detail-title">{t('noWorkflowsTitle')}</h4>
        <p className="dfc-muted">{t('noWorkflowsHint')}</p>
        <button
          type="button"
          className="dfc-button dfc-button-primary"
          data-testid="dfc-empty-create"
          onClick={onCreate}
        >
          {t('createWorkflow')}
        </button>
      </div>
    )
  } else if (filtered.length === 0) {
    body = (
      <div className="dfc-empty" data-testid="dfc-workflows-no-match">
        <p className="dfc-muted">{t('noMatchingWorkflows')}</p>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-list-clear-filters"
          onClick={clearFilters}
        >
          {t('clearFilters')}
        </button>
      </div>
    )
  } else {
    body = (
      <div className="dfc-workflow-groups" data-testid="dfc-workflow-groups">
        {groups.map(([workspaceId, groupItems]) => (
          <section
            key={workspaceId}
            className="dfc-workspace-group"
            data-testid={`dfc-workspace-group-${workspaceId}`}
            aria-label={workspaceTitle(workspaceId)}
          >
            <h4 className="dfc-workspace-title">
              {workspaceTitle(workspaceId)} <code>{workspaceId}</code>
            </h4>
            <ul className="dfc-workflow-list">
              {groupItems.map((item) => {
                const displayTitle = item.title ?? t('workflowUntitled')
                return (
                  <li key={item.workflowId}>
                    <button
                      type="button"
                      className="dfc-workflow-item"
                      data-testid={`dfc-workflow-item-${item.workflowId}`}
                      data-workspace-id={item.workspaceId}
                      data-lifecycle={item.lifecycle ?? 'unknown'}
                      aria-label={t('openWorkflowAria', { title: displayTitle })}
                      onClick={() => onOpen(item)}
                    >
                      <span className="dfc-workflow-item-title">{displayTitle}</span>
                      <span className="dfc-workflow-item-meta">
                        <span className="dfc-badge">{t(lifecycleKey(item.lifecycle))}</span>
                        <span>
                          {t('modifiedAt')}: {formatTimestamp(item.modifiedAt)}
                        </span>
                        <span>
                          {t('lastOpened')}:{' '}
                          {item.lastOpenedAt === null
                            ? t('neverOpened')
                            : formatTimestamp(item.lastOpenedAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    )
  }

  const fallbackWorkspaces = React.useMemo(() => {
    const seen = new Map<string, string>()
    for (const item of items ?? []) seen.set(item.workspaceId, workspaceTitle(item.workspaceId))
    return [...seen.entries()]
  }, [items, workspaceOptions, t])

  return (
    <div className="dfc-panel" data-testid="dfc-workbench">
      <div className="dfc-header">
        <div>
          <h2 className="dfc-title">{t('workbenchTitle')}</h2>
          <p className="dfc-subtitle">{t('workbenchSubtitle')}</p>
        </div>
        <button
          type="button"
          className="dfc-button dfc-button-primary"
          data-testid="dfc-open-create"
          onClick={onCreate}
        >
          {t('createWorkflow')}
        </button>
      </div>
      <section
        className="dfc-card"
        data-testid="dfc-workflow-list-section"
        aria-label={t('workflowsTitle')}
      >
        <div className="dfc-section-head">
          <div>
            <h3 className="dfc-card-title">{t('workflowsTitle')}</h3>
            <p className="dfc-muted">{t('workflowsSubtitle')}</p>
          </div>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-workflows-refresh"
            disabled={loading}
            onClick={() => setReloadTick((value) => value + 1)}
          >
            {t('refreshStatus')}
          </button>
        </div>
        {workspaceError !== null ? (
          <p className="dfc-error" role="alert" data-testid="dfc-workspace-options-error">
            {errorText(t, workspaceError)}{' '}
            <button type="button" className="dfc-button" onClick={onRetryWorkspaces}>
              {t('retry')}
            </button>
          </p>
        ) : null}
        <div className="dfc-board-toolbar">
          <label className="dfc-field dfc-field-grow">
            <span className="dfc-field-label">{t('searchWorkflows')}</span>
            <input
              type="search"
              className="dfc-input"
              aria-label={t('searchWorkflows')}
              placeholder={t('searchWorkflowsPlaceholder')}
              data-testid="dfc-workflow-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="dfc-field">
            <span className="dfc-field-label">{t('filterWorkspace')}</span>
            <select
              className="dfc-input"
              aria-label={t('filterWorkspace')}
              data-testid="dfc-workspace-filter"
              value={workspaceFilter}
              onChange={(event) => setWorkspaceFilter(event.target.value)}
            >
              <option value="">{t('filterAll')}</option>
              {workspaceOptions.map((option) => (
                <option key={option.workspaceId} value={option.workspaceId}>
                  {option.title ?? option.workspaceId}
                </option>
              ))}
              {workspaceOptions.length === 0
                ? fallbackWorkspaces.map(([workspaceId, title]) => (
                    <option key={workspaceId} value={workspaceId}>
                      {title}
                    </option>
                  ))
                : null}
            </select>
          </label>
          <label className="dfc-field">
            <span className="dfc-field-label">{t('filterLifecycle')}</span>
            <select
              className="dfc-input"
              aria-label={t('filterLifecycle')}
              data-testid="dfc-lifecycle-filter"
              value={lifecycleFilter}
              onChange={(event) => setLifecycleFilter(event.target.value)}
            >
              <option value="">{t('filterAll')}</option>
              <option value="active">{t('lifecycle_active')}</option>
              <option value="completed">{t('lifecycle_completed')}</option>
            </select>
          </label>
          <label className="dfc-field">
            <span className="dfc-field-label">{t('sortBy')}</span>
            <select
              className="dfc-input"
              aria-label={t('sortBy')}
              data-testid="dfc-workflow-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
            >
              <option value="modifiedDesc">{t('sortModifiedDesc')}</option>
              <option value="modifiedAsc">{t('sortModifiedAsc')}</option>
              <option value="titleAsc">{t('sortTitleAsc')}</option>
              <option value="titleDesc">{t('sortTitleDesc')}</option>
            </select>
          </label>
          {filtersActive ? (
            <button
              type="button"
              className="dfc-button"
              data-testid="dfc-list-clear-filters"
              onClick={clearFilters}
            >
              {t('clearFilters')}
            </button>
          ) : null}
        </div>
        {body}
      </section>
    </div>
  )
}

export function WorkflowPanel({
  t,
  workflow,
  host,
  useTheme,
  pollIntervalMs,
  jumpTimeoutMs,
}: WorkflowPanelProps): React.ReactElement {
  const themeHook: UseThemeLike = useTheme ?? ((selector) => selector(LIGHT_THEME))
  const colorScheme = themeHook((snapshot) =>
    snapshot.active.colorScheme === 'dark' ? 'dark' : 'light'
  )
  const [view, setView] = React.useState<View>({ kind: 'list' })
  const [workspaceOptions, setWorkspaceOptions] = React.useState<readonly WorkspaceOptionDto[]>([])
  const [workspaceError, setWorkspaceError] = React.useState<ErrorInfo | null>(null)
  const [workspaceTick, setWorkspaceTick] = React.useState(0)

  React.useEffect(() => {
    let cancelled = false
    workflow
      .workspaceOptions()
      .then((result) => {
        if (cancelled) return
        setWorkspaceOptions(result.options)
        setWorkspaceError(null)
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setWorkspaceError(errorInfo(caught))
      })
    return () => {
      cancelled = true
    }
  }, [workflow, workspaceTick])

  const uiWorkspace = host?.uiWorkspace
  const pickDirectory =
    uiWorkspace !== undefined && typeof uiWorkspace.pickDirectory === 'function'
      ? () => uiWorkspace.pickDirectory!()
      : undefined

  if (view.kind === 'create') {
    return (
      <div className="dfc-panel" data-testid="dfc-create-view">
        <WorkflowCreate
          t={t}
          api={workflow}
          workspaceOptions={workspaceOptions}
          pickDirectory={pickDirectory}
          onWorkspaceRegistered={(option) => {
            setWorkspaceOptions((current) => [
              ...current.filter((existing) => existing.workspaceId !== option.workspaceId),
              option,
            ])
          }}
          onCreated={(result) => {
            setView({
              kind: 'workflow',
              workflowId: result.workflowId,
              workspaceId: result.workspaceId,
            })
          }}
          onCancel={() => setView({ kind: 'list' })}
        />
      </div>
    )
  }

  if (view.kind === 'workflow') {
    const title =
      workspaceOptions.find((option) => option.workspaceId === view.workspaceId)?.title ?? undefined
    return (
      <div className="dfc-panel dfc-panel-workflow" data-testid="dfc-panel">
        <WorkflowView
          key={`${view.workflowId}:${view.workspaceId}`}
          t={t}
          api={workflow}
          workflowId={view.workflowId}
          workspaceId={view.workspaceId}
          workspaceTitle={title}
          host={host}
          colorScheme={colorScheme}
          {...(pollIntervalMs === undefined ? {} : { pollIntervalMs })}
          {...(jumpTimeoutMs === undefined ? {} : { jumpTimeoutMs })}
          onBack={() => setView({ kind: 'list' })}
        />
      </div>
    )
  }

  return (
    <WorkflowListView
      t={t}
      api={workflow}
      workspaceOptions={workspaceOptions}
      workspaceError={workspaceError}
      onRetryWorkspaces={() => setWorkspaceTick((value) => value + 1)}
      onOpen={(item) =>
        setView({ kind: 'workflow', workflowId: item.workflowId, workspaceId: item.workspaceId })
      }
      onCreate={() => setView({ kind: 'create' })}
    />
  )
}
