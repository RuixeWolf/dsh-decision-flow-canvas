import type {
  CreateWorkflowCreationInput,
  TransitionWorkflowCreationInput,
  UpdateWorkflowCreationEvidenceInput,
  WorkflowCreationRecord,
} from '../../../application/persistence/models.js'
import type { WorkflowCreationRepository } from '../../../application/persistence/repositories.js'
import {
  errorDtoSchema,
  workflowCreationPayloadSchema,
  workflowCreationResultSchema,
} from '../../../shared/dto/index.js'
import { appError, type AppResult } from '../../../shared/errors/index.js'
import { isUuid, type Revision, type WorkflowId } from '../../../shared/ids.js'
import {
  includesValue,
  WORKFLOW_CREATION_STATES,
  type WorkflowCreationState,
} from '../../../shared/vocabulary.js'
import type { SqliteConnection } from '../connection.js'
import { isUniqueConstraintError } from '../errors.js'
import {
  conflictRevision,
  guard,
  requireField,
  requireRevision,
  requireText,
  requireTimestamp,
  requireUuid,
} from './repo-helpers.js'
import { parseWorkflowCreationRow, writeJsonColumn } from './row-mapping.js'

const ALLOWED_CREATION_TRANSITIONS: Readonly<
  Record<WorkflowCreationState, readonly WorkflowCreationState[]>
> = {
  draft: ['pending', 'failed'],
  pending: ['publishing', 'succeeded', 'failed', 'recovery_required'],
  publishing: ['succeeded', 'failed', 'recovery_required'],
  recovery_required: ['pending', 'publishing', 'succeeded', 'failed'],
  failed: ['pending'],
  succeeded: [],
}

function validateCreate(input: CreateWorkflowCreationInput): void {
  requireUuid('token', input.token)
  requireText('idempotencyKey', input.idempotencyKey, false, 200)
  requireText('requestDigest', input.requestDigest, false, 64)
  requireField(/^[0-9a-f]{64}$/.test(input.requestDigest), 'requestDigest')
  requireUuid('workflowId', input.workflowId)
  requireText('workspaceId', input.workspaceId, false, 256)
  requireText('rootPath', input.rootPath, false, 2000)
  requireText('pathKey', input.pathKey, false, 2000)
  requireTimestamp('createdAt', input.createdAt)
}

