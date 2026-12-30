import { describe, expect, it } from 'vitest';
import {
  assertDispatchSourceEligible,
  assertNodeBelongsToGroup,
  assertPreferredIsMember,
  clearPreferredNode,
  createCandidateGroup,
  isPreferredNode,
  setPreferredNode,
  type Revision,
} from '../../src/index.js';
import { deepFreeze, makeCandidateGroup, testId, unwrap } from '../helpers/fixtures.js';

describe('candidate group membership and single preferred member', () => {
  it('creates a group with unique members, no preferred node and revision zero', () => {
    const group = unwrap(
      createCandidateGroup({
        id: testId.group(1),
        workflowId: testId.workflow(1),
        parentNodeId: null,
        stageId: null,
        taskTitle: 'Options',
        memberNodeIds: [testId.node(1), testId.node(2)],
      }),
    );
    expect(group.revision).toBe(0);
    expect(group.preferredNodeId).toBeNull();
    expect(group.memberNodeIds).toEqual([testId.node(1), testId.node(2)]);
    expect(Object.isFrozen(group.memberNodeIds)).toBe(true);
    expect(assertPreferredIsMember(group).ok).toBe(true);

    const duplicate = createCandidateGroup({
      id: testId.group(2),
      workflowId: testId.workflow(1),
      parentNodeId: null,
      stageId: null,
      taskTitle: 'Duplicate',
      memberNodeIds: [testId.node(1), testId.node(1)],
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe('CANDIDATE_GROUP_INVALID');
      expect(duplicate.error.params).toEqual({ reason: 'duplicate_member' });
    }
  });

  it('rejects a preferred node that is not a current member', () => {
    const group = makeCandidateGroup({
      memberNodeIds: [testId.node(1), testId.node(2)],
    });
    const result = setPreferredNode(group, testId.node(9), 0 as Revision);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('CANDIDATE_GROUP_INVALID');
      expect(result.error.params).toEqual({ reason: 'preferred_not_member' });
    }
    expect(group.preferredNodeId).toBeNull();
    expect(group.revision).toBe(0);

    const corrupted = { ...group, preferredNodeId: testId.node(9) };
    const invariant = assertPreferredIsMember(corrupted);
    expect(invariant.ok).toBe(false);
    if (!invariant.ok) {
      expect(invariant.error.code).toBe('CANDIDATE_GROUP_INVALID');
      expect(invariant.error.params).toEqual({ reason: 'preferred_not_member' });
    }
  });

  it('validates node membership facts across group and workflow boundaries', () => {
    const group = makeCandidateGroup({ memberNodeIds: [testId.node(1)] });
    expect(
      assertNodeBelongsToGroup(group, {
        id: testId.node(1),
        workflowId: testId.workflow(1),
        candidateGroupId: testId.group(1),
      }).ok,
    ).toBe(true);
    const otherGroup = assertNodeBelongsToGroup(group, {
      id: testId.node(1),
      workflowId: testId.workflow(1),
      candidateGroupId: testId.group(2),
    });
    expect(otherGroup.ok).toBe(false);
    if (!otherGroup.ok) expect(otherGroup.error.params).toEqual({ reason: 'member_other_group' });
    const notListed = assertNodeBelongsToGroup(group, {
      id: testId.node(2),
      workflowId: testId.workflow(1),
      candidateGroupId: testId.group(1),
    });
    expect(notListed.ok).toBe(false);
    if (!notListed.ok) expect(notListed.error.params).toEqual({ reason: 'member_other_group' });
    const otherWorkflow = assertNodeBelongsToGroup(group, {
      id: testId.node(1),
      workflowId: testId.workflow(2),
      candidateGroupId: testId.group(1),
    });
    expect(otherWorkflow.ok).toBe(false);
    if (!otherWorkflow.ok) {
      expect(otherWorkflow.error.params).toEqual({ reason: 'member_cross_workflow' });
    }
  });

  it('switches and clears the preferred member with group revision CAS', () => {
    const original = deepFreeze(
      makeCandidateGroup({ memberNodeIds: [testId.node(1), testId.node(2)] }),
    );
    const switched = unwrap(setPreferredNode(original, testId.node(1), 0 as Revision));
    expect(switched.preferredNodeId).toBe(testId.node(1));
    expect(switched.revision).toBe(1);
    expect(original.preferredNodeId).toBeNull();
    expect(original.revision).toBe(0);
    expect(assertPreferredIsMember(switched).ok).toBe(true);

    const moved = unwrap(setPreferredNode(switched, testId.node(2), 1 as Revision));
    expect(moved.preferredNodeId).toBe(testId.node(2));
    expect(moved.revision).toBe(2);
    expect(isPreferredNode(moved, testId.node(2))).toBe(true);
    expect(isPreferredNode(moved, testId.node(1))).toBe(false);

    const cleared = unwrap(clearPreferredNode(moved, 2 as Revision));
    expect(cleared.preferredNodeId).toBeNull();
    expect(cleared.revision).toBe(3);

    const stale = setPreferredNode(moved, testId.node(1), 1 as Revision);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONFLICT_REVISION');
      expect(stale.error.params).toEqual({
        entity: 'candidate_group',
        expected: 1,
        actual: 2,
      });
    }
    expect(moved.preferredNodeId).toBe(testId.node(2));
  });

  it('gives one winner under the linearized CAS model when two callers share an expected revision', () => {
    const initial = deepFreeze(makeCandidateGroup({ memberNodeIds: [testId.node(1), testId.node(2)] }));
    const first = setPreferredNode(initial, testId.node(1), 0 as Revision);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // The first update bumps the revision; the second caller retried against
    // the updated stored row with the same expected revision must lose.
    // Real multi-writer conditional updates are verified by foundation-persistence.
    const stored = first.value;
    const losingRetry = setPreferredNode(stored, testId.node(2), 0 as Revision);
    expect(losingRetry.ok).toBe(false);
    if (!losingRetry.ok) {
      expect(losingRetry.error.code).toBe('CONFLICT_REVISION');
      expect(losingRetry.error.params).toEqual({
        entity: 'candidate_group',
        expected: 0,
        actual: 1,
      });
    }
    expect(stored.preferredNodeId).toBe(testId.node(1));
    expect(stored.revision).toBe(1);
  });

  it('changing the preferred flag does not affect acceptance, history or dispatch eligibility', () => {
    const group = deepFreeze(makeCandidateGroup({ memberNodeIds: [testId.node(1), testId.node(2)] }));
    const acceptedNodeA = deepFreeze({
      id: testId.node(1),
      phase: 'completed' as const,
      acceptedAt: '2026-12-28T00:00:00.000Z',
      acceptanceHistory: ['accepted-by-reviewer-a'],
    });
    const acceptedNodeB = deepFreeze({
      id: testId.node(2),
      phase: 'completed' as const,
      acceptedAt: null,
      acceptanceHistory: [],
    });
    const beforeA = structuredClone(acceptedNodeA);
    const beforeB = structuredClone(acceptedNodeB);
    const preferredB = unwrap(setPreferredNode(group, testId.node(2), 0 as Revision));
    expect(preferredB.preferredNodeId).toBe(testId.node(2));
    expect(acceptedNodeA).toEqual(beforeA);
    expect(acceptedNodeB).toEqual(beforeB);

    // Node A is no longer preferred, yet remains completed and dispatchable.
    const dispatch = assertDispatchSourceEligible({
      phase: acceptedNodeA.phase,
      health: 'ok',
      currentDecisionRevision: 1 as Revision,
      handoff: { state: 'valid', manifestValid: true, boundDecisionRevision: 1 as Revision },
      isPreferred: isPreferredNode(preferredB, acceptedNodeA.id),
    });
    expect(dispatch.ok).toBe(true);
    expect(isPreferredNode(preferredB, acceptedNodeA.id)).toBe(false);
    expect(acceptedNodeA.acceptanceHistory).toEqual(['accepted-by-reviewer-a']);
  });
});
