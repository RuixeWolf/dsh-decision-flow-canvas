/**
 * Read-only React Flow workflow board (task 4.3).
 *
 * Only backend-projected nodes/edges are rendered. Node dragging, connecting,
 * edge reconnection and any connect/change callback are absent, so no gesture
 * can create a relationship or persist business data. Layout comes from the
 * pure deterministic `computeBoardLayout`; filters, search and selection are
 * ephemeral view state.
 */
import * as React from 'react'
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type AriaLabelConfig,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react'
import {
  computeBoardLayout,
  EMPTY_BOARD_FILTER,
  filterBoardGraph,
  isFilterActive,
  orderBoardNodes,
  searchBoardNodes,
  type BoardFilter,
} from '../../shared/board-view.js'
import type {
  BoardNodeDto,
  BoardProjectionDto,
  NodeSessionDto,
  NodeSessionStatusDto,
} from '../../shared/remote/workflow.js'
import { NODE_PHASES, type NodePhase } from '../../shared/vocabulary.js'
import { healthKey, nativeStatusKey, phaseKey } from '../i18n.js'

export interface CanvasTranslateLike {
  (key: string, params?: Record<string, unknown>): string
}

export interface BoardNodeLabels {
  readonly stageTitle: string
  readonly healthTitle: string
  readonly stageNone: string
  readonly preferredBadge: string
  readonly futureDecisions: string
  readonly futureArtifacts: string
  readonly notEnabled: string
  readonly sessionAvailable: string
  readonly sessionUnavailable: string
  readonly cardAria: (title: string) => string
}

export interface BoardNodeData extends Record<string, unknown> {
  readonly node: BoardNodeDto
  readonly status: NodeSessionDto | null
  readonly statusError: boolean
  readonly stageName: string
  readonly labels: BoardNodeLabels
  readonly phaseLabel: string
  readonly healthLabel: string
  readonly nativeStatusLabel: string
  readonly sessionLabel: string
  readonly onSelect: (nodeId: string) => void
  readonly onClear: () => void
}

export type BoardFlowNode = Node<BoardNodeData, 'dfcNode'>

function phaseGlyph(phase: NodePhase): string {
  switch (phase) {
    case 'completed':
      return '✓'
    case 'failed':
      return '✕'
    case 'paused':
      return 'Ⅱ'
    case 'provisioning':
      return '◌'
    case 'draft':
      return '○'
    default:
      return '◆'
  }
}

function statusGlyph(session: NodeSessionDto | null, statusError: boolean): string {
  if (statusError) return '?'
  switch (session?.status ?? 'unknown') {
    case 'cold':
      return '▣'
    case 'idle':
      return '●'
    case 'running':
      return '▶'
    case 'waiting_input':
      return '▲'
    case 'missing':
      return '✕'
    case 'unbound':
      return '○'
    default:
      return '?'
  }
}

/** Custom read-only node card with keyboard selection. */
export function BoardNodeCard({ data, selected }: NodeProps<BoardFlowNode>): React.ReactElement {
  const card = data as BoardNodeData
  const node = card.node
  const session = card.status
  const status = card.statusError ? 'unknown' : (session?.status ?? 'unknown')
  const available = card.statusError ? false : (session?.available ?? false)
  return (
    <div
      className={`dfc-node-card${selected === true ? 'dfc-node-card-selected' : ''}`}
      data-testid={`dfc-board-node-${node.nodeId}`}
      data-node-id={node.nodeId}
      data-selected={selected === true ? 'true' : 'false'}
      data-phase={node.phase}
      data-health={node.health}
      data-native-status={status}
      data-session-available={available ? 'true' : 'false'}
    >
      <button
        type="button"
        className="dfc-node-button"
        aria-pressed={selected === true}
        aria-label={card.labels.cardAria(node.title)}
        onClick={() => card.onSelect(node.nodeId)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            card.onSelect(node.nodeId)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            card.onClear()
          }
        }}
      >
        <span className="dfc-node-title-row">
          <span className="dfc-node-title">{node.title}</span>
          {node.preferred ? (
            <span className="dfc-node-preferred" data-testid="dfc-preferred-badge">
              ★ {card.labels.preferredBadge}
            </span>
          ) : null}
        </span>
        <span className="dfc-node-line dfc-node-stage">
          <span className="dfc-node-label">{card.labels.stageTitle}: </span>
          <span data-testid="dfc-node-stage">{card.stageName}</span>
        </span>
        <span className="dfc-node-line" data-testid="dfc-node-phase">
          <span aria-hidden="true">{phaseGlyph(node.phase)}</span> {card.phaseLabel}
        </span>
        <span className="dfc-node-line" data-testid="dfc-node-health">
          {card.labels.healthTitle}: {card.healthLabel}
        </span>
        <span className="dfc-node-line dfc-node-session" data-testid="dfc-node-session">
          <span aria-hidden="true">{statusGlyph(session, card.statusError)}</span>{' '}
          {available ? card.labels.sessionAvailable : card.labels.sessionUnavailable} ·{' '}
          {card.nativeStatusLabel}
        </span>
        <span className="dfc-node-line dfc-node-future" data-testid="dfc-node-future">
          {card.labels.futureDecisions}: {card.labels.notEnabled} · {card.labels.futureArtifacts}:{' '}
          {card.labels.notEnabled}
        </span>
      </button>
    </div>
  )
}