export class SqliteWorkflowCreationRepository implements WorkflowCreationRepository {
  readonly #connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.#connection = connection
  }

  #byTokenRaw(token: string): WorkflowCreationRecord | null {
    const row = this.#connection.get('SELECT * FROM workflow_creations WHERE token = ?', token)
    return row === undefined ? null : parseWorkflowCreationRow(row)
  }

  #byKeyRaw(key: string): WorkflowCreationRecord | null {
    const row = this.#connection.get(
      'SELECT * FROM workflow_creations WHERE idempotency_key = ?',
      key
    )
    return row === undefined ? null : parseWorkflowCreationRow(row)
  }

  #byPathKeyRaw(pathKey: string): WorkflowCreationRecord | null {
    const row = this.#connection.get('SELECT * FROM workflow_creations WHERE path_key = ?', pathKey)
    return row === undefined ? null : parseWorkflowCreationRow(row)
  }

  createOrGet(
    input: CreateWorkflowCreationInput
  ): AppResult<{ readonly record: WorkflowCreationRecord; readonly created: boolean }> {
    return guard('global', () => {
      validateCreate(input)
      const payloadJson = writeJsonColumn(input.payload, workflowCreationPayloadSchema, 'global')
      return this.#connection.transaction(() => {
        const existing = this.#byKeyRaw(input.idempotencyKey)
        if (existing !== null) {
          if (existing.requestDigest !== input.requestDigest) {
            throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
              existingOperationId: existing.workflowId,
            })
          }
          return { record: existing, created: false }
        }
        try {
          this.#connection.run(
            `INSERT INTO workflow_creations (
              token, idempotency_key, request_digest, workflow_id, workspace_id,
              root_path, path_key, payload_json, state, revision, result_json,
              error_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, NULL, NULL, ?, ?)`,
            input.token,
            input.idempotencyKey,
            input.requestDigest,
            input.workflowId,
            input.workspaceId,
            input.rootPath,
            input.pathKey,
            payloadJson,
            input.createdAt,
            input.createdAt
          )
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            const raced = this.#byKeyRaw(input.idempotencyKey)
            if (raced !== null) {
              if (raced.requestDigest !== input.requestDigest) {
                throw appError('OPERATION_IDEMPOTENCY_CONFLICT', {
                  existingOperationId: raced.workflowId,
                })
              }
              return { record: raced, created: false }
            }
            const samePath = this.#byPathKeyRaw(input.pathKey)
            if (samePath !== null) {
              throw appError('DESTINATION_EXISTS', { targetPathKey: input.pathKey }, error)
            }
            throw appError(
              'INVALID_REQUEST',
              { field: 'workflowCreation', reason: 'schema_invalid' },
              error
            )
          }
          throw error
        }
        const created = this.#byTokenRaw(input.token)
        if (created === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
        }
        return { record: created, created: true }
      })
    })
  }

  getByToken(token: string): AppResult<WorkflowCreationRecord | null> {
    return guard('global', () => {
      if (!isUuid(token)) return null
      return this.#byTokenRaw(token)
    })
  }

  getByIdempotencyKey(key: string): AppResult<WorkflowCreationRecord | null> {
    return guard('global', () => {
      requireText('idempotencyKey', key, false, 200)
      return this.#byKeyRaw(key)
    })
  }

  getByPathKey(pathKey: string): AppResult<WorkflowCreationRecord | null> {
    return guard('global', () => {
      requireText('pathKey', pathKey, false, 2000)
      return this.#byPathKeyRaw(pathKey)
    })
  }

  list(): AppResult<readonly WorkflowCreationRecord[]> {
    return guard('global', () =>
      this.#connection
        .all('SELECT * FROM workflow_creations ORDER BY created_at ASC, token ASC')
        .map((row) => parseWorkflowCreationRow(row))
    )
  }

  listRecoverable(): AppResult<readonly WorkflowCreationRecord[]> {
    return guard('global', () =>
      this.#connection
        .all(
          `SELECT * FROM workflow_creations
           WHERE state IN ('pending', 'publishing', 'recovery_required')
           ORDER BY created_at ASC, token ASC`
        )
        .map((row) => parseWorkflowCreationRow(row))
    )
  }

  transition(input: TransitionWorkflowCreationInput): AppResult<WorkflowCreationRecord> {
    return guard('global', () => {
      if (!isUuid(input.token)) {
        throw appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' })
      }
      requireRevision('expectedRevision', input.expectedRevision)
      requireTimestamp('updatedAt', input.updatedAt)
      requireField(includesValue(WORKFLOW_CREATION_STATES, input.to), 'state')
      if (input.error !== undefined && input.error !== null) {
        const parsed = errorDtoSchema.safeParse(input.error)
        requireField(parsed.success, 'error')
      }
      const work = (): WorkflowCreationRecord => {
        const current = this.#byTokenRaw(input.token)
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' })
        }
        if (current.revision !== input.expectedRevision) {
          conflictRevision('operation', input.expectedRevision, current.revision)
        }
        if (!ALLOWED_CREATION_TRANSITIONS[current.state].includes(input.to)) {
          throw appError('INVALID_REQUEST', { field: 'state', reason: 'unsupported' })
        }
        let resultJson: string | null
        if (current.result !== null && input.result === undefined) {
          resultJson = writeJsonColumn(current.result, workflowCreationResultSchema, 'global')
        } else if (input.result === undefined) {
          resultJson = null
        } else {
          resultJson = writeJsonColumn(input.result, workflowCreationResultSchema, 'global')
        }
        const error =
          input.error !== undefined
            ? input.error
            : input.to === 'pending' || input.to === 'succeeded'
              ? null
              : current.error
        const errorJson =
          error === null ? null : writeJsonColumn(error, errorDtoSchema as never, 'global')
        const changes = this.#connection.changes(
          `UPDATE workflow_creations
           SET state = ?, revision = revision + 1, result_json = ?, error_json = ?, updated_at = ?
           WHERE token = ? AND revision = ? AND state = ?`,
          input.to,
          resultJson,
          errorJson,
          input.updatedAt,
          input.token,
          input.expectedRevision,
          current.state
        )
        if (changes === 0) {
          const latest = this.#byTokenRaw(input.token)
          if (latest !== null) {
            conflictRevision('operation', input.expectedRevision, latest.revision)
          }
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
        }
        const updated = this.#byTokenRaw(input.token)
        if (updated === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
        }
        return updated
      }
      return this.#connection.isTransaction ? work() : this.#connection.transaction(work)
    })
  }

  delete(token: string): AppResult<void> {
    return guard('global', () => {
      if (!isUuid(token)) {
        throw appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' })
      }
      this.#connection.run('DELETE FROM workflow_creations WHERE token = ?', token)
      return undefined
    })
  }

  updateEvidence(input: UpdateWorkflowCreationEvidenceInput): AppResult<WorkflowCreationRecord> {
    return guard('global', () => {
      if (!isUuid(input.token)) {
        throw appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' })
      }
      requireRevision('expectedRevision', input.expectedRevision)
      requireTimestamp('updatedAt', input.updatedAt)
      if (input.stagingId !== undefined && input.stagingId !== null) {
        requireField(/^stg-[0-9a-f]{32}$/.test(input.stagingId), 'stagingId')
      }
      if (input.publishManifestHash !== undefined && input.publishManifestHash !== null) {
        requireField(/^[0-9a-f]{64}$/.test(input.publishManifestHash), 'publishManifestHash')
      }
      return this.#connection.transaction(() => {
        const current = this.#byTokenRaw(input.token)
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'token', reason: 'schema_invalid' })
        }
        if (current.revision !== input.expectedRevision) {
          conflictRevision('operation', input.expectedRevision, current.revision)
        }
        const stagingId = input.stagingId === undefined ? current.stagingId : input.stagingId
        const publishManifestHash =
          input.publishManifestHash === undefined
            ? current.publishManifestHash
            : input.publishManifestHash
        const changes = this.#connection.changes(
          `UPDATE workflow_creations
           SET staging_id = ?, publish_manifest_hash = ?, revision = revision + 1, updated_at = ?
           WHERE token = ? AND revision = ?`,
          stagingId,
          publishManifestHash,
          input.updatedAt,
          input.token,
          input.expectedRevision
        )
        if (changes === 0) {
          const latest = this.#byTokenRaw(input.token)
          if (latest !== null) {
            conflictRevision('operation', input.expectedRevision, latest.revision)
          }
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
        }
        const updated = this.#byTokenRaw(input.token)
        if (updated === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
        }
        return updated
      })
    })
  }
}

/** Re-exported for callers that only need the branded key type. */
export type WorkflowCreationWorkflowId = WorkflowId
export type WorkflowCreationRevision = Revision
