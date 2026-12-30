import type { WorkflowRepository } from '../../../application/persistence/repositories.js';
import type {
  AuditEventRecord,
  CandidateGroupRecord,
  NewCandidateGroupInput,
  CreateNodeInput,
  CreateStageInput,
  CreateWorkflowInput,
  NodeRecord,
  NodeUpdate,
  SnapshotRecord,
  StageRecord,
  WorkflowRecord,
  WorkflowUpdate,
} from '../../../application/persistence/models.js';
import { bindNativeSession } from '../../../domain/lineage.js';
import {
  jsonObjectSchema,
  jsonValueSchema,
  stringListSchema,
} from '../../../shared/dto/index.js';
import { appError, type AppResult } from '../../../shared/errors/index.js';
import {
  isNativeSessionId,
  type CandidateGroupId,
  type IsoTimestamp,
  type NativeSessionId,
  type NodeId,
  type Revision,
  type SnapshotId,
  type StageId,
  type WorkflowId,
} from '../../../shared/ids.js';
import {
  GATE_MODES,
  NODE_COPY_MODES,
  NODE_HEALTHS,
  NODE_PHASES,
  SNAPSHOT_RECORD_TYPES,
  WORKFLOW_LIFECYCLES,
  includesValue,
} from '../../../shared/vocabulary.js';
import type { SqliteConnection } from '../connection.js';
import { isUniqueConstraintError } from '../errors.js';
import { insertAuditEventRow } from './audit-write.js';
import {
  conflictRevision,
  guard,
  requireField,
  requireRevision,
  requireText,
  requireTimestamp,
  requireUuid,
} from './repo-helpers.js';
import {
  parseAuditEventRow,
  parseCandidateGroupRow,
  parseNodeRow,
  parseSnapshotRow,
  parseStageRow,
  parseWorkflowRow,
  writeJsonColumn,
  type RawRow,
} from './row-mapping.js';

function validateWorkflow(record: WorkflowRecord): void {
  requireUuid('id', record.id);
  requireText('workspaceId', record.workspaceId, false, 256);
  requireText('title', record.title, false, 1000);
  requireText('description', record.description, true, 20000);
  requireField(includesValue(GATE_MODES, record.implementationMode), 'implementationMode');
  requireField(includesValue(GATE_MODES, record.acceptanceMode), 'acceptanceMode');
  requireField(includesValue(WORKFLOW_LIFECYCLES, record.lifecycle), 'lifecycle');
  if (record.archivedAt !== null) requireTimestamp('archivedAt', record.archivedAt);
  requireRevision('revision', record.revision);
  requireTimestamp('createdAt', record.createdAt);
  requireTimestamp('updatedAt', record.updatedAt);
}

function validateNode(record: NodeRecord): void {
  requireUuid('id', record.id);
  requireUuid('workflowId', record.workflowId);
  requireUuid('groupId', record.groupId);
  if (record.stageId !== null) requireUuid('stageId', record.stageId);
  if (record.parentNodeId !== null) requireUuid('parentNodeId', record.parentNodeId);
  if (record.sourceNodeId !== null) requireUuid('sourceNodeId', record.sourceNodeId);
  if (record.nativeSessionId !== null) {
    requireField(isNativeSessionId(record.nativeSessionId), 'nativeSessionId');
  }
  requireText('title', record.title, false, 1000);
  requireText('goal', record.goal, true, 20000);
  requireField(includesValue(NODE_COPY_MODES, record.copyMode), 'copyMode');
  requireField(includesValue(NODE_PHASES, record.phase), 'phase');
  requireField(includesValue(NODE_HEALTHS, record.health), 'health');
  if (record.archivedAt !== null) requireTimestamp('archivedAt', record.archivedAt);
  requireRevision('revision', record.revision);
  if (record.resumePhase !== null) requireField(includesValue(NODE_PHASES, record.resumePhase), 'resumePhase');
  if (record.failedFrom !== null) requireField(includesValue(NODE_PHASES, record.failedFrom), 'failedFrom');
  if (record.implementationModeOverride !== null) {
    requireField(includesValue(GATE_MODES, record.implementationModeOverride), 'implementationModeOverride');
  }
  if (record.acceptanceModeOverride !== null) {
    requireField(includesValue(GATE_MODES, record.acceptanceModeOverride), 'acceptanceModeOverride');
  }
  requireTimestamp('createdAt', record.createdAt);
  requireTimestamp('updatedAt', record.updatedAt);
}

