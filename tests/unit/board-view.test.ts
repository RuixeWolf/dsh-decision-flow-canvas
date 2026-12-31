import { describe, expect, it } from 'vitest'
import {
  BOARD_COLUMN_GAP,
  BOARD_ROW_GAP,
  computeBoardLayout,
  EMPTY_BOARD_FILTER,
  filterBoardGraph,
  focusAfterDetailClose,
  isFilterActive,
  nextSelectionForKey,
  orderBoardNodes,
  searchBoardNodes,
  selectionAfterFilter,
  type LayoutNodeInput,
} from '../../src/shared/board-view.js'

const STAGES = [
  { stageId: 'stage-2', orderIndex: 1 },
  { stageId: 'stage-1', orderIndex: 0 },
]

function node(
  nodeId: string,
  overrides: Partial<LayoutNodeInput> = {}
): LayoutNodeInput & { title: string; goal: string; phase: NonNullable<LayoutNodeInput['phase']> } {
  return {
    nodeId,
    groupId: `group-${nodeId}`,
    stageId: null,
    parentNodeId: null,
    sourceNodeId: null,
    title: `Title ${nodeId}`,
    goal: `Goal ${nodeId}`,
    phase: 'draft',
    ...overrides,
  }
}

describe('deterministic horizontal board layout', () => {
  it('lays out a root-only workflow with usable spacing and no stage column requirement', () => {
    const layout = computeBoardLayout([node('root')], [])
    expect(layout.positions['root']).toEqual({ x: 0, y: 0 })
    expect(layout.columns['root']).toBe(0)
    expect(layout.depths['root']).toBe(0)
    expect(layout.order).toEqual(['root'])
  })

  it('uses stage order plus dispatch depth, and copy nodes inherit their source dispatch depth', () => {
    const nodes = [
      node('root', { stageId: 'stage-1' }),
      node('a', { parentNodeId: 'root', stageId: 'stage-1' }),
      node('b', { parentNodeId: 'root', sourceNodeId: 'a', stageId: 'stage-1' }),
      node('c', { parentNodeId: 'root', sourceNodeId: 'b', stageId: 'stage-1' }),
      node('e', { parentNodeId: 'b', stageId: 'stage-2' }),
      node('d', { parentNodeId: 'root', stageId: 'stage-1' }),
    ]
    const layout = computeBoardLayout(nodes, STAGES)
    // root depth 0 but stage index 0 -> column max(1, 0) = 1
    expect(layout.depths).toMatchObject({ root: 0, a: 1, b: 1, c: 1, e: 2, d: 1 })
    expect(layout.columns).toMatchObject({ root: 1, a: 1, b: 1, c: 1, d: 1, e: 2 })
    // Copy chain stays in the source's dispatch depth column rather than growing a new column.
    expect(layout.columns['b']).toBe(layout.columns['a'])
    expect(layout.columns['c']).toBe(layout.columns['a'])
    expect(layout.positions['e']).toEqual({ x: 2 * BOARD_COLUMN_GAP, y: 0 })
    // Same column elements are sorted by group, stage and stable id.
    const columnOne = Object.entries(layout.columns)
      .filter(([, column]) => column === 1)
      .map(([id]) => layout.positions[id])
      .filter((position): position is { x: number; y: number } => position !== undefined)
    expect(new Set(columnOne.map((position) => position.y)).size).toBe(columnOne.length)
    for (const position of columnOne) {
      expect(position.x).toBe(BOARD_COLUMN_GAP)
      expect(position.y % BOARD_ROW_GAP).toBe(0)
    }
  })

  it('falls back to dispatch depth columns when no stages exist', () => {
    const nodes = [
      node('root'),
      node('a', { parentNodeId: 'root' }),
      node('b', { parentNodeId: 'root', sourceNodeId: 'a' }),
      node('e', { parentNodeId: 'b' }),
    ]
    const layout = computeBoardLayout(nodes, [])
    expect(layout.columns).toMatchObject({ root: 0, a: 1, b: 1, e: 2 })
    expect(layout.positions['a']?.x).toBe(BOARD_COLUMN_GAP)
    expect(layout.positions['e']?.x).toBe(2 * BOARD_COLUMN_GAP)
  })

  it('is deterministic across reloads and input order, including multi-candidate groups', () => {
    const nodes = [
      node('root', { groupId: 'g-root', stageId: 'stage-1' }),
      node('cand-b', { groupId: 'g-cand', parentNodeId: 'root', stageId: 'stage-1' }),
      node('cand-a', { groupId: 'g-cand', parentNodeId: 'root', stageId: 'stage-1' }),
      node('copy', {
        groupId: 'g-cand',
        parentNodeId: 'root',
        sourceNodeId: 'cand-a',
        stageId: 'stage-1',
      }),
      node('second-stage', { groupId: 'g-second', parentNodeId: 'root', stageId: 'stage-2' }),
    ]
    const first = computeBoardLayout(nodes, STAGES)
    const shuffled = computeBoardLayout([...nodes].reverse(), [...STAGES].reverse())
    expect(shuffled).toEqual(first)
    const cands = ['cand-a', 'cand-b', 'copy']
      .map((id) => first.positions[id]?.y)
      .filter((value): value is number => value !== undefined)
    // Stable ordering by group/stage/id inside the shared column.
    expect(cands).toEqual([0, BOARD_ROW_GAP, 2 * BOARD_ROW_GAP])
    expect(first.positions['second-stage']?.x).toBe(2 * BOARD_COLUMN_GAP)
  })

  it('tolerates missing references and cycles without hanging', () => {
    const layout = computeBoardLayout(
      [
        node('orphan', { parentNodeId: 'missing-parent' }),
        node('x', { parentNodeId: 'y' }),
        node('y', { parentNodeId: 'x' }),
      ],
      []
    )
    expect(Object.keys(layout.positions).sort()).toEqual(['orphan', 'x', 'y'])
  })
})

