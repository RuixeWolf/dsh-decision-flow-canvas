import type { AuditEventRecord } from '../../../application/persistence/models.js';
import { jsonObjectSchema } from '../../../shared/dto/index.js';
import { appError } from '../../../shared/errors/index.js';
import type { SqliteConnection } from '../connection.js';
import {
  requireText,
  requireTimestamp,
  requireUuid,
} from './repo-helpers.js';
import { parseAuditEventRow, writeJsonColumn } from './row-mapping.js';

/** Validates and inserts one audit row; callers own the surrounding transaction. */
export function insertAuditEventRow(
  connection: SqliteConnection,
  record: AuditEventRecord,
): AuditEventRecord {
  requireUuid('id', record.id);
  requireUuid('workflowId', record.workflowId);
  if (record.nodeId !== null) requireUuid('nodeId', record.nodeId);
  if (record.operationId !== null) requireUuid('operationId', record.operationId);
  requireText('actor', record.actor, false, 120);
  requireText('action', record.action, false, 120);
  if (record.beforeRef !== null) requireText('beforeRef', record.beforeRef, true, 500);
  if (record.afterRef !== null) requireText('afterRef', record.afterRef, true, 500);
  requireTimestamp('timestamp', record.timestamp);
  const detailsJson = writeJsonColumn(record.details, jsonObjectSchema, 'workflow');
  connection.run(
    `INSERT INTO audit_events (
      id, workflow_id, node_id, operation_id, actor, action,
      before_ref, after_ref, details_json, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    record.id,
    record.workflowId,
    record.nodeId,
    record.operationId,
    record.actor,
    record.action,
    record.beforeRef,
    record.afterRef,
    detailsJson,
    record.timestamp,
  );
  const row = connection.get('SELECT * FROM audit_events WHERE id = ?', record.id);
  if (row === undefined) {
    throw appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' });
  }
  return parseAuditEventRow(row);
}
