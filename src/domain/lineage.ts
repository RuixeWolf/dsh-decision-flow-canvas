import { appError, type AppError, type AppResult } from '../shared/errors/index.js';
import type {
  CandidateGroupId,
  NativeSessionId,
  NodeId,
  StageId,
  WorkflowId,
} from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import type { LineageInvalidReason, NodeHealth, NodePhase } from '../shared/vocabulary.js';

/**
 * Immutable lineage fields of one node. parentNodeId means "dispatched from"
 * and sourceNodeId means "copied from"; they are independent relations.
 */
export interface NodeLineageRecord {
  readonly id: NodeId;
  readonly workflowId: WorkflowId;
  readonly parentNodeId: NodeId | null;
  readonly sourceNodeId: NodeId | null;
  readonly candidateGroupId: CandidateGroupId;
  readonly stageId: StageId | null;
  readonly nativeSessionId: NativeSessionId | null;
}

export interface CandidateGroupRef {
  readonly id: CandidateGroupId;
  readonly workflowId: WorkflowId;
  readonly parentNodeId: NodeId | null;
  readonly stageId: StageId | null;
}

export interface LineageValidationInput {
  readonly candidate: NodeLineageRecord;
  readonly existingNodes: readonly NodeLineageRecord[];
  readonly candidateGroups: readonly CandidateGroupRef[];
}

function lineageInvalid(reason: LineageInvalidReason): AppError {
  return appError('LINEAGE_INVALID', { reason });
}