function serializeNode(record: NodeRecord): readonly unknown[] {
  validateNode(record);
  return [
    record.id,
    record.workflowId,
    record.groupId,
    record.stageId,
    record.parentNodeId,
    record.sourceNodeId,
    record.nativeSessionId,
    writeJsonColumn(record.nativeForkRef, jsonValueSchema.nullable(), 'workflow'),
    record.title,
    record.goal,
    writeJsonColumn(record.constraints, stringListSchema, 'workflow'),
    record.copyMode,
    record.phase,
    record.health,
    record.archivedAt,
    record.revision,
    record.resumePhase,
    record.failedFrom,
    record.implementationModeOverride,
    record.acceptanceModeOverride,
    record.createdAt,
    record.updatedAt,
  ];
}

function mapNodeUniqueError(error: unknown, nativeSessionId: NativeSessionId | null): never {
  if (isUniqueConstraintError(error)) {
    if (nativeSessionId !== null) {
      throw appError('NATIVE_SESSION_ALREADY_BOUND', { nativeSessionId }, error);
    }
    throw appError('INVALID_REQUEST', { field: 'node', reason: 'schema_invalid' }, error);
  }
  throw error;
}

export class SqliteWorkflowRepository implements WorkflowRepository {
  readonly #connection: SqliteConnection;

  constructor(connection: SqliteConnection) {
    this.#connection = connection;
  }

