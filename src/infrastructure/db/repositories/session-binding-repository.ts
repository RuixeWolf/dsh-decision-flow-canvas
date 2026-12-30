import type { SessionBindingRepository } from '../../../application/persistence/repositories.js';
import type {
  BindingRegistryState,
  CommitSessionBindingInput,
  ReserveSessionBindingInput,
  SessionBindingRecord,
} from '../../../application/persistence/models.js';
import { AppError, appError, type AppResult } from '../../../shared/errors/index.js';
import {
  isNativeSessionId,
  type IsoTimestamp,
  type NativeSessionId,
  type NodeId,
  type WorkflowId,
} from '../../../shared/ids.js';
import type { SqliteConnection } from '../connection.js';
import { isUniqueConstraintError } from '../errors.js';
import {
  conflictRevision,
  guard,
  requireField,
  requireRevision,
  requireTimestamp,
  requireUuid,
} from './repo-helpers.js';
import {
  parseBindingRegistryStateRow,
  parseSessionBindingRow,
} from './row-mapping.js';

function validateReserve(input: ReserveSessionBindingInput): void {
  requireField(isNativeSessionId(input.nativeSessionId), 'nativeSessionId');
  requireUuid('workflowId', input.workflowId);
  requireUuid('nodeId', input.nodeId);
  requireUuid('operationId', input.operationId);
  requireTimestamp('createdAt', input.createdAt);
}

export class SqliteSessionBindingRepository implements SessionBindingRepository {
  readonly #connection: SqliteConnection;

  constructor(connection: SqliteConnection) {
    this.#connection = connection;
  }

