import { appError, type AppResult } from '../shared/errors/index.js';
import type {
  CandidateGroupId,
  NodeId,
  Revision,
  StageId,
  WorkflowId,
} from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import { INITIAL_REVISION, casMutate } from './revision.js';

export interface CandidateGroup {
  readonly id: CandidateGroupId;
  readonly workflowId: WorkflowId;
  readonly parentNodeId: NodeId | null;
  readonly stageId: StageId | null;
  readonly taskTitle: string;
  readonly memberNodeIds: readonly NodeId[];
  readonly preferredNodeId: NodeId | null;
  readonly revision: Revision;
}

export interface CreateCandidateGroupInput {
  readonly id: CandidateGroupId;
  readonly workflowId: WorkflowId;
  readonly parentNodeId: NodeId | null;
  readonly stageId: StageId | null;
  readonly taskTitle: string;
  readonly memberNodeIds?: readonly NodeId[];
}

export function createCandidateGroup(input: CreateCandidateGroupInput): AppResult<CandidateGroup> {
  const members = [...(input.memberNodeIds ?? [])];
  if (new Set(members).size !== members.length) {
    return err(appError('CANDIDATE_GROUP_INVALID', { reason: 'duplicate_member' }));
  }
  return ok({
    id: input.id,
    workflowId: input.workflowId,
    parentNodeId: input.parentNodeId,
    stageId: input.stageId,
    taskTitle: input.taskTitle,
    memberNodeIds: Object.freeze(members) as readonly NodeId[],
    preferredNodeId: null,
    revision: INITIAL_REVISION,
  });
}

/** At most one preferred member, and it must be a current member. */
export function assertPreferredIsMember(group: CandidateGroup): AppResult<void> {
  if (group.preferredNodeId === null) return ok(undefined);
  if (!group.memberNodeIds.includes(group.preferredNodeId)) {
    return err(appError('CANDIDATE_GROUP_INVALID', { reason: 'preferred_not_member' }));
  }
  return ok(undefined);
}

export interface NodeGroupMembershipFact {
  readonly id: NodeId;
  readonly workflowId: WorkflowId;
  readonly candidateGroupId: CandidateGroupId;
}

export function assertNodeBelongsToGroup(
  group: Pick<CandidateGroup, 'id' | 'workflowId' | 'memberNodeIds'>,
  node: NodeGroupMembershipFact,
): AppResult<void> {
  if (node.workflowId !== group.workflowId) {
    return err(appError('CANDIDATE_GROUP_INVALID', { reason: 'member_cross_workflow' }));
  }
  if (node.candidateGroupId !== group.id || !group.memberNodeIds.includes(node.id)) {
    return err(appError('CANDIDATE_GROUP_INVALID', { reason: 'member_other_group' }));
  }
  return ok(undefined);
}

/**
 * Switches the group's preferred member with revision CAS. Only membership
 * is checked; acceptance, history and dispatch eligibility live on nodes and
 * are never modified here. Setting the flag to null clears it.
 */
export function setPreferredNode(
  group: CandidateGroup,
  preferredNodeId: NodeId | null,
  expectedRevision: Revision,
): AppResult<CandidateGroup> {
  return casMutate(group, expectedRevision, 'candidate_group', (current) => {
    if (preferredNodeId !== null && !current.memberNodeIds.includes(preferredNodeId)) {
      return err(appError('CANDIDATE_GROUP_INVALID', { reason: 'preferred_not_member' }));
    }
    return ok({ ...current, preferredNodeId });
  });
}

export function clearPreferredNode(
  group: CandidateGroup,
  expectedRevision: Revision,
): AppResult<CandidateGroup> {
  return setPreferredNode(group, null, expectedRevision);
}

export function isPreferredNode(
  group: Pick<CandidateGroup, 'preferredNodeId'>,
  nodeId: NodeId,
): boolean {
  return group.preferredNodeId === nodeId;
}