  #workflowFromRow(row: RawRow): WorkflowRecord {
    return parseWorkflowRow(row);
  }

  #stageFromRow(row: RawRow): StageRecord {
    return parseStageRow(row);
  }

  #groupFromRow(row: RawRow): CandidateGroupRecord {
    return parseCandidateGroupRow(row);
  }

  #nodeFromRow(row: RawRow): NodeRecord {
    return parseNodeRow(row);
  }

  #snapshotFromRow(row: RawRow): SnapshotRecord {
    return parseSnapshotRow(row);
  }

  #auditFromRow(row: RawRow): AuditEventRecord {
    return parseAuditEventRow(row);
  }

  createWorkflow(input: CreateWorkflowInput): AppResult<WorkflowRecord> {
    return guard('workflow', () => {
      requireUuid('id', input.id);
      requireText('workspaceId', input.workspaceId, false, 256);
      requireText('title', input.title, false, 1000);
      requireText('description', input.description, true, 20000);
      requireField(includesValue(GATE_MODES, input.implementationMode), 'implementationMode');
      requireField(includesValue(GATE_MODES, input.acceptanceMode), 'acceptanceMode');
      requireField(includesValue(WORKFLOW_LIFECYCLES, input.lifecycle), 'lifecycle');
      if (input.archivedAt !== null) requireTimestamp('archivedAt', input.archivedAt);
      requireTimestamp('createdAt', input.createdAt);
      const templateJson = writeJsonColumn(input.templateSnapshot, jsonObjectSchema, 'workflow');
      this.#connection.run(
        `INSERT INTO workflows (
          id, workspace_id, title, description, template_snapshot_json,
          implementation_mode, acceptance_mode, lifecycle, archived_at,
          revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        input.id,
        input.workspaceId,
        input.title,
        input.description,
        templateJson,
        input.implementationMode,
        input.acceptanceMode,
        input.lifecycle,
        input.archivedAt,
        input.createdAt,
        input.createdAt,
      );
      const stored = this.getWorkflow(input.id);
      if (!stored.ok) throw stored.error;
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
      }
      return stored.value;
    });
  }

  getWorkflow(id: WorkflowId): AppResult<WorkflowRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id);
      const row = this.#connection.get('SELECT * FROM workflows WHERE id = ?', id);
      return row === undefined ? null : this.#workflowFromRow(row);
    });
  }

  listWorkflows(): AppResult<readonly WorkflowRecord[]> {
    return guard('workflow', () =>
      this.#connection
        .all('SELECT * FROM workflows ORDER BY created_at ASC, id ASC')
        .map((row) => this.#workflowFromRow(row)),
    );
  }

  updateWorkflow(
    id: WorkflowId,
    expectedRevision: Revision,
    patch: WorkflowUpdate,
    updatedAt: IsoTimestamp,
  ): AppResult<WorkflowRecord> {
    return guard('workflow', () => {
      requireUuid('id', id);
      requireRevision('expectedRevision', expectedRevision);
      requireTimestamp('updatedAt', updatedAt);
      return this.#connection.transaction(() => {
        const currentResult = this.getWorkflow(id);
        if (!currentResult.ok) throw currentResult.error;
        const current = currentResult.value;
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'workflowId', reason: 'schema_invalid' });
        }
        if (current.revision !== expectedRevision) {
          conflictRevision('workflow', expectedRevision, current.revision);
        }
        const merged: WorkflowRecord = {
          ...current,
          ...patch,
          revision: (current.revision + 1) as Revision,
          updatedAt,
        };
        validateWorkflow(merged);
        const templateJson = writeJsonColumn(merged.templateSnapshot, jsonObjectSchema, 'workflow');
        const changes = this.#connection.changes(
          `UPDATE workflows SET
            title = ?, description = ?, template_snapshot_json = ?,
            implementation_mode = ?, acceptance_mode = ?, lifecycle = ?,
            archived_at = ?, revision = ?, updated_at = ?
           WHERE id = ? AND revision = ?`,
          merged.title,
          merged.description,
          templateJson,
          merged.implementationMode,
          merged.acceptanceMode,
          merged.lifecycle,
          merged.archivedAt,
          merged.revision,
          merged.updatedAt,
          id,
          expectedRevision,
        );
        if (changes === 0) {
          const latest = this.getWorkflow(id);
          if (latest.ok && latest.value !== null) {
            conflictRevision('workflow', expectedRevision, latest.value.revision);
          }
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
        }
        const updated = this.getWorkflow(id);
        if (!updated.ok) throw updated.error;
        if (updated.value === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
        }
        return updated.value;
      });
    });
  }

  createStage(input: CreateStageInput): AppResult<StageRecord> {
    return guard('workflow', () => {
      requireUuid('id', input.id);
      requireUuid('workflowId', input.workflowId);
      requireText('name', input.name, false, 500);
      requireField(Number.isSafeInteger(input.orderIndex) && input.orderIndex >= 0, 'orderIndex');
      if (input.goal !== null) requireText('goal', input.goal, true, 20000);
      if (input.suggestedTask !== null) requireText('suggestedTask', input.suggestedTask, true, 20000);
      const constraintsJson = writeJsonColumn(input.constraints, stringListSchema, 'workflow');
      this.#connection.run(
        `INSERT INTO stages (id, workflow_id, name, order_index, goal, suggested_task, constraints_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        input.id,
        input.workflowId,
        input.name,
        input.orderIndex,
        input.goal,
        input.suggestedTask,
        constraintsJson,
      );
      const stored = this.getStage(input.id);
      if (!stored.ok) throw stored.error;
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
      }
      return stored.value;
    });
  }

  getStage(id: StageId): AppResult<StageRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id);
      const row = this.#connection.get('SELECT * FROM stages WHERE id = ?', id);
      return row === undefined ? null : this.#stageFromRow(row);
    });
  }

  listStages(workflowId: WorkflowId): AppResult<readonly StageRecord[]> {
    return guard('workflow', () => {
      requireUuid('workflowId', workflowId);
      return this.#connection
        .all('SELECT * FROM stages WHERE workflow_id = ? ORDER BY order_index ASC, id ASC', workflowId)
        .map((row) => this.#stageFromRow(row));
    });
  }

  createCandidateGroup(input: NewCandidateGroupInput): AppResult<CandidateGroupRecord> {
    return guard('workflow', () => {
      requireUuid('id', input.id);
      requireUuid('workflowId', input.workflowId);
      if (input.parentNodeId !== null) requireUuid('parentNodeId', input.parentNodeId);
      if (input.stageId !== null) requireUuid('stageId', input.stageId);
      requireText('taskTitle', input.taskTitle, false, 1000);
      requireTimestamp('createdAt', input.createdAt);
      this.#connection.run(
        `INSERT INTO candidate_groups (
          id, workflow_id, parent_node_id, stage_id, task_title, preferred_node_id,
          revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
        input.id,
        input.workflowId,
        input.parentNodeId,
        input.stageId,
        input.taskTitle,
        input.createdAt,
        input.createdAt,
      );
      const stored = this.getCandidateGroup(input.id);
      if (!stored.ok) throw stored.error;
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
      }
      return stored.value;
    });
  }

  getCandidateGroup(id: CandidateGroupId): AppResult<CandidateGroupRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id);
      const row = this.#connection.get('SELECT * FROM candidate_groups WHERE id = ?', id);
      return row === undefined ? null : this.#groupFromRow(row);
    });
  }

  listCandidateGroups(workflowId: WorkflowId): AppResult<readonly CandidateGroupRecord[]> {
    return guard('workflow', () => {
      requireUuid('workflowId', workflowId);
      return this.#connection
        .all('SELECT * FROM candidate_groups WHERE workflow_id = ? ORDER BY created_at ASC, id ASC', workflowId)
        .map((row) => this.#groupFromRow(row));
    });
  }

  setPreferredNode(
    id: CandidateGroupId,
    preferredNodeId: NodeId | null,
    expectedRevision: Revision,
    updatedAt: IsoTimestamp,
  ): AppResult<CandidateGroupRecord> {
    return guard('workflow', () => {
      requireUuid('id', id);
      if (preferredNodeId !== null) requireUuid('preferredNodeId', preferredNodeId);
      requireRevision('expectedRevision', expectedRevision);
      requireTimestamp('updatedAt', updatedAt);
      return this.#connection.transaction(() => {
        const currentResult = this.getCandidateGroup(id);
        if (!currentResult.ok) throw currentResult.error;
        const current = currentResult.value;
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'candidateGroupId', reason: 'schema_invalid' });
        }
        if (current.revision !== expectedRevision) {
          conflictRevision('candidate_group', expectedRevision, current.revision);
        }
        const changes = this.#connection.changes(
          `UPDATE candidate_groups
           SET preferred_node_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`,
          preferredNodeId,
          updatedAt,
          id,
          expectedRevision,
        );
        if (changes === 0) {
          const latest = this.getCandidateGroup(id);
          if (latest.ok && latest.value !== null) {
            conflictRevision('candidate_group', expectedRevision, latest.value.revision);
          }
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
        }
        const updated = this.getCandidateGroup(id);
        if (!updated.ok) throw updated.error;
        if (updated.value === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
        }
        return updated.value;
      });
    });
  }

  createNode(input: CreateNodeInput): AppResult<NodeRecord> {
    return guard('workflow', () => {
      const record: NodeRecord = {
        ...input,
        revision: 0 as Revision,
        updatedAt: input.createdAt,
      };
      const params = serializeNode(record);
      try {
        this.#connection.run(
          `INSERT INTO nodes (
            id, workflow_id, group_id, stage_id, parent_node_id, source_node_id,
            native_session_id, native_fork_ref_json, title, goal, constraints_json,
            copy_mode, phase, health, archived_at, revision, resume_phase, failed_from,
            implementation_mode_override, acceptance_mode_override, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...(params as never[]),
        );
      } catch (error) {
        mapNodeUniqueError(error, input.nativeSessionId);
      }
      const stored = this.getNode(input.id);
      if (!stored.ok) throw stored.error;
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
      }
      return stored.value;
    });
  }

  getNode(id: NodeId): AppResult<NodeRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id);
      const row = this.#connection.get('SELECT * FROM nodes WHERE id = ?', id);
      return row === undefined ? null : this.#nodeFromRow(row);
    });
  }

  listNodes(workflowId: WorkflowId): AppResult<readonly NodeRecord[]> {
    return guard('workflow', () => {
      requireUuid('workflowId', workflowId);
      return this.#connection
        .all('SELECT * FROM nodes WHERE workflow_id = ? ORDER BY created_at ASC, id ASC', workflowId)
        .map((row) => this.#nodeFromRow(row));
    });
  }

  updateNode(
    id: NodeId,
    expectedRevision: Revision,
    patch: NodeUpdate,
    updatedAt: IsoTimestamp,
  ): AppResult<NodeRecord> {
    return guard('workflow', () => {
      return this.#connection.transaction(() =>
        this.#updateNodeInTransaction(id, expectedRevision, patch, updatedAt),
      );
    });
  }

  #updateNodeInTransaction(
    id: NodeId,
    expectedRevision: Revision,
    patch: NodeUpdate,
    updatedAt: IsoTimestamp,
  ): NodeRecord {
    requireUuid('id', id);
    requireRevision('expectedRevision', expectedRevision);
    requireTimestamp('updatedAt', updatedAt);
    const currentResult = this.getNode(id);
    if (!currentResult.ok) throw currentResult.error;
    const current = currentResult.value;
    if (current === null) {
      throw appError('INVALID_REQUEST', { field: 'nodeId', reason: 'schema_invalid' });
    }
    if (current.revision !== expectedRevision) {
      conflictRevision('node', expectedRevision, current.revision);
    }
    const merged: NodeRecord = {
      ...current,
      ...patch,
      revision: (current.revision + 1) as Revision,
      updatedAt,
    };
    validateNode(merged);
    const changes = this.#connection.changes(
      `UPDATE nodes SET
        native_fork_ref_json = ?, title = ?, goal = ?, constraints_json = ?,
        phase = ?, health = ?, archived_at = ?, resume_phase = ?, failed_from = ?,
        implementation_mode_override = ?, acceptance_mode_override = ?,
        revision = ?, updated_at = ?
       WHERE id = ? AND revision = ?`,
      writeJsonColumn(merged.nativeForkRef, jsonValueSchema.nullable(), 'workflow'),
      merged.title,
      merged.goal,
      writeJsonColumn(merged.constraints, stringListSchema, 'workflow'),
      merged.phase,
      merged.health,
      merged.archivedAt,
      merged.resumePhase,
      merged.failedFrom,
      merged.implementationModeOverride,
      merged.acceptanceModeOverride,
      merged.revision,
      merged.updatedAt,
      id,
      expectedRevision,
    );
    if (changes === 0) {
      const latest = this.getNode(id);
      if (latest.ok && latest.value !== null) {
        conflictRevision('node', expectedRevision, latest.value.revision);
      }
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
    }
    const updated = this.getNode(id);
    if (!updated.ok) throw updated.error;
    if (updated.value === null) {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
    }
    return updated.value;
  }

  updateNodeWithAudit(
    id: NodeId,
    expectedRevision: Revision,
    patch: NodeUpdate,
    updatedAt: IsoTimestamp,
    audit: AuditEventRecord,
  ): AppResult<{ readonly node: NodeRecord; readonly audit: AuditEventRecord }> {
    return guard('workflow', () =>
      this.#connection.transaction(() => {
        const node = this.#updateNodeInTransaction(id, expectedRevision, patch, updatedAt);
        if (audit.workflowId !== node.workflowId) {
          throw appError('INVALID_REQUEST', {
            field: 'audit.workflowId',
            reason: 'schema_invalid',
          });
        }
        const storedAudit = insertAuditEventRow(this.#connection, audit);
        return { node, audit: storedAudit };
      }),
    );
  }

  bindNodeNativeSession(
    id: NodeId,
    nativeSessionId: NativeSessionId,
    expectedRevision: Revision,
    updatedAt: IsoTimestamp,
  ): AppResult<NodeRecord> {
    return guard('workflow', () => {
      requireUuid('id', id);
      requireField(isNativeSessionId(nativeSessionId), 'nativeSessionId');
      requireRevision('expectedRevision', expectedRevision);
      requireTimestamp('updatedAt', updatedAt);
      return this.#connection.transaction(() => {
        const currentResult = this.getNode(id);
        if (!currentResult.ok) throw currentResult.error;
        const current = currentResult.value;
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'nodeId', reason: 'schema_invalid' });
        }
        if (current.revision !== expectedRevision) {
          conflictRevision('node', expectedRevision, current.revision);
        }
        const bound = bindNativeSession(current, nativeSessionId);
        if (!bound.ok) throw bound.error;
        if (current.nativeSessionId === nativeSessionId) return current;
        try {
          const changes = this.#connection.changes(
            `UPDATE nodes SET native_session_id = ?, revision = revision + 1, updated_at = ?
             WHERE id = ? AND revision = ? AND native_session_id IS NULL AND phase = 'provisioning'`,
            nativeSessionId,
            updatedAt,
            id,
            expectedRevision,
          );
          if (changes === 0) {
            const latest = this.getNode(id);
            if (latest.ok && latest.value !== null) {
              conflictRevision('node', expectedRevision, latest.value.revision);
            }
            throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
          }
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            throw appError('NATIVE_SESSION_ALREADY_BOUND', { nativeSessionId }, error);
          }
          throw error;
        }
        const updated = this.getNode(id);
        if (!updated.ok) throw updated.error;
        if (updated.value === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
        }
        return updated.value;
      });
    });
  }

  appendSnapshot(record: SnapshotRecord): AppResult<SnapshotRecord> {
    return guard('workflow', () => {
      requireUuid('id', record.id);
      requireUuid('nodeId', record.nodeId);
      requireField(includesValue(SNAPSHOT_RECORD_TYPES, record.type), 'type');
      requireRevision('nodeRevision', record.nodeRevision);
      requireField(/^[0-9a-f]{64}$/.test(record.hash), 'hash');
      requireTimestamp('createdAt', record.createdAt);
      const payloadJson = writeJsonColumn(record.payload, jsonValueSchema, 'workflow');
      this.#connection.run(
        `INSERT INTO snapshots (id, node_id, type, node_revision, payload_json, hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        record.id,
        record.nodeId,
        record.type,
        record.nodeRevision,
        payloadJson,
        record.hash,
        record.createdAt,
      );
      const stored = this.getSnapshot(record.id);
      if (!stored.ok) throw stored.error;
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
      }
      return stored.value;
    });
  }

  getSnapshot(id: SnapshotId): AppResult<SnapshotRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id);
      const row = this.#connection.get('SELECT * FROM snapshots WHERE id = ?', id);
      return row === undefined ? null : this.#snapshotFromRow(row);
    });
  }

  listSnapshotsByNode(nodeId: NodeId): AppResult<readonly SnapshotRecord[]> {
    return guard('workflow', () => {
      requireUuid('nodeId', nodeId);
      return this.#connection
        .all('SELECT * FROM snapshots WHERE node_id = ? ORDER BY created_at ASC, id ASC', nodeId)
        .map((row) => this.#snapshotFromRow(row));
    });
  }

  appendAuditEvent(record: AuditEventRecord): AppResult<AuditEventRecord> {
    return guard('workflow', () => insertAuditEventRow(this.#connection, record));
  }

  listAuditEvents(workflowId: WorkflowId): AppResult<readonly AuditEventRecord[]> {
    return guard('workflow', () => {
      requireUuid('workflowId', workflowId);
      return this.#connection
        .all('SELECT * FROM audit_events WHERE workflow_id = ? ORDER BY timestamp ASC, id ASC', workflowId)
        .map((row) => this.#auditFromRow(row));
    });
  }
}