  #getByNative(nativeSessionId: NativeSessionId): SessionBindingRecord | null {
    const row = this.#connection.get(
      'SELECT * FROM session_bindings WHERE native_session_id = ?',
      nativeSessionId,
    );
    return row === undefined ? null : parseSessionBindingRow(row);
  }

  #getByNode(workflowId: WorkflowId, nodeId: NodeId): SessionBindingRecord | null {
    const row = this.#connection.get(
      'SELECT * FROM session_bindings WHERE workflow_id = ? AND node_id = ?',
      workflowId,
      nodeId,
    );
    return row === undefined ? null : parseSessionBindingRow(row);
  }

  reserve(input: ReserveSessionBindingInput): AppResult<SessionBindingRecord> {
    return guard('global', () => {
      validateReserve(input);
      return this.#connection.transaction(() => {
        const existingNative = this.#getByNative(input.nativeSessionId);
        if (existingNative !== null) {
          if (
            existingNative.workflowId === input.workflowId &&
            existingNative.nodeId === input.nodeId &&
            existingNative.operationId === input.operationId
          ) {
            return existingNative;
          }
          throw appError('NATIVE_SESSION_ALREADY_BOUND', {
            nativeSessionId: input.nativeSessionId,
          });
        }
        const existingNode = this.#getByNode(input.workflowId, input.nodeId);
        if (existingNode !== null) {
          throw appError('NATIVE_SESSION_ALREADY_BOUND', {
            nativeSessionId: input.nativeSessionId,
          });
        }
        try {
          this.#connection.run(
            `INSERT INTO session_bindings (
              native_session_id, workflow_id, node_id, operation_id, state,
              revision, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'reserved', 0, ?, ?)`,
            input.nativeSessionId,
            input.workflowId,
            input.nodeId,
            input.operationId,
            input.createdAt,
            input.createdAt,
          );
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            const racedNative = this.#getByNative(input.nativeSessionId);
            if (
              racedNative !== null &&
              racedNative.workflowId === input.workflowId &&
              racedNative.nodeId === input.nodeId &&
              racedNative.operationId === input.operationId
            ) {
              return racedNative;
            }
            throw appError(
              'NATIVE_SESSION_ALREADY_BOUND',
              { nativeSessionId: input.nativeSessionId },
              error,
            );
          }
          throw error;
        }
        const stored = this.#getByNative(input.nativeSessionId);
        if (stored === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' });
        }
        return stored;
      });
    });
  }

  get(nativeSessionId: NativeSessionId): AppResult<SessionBindingRecord | null> {
    return guard('global', () => {
      requireField(isNativeSessionId(nativeSessionId), 'nativeSessionId');
      return this.#getByNative(nativeSessionId);
    });
  }

  findByNode(workflowId: WorkflowId, nodeId: NodeId): AppResult<SessionBindingRecord | null> {
    return guard('global', () => {
      requireUuid('workflowId', workflowId);
      requireUuid('nodeId', nodeId);
      return this.#getByNode(workflowId, nodeId);
    });
  }

  list(): AppResult<readonly SessionBindingRecord[]> {
    return guard('global', () =>
      this.#connection
        .all('SELECT * FROM session_bindings ORDER BY created_at ASC, native_session_id ASC')
        .map((row) => parseSessionBindingRow(row)),
    );
  }

  commit(input: CommitSessionBindingInput): AppResult<SessionBindingRecord> {
    return guard('global', () => {
      requireField(isNativeSessionId(input.nativeSessionId), 'nativeSessionId');
      requireUuid('operationId', input.operationId);
      requireRevision('expectedRevision', input.expectedRevision);
      requireTimestamp('updatedAt', input.updatedAt);
      return this.#connection.transaction(() => {
        const current = this.#getByNative(input.nativeSessionId);
        if (current === null) {
          throw appError('INVALID_REQUEST', { field: 'nativeSessionId', reason: 'schema_invalid' });
        }
        if (current.operationId !== input.operationId) {
          throw appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' });
        }
        if (current.revision !== input.expectedRevision) {
          conflictRevision('session_binding', input.expectedRevision, current.revision);
        }
        if (current.state === 'committed') return current;
        const changes = this.#connection.changes(
          `UPDATE session_bindings
           SET state = 'committed', revision = revision + 1, updated_at = ?
           WHERE native_session_id = ? AND operation_id = ? AND state = 'reserved' AND revision = ?`,
          input.updatedAt,
          input.nativeSessionId,
          input.operationId,
          input.expectedRevision,
        );
        if (changes === 0) {
          const latest = this.#getByNative(input.nativeSessionId);
          if (latest === null) {
            throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' });
          }
          conflictRevision('session_binding', input.expectedRevision, latest.revision);
        }
        const updated = this.#getByNative(input.nativeSessionId);
        if (updated === null) {
          throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' });
        }
        return updated;
      });
    });
  }

  replaceAll(input: {
    readonly bindings: readonly ReserveSessionBindingInput[];
    readonly updatedAt: IsoTimestamp;
  }): AppResult<void> {
    return guard('global', () => {
      requireTimestamp('updatedAt', input.updatedAt);
      const nativeIds = new Set<string>();
      const nodeKeys = new Set<string>();
      for (const binding of input.bindings) {
        validateReserve(binding);
        const nodeKey = `${binding.workflowId}:${binding.nodeId}`;
        if (nativeIds.has(binding.nativeSessionId) || nodeKeys.has(nodeKey)) {
          throw appError('NATIVE_SESSION_ALREADY_BOUND', {
            nativeSessionId: binding.nativeSessionId,
          });
        }
        nativeIds.add(binding.nativeSessionId);
        nodeKeys.add(nodeKey);
      }
      this.#connection.transaction(() => {
        this.#connection.run('DELETE FROM session_bindings');
        for (const binding of input.bindings) {
          try {
            this.#connection.run(
              `INSERT INTO session_bindings (
                native_session_id, workflow_id, node_id, operation_id, state,
                revision, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'committed', 0, ?, ?)`,
              binding.nativeSessionId,
              binding.workflowId,
              binding.nodeId,
              binding.operationId,
              binding.createdAt,
              input.updatedAt,
            );
          } catch (error) {
            if (error instanceof AppError) throw error;
            if (isUniqueConstraintError(error)) {
              throw appError(
                'NATIVE_SESSION_ALREADY_BOUND',
                { nativeSessionId: binding.nativeSessionId },
                error,
              );
            }
            throw error;
          }
        }
      });
    });
  }

  getRegistryState(): AppResult<BindingRegistryState> {
    return guard('global', () => {
      const row = this.#connection.get('SELECT * FROM binding_registry_state WHERE id = 1');
      if (row === undefined) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' });
      }
      return parseBindingRegistryStateRow(row);
    });
  }

  setRegistryState(
    state: BindingRegistryState,
    updatedAt: IsoTimestamp,
  ): AppResult<BindingRegistryState> {
    return guard('global', () => {
      requireField(typeof state.complete === 'boolean', 'complete');
      requireField(
        Number.isSafeInteger(state.missingRoots) && state.missingRoots >= 0,
        'missingRoots',
      );
      requireTimestamp('updatedAt', updatedAt);
      const changes = this.#connection.changes(
        `UPDATE binding_registry_state
         SET complete = ?, missing_roots = ?, updated_at = ?
         WHERE id = 1`,
        state.complete ? 1 : 0,
        state.missingRoots,
        updatedAt,
      );
      if (changes === 0) {
        throw appError('DATABASE_CORRUPT', { databaseKind: 'global', reason: 'unreadable' });
      }
      return { complete: state.complete, missingRoots: state.missingRoots };
    });
  }
}
