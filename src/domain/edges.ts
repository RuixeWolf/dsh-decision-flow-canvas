import { appError, type AppResult } from '../shared/errors/index.js';
import type { NodeId } from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import type { EdgeKind } from '../shared/vocabulary.js';
import type { NodeLineageRecord } from './lineage.js';

export interface DerivedEdge {
  readonly id: string;
  readonly from: NodeId;
  readonly to: NodeId;
  readonly kind: EdgeKind;
}

export type EdgeSourceNode = Pick<NodeLineageRecord, 'id' | 'parentNodeId' | 'sourceNodeId'>;

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Pure, read-only edge projection. Edges are never stored or accepted as
 * input: solid iff parent exists and source is null; dashed iff source
 * exists. A copy keeps its parent but only draws the dashed edge from its
 * copy source. Output is frozen and deterministically sorted.
 */
export function deriveEdges(nodes: readonly EdgeSourceNode[]): AppResult<readonly DerivedEdge[]> {
  const knownIds = new Set<NodeId>();
  for (const node of nodes) {
    if (knownIds.has(node.id)) {
      return err(appError('LINEAGE_INVALID', { reason: 'duplicate_node_id' }));
    }
    knownIds.add(node.id);
  }

  const edges: DerivedEdge[] = [];
  for (const node of nodes) {
    for (const reference of [node.parentNodeId, node.sourceNodeId]) {
      if (reference === null) continue;
      if (reference === node.id) {
        return err(appError('LINEAGE_INVALID', { reason: 'self_reference' }));
      }
      if (!knownIds.has(reference)) {
        return err(appError('LINEAGE_INVALID', { reason: 'dangling_reference' }));
      }
    }
    if (node.sourceNodeId !== null) {
      edges.push({
        id: `dashed:${node.sourceNodeId}->${node.id}`,
        from: node.sourceNodeId,
        to: node.id,
        kind: 'dashed',
      });
    } else if (node.parentNodeId !== null) {
      edges.push({
        id: `solid:${node.parentNodeId}->${node.id}`,
        from: node.parentNodeId,
        to: node.id,
        kind: 'solid',
      });
    }
  }

  edges.sort(
    (left, right) =>
      compareText(left.from, right.from) ||
      compareText(left.to, right.to) ||
      compareText(left.kind, right.kind),
  );
  return ok(Object.freeze(edges.map((edge) => Object.freeze(edge))));
}