describe('board filters, search, ordering and selection rules', () => {
  const nodes = [
    node('root', { stageId: 'stage-1', phase: 'draft' }),
    node('a', { parentNodeId: 'root', stageId: 'stage-1', phase: 'draft' }),
    node('b', {
      parentNodeId: 'root',
      sourceNodeId: 'a',
      stageId: 'stage-1',
      phase: 'implementing',
    }),
    {
      ...node('e', { parentNodeId: 'b', stageId: 'stage-2', phase: 'draft' }),
      title: 'Needle in title',
    },
  ]
  const edges = [
    { id: 'e1', from: 'root', to: 'a' },
    { id: 'e2', from: 'a', to: 'b' },
    { id: 'e3', from: 'b', to: 'e' },
  ]

  it('detects active filters', () => {
    expect(isFilterActive(EMPTY_BOARD_FILTER)).toBe(false)
    expect(isFilterActive({ stageId: 'stage-2', phase: null })).toBe(true)
    expect(isFilterActive({ stageId: null, phase: 'draft' })).toBe(true)
  })

  it('removes non-matching nodes and every edge with a hidden endpoint; clearing restores all', () => {
    const filtered = filterBoardGraph(nodes, edges, { stageId: 'stage-1', phase: null })
    expect(filtered.nodes.map((item) => item.nodeId)).toEqual(['root', 'a', 'b'])
    expect(filtered.edges.map((edge) => edge.id)).toEqual(['e1', 'e2'])
    expect(filtered.hiddenCount).toBe(1)
    expect(filtered.empty).toBe(false)
    // e3 is dropped because its endpoint 'e' is hidden: no dangling edge remains.
    for (const edge of filtered.edges) {
      expect(filtered.nodes.some((item) => item.nodeId === edge.from)).toBe(true)
      expect(filtered.nodes.some((item) => item.nodeId === edge.to)).toBe(true)
    }
    const phaseFiltered = filterBoardGraph(nodes, edges, { stageId: null, phase: 'implementing' })
    expect(phaseFiltered.nodes.map((item) => item.nodeId)).toEqual(['b'])
    expect(phaseFiltered.edges).toEqual([])
    const none = filterBoardGraph(nodes, edges, { stageId: 'stage-2', phase: 'implementing' })
    expect(none.empty).toBe(true)
    expect(none.nodes).toEqual([])
    expect(none.edges).toEqual([])
    const restored = filterBoardGraph(nodes, edges, EMPTY_BOARD_FILTER)
    expect(restored.nodes).toHaveLength(4)
    expect(restored.edges).toHaveLength(3)
    // Source data is never mutated.
    expect(nodes).toHaveLength(4)
    expect(edges).toHaveLength(3)
  })

  it('matches only stage-less nodes for the unassigned stage filter and restores them when cleared', () => {
    const mixed = [node('assigned', { stageId: 'stage-1' }), node('unassigned', { stageId: null })]
    const filtered = filterBoardGraph(mixed, [], { stageId: '__none__', phase: null })
    expect(filtered.nodes.map((item) => item.nodeId)).toEqual(['unassigned'])
    expect(filtered.hiddenCount).toBe(1)
    const restored = filterBoardGraph(mixed, [], EMPTY_BOARD_FILTER)
    expect(restored.nodes.map((item) => item.nodeId)).toEqual(['assigned', 'unassigned'])
  })

  it('searches user content case-insensitively and orders nodes deterministically', () => {
    expect(searchBoardNodes(nodes, 'NEEDLE').map((item) => item.nodeId)).toEqual(['e'])
    expect(searchBoardNodes(nodes, 'goal b').map((item) => item.nodeId)).toEqual(['b'])
    expect(searchBoardNodes(nodes, '  ')).toEqual(nodes)
    expect(searchBoardNodes(nodes, 'nothing')).toEqual([])
    const ordered = orderBoardNodes(nodes, ['b', 'root', 'e', 'a'])
    expect(ordered.map((item) => item.nodeId)).toEqual(['b', 'root', 'e', 'a'])
    expect(orderBoardNodes(nodes.slice(0, 2), ['unknown']).map((item) => item.nodeId)).toEqual([
      'a',
      'root',
    ])
  })

  it('drops hidden selections and returns focus to a visible selected node after detail close', () => {
    expect(selectionAfterFilter('a', ['root', 'a'])).toBe('a')
    expect(selectionAfterFilter('e', ['root', 'a', 'b'])).toBeNull()
    expect(selectionAfterFilter(null, ['root'])).toBeNull()
    expect(focusAfterDetailClose('b', ['root', 'a', 'b'])).toBe('b')
    expect(focusAfterDetailClose('e', ['root', 'a'])).toBeNull()
  })

  it('maps keyboard keys to selection rules: Enter/Space select, Escape clears', () => {
    expect(nextSelectionForKey('Enter', null, 'a')).toBe('a')
    expect(nextSelectionForKey(' ', 'a', 'b')).toBe('b')
    expect(nextSelectionForKey('Escape', 'a', 'a')).toBeNull()
    expect(nextSelectionForKey('ArrowDown', 'a', 'b')).toBeUndefined()
    expect(nextSelectionForKey('Enter', null, null)).toBeUndefined()
  })
})
