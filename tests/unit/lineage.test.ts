import { describe, expect, it } from 'vitest';
import {
  assertLineageImmutable,
  bindNativeSession,
  copyContextOf,
  isCopyNode,
  isDirectDispatchNode,
  isRootNode,
  markNativeSessionMissing,
  validateNewLineage,
  type NodeLineageRecord,
  type NativeSessionId,
} from '../../src/index.js';
import { deepFreeze, groupRef, lineageNode, testId } from '../helpers/fixtures.js';

const ROOT_GROUP = groupRef(1);
const A_GROUP = groupRef(2, { parentNodeId: testId.node(1), stageId: testId.stage(9) });

describe('validateNewLineage', () => {
  it('accepts the initial root, direct dispatch, copies and root copies', () => {
    const root = lineageNode(1);
    expect(
      validateNewLineage({
        candidate: root,
        existingNodes: [],
        candidateGroups: [ROOT_GROUP],
      }).ok,
    ).toBe(true);

    const dispatched = lineageNode(2, {
      parentNodeId: root.id,
      candidateGroupId: A_GROUP.id,
      stageId: testId.stage(9),
    });
    expect(
      validateNewLineage({
        candidate: dispatched,
        existingNodes: [root],
        candidateGroups: [ROOT_GROUP, A_GROUP],
      }).ok,
    ).toBe(true);

    const copied = lineageNode(3, {
      parentNodeId: root.id,
      sourceNodeId: dispatched.id,
      candidateGroupId: A_GROUP.id,
      stageId: testId.stage(9),
    });
    expect(
      validateNewLineage({
        candidate: copied,
        existingNodes: [root, dispatched],
        candidateGroups: [ROOT_GROUP, A_GROUP],
      }).ok,
    ).toBe(true);

    const rootCopy = lineageNode(4, {
      parentNodeId: null,
      sourceNodeId: root.id,
      candidateGroupId: ROOT_GROUP.id,
      stageId: null,
    });
    expect(
      validateNewLineage({
        candidate: rootCopy,
        existingNodes: [root],
        candidateGroups: [ROOT_GROUP],
      }).ok,
    ).toBe(true);
  });

  it('rejects cross-workflow parent and source references', () => {
    const foreign = lineageNode(1, { workflowId: testId.workflow(2), candidateGroupId: testId.group(8) });
    const crossParent = lineageNode(2, { parentNodeId: foreign.id });
    const parentResult = validateNewLineage({
      candidate: crossParent,
      existingNodes: [foreign],
      candidateGroups: [groupRef(1, { parentNodeId: foreign.id })],
    });
    expect(parentResult.ok).toBe(false);
    if (!parentResult.ok) {
      expect(parentResult.error.code).toBe('LINEAGE_INVALID');
      expect(parentResult.error.params).toEqual({ reason: 'parent_cross_workflow' });
    }

    const crossSource = lineageNode(3, { sourceNodeId: foreign.id });
    const sourceResult = validateNewLineage({
      candidate: crossSource,
      existingNodes: [foreign],
      candidateGroups: [ROOT_GROUP],
    });
    expect(sourceResult.ok).toBe(false);
    if (!sourceResult.ok) {
      expect(sourceResult.error.code).toBe('LINEAGE_INVALID');
      expect(sourceResult.error.params).toEqual({ reason: 'source_cross_workflow' });
    }
  });

  it('rejects self references, missing references and duplicate node IDs', () => {
    const self = lineageNode(1, { parentNodeId: testId.node(1) });
    const selfResult = validateNewLineage({
      candidate: self,
      existingNodes: [],
      candidateGroups: [ROOT_GROUP],
    });
    expect(selfResult.ok).toBe(false);
    if (!selfResult.ok) expect(selfResult.error.params).toEqual({ reason: 'self_reference' });

    const selfSource = lineageNode(2, { sourceNodeId: testId.node(2) });
    const selfSourceResult = validateNewLineage({
      candidate: selfSource,
      existingNodes: [],
      candidateGroups: [ROOT_GROUP],
    });
    expect(selfSourceResult.ok).toBe(false);
    if (!selfSourceResult.ok) expect(selfSourceResult.error.params).toEqual({ reason: 'self_reference' });

    const missingParent = lineageNode(3, { parentNodeId: testId.node(99) });
    const parentMissing = validateNewLineage({
      candidate: missingParent,
      existingNodes: [],
      candidateGroups: [groupRef(1, { parentNodeId: testId.node(99) })],
    });
    expect(parentMissing.ok).toBe(false);
    if (!parentMissing.ok) expect(parentMissing.error.params).toEqual({ reason: 'parent_not_found' });

    const missingSource = lineageNode(4, { sourceNodeId: testId.node(99) });
    const sourceMissing = validateNewLineage({
      candidate: missingSource,
      existingNodes: [],
      candidateGroups: [ROOT_GROUP],
    });
    expect(sourceMissing.ok).toBe(false);
    if (!sourceMissing.ok) expect(sourceMissing.error.params).toEqual({ reason: 'source_not_found' });

    const existing = lineageNode(5);
    const duplicateCandidate = lineageNode(5);
    const duplicateResult = validateNewLineage({
      candidate: duplicateCandidate,
      existingNodes: [existing],
      candidateGroups: [ROOT_GROUP],
    });
    expect(duplicateResult.ok).toBe(false);
    if (!duplicateResult.ok) expect(duplicateResult.error.params).toEqual({ reason: 'duplicate_node_id' });

    const duplicateExisting = validateNewLineage({
      candidate: lineageNode(6),
      existingNodes: [lineageNode(7), lineageNode(7)],
      candidateGroups: [ROOT_GROUP],
    });
    expect(duplicateExisting.ok).toBe(false);
    if (!duplicateExisting.ok) expect(duplicateExisting.error.params).toEqual({ reason: 'duplicate_node_id' });
  });

  it('detects cycles in the combined parent/source lineage graph', () => {
    const first = lineageNode(1, { parentNodeId: testId.node(2), candidateGroupId: testId.group(1) });
    const second = lineageNode(2, { parentNodeId: testId.node(1), candidateGroupId: testId.group(1) });
    const candidate = lineageNode(3, { parentNodeId: first.id, candidateGroupId: testId.group(1) });
    const result = validateNewLineage({
      candidate,
      existingNodes: [first, second],
      candidateGroups: [groupRef(1, { parentNodeId: first.id })],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('LINEAGE_INVALID');
      expect(result.error.params).toEqual({ reason: 'cycle' });
    }
  });

  it('rejects a copy whose parent, group or stage differs from its source', () => {
    const root = lineageNode(1);
    const source = lineageNode(2, {
      parentNodeId: root.id,
      candidateGroupId: A_GROUP.id,
      stageId: testId.stage(9),
    });
    const wrongParent = lineageNode(3, {
      parentNodeId: null,
      sourceNodeId: source.id,
      candidateGroupId: A_GROUP.id,
      stageId: testId.stage(9),
    });
    const wrongGroup = lineageNode(4, {
      parentNodeId: root.id,
      sourceNodeId: source.id,
      candidateGroupId: testId.group(3),
      stageId: testId.stage(9),
    });
    const wrongStage = lineageNode(5, {
      parentNodeId: root.id,
      sourceNodeId: source.id,
      candidateGroupId: A_GROUP.id,
      stageId: testId.stage(10),
    });
    const groups = [
      ROOT_GROUP,
      A_GROUP,
      groupRef(3, { parentNodeId: root.id, stageId: testId.stage(9) }),
    ];
    for (const candidate of [wrongParent, wrongGroup, wrongStage]) {
      const result = validateNewLineage({
        candidate,
        existingNodes: [root, source],
        candidateGroups: groups,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('LINEAGE_INVALID');
        expect(result.error.params).toEqual({ reason: 'copy_context_mismatch' });
      }
    }
  });

  it('allows only one initial root task per workflow', () => {
    const root = lineageNode(1);
    const secondRoot = lineageNode(2, { candidateGroupId: testId.group(2) });
    const result = validateNewLineage({
      candidate: secondRoot,
      existingNodes: [root],
      candidateGroups: [ROOT_GROUP, groupRef(2)],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('LINEAGE_INVALID');
      expect(result.error.params).toEqual({ reason: 'additional_root_not_allowed' });
    }
  });

  it('requires the candidate group to exist, share the workflow and match parent/stage', () => {
    const root = lineageNode(1);
    const missingGroup = validateNewLineage({
      candidate: root,
      existingNodes: [],
      candidateGroups: [],
    });
    expect(missingGroup.ok).toBe(false);
    if (!missingGroup.ok) expect(missingGroup.error.params).toEqual({ reason: 'group_not_found' });

    const foreignGroup = validateNewLineage({
      candidate: root,
      existingNodes: [],
      candidateGroups: [groupRef(1, { workflowId: testId.workflow(2) })],
    });
    expect(foreignGroup.ok).toBe(false);
    if (!foreignGroup.ok) expect(foreignGroup.error.params).toEqual({ reason: 'group_cross_workflow' });

    const dispatched = lineageNode(2, {
      parentNodeId: root.id,
      candidateGroupId: groupRef(2).id,
      stageId: null,
    });
    const parentMismatch = validateNewLineage({
      candidate: dispatched,
      existingNodes: [root],
      candidateGroups: [groupRef(2, { parentNodeId: null })],
    });
    expect(parentMismatch.ok).toBe(false);
    if (!parentMismatch.ok) expect(parentMismatch.error.params).toEqual({ reason: 'group_parent_mismatch' });

    const staged = lineageNode(3, {
      parentNodeId: root.id,
      candidateGroupId: groupRef(3).id,
      stageId: testId.stage(9),
    });
    const stageMismatch = validateNewLineage({
      candidate: staged,
      existingNodes: [root],
      candidateGroups: [groupRef(3, { parentNodeId: root.id, stageId: null })],
    });
    expect(stageMismatch.ok).toBe(false);
    if (!stageMismatch.ok) expect(stageMismatch.error.params).toEqual({ reason: 'group_stage_mismatch' });
  });
});

describe('immutable lineage and native Session references', () => {
  const before = deepFreeze(
    lineageNode(1, {
      parentNodeId: testId.node(2),
      sourceNodeId: testId.node(3),
    }),
  );

  it('rejects any change to workflow, parent, source, group or stage', () => {
    const changes: readonly [keyof NodeLineageRecord, unknown][] = [
      ['workflowId', testId.workflow(2)],
      ['parentNodeId', null],
      ['sourceNodeId', testId.node(4)],
      ['candidateGroupId', testId.group(8)],
      ['stageId', testId.stage(9)],
    ];
    for (const [field, value] of changes) {
      const after = { ...before, [field]: value } as NodeLineageRecord;
      const result = assertLineageImmutable(before, after);
      expect(result.ok, field).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('RELATION_IMMUTABLE');
        expect(result.error.params).toEqual({ field });
      }
    }
    expect(assertLineageImmutable(before, { ...before }).ok).toBe(true);
  });

  it('never replaces or clears an existing native Session reference', () => {
    for (const value of [testId.node(9) as unknown as NodeLineageRecord['nativeSessionId'], null]) {
      const after = { ...before, nativeSessionId: value };
      const result = assertLineageImmutable(before, after);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('RELATION_IMMUTABLE');
        expect(result.error.params).toEqual({ field: 'nativeSessionId' });
      }
    }
    const beforeWithPhase = { ...before, phase: 'implementing' as const };
    const bound = bindNativeSession(beforeWithPhase, 'session-other' as NativeSessionId);
    expect(bound.ok).toBe(false);
    if (!bound.ok) expect(bound.error.code).toBe('RELATION_IMMUTABLE');

    const same = bindNativeSession(beforeWithPhase, before.nativeSessionId as NativeSessionId);
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.value).toBe(beforeWithPhase);
  });

  it('allows a single initial binding only during provisioning and preserves the reference when the Session is missing', () => {
    const unbound = deepFreeze({
      ...lineageNode(2, { nativeSessionId: null }),
      phase: 'provisioning' as const,
    });
    const initial = bindNativeSession(unbound, 'session-first' as NativeSessionId);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.value.nativeSessionId).toBe('session-first');
    const rebound = bindNativeSession(initial.value, 'session-second' as NativeSessionId);
    expect(rebound.ok).toBe(false);
    if (!rebound.ok) expect(rebound.error.params).toEqual({ field: 'nativeSessionId' });

    const withHealth = deepFreeze({
      ...initial.value,
      phase: 'provisioning' as const,
      health: 'ok' as const,
    });
    const missing = markNativeSessionMissing(withHealth);
    expect(missing.health).toBe('native_missing');
    expect(missing.nativeSessionId).toBe('session-first');
    expect(withHealth.health).toBe('ok');
    const noRebind = bindNativeSession(missing, 'session-replacement' as NativeSessionId);
    expect(noRebind.ok).toBe(false);
    if (!noRebind.ok) expect(noRebind.error.params).toEqual({ field: 'nativeSessionId' });
    expect(markNativeSessionMissing(missing).nativeSessionId).toBe('session-first');

    for (const phase of ['draft', 'implementing', 'completed'] as const) {
      const late = deepFreeze({ ...lineageNode(3, { nativeSessionId: null }), phase });
      const result = bindNativeSession(late, 'session-too-late' as NativeSessionId);
      expect(result.ok, phase).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('RELATION_IMMUTABLE');
        expect(result.error.params).toEqual({ field: 'nativeSessionId' });
      }
      expect(late.nativeSessionId).toBeNull();
    }

    const unboundNode = lineageNode(8, { nativeSessionId: null });
    const boundNode = { ...unboundNode, nativeSessionId: 'session-bound' as NativeSessionId };
    expect(assertLineageImmutable(unboundNode, boundNode, { phase: 'provisioning' }).ok).toBe(true);
    const draftImmutable = assertLineageImmutable(unboundNode, boundNode, { phase: 'draft' });
    expect(draftImmutable.ok).toBe(false);
    if (!draftImmutable.ok) {
      expect(draftImmutable.error.code).toBe('RELATION_IMMUTABLE');
      expect(draftImmutable.error.params).toEqual({ field: 'nativeSessionId' });
    }
    expect(assertLineageImmutable(unboundNode, boundNode).ok).toBe(false);
  });

  it('describes root, direct dispatch and copy lineage helpers', () => {
    const root = lineageNode(1);
    const dispatched = lineageNode(2, { parentNodeId: root.id });
    const copied = lineageNode(3, { parentNodeId: root.id, sourceNodeId: dispatched.id });
    expect(isRootNode(root)).toBe(true);
    expect(isDirectDispatchNode(root)).toBe(false);
    expect(isRootNode(dispatched)).toBe(false);
    expect(isDirectDispatchNode(dispatched)).toBe(true);
    expect(isCopyNode(dispatched)).toBe(false);
    expect(isCopyNode(copied)).toBe(true);
    expect(isDirectDispatchNode(copied)).toBe(false);
    expect(copyContextOf(copied)).toEqual({
      parentNodeId: root.id,
      candidateGroupId: copied.candidateGroupId,
      stageId: null,
    });
  });
});
