import { describe, expect, it } from 'vitest';
import {
  appError,
  err,
  graphProjectionDtoSchema,
  nodeSnapshotDtoSchema,
  operationStatusDtoSchema,
  parseBoundaryDto,
  runStatusDtoSchema,
  runValidatedBoundary,
  workflowSnapshotDtoSchema,
  type GraphProjectionDto,
  type NodeSnapshotDto,
  type OperationStatusDto,
  type Revision,
  type RunStatusDto,
} from '../../src/index.js';
import { FIXED_TIMESTAMP, testId, testUuid } from '../helpers/fixtures.js';

const NODE_ID = testUuid(1);
const WORKFLOW_ID = testUuid(2);
const GROUP_ID = testUuid(3);
const STAGE_ID = testUuid(4);
const SOURCE_ID = testUuid(5);

function validNodeSnapshot(): Record<string, unknown> {
  return {
    id: NODE_ID,
    workflowId: WORKFLOW_ID,
    candidateGroupId: GROUP_ID,
    stageId: STAGE_ID,
    parentNodeId: null,
    sourceNodeId: SOURCE_ID,
    nativeSessionId: 'session-1',
    phase: 'analyzing',
    health: 'ok',
    archivedAt: FIXED_TIMESTAMP,
    revision: 2,
  };
}