const BOARD_NODE_TYPES = { dfcNode: BoardNodeCard } as unknown as NodeTypes

export function buildBoardAriaLabels(t: CanvasTranslateLike): Partial<AriaLabelConfig> {
  return {
    'node.a11yDescription.default': t('nodeDescription'),
    'edge.a11yDescription.default': t('edgeDescription'),
    'controls.ariaLabel': t('controlsAria'),
    'controls.zoomIn.ariaLabel': t('zoomIn'),
    'controls.zoomOut.ariaLabel': t('zoomOut'),
    'controls.fitView.ariaLabel': t('fitView'),
  }
}

export interface WorkflowBoardProps {
  readonly t: CanvasTranslateLike
  readonly projection: BoardProjectionDto
  readonly statuses: Readonly<Record<string, NodeSessionStatusDto>>
  readonly statusError: boolean
  readonly selectedNodeId: string | null
  readonly onSelectNode: (nodeId: string) => void
  readonly onClearSelection: () => void
  readonly onCreateRoot: () => void
  readonly onVisibleNodeIdsChange: (ids: readonly string[]) => void
  readonly colorScheme?: 'light' | 'dark'
}

/**
 * Renders the read-only workflow board with filters, search/node list,
 * keyboard selection, legend and empty/error states. When the workflow has no
 * nodes it offers the initial-node entry instead of an empty React Flow.
 */
