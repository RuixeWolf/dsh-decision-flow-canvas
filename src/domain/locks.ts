import { appError, type AppResult } from '../shared/errors/index.js';
import type { NodeId } from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import {
  NODE_MUTATION_ACTIONS,
  includesValue,
  type NodeMutationAction,
  type NodePhase,
  type NodeReadOnlyAction,
} from '../shared/vocabulary.js';

export type NodeAction = NodeMutationAction | NodeReadOnlyAction;

/**
 * Completed nodes reject in-place business mutations (decisions,
 * implementation, artifacts, handoff) while still allowing read/export,
 * dispatch, copy, preferred-flag changes and archiving.
 */
export function assertNodeActionAllowed(
  node: { readonly id: NodeId; readonly phase: NodePhase },
  action: NodeAction,
): AppResult<void> {
  if (node.phase === 'completed' && includesValue(NODE_MUTATION_ACTIONS, action)) {
    return err(appError('NODE_LOCKED', { nodeId: node.id, action }));
  }
  return ok(undefined);
}

export function assertNodeMutable(
  node: { readonly id: NodeId; readonly phase: NodePhase },
  action: NodeMutationAction,
): AppResult<void> {
  return assertNodeActionAllowed(node, action);
}

export function isNodeLocked(node: { readonly phase: NodePhase }): boolean {
  return node.phase === 'completed';
}
