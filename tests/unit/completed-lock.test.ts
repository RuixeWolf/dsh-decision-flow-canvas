import { describe, expect, it } from 'vitest';
import {
  NODE_MUTATION_ACTIONS,
  NODE_READONLY_ACTIONS,
  assertNodeActionAllowed,
  assertNodeMutable,
  copyContextOf,
  isNodeLocked,
  validateNewLineage,
} from '../../src/index.js';
import { deepFreeze, groupRef, lineageNode, testId } from '../helpers/fixtures.js';

describe('completed node lock', () => {
  it('rejects every in-place business mutation with NODE_LOCKED and leaves the node unchanged', () => {
    const node = deepFreeze({ id: testId.node(1), phase: 'completed' as const });
    for (const action of NODE_MUTATION_ACTIONS) {
      const result = assertNodeActionAllowed(node, action);
      expect(result.ok, action).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('NODE_LOCKED');
        expect(result.error.params).toEqual({ nodeId: testId.node(1), action });
      }
      const mutable = assertNodeMutable(node, action);
      expect(mutable.ok).toBe(false);
    }
    expect(node).toEqual({ id: testId.node(1), phase: 'completed' });
    expect(isNodeLocked(node)).toBe(true);
  });

  it('allows view, export, dispatch, copy, preferred changes and archive on a completed node', () => {
    const node = { id: testId.node(1), phase: 'completed' as const };
    for (const action of NODE_READONLY_ACTIONS) {
      const result = assertNodeActionAllowed(node, action);
      expect(result.ok, action).toBe(true);
    }
    expect(assertNodeActionAllowed(node, 'archive').ok).toBe(true);
  });

  it('does not lock business mutations of non-completed nodes', () => {
    const phases = [
      'provisioning',
      'draft',
      'analyzing',
      'awaiting_decisions',
      'awaiting_implementation',
      'implementing',
      'awaiting_acceptance',
      'paused',
      'failed',
    ] as const;
    for (const phase of phases) {
      const node = { id: testId.node(2), phase };
      expect(isNodeLocked(node)).toBe(false);
      for (const action of NODE_MUTATION_ACTIONS) {
        expect(assertNodeActionAllowed(node, action).ok, `${phase}:${action}`).toBe(true);
      }
      for (const action of NODE_READONLY_ACTIONS) {
        expect(assertNodeActionAllowed(node, action).ok, `${phase}:${action}`).toBe(true);
      }
    }
  });

  it('copy is the route to further modification while the completed source stays unchanged', () => {
    const source = deepFreeze(
      lineageNode(1, {
        parentNodeId: testId.node(3),
        candidateGroupId: testId.group(4),
        stageId: testId.stage(5),
      }),
    );
    const context = copyContextOf(source);
    const copied = lineageNode(2, {
      ...context,
      sourceNodeId: source.id,
    });
    const existingNodes = [
      lineageNode(3, { candidateGroupId: testId.group(1) }),
      source,
    ];
    const groups = [
      groupRef(1),
      groupRef(4, { parentNodeId: testId.node(3), stageId: testId.stage(5) }),
    ];
    expect(validateNewLineage({ candidate: copied, existingNodes, candidateGroups: groups }).ok).toBe(
      true,
    );
    const draftCopy = { ...copied, phase: 'draft' as const };
    expect(
      assertNodeActionAllowed({ id: draftCopy.id, phase: draftCopy.phase }, 'revise_decision').ok,
    ).toBe(true);
    expect(assertNodeActionAllowed({ id: source.id, phase: 'completed' }, 'revise_decision').ok).toBe(
      false,
    );
  });
});
