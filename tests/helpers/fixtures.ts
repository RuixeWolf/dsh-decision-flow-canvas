import type { Clock } from '../../src/application/ports/clock.js';
import {
  createCandidateGroup,
  createDecision,
  type CandidateGroup,
  type CreateCandidateGroupInput,
  type CreateDecisionInput,
  type DecisionRecord,
} from '../../src/domain/index.js';
import type { CandidateGroupRef, NodeLineageRecord } from '../../src/domain/lineage.js';
import type { AppResult } from '../../src/shared/errors/index.js';
import type {
  CandidateGroupId,
  DecisionBatchId,
  DecisionId,
  HandoffId,
  IsoTimestamp,
  ManifestId,
  NativeSessionId,
  NodeId,
  OperationId,
  OptionId,
  SnapshotId,
  StageId,
  WorkflowId,
} from '../../src/shared/ids.js';

export const FIXED_TIMESTAMP = '2026-12-29T03:19:28.910Z' as IsoTimestamp;

/** Deterministic valid UUIDv4-shaped value for test fixtures. */
export function testUuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export const testId = {
  workflow: (n: number): WorkflowId => testUuid(n) as WorkflowId,
  node: (n: number): NodeId => testUuid(n) as NodeId,
  group: (n: number): CandidateGroupId => testUuid(n) as CandidateGroupId,
  stage: (n: number): StageId => testUuid(n) as StageId,
  decision: (n: number): DecisionId => testUuid(n) as DecisionId,
  option: (n: number): OptionId => testUuid(n) as OptionId,
  snapshot: (n: number): SnapshotId => testUuid(n) as SnapshotId,
  operation: (n: number): OperationId => testUuid(n) as OperationId,
  manifest: (n: number): ManifestId => testUuid(n) as ManifestId,
  handoff: (n: number): HandoffId => testUuid(n) as HandoffId,
  batch: (n: number): DecisionBatchId => testUuid(n) as DecisionBatchId,
};

export function unwrap<T>(result: AppResult<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok but got ${result.error.code}: ${JSON.stringify(result.error.params)}`);
  }
  return result.value;
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) {
      const child = (value as Record<PropertyKey, unknown>)[key];
      if (child !== null && typeof child === 'object') deepFreeze(child);
    }
  }
  return value;
}

export function fixedClock(at: IsoTimestamp = FIXED_TIMESTAMP): Clock {
  return { now: () => at };
}

export function lineageNode(
  n: number,
  overrides: Partial<Omit<NodeLineageRecord, 'id'>> = {},
): NodeLineageRecord {
  return {
    id: testId.node(n),
    workflowId: testId.workflow(1),
    parentNodeId: null,
    sourceNodeId: null,
    candidateGroupId: testId.group(1),
    stageId: null,
    nativeSessionId: `session-${n}` as NativeSessionId,
    ...overrides,
  };
}

export function groupRef(
  n: number,
  overrides: Partial<Omit<CandidateGroupRef, 'id'>> = {},
): CandidateGroupRef {
  return {
    id: testId.group(n),
    workflowId: testId.workflow(1),
    parentNodeId: null,
    stageId: null,
    ...overrides,
  };
}

export function makeCandidateGroup(
  overrides: Partial<CreateCandidateGroupInput> = {},
): CandidateGroup {
  return unwrap(
    createCandidateGroup({
      id: testId.group(1),
      workflowId: testId.workflow(1),
      parentNodeId: null,
      stageId: null,
      taskTitle: 'Task',
      ...overrides,
    }),
  );
}

export function makeDecision(overrides: Partial<CreateDecisionInput> = {}): DecisionRecord {
  return createDecision({
    id: testId.decision(1),
    logicalKey: 'decision-key',
    title: 'Choose an approach',
    requirement: 'required',
    blocking: true,
    options: [
      { id: testId.option(1), label: 'Option A', description: null },
      { id: testId.option(2), label: 'Option B', description: null },
    ],
    recommendedOptionId: testId.option(1),
    allowCustom: true,
    ...overrides,
  });
}