export function WorkflowBoard({
  t,
  projection,
  statuses,
  statusError,
  selectedNodeId,
  onSelectNode,
  onClearSelection,
  onCreateRoot,
  onVisibleNodeIdsChange,
  colorScheme = 'light',
}: WorkflowBoardProps): React.ReactElement {
  const [filter, setFilter] = React.useState<BoardFilter>(EMPTY_BOARD_FILTER)
  const [stageToken, setStageToken] = React.useState<string>('')
  const [phaseToken, setPhaseToken] = React.useState<string>('')
  const [query, setQuery] = React.useState<string>('')
  const [layoutEpoch, setLayoutEpoch] = React.useState<number>(0)
  const [instance, setInstance] = React.useState<ReactFlowInstance<BoardFlowNode, Edge> | null>(
    null
  )

  const stagesById = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const stage of projection.stages) map.set(stage.stageId, stage.name)
    return map
  }, [projection.stages])

  const layout = React.useMemo(
    () => computeBoardLayout(projection.nodes, projection.stages),
    [projection.nodes, projection.stages, layoutEpoch]
  )

  const filtered = React.useMemo(
    () => filterBoardGraph(projection.nodes, projection.edges, filter),
    [projection.nodes, projection.edges, filter]
  )
  const visibleIds = React.useMemo(
    () => filtered.nodes.map((node) => node.nodeId),
    [filtered.nodes]
  )
  const visibleKey = visibleIds.join(',')

  React.useEffect(() => {
    onVisibleNodeIdsChange(visibleIds)
  }, [visibleKey])

  React.useEffect(() => {
    if (selectedNodeId !== null && !visibleIds.includes(selectedNodeId)) {
      onClearSelection()
    }
  }, [selectedNodeId, visibleKey])

  const orderedNodes = React.useMemo(
    () => orderBoardNodes(filtered.nodes, layout.order),
    [filtered.nodes, layout.order]
  )
  const searchResults = React.useMemo(
    () => searchBoardNodes(orderedNodes, query),
    [orderedNodes, query]
  )

  const updateStage = (value: string): void => {
    setStageToken(value)
    setFilter((current) => ({
      stageId: value === '' ? null : value === '__none__' ? '__none__' : value,
      phase: current.phase,
    }))
  }
  const updatePhase = (value: string): void => {
    setPhaseToken(value)
    setFilter((current) => ({
      stageId: current.stageId,
      phase: value === '' ? null : (value as NodePhase),
    }))
  }
  const clearFilters = (): void => {
    setStageToken('')
    setPhaseToken('')
    setQuery('')
    setFilter(EMPTY_BOARD_FILTER)
  }

  const locate = (nodeId: string): void => {
    onSelectNode(nodeId)
    if (instance !== null) {
      try {
        instance.fitView({ nodes: [{ id: nodeId }], padding: 0.4, maxZoom: 1.2, duration: 0 })
      } catch {
        // Viewport focus is presentation only; selection still succeeded.
      }
    }
  }

  const labels = React.useMemo<BoardNodeLabels>(
    () => ({
      stageTitle: t('detailStage'),
      healthTitle: t('healthLabel'),
      stageNone: t('stageNone'),
      preferredBadge: t('preferredBadge'),
      futureDecisions: t('futureDecisions'),
      futureArtifacts: t('futureArtifacts'),
      notEnabled: t('notEnabled'),
      sessionAvailable: t('sessionAvailable'),
      sessionUnavailable: t('sessionUnavailable'),
      cardAria: (title: string) => `${t('locateNodeAria', { title })}`,
    }),
    [t]
  )

  const flowNodes = React.useMemo<BoardFlowNode[]>(
    () =>
      orderedNodes.map((node) => {
        const status = statuses[node.nodeId] ?? null
        const stageName =
          node.stageId === null ? t('stageNone') : (stagesById.get(node.stageId) ?? t('stageNone'))
        const effective = statusError ? null : status
        const nativeLabel = t(nativeStatusKey(effective?.status ?? 'unknown'))
        const data: BoardNodeData = {
          node,
          status: effective,
          statusError,
          stageName,
          labels,
          phaseLabel: t(phaseKey(node.phase)),
          healthLabel: t(healthKey(node.health)),
          nativeStatusLabel: nativeLabel,
          sessionLabel: t('sessionLabel'),
          onSelect: onSelectNode,
          onClear: onClearSelection,
        }
        const position = layout.positions[node.nodeId] ?? { x: 0, y: 0 }
        return {
          id: node.nodeId,
          type: 'dfcNode',
          position: { x: position.x, y: position.y },
          data,
          draggable: false,
          connectable: false,
          selectable: true,
          selected: node.nodeId === selectedNodeId,
          ariaLabel: t('locateNodeAria', { title: node.title }),
        }
      }),
    [
      orderedNodes,
      statuses,
      statusError,
      layout,
      labels,
      selectedNodeId,
      onSelectNode,
      onClearSelection,
      stagesById,
      t,
    ]
  )

  const flowEdges = React.useMemo<Edge[]>(
    () =>
      filtered.edges.map((edge) => {
        const label = edge.kind === 'solid' ? t('legendDispatch') : t('legendCopy')
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          type: 'default',
          selectable: false,
          focusable: false,
          label,
          ariaLabel: label,
          className: `dfc-edge dfc-edge-${edge.kind}`,
          data: { edgeKind: edge.kind },
          style: {
            strokeDasharray: edge.kind === 'dashed' ? '6 4' : undefined,
            strokeWidth: edge.kind === 'solid' ? 2 : 1.6,
          },
        }
      }),
    [filtered.edges, t]
  )

  const filtersActive = isFilterActive(filter) || query.trim().length > 0

  const toolbar = (
    <div className="dfc-board-toolbar">
      <label className="dfc-field">
        <span className="dfc-field-label">{t('stageFilter')}</span>
        <select
          className="dfc-input"
          aria-label={t('stageFilter')}
          data-testid="dfc-stage-filter"
          value={stageToken}
          onChange={(event) => updateStage(event.target.value)}
        >
          <option value="">{t('allStages')}</option>
          <option value="__none__">{t('unassignedStage')}</option>
          {projection.stages.map((stage) => (
            <option key={stage.stageId} value={stage.stageId}>
              {stage.name}
            </option>
          ))}
        </select>
      </label>
      <label className="dfc-field">
        <span className="dfc-field-label">{t('phaseFilter')}</span>
        <select
          className="dfc-input"
          aria-label={t('phaseFilter')}
          data-testid="dfc-phase-filter"
          value={phaseToken}
          onChange={(event) => updatePhase(event.target.value)}
        >
          <option value="">{t('allPhases')}</option>
          {NODE_PHASES.map((phase) => (
            <option key={phase} value={phase}>
              {t(phaseKey(phase))}
            </option>
          ))}
        </select>
      </label>
      <label className="dfc-field dfc-field-grow">
        <span className="dfc-field-label">{t('searchNodes')}</span>
        <input
          type="search"
          className="dfc-input"
          aria-label={t('searchNodes')}
          placeholder={t('searchNodesPlaceholder')}
          data-testid="dfc-node-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && searchResults[0] !== undefined) {
              event.preventDefault()
              locate(searchResults[0].nodeId)
            } else if (event.key === 'Escape') {
              onClearSelection()
            }
          }}
        />
      </label>
      {filtersActive ? (
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-clear-filters"
          onClick={clearFilters}
        >
          {t('clearFilters')}
        </button>
      ) : null}
    </div>
  )

  const legend = (
    <div
      className="dfc-board-legend"
      role="group"
      aria-label={t('boardLegend')}
      data-testid="dfc-edge-legend"
    >
      <span className="dfc-legend-title">{t('boardLegend')}</span>
      <span className="dfc-legend-item" data-edge-kind="solid">
        <svg width="44" height="4" aria-hidden="true" focusable="false">
          <line x1="0" y1="2" x2="44" y2="2" stroke="currentColor" strokeWidth="2" />
        </svg>
        {t('legendDispatch')}
      </span>
      <span className="dfc-legend-item" data-edge-kind="dashed">
        <svg width="44" height="4" aria-hidden="true" focusable="false">
          <line
            x1="0"
            y1="2"
            x2="44"
            y2="2"
            stroke="currentColor"
            strokeWidth="2"
            strokeDasharray="6 4"
          />
        </svg>
        {t('legendCopy')}
      </span>
    </div>
  )

  if (projection.nodes.length === 0) {
    return (
      <section className="dfc-card" data-testid="dfc-board-empty" aria-label={t('boardHeading')}>
        <h3 className="dfc-card-title">{t('emptyWorkflowTitle')}</h3>
        <p className="dfc-muted">{t('emptyWorkflowHint')}</p>
        <button
          type="button"
          className="dfc-button dfc-button-primary"
          data-testid="dfc-create-root"
          onClick={onCreateRoot}
        >
          {t('createInitialNode')}
        </button>
      </section>
    )
  }

  return (
    <section className="dfc-board" data-testid="dfc-board" aria-label={t('boardHeading')}>
      <div className="dfc-board-head">
        <h3 className="dfc-card-title">{t('boardHeading')}</h3>
        <div className="dfc-board-actions">
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-fit-all"
            onClick={() => {
              if (instance !== null) {
                try {
                  instance.fitView({ padding: 0.2, duration: 0 })
                } catch {
                  // Presentation only.
                }
              }
            }}
          >
            {t('fitAll')}
          </button>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-relayout"
            onClick={() => setLayoutEpoch((value) => value + 1)}
          >
            {t('relayout')}
          </button>
        </div>
      </div>
      {toolbar}
      {legend}
      <div
        className="dfc-board-nodes"
        data-testid="dfc-node-list"
        aria-label={t('nodeListHeading')}
      >
        <span className="dfc-field-label">{t('nodeListHeading')}</span>
        {searchResults.length === 0 ? (
          <span className="dfc-muted" data-testid="dfc-search-empty">
            {t('noSearchResults')}
          </span>
        ) : (
          <ul className="dfc-node-list">
            {searchResults.map((node) => (
              <li key={node.nodeId}>
                <button
                  type="button"
                  className="dfc-node-list-button"
                  data-testid={`dfc-node-list-item-${node.nodeId}`}
                  aria-label={t('locateNodeAria', { title: node.title })}
                  aria-pressed={node.nodeId === selectedNodeId}
                  onClick={() => locate(node.nodeId)}
                >
                  {node.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {filtered.empty ? (
        <div className="dfc-card dfc-board-nomatch" data-testid="dfc-board-no-match" role="status">
          <p className="dfc-muted">{t('noNodesMatch')}</p>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-no-match-clear"
            onClick={clearFilters}
          >
            {t('clearFilters')}
          </button>
        </div>
      ) : (
        <div
          className="dfc-board-flow"
          data-testid="dfc-board-flow"
          role="group"
          aria-label={t('boardAria')}
          data-dfc-color-scheme={colorScheme}
        >
          <ReactFlowProvider>
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={BOARD_NODE_TYPES}
              nodesDraggable={false}
              nodesConnectable={false}
              nodesFocusable
              edgesFocusable={false}
              edgesReconnectable={false}
              elementsSelectable
              connectOnClick={false}
              panOnDrag
              zoomOnScroll
              zoomOnPinch
              zoomOnDoubleClick={false}
              preventScrolling={false}
              fitView
              minZoom={0.2}
              maxZoom={2}
              forceColorMode={colorScheme}
              onInit={(flowInstance) =>
                setInstance(flowInstance as ReactFlowInstance<BoardFlowNode, Edge>)
              }
              onNodeClick={(_event, node) => onSelectNode(node.id)}
              onPaneClick={() => onClearSelection()}
              ariaLabelConfig={buildBoardAriaLabels(t)}
            >
              <Background />
              <Controls
                showInteractive={false}
                showZoom
                showFitView
                position="bottom-right"
                aria-label={t('controlsAria')}
              />
            </ReactFlow>
          </ReactFlowProvider>
        </div>
      )}
    </section>
  )
}
