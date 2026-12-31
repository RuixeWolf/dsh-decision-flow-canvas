import type {
  AuditEventRecord,
  CreateOperationInput,
  OperationCreation,
  OperationRecord,
  RecordNativeEvidenceInput,
  TransitionOperationInput,
  UpdateOperationResourcesInput,
} from '../../../application/persistence/models.js'
import type { OperationRepository } from '../../../application/persistence/repositories.js'
import { assertOperationTransition } from '../../../domain/operations.js'
import {
  errorDtoSchema,
  jsonValueSchema,
  operationPayloadWrapperSchema,
  operationResourcesSchema,
} from '../../../shared/dto/index.js'
import { appError, type AppResult } from '../../../shared/errors/index.js'
import type { ErrorDto } from '../../../shared/errors/index.js'
import type { OperationId } from '../../../shared/ids.js'
import type { OperationStatus } from '../../../shared/vocabulary.js'
import type { SqliteConnection } from '../connection.js'
import { isUniqueConstraintError } from '../errors.js'
import { insertAuditEventRow } from './audit-write.js'
import {
  conflictRevision,
  guard,
  requireField,
  requireRevision,
  requireText,
  requireTimestamp,
  requireUuid,
} from './repo-helpers.js'
import { parseOperationRow, writeJsonColumn, type RawRow, type ZodLike } from './row-mapping.js'

const OPERATION_KIND_PATTERN = /^[a-z][a-z0-9_]{0,63}$/
const DIGEST_PATTERN = /^[0-9a-f]{64}$/

function validateCreateInput(input: CreateOperationInput): void {
  requireUuid('id', input.id)
  requireText('idempotencyKey', input.idempotencyKey, false, 200)
  requireText('kind', input.kind, false, 64)
  requireField(OPERATION_KIND_PATTERN.test(input.kind), 'kind')
  requireUuid('workflowId', input.workflowId)
  if (input.nodeId !== null) requireUuid('nodeId', input.nodeId)
  requireText('requestDigest', input.requestDigest, false, 64)
  requireField(DIGEST_PATTERN.test(input.requestDigest), 'requestDigest')
  requireText('callMarker', input.callMarker, false, 256)
  requireTimestamp('createdAt', input.createdAt)
}

function serializePayload(input: {
  readonly payload: OperationRecord['payload']
  readonly callMarker: string | null
}): string {
  return writeJsonColumn(
    { request: input.payload, callMarker: input.callMarker },
    operationPayloadWrapperSchema,
    'workflow'
  )
}

