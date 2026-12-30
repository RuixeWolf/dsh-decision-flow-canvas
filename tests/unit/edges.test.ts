import { describe, expect, it } from 'vitest';
import { deriveEdges, type EdgeSourceNode } from '../../src/index.js';
import { deepFreeze, lineageNode, testId } from '../helpers/fixtures.js';

describe('deriveEdges', () => {
  it('projects the AT-02 example: solid dispatch edges, dashed copy edges, no sibling or parent-copy edges', () => {
    const R = lineageNode(1);
    const A = lineageNode(2, { parentNodeId: R.id });
    const B = lineageNode(3, { parentNodeId: R.id, sourceNodeId: A.id });
    const C = lineageNode(4, { parentNodeId: R.id, sourceNodeId: B.id });
    const D = lineageNode(5, { parentNodeId: R.id });
    const E = lineageNode(6, { parentNodeId: B.id });
    const result = deriveEdges([R, A, B, C, D, E]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const edges = result.value;
    const summary = edges.map((edge) => `${edge.kind}:${edge.from}->${edge.to}`);
    expect(summary).toEqual([
      'solid:' + testId.node(1) + '->' + testId.node(2),
      'solid:' + testId.node(1) + '->' + testId.node(5),
      'dashed:' + testId.node(2) + '->' + testId.node(3),
      'dashed:' + testId.node(3) + '->' + testId.node(4),
      'solid:' + testId.node(3) + '->' + testId.node(6),
    ]);
    const ids = edges.map((edge) => edge.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(edges.some((edge) => edge.from === R.id && (edge.to === B.id || edge.to === C.id))).toBe(
      false,
    );
    expect(edges.some((edge) => edge.from === A.id && edge.to === D.id)).toBe(false);
    expect(edges.some((edge) => edge.from === B.id && edge.to === D.id)).toBe(false);
    expect(edges.some((edge) => edge.from === C.id)).toBe(false);
    expect(edges.filter((edge) => edge.kind === 'solid')).toHaveLength(3);
    expect(edges.filter((edge) => edge.kind === 'dashed')).toHaveLength(2);
    expect(Object.isFrozen(result.value)).toBe(true);
    for (const edge of edges) expect(Object.isFrozen(edge)).toBe(true);
  });

  it('copy root keeps parent null and draws only the dashed copy edge', () => {
    const R = lineageNode(1);
    const rootCopy = lineageNode(2, { parentNodeId: null, sourceNodeId: R.id });
    const result = deriveEdges([rootCopy, R]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]).toMatchObject({
      from: R.id,
      to: rootCopy.id,
      kind: 'dashed',
      id: `dashed:${R.id}->${rootCopy.id}`,
    });
  });

  it('sorts deterministically regardless of input order and never mutates frozen inputs', () => {
    const nodes = deepFreeze([
      lineageNode(5, { parentNodeId: testId.node(1), sourceNodeId: testId.node(2) }),
      lineageNode(1),
      lineageNode(3, { parentNodeId: testId.node(1) }),
      lineageNode(2, { parentNodeId: testId.node(1) }),
      lineageNode(4, { parentNodeId: testId.node(3) }),
    ]);
    const forward = deriveEdges(nodes);
    const reversed = deriveEdges([...nodes].reverse());
    expect(forward.ok && reversed.ok).toBe(true);
    if (!forward.ok || !reversed.ok) return;
    expect(forward.value).toEqual(reversed.value);
    const keys = forward.value.map((edge) => `${edge.from}|${edge.to}|${edge.kind}`);
    expect(keys).toEqual([...keys].sort());
    expect(nodes.map((node) => node.id)).toEqual([
      testId.node(5),
      testId.node(1),
      testId.node(3),
      testId.node(2),
      testId.node(4),
    ]);
  });

  it('rejects duplicate input IDs, dangling references and self references with LINEAGE_INVALID', () => {
    const duplicate = deriveEdges([lineageNode(1), lineageNode(1)]);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe('LINEAGE_INVALID');
      expect(duplicate.error.params).toEqual({ reason: 'duplicate_node_id' });
    }
    const dangling = deriveEdges([lineageNode(2, { parentNodeId: testId.node(99) })]);
    expect(dangling.ok).toBe(false);
    if (!dangling.ok) expect(dangling.error.params).toEqual({ reason: 'dangling_reference' });
    const danglingSource = deriveEdges([
      lineageNode(1),
      lineageNode(2, { parentNodeId: testId.node(1), sourceNodeId: testId.node(98) }),
    ]);
    expect(danglingSource.ok).toBe(false);
    if (!danglingSource.ok) expect(danglingSource.error.params).toEqual({ reason: 'dangling_reference' });
    const danglingParentOfCopy = deriveEdges([
      lineageNode(1),
      lineageNode(2, { parentNodeId: testId.node(97), sourceNodeId: testId.node(1) }),
    ]);
    expect(danglingParentOfCopy.ok).toBe(false);
    if (!danglingParentOfCopy.ok) {
      expect(danglingParentOfCopy.error.params).toEqual({ reason: 'dangling_reference' });
    }
    const self = deriveEdges([lineageNode(3, { parentNodeId: testId.node(3) })]);
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.error.params).toEqual({ reason: 'self_reference' });
    const selfSource = deriveEdges([lineageNode(4, { sourceNodeId: testId.node(4) })]);
    expect(selfSource.ok).toBe(false);
    if (!selfSource.ok) expect(selfSource.error.params).toEqual({ reason: 'self_reference' });
  });

  it('accepts nodes only and ignores any extra edge-like properties at runtime', () => {
    const nodeWithInjectedEdge = {
      ...lineageNode(2, { parentNodeId: testId.node(1) }),
      edges: [{ from: testId.node(2), to: testId.node(1), kind: 'solid' }],
    } as EdgeSourceNode;
    const result = deriveEdges([lineageNode(1), nodeWithInjectedEdge]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]).toMatchObject({
      from: testId.node(1),
      to: testId.node(2),
      kind: 'solid',
    });
    expect(deriveEdges.length).toBe(1);
    // @ts-expect-error Edges cannot be supplied as input; they are always derived.
    const typeRejectsEdgeInput = (): unknown => deriveEdges([], []);
    expect(typeof typeRejectsEdgeInput).toBe('function');
    expect(deriveEdges([])).toEqual({ ok: true, value: expect.any(Array) });
  });
});
