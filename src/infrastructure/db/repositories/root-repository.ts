import type { NodeRecord } from '../../../application/persistence/models.js'
import type {
  CreateRootIntentInput,
  RootIntentCreation,
  RootIntentRepository,
} from '../../../application/persistence/repositories.js'
import { operationPayloadWrapperSchema, stringListSchema } from '../../../shared/dto/index.js'
import { appError, type AppResult } from '../../../shared/errors/index.js'
import type { WorkflowId } from '../../../shared/ids.js'
import type { SqliteConnection } from '../connection.js'
import { isUniqueConstraintError } from '../errors.js'
import { guard, requireField, requireUuid } from './repo-helpers.js'
import {
  parseCandidateGroupRow,
  parseNodeRow,
  parseOperationRow,
  writeJsonColumn,
  type RawRow,
} from './row-mapping.js'

export class SqliteRootRepository implements RootIntentRepository {
  readonly #connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.#connection = connection
  }

  findRoot(workflowId: WorkflowId): AppResult<NodeRecord | null> {
    return guard('workflow', () => {
      requireUuid('workflowId', workflowId)
      const row = this.#connection.get(
        `SELECT * FROM nodes
         WHERE workflow_id = ? AND parent_node_id IS NULL AND source_node_id IS NULL
         ORDER BY created_at ASC, id ASC LIMIT 1`,
        workflowId
      )
      return row === undefined ? null : parseNodeRow(row)
    })
  }

  createRootIntent(input: CreateRootIntentInput): AppResult<RootIntentCreation> {
    return guard('workflow', () => {
      const { workflowId, group, node, operation } = input
      requireUuid('workflowId', workflowId)
      requireField(operation.kind === 'provision_root', 'kind')
      requireField(operation.nodeId === null, 'nodeId')
      requireField(group.workflowId === workflowId && node.workflowId === workflowId, 'workflowId')
      requireField(group.id === node.groupId, 'groupId')
      requireField(node.parentNodeId === null && node.sourceNodeId === null, 'lineage')
      requireField(operation.workflowId === workflowId, 'workflowId')
      return this.#connection.transaction(() => {
        const existing = this.#connection.get(
          'SELECT * FROM operations WHERE idempotency_key = ?',
          operation.idempotencyKey
        )
        if (existing !== undefined) {
          if (
            existing.request_digest !== operation.requestDigest ||
            existing.kind !== operation.kind ||
            existing.workflow_id !== workflowId ||
            existing.node_id !== null
          ) {
            throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
              existingOperationId: String(existing.id),
            })
          }
          return this.#existingIntent(existing, workflowId)
        }
        const root = this.findRoot(workflowId)
        if (!root.ok) throw root.error
        if (root.value !== null) {
          throw appError('ROOT_ALREADY_EXISTS', { workflowId })
        }
        try {
          this.#insertGroup(group, workflowId)
          this.#insertNode(node, workflowId)
          this.#insertOperation(operation, workflowId)
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            const raced = this.#connection.get(
              'SELECT * FROM operations WHERE idempotency_key = ?',
              operation.idempotencyKey
            )
            if (raced !== undefined) {
              if (
                raced.request_digest !== operation.requestDigest ||
                raced.kind !== operation.kind ||
                raced.workflow_id !== workflowId ||
                raced.node_id !== null
              ) {
                throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                  existingOperationId: String(raced.id),
                })
              }
              return this.#existingIntent(raced, workflowId)
            }
            const racedRoot = this.findRoot(workflowId)
            if (racedRoot.ok && racedRoot.value !== null) {
              throw appError('ROOT_ALREADY_EXISTS', { workflowId }, error)
            }
            throw appError('INVALID_REQUEST', { field: 'root', reason: 'schema_invalid' }, error)
          }
          throw error
        }
        const stored = this.#connection.get('SELECT * FROM operations WHERE id = ?', operation.id)
        if (stored === undefined) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
        }
        return this.#existingIntent(stored, workflowId, true)
      })
    })
  }

  #existingIntent(
    rawOperation: RawRow,
    workflowId: WorkflowId,
    created = false
  ): RootIntentCreation {
    const operation = parseOperationRow(rawOperation)
    const payload = rawOperation.payload_json
    if (typeof payload !== 'string') {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    // Validate wrapper shape via parseOperationRow already; re-derive root node id.
    const parsedWrapper = JSON.parse(payload) as {
      request?: { rootNodeId?: unknown; groupId?: unknown }
    }
    const rootNodeId = parsedWrapper.request?.rootNodeId
    if (typeof rootNodeId !== 'string') {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    const nodeRow = this.#connection.get(
      'SELECT * FROM nodes WHERE id = ? AND workflow_id = ?',
      rootNodeId,
      workflowId
    )
    const groupId = parsedWrapper.request?.groupId
    const groupRow =
      typeof groupId === 'string'
        ? this.#connection.get(
            'SELECT * FROM candidate_groups WHERE id = ? AND workflow_id = ?',
            groupId,
            workflowId
          )
        : undefined
    if (nodeRow === undefined || groupRow === undefined) {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    return {
      created,
      operation,
      group: parseCandidateGroupRow(groupRow),
      node: parseNodeRow(nodeRow),
    }
  }

  #insertGroup(group: CreateRootIntentInput['group'], workflowId: WorkflowId): void {
    this.#connection.run(
      `INSERT INTO candidate_groups (
        id, workflow_id, parent_node_id, stage_id, task_title, preferred_node_id,
        revision, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, ?, NULL, 0, ?, ?)`,
      group.id,
      workflowId,
      group.stageId,
      group.taskTitle,
      group.createdAt,
      group.createdAt
    )
  }

  #insertNode(node: CreateRootIntentInput['node'], workflowId: WorkflowId): void {
    const params = [
      node.id,
      workflowId,
      node.groupId,
      node.stageId,
      null,
      null,
      null,
      null,
      node.title,
      node.goal,
      writeJsonColumn(node.constraints, stringListSchema, 'workflow'),
      node.copyMode,
      node.phase,
      node.health,
      node.archivedAt,
      0,
      node.resumePhase,
      node.failedFrom,
      node.implementationModeOverride,
      node.acceptanceModeOverride,
      node.createdAt,
      node.createdAt,
    ]
    this.#connection.run(
      `INSERT INTO nodes (
        id, workflow_id, group_id, stage_id, parent_node_id, source_node_id,
        native_session_id, native_fork_ref_json, title, goal, constraints_json,
        copy_mode, phase, health, archived_at, revision, resume_phase, failed_from,
        implementation_mode_override, acceptance_mode_override, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...(params as never[])
    )
  }

  #insertOperation(operation: CreateRootIntentInput['operation'], workflowId: WorkflowId): void {
    const payloadJson = writeJsonColumn(
      { request: operation.payload, callMarker: operation.callMarker },
      operationPayloadWrapperSchema,
      'workflow'
    )
    this.#connection.run(
      `INSERT INTO operations (
        id, idempotency_key, kind, workflow_id, node_id, state, revision,
        request_digest, payload_json, result_json, owned_resources_json,
        native_ref, last_error_code, last_error_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, 'pending', 0, ?, ?, NULL, '[]', NULL, NULL, NULL, ?, ?)`,
      operation.id,
      operation.idempotencyKey,
      operation.kind,
      workflowId,
      operation.requestDigest,
      payloadJson,
      operation.createdAt,
      operation.createdAt
    )
  }
}