export class SqliteOperationRepository implements OperationRepository {
  readonly #connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.#connection = connection
  }

  #map(row: RawRow): OperationRecord {
    return parseOperationRow(row)
  }

  #byKeyRaw(key: string): OperationRecord | null {
    const row = this.#connection.get('SELECT * FROM operations WHERE idempotency_key = ?', key)
    return row === undefined ? null : this.#map(row)
  }

  #byIdRaw(id: OperationId): OperationRecord | null {
    const row = this.#connection.get('SELECT * FROM operations WHERE id = ?', id)
    return row === undefined ? null : this.#map(row)
  }

  #activeByNodeRaw(nodeId: OperationRecord['nodeId']): readonly OperationRecord[] {
    if (nodeId === null) return []
    return this.#connection
      .all(
        `SELECT * FROM operations
         WHERE node_id = ? AND state IN ('pending', 'in_progress', 'recovery_required')
         ORDER BY created_at ASC, id ASC`,
        nodeId
      )
      .map((row) => this.#map(row))
  }

  createOrGet(input: CreateOperationInput): AppResult<OperationCreation> {
    return guard('workflow', () => {
      validateCreateInput(input)
      const payloadJson = serializePayload({ payload: input.payload, callMarker: input.callMarker })
      return this.#connection.transaction(() => {
        const existing = this.#byKeyRaw(input.idempotencyKey)
        if (existing !== null) {
          if (
            existing.requestDigest !== input.requestDigest ||
            existing.kind !== input.kind ||
            existing.workflowId !== input.workflowId ||
            existing.nodeId !== input.nodeId
          ) {
            throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
              existingOperationId: existing.id,
            })
          }
          return { operation: existing, created: false }
        }
        if (input.nodeId !== null) {
          const active = this.#activeByNodeRaw(input.nodeId)
          if (active.length > 0) {
            throw appError('NODE_BUSY', { reason: 'pending_operations' })
          }
        }
        try {
          this.#connection.run(
            `INSERT INTO operations (
              id, idempotency_key, kind, workflow_id, node_id, state, revision,
              request_digest, payload_json, result_json, owned_resources_json,
              native_ref, last_error_code, last_error_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, NULL, '[]', NULL, NULL, NULL, ?, ?)`,
            input.id,
            input.idempotencyKey,
            input.kind,
            input.workflowId,
            input.nodeId,
            input.requestDigest,
            payloadJson,
            input.createdAt,
            input.createdAt
          )
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            const raced = this.#byKeyRaw(input.idempotencyKey)
            if (raced !== null) {
              if (
                raced.requestDigest !== input.requestDigest ||
                raced.kind !== input.kind ||
                raced.workflowId !== input.workflowId ||
                raced.nodeId !== input.nodeId
              ) {
                throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                  existingOperationId: raced.id,
                })
              }
              return { operation: raced, created: false }
            }
            if (input.nodeId !== null && this.#activeByNodeRaw(input.nodeId).length > 0) {
              throw appError('NODE_BUSY', { reason: 'pending_operations' }, error)
            }
            throw appError(
              'INVALID_REQUEST',
              { field: 'operation', reason: 'schema_invalid' },
              error
            )
          }
          throw error
        }
        const created = this.#byIdRaw(input.id)
        if (created === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
        }
        return { operation: created, created: true }
      })
    })
  }

  get(id: OperationId): AppResult<OperationRecord | null> {
    return guard('workflow', () => {
      requireUuid('id', id)
      return this.#byIdRaw(id)
    })
  }

  getByIdempotencyKey(key: string): AppResult<OperationRecord | null> {
    return guard('workflow', () => {
      requireText('idempotencyKey', key, false, 200)
      return this.#byKeyRaw(key)
    })
  }

  transition(input: TransitionOperationInput): AppResult<OperationRecord> {
    return guard('workflow', () =>
      this.#connection.transaction(() => this.#transitionInTransaction(input))
    )
  }

  transitionWithAudit(
    input: TransitionOperationInput,
    audit: AuditEventRecord
  ): AppResult<{ readonly operation: OperationRecord; readonly audit: AuditEventRecord }> {
    return guard('workflow', () =>
      this.#connection.transaction(() => {
        const operation = this.#transitionInTransaction(input)
        if (audit.workflowId !== operation.workflowId) {
          throw appError('INVALID_REQUEST', {
            field: 'audit.workflowId',
            reason: 'schema_invalid',
          })
        }
        const storedAudit = insertAuditEventRow(this.#connection, audit)
        return { operation, audit: storedAudit }
      })
    )
  }

  #transitionInTransaction(input: TransitionOperationInput): OperationRecord {
    requireUuid('operationId', input.operationId)
    requireRevision('expectedRevision', input.expectedRevision)
    requireTimestamp('updatedAt', input.updatedAt)
    requireText('to', input.to, false, 32)
    if (input.result !== undefined) {
      const parsed = jsonValueSchema.safeParse(input.result)
      requireField(parsed.success, 'result')
    }
    if (input.nativeRef !== undefined && input.nativeRef !== null) {
      requireText('nativeRef', input.nativeRef, false, 500)
    }
    if (input.lastError !== undefined && input.lastError !== null) {
      const parsed = errorDtoSchema.safeParse(input.lastError)
      requireField(parsed.success, 'lastError')
    }
    const current = this.#byIdRaw(input.operationId)
    if (current === null) {
      throw appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' })
    }
    if (current.revision !== input.expectedRevision) {
      conflictRevision('operation', input.expectedRevision, current.revision)
    }
    const transition = assertOperationTransition(current.state, input.to)
    if (!transition.ok) throw transition.error
    const result = input.result === undefined ? current.result : input.result
    const nativeRef = input.nativeRef === undefined ? current.nativeRef : input.nativeRef
    const lastError =
      input.lastError === undefined
        ? input.to === 'pending' || input.to === 'in_progress' || input.to === 'succeeded'
          ? null
          : current.lastError
        : input.lastError
    const resultJson = result === null ? null : writeJsonColumn(result, jsonValueSchema, 'workflow')
    const lastErrorJson =
      lastError === null
        ? null
        : writeJsonColumn(lastError, errorDtoSchema as unknown as ZodLike<ErrorDto>, 'workflow')
    const changes = this.#connection.changes(
      `UPDATE operations SET
        state = ?, revision = revision + 1, result_json = ?, native_ref = ?,
        last_error_code = ?, last_error_json = ?, updated_at = ?
       WHERE id = ? AND revision = ? AND state = ?`,
      input.to,
      resultJson,
      nativeRef,
      lastError?.code ?? null,
      lastErrorJson,
      input.updatedAt,
      input.operationId,
      input.expectedRevision,
      current.state
    )
    if (changes === 0) {
      const latest = this.#byIdRaw(input.operationId)
      if (latest === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
      }
      if (latest.revision !== input.expectedRevision) {
        conflictRevision('operation', input.expectedRevision, latest.revision)
      }
      const retry = assertOperationTransition(latest.state, input.to)
      if (!retry.ok) throw retry.error
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    const updated = this.#byIdRaw(input.operationId)
    if (updated === null) {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    return updated
  }

  updateOwnedResources(input: UpdateOperationResourcesInput): AppResult<OperationRecord> {
    return guard('workflow', () =>
      this.#connection.transaction(() => this.#updateOwnedResourcesInTransaction(input))
    )
  }

  updateOwnedResourcesWithAudit(
    input: UpdateOperationResourcesInput,
    audit: AuditEventRecord
  ): AppResult<{ readonly operation: OperationRecord; readonly audit: AuditEventRecord }> {
    return guard('workflow', () =>
      this.#connection.transaction(() => {
        const operation = this.#updateOwnedResourcesInTransaction(input)
        if (audit.workflowId !== operation.workflowId) {
          throw appError('INVALID_REQUEST', {
            field: 'audit.workflowId',
            reason: 'schema_invalid',
          })
        }
        const storedAudit = insertAuditEventRow(this.#connection, audit)
        return { operation, audit: storedAudit }
      })
    )
  }

  #updateOwnedResourcesInTransaction(input: UpdateOperationResourcesInput): OperationRecord {
    requireUuid('operationId', input.operationId)
    requireRevision('expectedRevision', input.expectedRevision)
    requireTimestamp('updatedAt', input.updatedAt)
    const resourcesJson = writeJsonColumn(
      input.ownedResources,
      operationResourcesSchema,
      'workflow'
    )
    const current = this.#byIdRaw(input.operationId)
    if (current === null) {
      throw appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' })
    }
    if (current.revision !== input.expectedRevision) {
      conflictRevision('operation', input.expectedRevision, current.revision)
    }
    const changes = this.#connection.changes(
      `UPDATE operations
       SET owned_resources_json = ?, revision = revision + 1, updated_at = ?
       WHERE id = ? AND revision = ?`,
      resourcesJson,
      input.updatedAt,
      input.operationId,
      input.expectedRevision
    )
    if (changes === 0) {
      const latest = this.#byIdRaw(input.operationId)
      if (latest !== null) {
        conflictRevision('operation', input.expectedRevision, latest.revision)
      }
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    const updated = this.#byIdRaw(input.operationId)
    if (updated === null) {
      throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
    }
    return updated
  }

  recordNativeEvidence(input: RecordNativeEvidenceInput): AppResult<OperationRecord> {
    return guard('workflow', () => {
      requireUuid('operationId', input.operationId)
      requireRevision('expectedRevision', input.expectedRevision)
      requireText('nativeRef', input.nativeRef, false, 256)
      requireTimestamp('updatedAt', input.updatedAt)
      const resourcesJson = writeJsonColumn(
        input.ownedResources,
        operationResourcesSchema,
        'workflow'
      )
      return this.#connection.transaction(() => {
        const current = this.#byIdRaw(input.operationId)
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' })
        }
        if (current.revision !== input.expectedRevision) {
          conflictRevision('operation', input.expectedRevision, current.revision)
        }
        if (current.nativeRef !== null && current.nativeRef !== input.nativeRef) {
          throw appError('RELATION_IMMUTABLE', { field: 'nativeSessionId' })
        }
        const changes = this.#connection.changes(
          `UPDATE operations
           SET native_ref = ?, owned_resources_json = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ? AND (native_ref IS NULL OR native_ref = ?)`,
          input.nativeRef,
          resourcesJson,
          input.updatedAt,
          input.operationId,
          input.expectedRevision,
          input.nativeRef
        )
        if (changes === 0) {
          const latest = this.#byIdRaw(input.operationId)
          if (latest !== null) {
            conflictRevision('operation', input.expectedRevision, latest.revision)
          }
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
        }
        const updated = this.#byIdRaw(input.operationId)
        if (updated === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' })
        }
        return updated
      })
    })
  }

  list(): AppResult<readonly OperationRecord[]> {
    return guard('workflow', () =>
      this.#connection
        .all('SELECT * FROM operations ORDER BY created_at ASC, id ASC')
        .map((row) => this.#map(row))
    )
  }

  listNonTerminal(): AppResult<readonly OperationRecord[]> {
    return guard('workflow', () =>
      this.#connection
        .all(
          `SELECT * FROM operations
           WHERE state IN ('pending', 'in_progress', 'recovery_required')
           ORDER BY created_at ASC, id ASC`
        )
        .map((row) => this.#map(row))
    )
  }

  listActiveByNode(nodeId: OperationRecord['nodeId']): AppResult<readonly OperationRecord[]> {
    return guard('workflow', () => {
      if (nodeId === null) return []
      requireUuid('nodeId', nodeId)
      return this.#activeByNodeRaw(nodeId)
    })
  }

  listByNode(nodeId: OperationRecord['nodeId']): AppResult<readonly OperationRecord[]> {
    return guard('workflow', () => {
      if (nodeId === null) return []
      requireUuid('nodeId', nodeId)
      return this.#connection
        .all('SELECT * FROM operations WHERE node_id = ? ORDER BY created_at ASC, id ASC', nodeId)
        .map((row) => this.#map(row))
    })
  }
}

export const ACTIVE_OPERATION_STATES: readonly OperationStatus[] = [
  'pending',
  'in_progress',
  'recovery_required',
]