function hasCycle(nodes: readonly NodeLineageRecord[]): boolean {
  const refs = new Map<NodeId, readonly NodeId[]>();
  for (const node of nodes) {
    const dependencies: NodeId[] = [];
    if (node.parentNodeId !== null) dependencies.push(node.parentNodeId);
    if (node.sourceNodeId !== null) dependencies.push(node.sourceNodeId);
    refs.set(node.id, dependencies);
  }
  const visiting = new Set<NodeId>();
  const visited = new Set<NodeId>();
  const visit = (id: NodeId): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of refs.get(id) ?? []) {
      if (refs.has(next) && visit(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const node of nodes) {
    if (visit(node.id)) return true;
  }
  return false;
}

/**
 * Validates a new node's lineage before it is created:
 * same-workflow existing references, no self reference, no cycle, root rules,
 * group/stage/parent consistency and the copy context preservation rule.
 */
export function validateNewLineage(input: LineageValidationInput): AppResult<void> {
  const { candidate, existingNodes, candidateGroups } = input;
  const byId = new Map<NodeId, NodeLineageRecord>();
  for (const node of existingNodes) {
    if (byId.has(node.id)) return err(lineageInvalid('duplicate_node_id'));
    byId.set(node.id, node);
  }
  if (byId.has(candidate.id)) return err(lineageInvalid('duplicate_node_id'));

  if (candidate.parentNodeId === candidate.id || candidate.sourceNodeId === candidate.id) {
    return err(lineageInvalid('self_reference'));
  }

  if (candidate.parentNodeId !== null) {
    const parent = byId.get(candidate.parentNodeId) ?? null;
    if (parent === null) return err(lineageInvalid('parent_not_found'));
    if (parent.workflowId !== candidate.workflowId) {
      return err(lineageInvalid('parent_cross_workflow'));
    }
  }

  if (candidate.sourceNodeId !== null) {
    const source = byId.get(candidate.sourceNodeId) ?? null;
    if (source === null) return err(lineageInvalid('source_not_found'));
    if (source.workflowId !== candidate.workflowId) {
      return err(lineageInvalid('source_cross_workflow'));
    }
    // Copy preserves the source's parent, candidate group and stage.
    if (
      candidate.parentNodeId !== source.parentNodeId ||
      candidate.candidateGroupId !== source.candidateGroupId ||
      candidate.stageId !== source.stageId
    ) {
      return err(lineageInvalid('copy_context_mismatch'));
    }
  }

  // P1 has exactly one initial root task per workflow; alternatives are copies.
  if (candidate.parentNodeId === null && candidate.sourceNodeId === null) {
    const existingRoot = existingNodes.find(
      (node) =>
        node.workflowId === candidate.workflowId &&
        node.parentNodeId === null &&
        node.sourceNodeId === null,
    );
    if (existingRoot !== undefined) return err(lineageInvalid('additional_root_not_allowed'));
  }

  const group = candidateGroups.find((candidateGroup) => candidateGroup.id === candidate.candidateGroupId);
  if (group === undefined) return err(lineageInvalid('group_not_found'));
  if (group.workflowId !== candidate.workflowId) return err(lineageInvalid('group_cross_workflow'));
  if (group.parentNodeId !== candidate.parentNodeId) {
    return err(lineageInvalid('group_parent_mismatch'));
  }
  if (group.stageId !== candidate.stageId) return err(lineageInvalid('group_stage_mismatch'));

  if (hasCycle([...existingNodes, candidate])) return err(lineageInvalid('cycle'));
  return ok(undefined);
}

export interface CopyContext {
  readonly parentNodeId: NodeId | null;
  readonly candidateGroupId: CandidateGroupId;
  readonly stageId: StageId | null;
}

export function copyContextOf(source: NodeLineageRecord): CopyContext {
  return {
    parentNodeId: source.parentNodeId,
    candidateGroupId: source.candidateGroupId,
    stageId: source.stageId,
  };
}

/**
 * Relation fields are immutable after creation. A null native Session
 * reference may be bound once during provisioning; an existing reference
 * can never be replaced or cleared.
 */
export function assertLineageImmutable(
  before: NodeLineageRecord,
  after: NodeLineageRecord,
  context: { readonly phase?: NodePhase } = {},
): AppResult<void> {
  const immutableFields = [
    'workflowId',
    'parentNodeId',
    'sourceNodeId',
    'candidateGroupId',
    'stageId',
  ] as const;
  for (const field of immutableFields) {
    if (before[field] !== after[field]) {
      return err(appError('RELATION_IMMUTABLE', { field }));
    }
  }
  if (before.nativeSessionId !== after.nativeSessionId) {
    const initialProvisioningBinding =
      before.nativeSessionId === null &&
      after.nativeSessionId !== null &&
      context.phase === 'provisioning';
    if (!initialProvisioningBinding) {
      return err(appError('RELATION_IMMUTABLE', { field: 'nativeSessionId' }));
    }
  }
  return ok(undefined);
}

export function bindNativeSession<
  T extends {
    readonly nativeSessionId: NativeSessionId | null;
    readonly phase: NodePhase;
  },
>(
  record: T,
  nativeSessionId: NativeSessionId,
): AppResult<T> {
  if (record.nativeSessionId === nativeSessionId) return ok(record);
  if (record.nativeSessionId !== null) {
    return err(appError('RELATION_IMMUTABLE', { field: 'nativeSessionId' }));
  }
  if (record.phase !== 'provisioning') {
    return err(appError('RELATION_IMMUTABLE', { field: 'nativeSessionId' }));
  }
  return ok({ ...record, nativeSessionId });
}

/**
 * A missing native Session keeps its original reference; the node is marked
 * unhealthy and is never silently rebound to another Session.
 */
export function markNativeSessionMissing<
  T extends { readonly nativeSessionId: NativeSessionId | null; readonly health: NodeHealth },
>(record: T): T {
  return { ...record, health: 'native_missing' };
}

export function isRootNode(node: Pick<NodeLineageRecord, 'parentNodeId' | 'sourceNodeId'>): boolean {
  return node.parentNodeId === null && node.sourceNodeId === null;
}

export function isDirectDispatchNode(
  node: Pick<NodeLineageRecord, 'parentNodeId' | 'sourceNodeId'>,
): boolean {
  return node.parentNodeId !== null && node.sourceNodeId === null;
}

export function isCopyNode(node: Pick<NodeLineageRecord, 'sourceNodeId'>): boolean {
  return node.sourceNodeId !== null;
}
