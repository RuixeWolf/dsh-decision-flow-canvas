/**
 * Pure, deterministic view-model functions of the P2 workflow board.
 *
 * Nothing here mutates business data or persists positions. Layout is derived
 * only from the read-only projection (stage order + dispatch depth, where copy
 * nodes inherit their source's dispatch depth). Browser-safe: imported by the
 * Client view and by pure unit tests.
 */
import type { NodePhase } from './vocabulary.js'

export const BOARD_COLUMN_GAP = 300
export const BOARD_ROW_GAP = 150

export interface LayoutNodeInput {
  readonly nodeId: string
  readonly groupId: string
  readonly stageId: string | null
  readonly parentNodeId: string | null
  readonly sourceNodeId: string | null
  readonly phase?: NodePhase
}

export interface LayoutStageInput {
  readonly stageId: string
  readonly orderIndex: number
}

export interface BoardLayoutPosition {
  readonly x: number
  readonly y: number
}

export interface BoardLayout {
  readonly positions: Readonly<Record<string, BoardLayoutPosition>>
  readonly columns: Readonly<Record<string, number>>
  readonly depths: Readonly<Record<string, number>>
  readonly order: readonly string[]
}

function computeDepth(
  nodeId: string,
  byId: ReadonlyMap<string, LayoutNodeInput>,
  memo: Map<string, number>,
  visiting: Set<string>
): number {
  const cached = memo.get(nodeId)
  if (cached !== undefined) return cached
  if (visiting.has(nodeId)) return 0
  const node = byId.get(nodeId)
  if (node === undefined) return 0
  visiting.add(nodeId)
  let depth = 0
  if (node.sourceNodeId !== null) {
    // A copy follows its source's dispatch depth.
    depth = computeDepth(node.sourceNodeId, byId, memo, visiting)
  } else if (node.parentNodeId !== null) {
    depth = computeDepth(node.parentNodeId, byId, memo, visiting) + 1
  }
  visiting.delete(nodeId)
  memo.set(nodeId, depth)
  return depth
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Computes deterministic horizontal layered positions. `x` grows with the
 * column (stage order and dispatch depth); `y` follows a stable sort within
 * each column by candidate group, stage and stable node id.
 */
export function computeBoardLayout(
  nodes: readonly LayoutNodeInput[],
  stages: readonly LayoutStageInput[]
): BoardLayout {
  const sortedStages = [...stages].sort(
    (left, right) => left.orderIndex - right.orderIndex || compareText(left.stageId, right.stageId)
  )
  const stageColumn = new Map<string, number>()
  sortedStages.forEach((stage, index) => {
    if (!stageColumn.has(stage.stageId)) stageColumn.set(stage.stageId, index + 1)
  })
  const byId = new Map<string, LayoutNodeInput>()
  for (const node of nodes) byId.set(node.nodeId, node)
  const depths = new Map<string, number>()
  const columns = new Map<string, number>()
  for (const node of [...nodes].sort((left, right) => compareText(left.nodeId, right.nodeId))) {
    const depth = computeDepth(node.nodeId, byId, depths, new Set<string>())
    const stageIndex = node.stageId === null ? 0 : (stageColumn.get(node.stageId) ?? 0)
    columns.set(node.nodeId, Math.max(stageIndex, depth))
  }
  const byColumn = new Map<number, LayoutNodeInput[]>()
  for (const node of nodes) {
    const column = columns.get(node.nodeId) ?? 0
    const list = byColumn.get(column) ?? []
    list.push(node)
    byColumn.set(column, list)
  }
  const positions: Record<string, BoardLayoutPosition> = {}
  const order: string[] = []
  const columnKeys = [...byColumn.keys()].sort((left, right) => left - right)
  for (const column of columnKeys) {
    const members = (byColumn.get(column) ?? []).sort(
      (left, right) =>
        compareText(left.groupId, right.groupId) ||
        compareText(left.stageId ?? '', right.stageId ?? '') ||
        compareText(left.nodeId, right.nodeId)
    )
    members.forEach((node, row) => {
      positions[node.nodeId] = { x: column * BOARD_COLUMN_GAP, y: row * BOARD_ROW_GAP }
      order.push(node.nodeId)
    })
  }
  const frozenPositions: Record<string, BoardLayoutPosition> = {}
  for (const id of Object.keys(positions).sort(compareText)) {
    const position = positions[id]
    if (position !== undefined) frozenPositions[id] = Object.freeze({ ...position })
  }
  const frozenColumns: Record<string, number> = {}
  for (const id of Object.keys(positions).sort(compareText)) {
    frozenColumns[id] = columns.get(id) ?? 0
  }
  const frozenDepths: Record<string, number> = {}
  for (const id of Object.keys(positions).sort(compareText)) {
    frozenDepths[id] = depths.get(id) ?? 0
  }
  return Object.freeze({
    positions: Object.freeze(frozenPositions),
    columns: Object.freeze(frozenColumns),
    depths: Object.freeze(frozenDepths),
    order: Object.freeze(order),
  })
}

export interface BoardFilter {
  readonly stageId: string | null
  readonly phase: NodePhase | null
}

export const EMPTY_BOARD_FILTER: BoardFilter = Object.freeze({ stageId: null, phase: null })

export function isFilterActive(filter: BoardFilter): boolean {
  return filter.stageId !== null || filter.phase !== null
}

export interface FilterViewNode {
  readonly nodeId: string
  readonly stageId: string | null
  readonly phase: NodePhase
}

export interface FilterViewEdge {
  readonly id: string
  readonly from: string
  readonly to: string
}

export interface FilteredGraph<TNode extends FilterViewNode, TEdge extends FilterViewEdge> {
  readonly nodes: readonly TNode[]
  readonly edges: readonly TEdge[]
  readonly hiddenCount: number
  readonly empty: boolean
}

/**
 * Applies stage/phase filters without touching source data and removes every
 * edge with a hidden endpoint (no dangling edges).
 */
export function filterBoardGraph<TNode extends FilterViewNode, TEdge extends FilterViewEdge>(
  nodes: readonly TNode[],
  edges: readonly TEdge[],
  filter: BoardFilter
): FilteredGraph<TNode, TEdge> {
  const visible = nodes.filter(
    (node) =>
      (filter.stageId === null ||
        (filter.stageId === '__none__'
          ? node.stageId === null
          : node.stageId === filter.stageId)) &&
      (filter.phase === null || node.phase === filter.phase)
  )
  const visibleIds = new Set(visible.map((node) => node.nodeId))
  const visibleEdges = edges.filter((edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to))
  return Object.freeze({
    nodes: Object.freeze(visible),
    edges: Object.freeze(visibleEdges),
    hiddenCount: nodes.length - visible.length,
    empty: visible.length === 0,
  })
}

/** Case-insensitive search over user titles/goals; never translates content. */
export function searchBoardNodes<
  TNode extends { readonly nodeId: string; readonly title: string; readonly goal: string },
>(nodes: readonly TNode[], query: string): readonly TNode[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return nodes
  return nodes.filter(
    (node) =>
      node.title.toLowerCase().includes(needle) ||
      node.goal.toLowerCase().includes(needle) ||
      node.nodeId.toLowerCase().includes(needle)
  )
}

/** Deterministic node-list order used by search results and the node list. */
export function orderBoardNodes<TNode extends { readonly nodeId: string; readonly title: string }>(
  nodes: readonly TNode[],
  order: readonly string[]
): readonly TNode[] {
  const rank = new Map<string, number>()
  order.forEach((id, index) => rank.set(id, index))
  return [...nodes].sort((left, right) => {
    const leftRank = rank.get(left.nodeId) ?? Number.MAX_SAFE_INTEGER
    const rightRank = rank.get(right.nodeId) ?? Number.MAX_SAFE_INTEGER
    return leftRank - rightRank || compareText(left.nodeId, right.nodeId)
  })
}

/** Selection is dropped when its node is hidden by an active filter. */
export function selectionAfterFilter(
  selectedNodeId: string | null,
  visibleNodeIds: readonly string[]
): string | null {
  if (selectedNodeId === null) return null
  return visibleNodeIds.includes(selectedNodeId) ? selectedNodeId : null
}

/**
 * Focus target after closing the node detail: the selected node when it is
 * visible in the current view, otherwise null (the caller focuses a sensible
 * trigger such as the search box or node list).
 */
export function focusAfterDetailClose(
  selectedNodeId: string | null,
  visibleNodeIds: readonly string[]
): string | null {
  return selectionAfterFilter(selectedNodeId, visibleNodeIds)
}

/** Keyboard Enter/Space selects, Escape clears the selection. */
export function nextSelectionForKey(
  key: string,
  _current: string | null,
  candidate: string | null
): string | null | undefined {
  if (key === 'Enter' || key === ' ') {
    if (candidate === null) return undefined
    return candidate
  }
  if (key === 'Escape') return null
  return undefined
}
