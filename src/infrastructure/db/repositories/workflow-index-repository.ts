import type { WorkflowIndexRecord } from '../../../application/persistence/models.js'
import type { WorkflowIndexRepository } from '../../../application/persistence/repositories.js'
import { appError, type AppResult } from '../../../shared/errors/index.js'
import type { IsoTimestamp, WorkflowId } from '../../../shared/ids.js'
import { includesValue, WORKFLOW_LIFECYCLES } from '../../../shared/vocabulary.js'
import type { SqliteConnection } from '../connection.js'
import { isUniqueConstraintError } from '../errors.js'
import { guard, requireField, requireText, requireTimestamp, requireUuid } from './repo-helpers.js'
import { parseWorkflowIndexRow, type RawRow } from './row-mapping.js'

function validateRecord(record: WorkflowIndexRecord): void {
  requireUuid('workflowId', record.workflowId)
  requireText('workspaceId', record.workspaceId, false, 256)
  requireText('rootPath', record.rootPath, false, 2000)
  requireText('pathKey', record.pathKey, false, 2000)
  if (record.labelCache !== null) requireText('labelCache', record.labelCache, true, 1000)
  requireField(
    record.lifecycleCache === null || includesValue(WORKFLOW_LIFECYCLES, record.lifecycleCache),
    'lifecycleCache'
  )
  if (record.modifiedAtCache !== null) requireTimestamp('modifiedAtCache', record.modifiedAtCache)
  if (record.lastOpenedAt !== null) requireTimestamp('lastOpenedAt', record.lastOpenedAt)
  requireTimestamp('updatedAt', record.updatedAt)
}

export class SqliteWorkflowIndexRepository implements WorkflowIndexRepository {
  readonly #connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.#connection = connection
  }

  #map(row: RawRow): WorkflowIndexRecord {
    return parseWorkflowIndexRow(row)
  }

  upsert(record: WorkflowIndexRecord): AppResult<WorkflowIndexRecord> {
    return guard('global', () => {
      validateRecord(record)
      try {
        this.#connection.run(
          `INSERT INTO workflow_index (
            workflow_id, workspace_id, root_path, path_key, label_cache,
            lifecycle_cache, modified_at_cache, last_opened_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(workflow_id) DO UPDATE SET
            workspace_id = excluded.workspace_id,
            root_path = excluded.root_path,
            path_key = excluded.path_key,
            label_cache = excluded.label_cache,
            lifecycle_cache = excluded.lifecycle_cache,
            modified_at_cache = excluded.modified_at_cache,
            last_opened_at = excluded.last_opened_at,
            updated_at = excluded.updated_at`,
          record.workflowId,
          record.workspaceId,
          record.rootPath,
          record.pathKey,
          record.labelCache,
          record.lifecycleCache,
          record.modifiedAtCache,
          record.lastOpenedAt,
          record.updatedAt
        )
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw appError(
            'INVALID_REQUEST',
            { field: 'workflow_index.rootPath', reason: 'schema_invalid' },
            error
          )
        }
        throw error
      }
      const stored = this.get(record.workflowId)
      if (!stored.ok) throw stored.error
      if (stored.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
      }
      return stored.value
    })
  }

  get(workflowId: WorkflowId): AppResult<WorkflowIndexRecord | null> {
    return guard('global', () => {
      requireUuid('workflowId', workflowId)
      const row = this.#connection.get(
        'SELECT * FROM workflow_index WHERE workflow_id = ?',
        workflowId
      )
      return row === undefined ? null : this.#map(row)
    })
  }

  findByPathKey(pathKey: string): AppResult<WorkflowIndexRecord | null> {
    return guard('global', () => {
      requireText('pathKey', pathKey, false, 2000)
      const row = this.#connection.get('SELECT * FROM workflow_index WHERE path_key = ?', pathKey)
      return row === undefined ? null : this.#map(row)
    })
  }

  list(): AppResult<readonly WorkflowIndexRecord[]> {
    return guard('global', () =>
      this.#connection
        .all('SELECT * FROM workflow_index ORDER BY updated_at DESC, workflow_id ASC')
        .map((row) => this.#map(row))
    )
  }

  updateCache(
    workflowId: WorkflowId,
    cache: {
      readonly labelCache: string | null
      readonly lifecycleCache: WorkflowIndexRecord['lifecycleCache']
      readonly modifiedAtCache: WorkflowIndexRecord['modifiedAtCache']
      readonly lastOpenedAt: IsoTimestamp | null
    },
    updatedAt: IsoTimestamp
  ): AppResult<WorkflowIndexRecord> {
    return guard('global', () => {
      requireUuid('workflowId', workflowId)
      if (cache.labelCache !== null) requireText('labelCache', cache.labelCache, true, 1000)
      requireField(
        cache.lifecycleCache === null || includesValue(WORKFLOW_LIFECYCLES, cache.lifecycleCache),
        'lifecycleCache'
      )
      if (cache.modifiedAtCache !== null) requireTimestamp('modifiedAtCache', cache.modifiedAtCache)
      if (cache.lastOpenedAt !== null) requireTimestamp('lastOpenedAt', cache.lastOpenedAt)
      requireTimestamp('updatedAt', updatedAt)
      const changes = this.#connection.changes(
        `UPDATE workflow_index
         SET label_cache = ?, lifecycle_cache = ?, modified_at_cache = ?, last_opened_at = ?, updated_at = ?
         WHERE workflow_id = ?`,
        cache.labelCache,
        cache.lifecycleCache,
        cache.modifiedAtCache,
        cache.lastOpenedAt,
        updatedAt,
        workflowId
      )
      if (changes === 0) {
        throw appError('INVALID_REQUEST', { field: 'workflowId', reason: 'schema_invalid' })
      }
      const updated = this.get(workflowId)
      if (!updated.ok) throw updated.error
      if (updated.value === null) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' })
      }
      return updated.value
    })
  }
}