describe('strict boundary DTOs', () => {
  it('accepts the valid node and workflow snapshots and round-trips JSON', () => {
    const parsed = parseBoundaryDto(nodeSnapshotDtoSchema, validNodeSnapshot());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const dto: NodeSnapshotDto = parsed.value;
    expect(Object.keys(dto).sort()).toEqual(
      [
        'archivedAt',
        'candidateGroupId',
        'health',
        'id',
        'nativeSessionId',
        'parentNodeId',
        'phase',
        'revision',
        'sourceNodeId',
        'stageId',
        'workflowId',
      ].sort(),
    );
    const roundTripped = parseBoundaryDto(
      nodeSnapshotDtoSchema,
      JSON.parse(JSON.stringify(dto)),
    );
    expect(roundTripped).toEqual({ ok: true, value: dto });
    expect(JSON.parse(JSON.stringify(dto))).toEqual(dto);
    expect(Object.getPrototypeOf(dto)).toBe(Object.prototype);

    const workflow = parseBoundaryDto(workflowSnapshotDtoSchema, {
      id: WORKFLOW_ID,
      lifecycle: 'completed',
      archivedAt: null,
      revision: 3,
    });
    expect(workflow.ok).toBe(true);
    if (workflow.ok) {
      expect(parseBoundaryDto(workflowSnapshotDtoSchema, JSON.parse(JSON.stringify(workflow.value)))).toEqual(
        workflow,
      );
    }
  });

  it('rejects unknown fields, database row shapes and non-JSON values', () => {
    const extra = parseBoundaryDto(nodeSnapshotDtoSchema, {
      ...validNodeSnapshot(),
      rowVersion: 1,
    });
    expect(extra.ok).toBe(false);
    if (!extra.ok) {
      expect(extra.error.code).toBe('INVALID_REQUEST');
      expect(extra.error.params).toEqual({ field: 'rowVersion', reason: 'schema_invalid' });
    }

    const dbRow = {
      id: NODE_ID,
      workflow_id: WORKFLOW_ID,
      candidate_group_id: GROUP_ID,
      parent_node_id: null,
      source_node_id: SOURCE_ID,
      stage_id: STAGE_ID,
      native_session_id: 'session-1',
      phase: 'analyzing',
      health: 'ok',
      archive_at: null,
      revision: 2,
    };
    const rowResult = parseBoundaryDto(nodeSnapshotDtoSchema, dbRow);
    expect(rowResult.ok).toBe(false);
    if (!rowResult.ok) {
      expect(rowResult.error.code).toBe('INVALID_REQUEST');
      expect(rowResult.error.params).toMatchObject({ reason: 'schema_invalid' });
      expect(JSON.stringify(rowResult.error)).not.toContain(WORKFLOW_ID);
    }

    const dateValue = parseBoundaryDto(nodeSnapshotDtoSchema, {
      ...validNodeSnapshot(),
      archivedAt: new Date(FIXED_TIMESTAMP),
    });
    expect(dateValue.ok).toBe(false);
    if (!dateValue.ok) {
      expect(dateValue.error.code).toBe('INVALID_REQUEST');
      expect(dateValue.error.params).toMatchObject({ field: 'archivedAt' });
    }
    expect(parseBoundaryDto(nodeSnapshotDtoSchema, null).ok).toBe(false);
    expect(parseBoundaryDto(nodeSnapshotDtoSchema, []).ok).toBe(false);
    expect(parseBoundaryDto(nodeSnapshotDtoSchema, 'node').ok).toBe(false);

    const workflowExtra = parseBoundaryDto(workflowSnapshotDtoSchema, {
      id: WORKFLOW_ID,
      lifecycle: 'active',
      archivedAt: null,
      revision: 0,
      createdAt: FIXED_TIMESTAMP,
    });
    expect(workflowExtra.ok).toBe(false);
    if (!workflowExtra.ok) {
      expect(workflowExtra.error.params).toMatchObject({ field: 'createdAt' });
    }
  });

  it('rejects malformed IDs, timestamps and revisions before any domain call', () => {
    const invalidCases: readonly [Record<string, unknown>, string][] = [
      [{ id: 'not-a-uuid' }, 'id'],
      [{ workflowId: 123 }, 'workflowId'],
      [{ candidateGroupId: '' }, 'candidateGroupId'],
      [{ stageId: 'stage-one' }, 'stageId'],
      [{ sourceNodeId: 'source-one' }, 'sourceNodeId'],
      [{ parentNodeId: 5 }, 'parentNodeId'],
      [{ nativeSessionId: 'has space' }, 'nativeSessionId'],
      [{ phase: 'paused_now' }, 'phase'],
      [{ health: 'unknown' }, 'health'],
      [{ archivedAt: '2026-12-29 03:19:28' }, 'archivedAt'],
      [{ archivedAt: '2026-02-30T00:00:00.000Z' }, 'archivedAt'],
      [{ archivedAt: '2026-12-29T03:19:28Z' }, 'archivedAt'],
      [{ revision: -1 }, 'revision'],
      [{ revision: 1.5 }, 'revision'],
      [{ revision: '2' }, 'revision'],
    ];
    for (const [patch, field] of invalidCases) {
      const result = parseBoundaryDto(nodeSnapshotDtoSchema, {
        ...validNodeSnapshot(),
        ...patch,
      });
      expect(result.ok, field).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_REQUEST');
        expect(result.error.params).toEqual({ field, reason: 'schema_invalid' });
      }
    }
  });

  it('validates graph projection DTOs strictly and rejects virtual or malformed edges', () => {
    const projection = {
      nodes: [
        {
          id: NODE_ID,
          parentNodeId: null,
          sourceNodeId: null,
          phase: 'completed',
          archivedAt: null,
        },
        {
          id: SOURCE_ID,
          parentNodeId: NODE_ID,
          sourceNodeId: null,
          phase: 'draft',
          archivedAt: FIXED_TIMESTAMP,
        },
      ],
      edges: [
        {
          id: `solid:${NODE_ID}->${SOURCE_ID}`,
          from: NODE_ID,
          to: SOURCE_ID,
          kind: 'solid',
        },
      ],
    };
    const parsed = parseBoundaryDto(graphProjectionDtoSchema, projection);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const dto: GraphProjectionDto = parsed.value;
      expect(parseBoundaryDto(graphProjectionDtoSchema, JSON.parse(JSON.stringify(dto)))).toEqual(parsed);
    }

    const badKind = parseBoundaryDto(graphProjectionDtoSchema, {
      ...projection,
      edges: [{ ...projection.edges[0], kind: 'dotted' }],
    });
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) {
      expect(badKind.error.code).toBe('INVALID_REQUEST');
      expect(badKind.error.params).toEqual({
        field: 'edges.0.kind',
        reason: 'schema_invalid',
      });
    }
    const extraEdge = parseBoundaryDto(graphProjectionDtoSchema, {
      ...projection,
      edges: [{ ...projection.edges[0], persisted: true }],
    });
    expect(extraEdge.ok).toBe(false);
    if (!extraEdge.ok) expect(extraEdge.error.params).toEqual({ field: 'edges.0.persisted', reason: 'schema_invalid' });
    const extraNode = parseBoundaryDto(graphProjectionDtoSchema, {
      ...projection,
      nodes: [{ ...projection.nodes[0], title: 'user title' }],
    });
    expect(extraNode.ok).toBe(false);
    if (!extraNode.ok) {
      expect(extraNode.error.params).toEqual({
        field: 'nodes.0.title',
        reason: 'schema_invalid',
      });
    }
    const badFrom = parseBoundaryDto(graphProjectionDtoSchema, {
      ...projection,
      edges: [{ ...projection.edges[0], from: 'nope' }],
    });
    expect(badFrom.ok).toBe(false);
    if (!badFrom.ok) {
      expect(badFrom.error.params).toEqual({
        field: 'edges.0.from',
        reason: 'schema_invalid',
      });
    }
  });

  it('validates run status and operation status DTOs strictly', () => {
    const idle: RunStatusDto = {
      status: 'idle',
      runId: null,
      reason: null,
    };
    expect(parseBoundaryDto(runStatusDtoSchema, idle)).toEqual({ ok: true, value: idle });
    const unknownRun = {
      status: 'unknown',
      runId: 'run-1',
      reason: 'host query did not return a recognized state',
    };
    expect(parseBoundaryDto(runStatusDtoSchema, unknownRun).ok).toBe(true);
    for (const bad of [
      { ...idle, status: 'idle_guess' },
      { ...idle, status: 'paused' },
      { ...idle, runId: 'bad run id' },
      { ...idle, extra: true },
      { status: 'idle' },
    ]) {
      expect(parseBoundaryDto(runStatusDtoSchema, bad).ok, JSON.stringify(bad)).toBe(false);
    }

    const operation: OperationStatusDto = {
      operationId: testId.operation(6),
      kind: 'copy_node',
      status: 'in_progress',
      revision: 4 as Revision,
      error: null,
      updatedAt: FIXED_TIMESTAMP,
    };
    const parsedOperation = parseBoundaryDto(operationStatusDtoSchema, operation);
    expect(parsedOperation.ok).toBe(true);
    if (parsedOperation.ok) {
      expect(
        parseBoundaryDto(
          operationStatusDtoSchema,
          JSON.parse(JSON.stringify(parsedOperation.value)),
        ),
      ).toEqual(parsedOperation);
    }
    const failedOperation = parseBoundaryDto(operationStatusDtoSchema, {
      ...operation,
      status: 'failed',
      error: { code: 'NODE_BUSY', params: { reason: 'active_run' } },
    });
    expect(failedOperation.ok).toBe(true);
    if (failedOperation.ok) {
      expect(failedOperation.value.error).toEqual({
        code: 'NODE_BUSY',
        params: { reason: 'active_run' },
      });
    }
    for (const bad of [
      { ...operation, operationId: 'op-1' },
      { ...operation, kind: 'Bad Kind' },
      { ...operation, kind: '' },
      { ...operation, status: 'done' },
      { ...operation, revision: -1 },
      { ...operation, updatedAt: 'yesterday' },
      { ...operation, extra: 'nope' },
      { ...operation, error: { code: 'UNKNOWN_CODE', params: {} } },
      { ...operation, error: { code: 'NODE_BUSY', params: { reason: 'active_run' }, cause: 'x' } },
    ]) {
      const result = parseBoundaryDto(operationStatusDtoSchema, bad);
      expect(result.ok, JSON.stringify(bad)).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID_REQUEST');
    }
  });

  it('runs a domain step only after validation succeeds and never echoes raw input', () => {
    let calls = 0;
    let received: NodeSnapshotDto | null = null;
    const input = validNodeSnapshot();
    const result = runValidatedBoundary(nodeSnapshotDtoSchema, input, (dto) => {
      calls += 1;
      received = dto;
      return { ok: true, value: dto.revision };
    });
    expect(result).toEqual({ ok: true, value: 2 });
    expect(calls).toBe(1);
    expect(received).not.toBe(input);
    expect(received).toMatchObject({ id: NODE_ID, revision: 2 });

    let invalidCalls = 0;
    const invalidInput = { ...validNodeSnapshot(), databaseRow: 'SECRET_ROW_VALUE' };
    const rejected = runValidatedBoundary(nodeSnapshotDtoSchema, invalidInput, () => {
      invalidCalls += 1;
      return { ok: true, value: 'should not happen' };
    });
    expect(invalidCalls).toBe(0);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe('INVALID_REQUEST');
      expect(rejected.error.params).toEqual({ field: 'databaseRow', reason: 'schema_invalid' });
      expect(JSON.stringify(rejected.error)).not.toContain('SECRET_ROW_VALUE');
    }

    const applyFailure = runValidatedBoundary(nodeSnapshotDtoSchema, input, () =>
      err(appError('NODE_BUSY', { reason: 'active_run' })),
    );
    expect(applyFailure.ok).toBe(false);
    if (!applyFailure.ok) expect(applyFailure.error.code).toBe('NODE_BUSY');
    expect(calls).toBe(1);
  });
});
