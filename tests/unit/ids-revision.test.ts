import { describe, expect, it } from 'vitest';
import {
  createSystemClock,
  createUuidIdGenerator,
  INITIAL_REVISION,
  appError,
  err,
  assertExpectedRevision,
  casMutate,
  isIsoTimestamp,
  isNativeRunId,
  isNativeSessionId,
  isNativeWorkspaceId,
  isRevision,
  isUuid,
  nextRevision,
  parseCandidateGroupId,
  parseDecisionBatchId,
  parseDecisionId,
  parseHandoffId,
  parseIsoTimestamp,
  parseManifestId,
  parseNativeRunId,
  parseNativeSessionId,
  parseNativeWorkspaceId,
  parseNodeId,
  parseOperationId,
  parseOptionId,
  parseRevision,
  parseSnapshotId,
  parseStageId,
  parseWorkflowId,
  type IdGenerator,
  type NodeId,
  type Revision,
  type WorkflowId,
} from '../../src/index.js';
import { FIXED_TIMESTAMP, deepFreeze, testId, testUuid, unwrap } from '../helpers/fixtures.js';

describe('branded identifiers, clock and UUID generation', () => {
  it('validates business IDs as UUIDs and keeps each kind distinct at the type level', () => {
    const raw = testUuid(1);
    expect(parseWorkflowId(raw)).toBe(raw);
    expect(parseNodeId(raw)).toBe(raw);
    expect(parseCandidateGroupId(raw)).toBe(raw);
    expect(parseStageId(raw)).toBe(raw);
    expect(parseDecisionId(raw)).toBe(raw);
    expect(parseDecisionBatchId(raw)).toBe(raw);
    expect(parseOptionId(raw)).toBe(raw);
    expect(parseSnapshotId(raw)).toBe(raw);
    expect(parseOperationId(raw)).toBe(raw);
    expect(parseManifestId(raw)).toBe(raw);
    expect(parseHandoffId(raw)).toBe(raw);

    expect(parseWorkflowId('not-a-uuid')).toBeNull();
    expect(parseNodeId(42)).toBeNull();
    expect(parseWorkflowId('')).toBeNull();
    expect(isUuid(testUuid(99))).toBe(true);

    // @ts-expect-error NodeId and WorkflowId are distinct branded types.
    const wronglyTypedWorkflow: WorkflowId = testId.node(1);
    expect(typeof wronglyTypedWorkflow).toBe('string');
  });

  it('keeps native Session/Run/Workspace references opaque and validates safe tokens', () => {
    expect(isNativeSessionId('session-abc_1:2')).toBe(true);
    expect(isNativeSessionId('')).toBe(false);
    expect(isNativeSessionId('has space')).toBe(false);
    expect(isNativeSessionId('x'.repeat(257))).toBe(false);
    expect(isNativeRunId('run-1')).toBe(true);
    expect(isNativeRunId('bad\nrun')).toBe(false);
    expect(isNativeWorkspaceId('workspace-7')).toBe(true);
    expect(isNativeWorkspaceId('workspace 7')).toBe(false);
    expect(parseNativeSessionId('session-x')).toBe('session-x');
    expect(parseNativeSessionId(null)).toBeNull();
    expect(parseNativeRunId('run-x')).toBe('run-x');
    expect(parseNativeRunId('')).toBeNull();
    expect(parseNativeWorkspaceId('workspace-x')).toBe('workspace-x');
    expect(parseNativeWorkspaceId('')).toBeNull();
  });

  it('validates canonical UTC ISO timestamps and revisions', () => {
    expect(isIsoTimestamp(FIXED_TIMESTAMP)).toBe(true);
    expect(parseIsoTimestamp(FIXED_TIMESTAMP)).toBe(FIXED_TIMESTAMP);
    expect(isIsoTimestamp('2026-02-30T00:00:00.000Z')).toBe(false);
    expect(isIsoTimestamp('2026-12-29 03:19:28')).toBe(false);
    expect(isIsoTimestamp('2026-12-29T03:19:28Z')).toBe(false);
    expect(isIsoTimestamp('2026-12-29T03:19:28.910+08:00')).toBe(false);
    expect(parseIsoTimestamp('yesterday')).toBeNull();

    expect(isRevision(0)).toBe(true);
    expect(isRevision(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isRevision(-1)).toBe(false);
    expect(isRevision(1.5)).toBe(false);
    expect(isRevision(Number.NaN)).toBe(false);
    expect(isRevision('1')).toBe(false);
    expect(parseRevision(3)).toBe(3);
    expect(parseRevision(-1)).toBeNull();
  });

  it('injects an ID generator and produces distinct UUIDs for aggregates', () => {
    const source = createUuidIdGenerator();
    const ids = new Set<string>();
    for (let index = 0; index < 25; index += 1) {
      const nodeId: NodeId = source.next('node');
      const workflowId: WorkflowId = source.next('workflow');
      expect(isUuid(nodeId)).toBe(true);
      expect(isUuid(workflowId)).toBe(true);
      ids.add(nodeId);
      ids.add(workflowId);
    }
    expect(ids.size).toBe(50);

    const deterministic: IdGenerator = createUuidIdGenerator(() => testUuid(7));
    expect(deterministic.next('decision')).toBe(testUuid(7));
    expect(() => createUuidIdGenerator(() => 'bad-id').next('node')).toThrow(TypeError);
  });

  it('reads the injected clock and the system clock returns canonical UTC', () => {
    const systemNow = createSystemClock().now();
    expect(isIsoTimestamp(systemNow)).toBe(true);
    const fixed = { now: () => FIXED_TIMESTAMP };
    expect(fixed.now()).toBe(FIXED_TIMESTAMP);
  });
});

describe('optimistic revisions and compare-and-swap', () => {
  interface Counter {
    readonly revision: Revision;
    readonly value: number;
  }

  it('advances exactly one on a successful mutation', () => {
    expect(INITIAL_REVISION).toBe(0);
    expect(nextRevision(0 as Revision)).toBe(1);
    expect(nextRevision(41 as Revision)).toBe(42);
    const aggregate: Counter = deepFreeze({ revision: 4 as Revision, value: 10 });
    const updated = unwrap(
      casMutate(aggregate, 4 as Revision, 'node', (current) => ({
        ok: true,
        value: { ...current, value: current.value + 5 },
      })),
    );
    expect(updated.revision).toBe(5);
    expect(updated.value).toBe(15);
    expect(aggregate.revision).toBe(4);
    expect(aggregate.value).toBe(10);
  });

  it('rejects a stale expected revision atomically without running the mutation', () => {
    const aggregate: Counter = deepFreeze({ revision: 4 as Revision, value: 10 });
    let called = false;
    const result = casMutate(aggregate, 3 as Revision, 'node', () => {
      called = true;
      return { ok: true, value: aggregate };
    });
    expect(called).toBe(false);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('CONFLICT_REVISION');
      expect(result.error.params).toEqual({ entity: 'node', expected: 3, actual: 4 });
    }
    expect(aggregate).toEqual({ revision: 4, value: 10 });
  });

  it('leaves the aggregate untouched when the mutation itself fails', () => {
    const aggregate: Counter = deepFreeze({ revision: 2 as Revision, value: 9 });
    const failure = assertExpectedRevision('node', 5 as Revision, 4 as Revision);
    expect(failure.ok).toBe(false);
    if (!failure.ok) {
      expect(failure.error.code).toBe('CONFLICT_REVISION');
      expect(failure.error.params).toEqual({ entity: 'node', expected: 4, actual: 5 });
    }
    expect(assertExpectedRevision('workflow', 2 as Revision, 2 as Revision).ok).toBe(true);

    const failedMutation = casMutate(aggregate, 2 as Revision, 'node', () =>
      err(appError('NODE_BUSY', { reason: 'active_run' })),
    );
    expect(failedMutation.ok).toBe(false);
    if (!failedMutation.ok) expect(failedMutation.error.code).toBe('NODE_BUSY');
    expect(aggregate).toEqual({ revision: 2, value: 9 });
  });

  it('caps the revision at a monotonically increasing value on immutable results', () => {
    const aggregate: Counter = { revision: 0 as Revision, value: 0 };
    const updated = unwrap(
      casMutate(aggregate, 0 as Revision, 'workflow', (current) => ({
        ok: true,
        value: { ...current, revision: 999 as Revision, value: 1 },
      })),
    );
    expect(updated.revision).toBe(1);
    expect(aggregate.revision).toBe(0);
  });
});
