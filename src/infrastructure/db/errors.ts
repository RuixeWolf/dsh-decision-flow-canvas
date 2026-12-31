import { AppError, appError } from '../../shared/errors/index.js'
import type {
  CandidateGroupInvalidReason,
  DatabaseCorruptReason,
  DatabaseKind,
  ImmutableRelationField,
  LineageInvalidReason,
} from '../../shared/vocabulary.js'
import {
  CANDIDATE_GROUP_INVALID_REASONS,
  IMMUTABLE_RELATION_FIELDS,
  includesValue,
  LINEAGE_INVALID_REASONS,
} from '../../shared/vocabulary.js'

interface SqliteErrorShape {
  readonly code?: unknown
  readonly errcode?: unknown
  readonly errstr?: unknown
  readonly message?: unknown
}

function asShape(error: unknown): SqliteErrorShape {
  return typeof error === 'object' && error !== null ? (error as SqliteErrorShape) : {}
}

function primarySqliteCode(error: SqliteErrorShape): number | null {
  if (typeof error.errcode === 'number' && Number.isSafeInteger(error.errcode)) {
    return error.errcode & 0xff
  }
  return null
}

function messageOf(error: SqliteErrorShape): string {
  return [error.message, error.errstr]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
}

function corrupt(
  databaseKind: DatabaseKind,
  reason: DatabaseCorruptReason,
  cause?: unknown
): AppError {
  return appError('DATABASE_CORRUPT', { databaseKind, reason }, cause)
}

/**
 * Converts raw node:sqlite failures into stable application errors. Trigger
 * markers are intentionally narrow machine tokens raised by our migrations.
 */
export function mapSqliteError(error: unknown, databaseKind: DatabaseKind): AppError {
  if (error instanceof AppError) return error
  const shape = asShape(error)
  const primary = primarySqliteCode(shape)
  const message = messageOf(shape)

  if (primary === 5) {
    return appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }, error)
  }
  if (primary === 6) {
    return appError('PERSISTENCE_BUSY', { reason: 'sqlite_locked' }, error)
  }
  if (primary === 11 || primary === 26) {
    return corrupt(databaseKind, 'unreadable', error)
  }

  const marker = /^([A-Z_]+)(?::([^\s]+))?/.exec(message)
  const token = marker?.[1]
  const detail = marker?.[2]
  if (token === 'RELATION_IMMUTABLE' && includesValue(IMMUTABLE_RELATION_FIELDS, detail)) {
    return appError('RELATION_IMMUTABLE', { field: detail as ImmutableRelationField }, error)
  }
  if (token === 'LINEAGE_INVALID' && includesValue(LINEAGE_INVALID_REASONS, detail)) {
    return appError('LINEAGE_INVALID', { reason: detail as LineageInvalidReason }, error)
  }
  if (
    token === 'CANDIDATE_GROUP_INVALID' &&
    includesValue(CANDIDATE_GROUP_INVALID_REASONS, detail)
  ) {
    return appError(
      'CANDIDATE_GROUP_INVALID',
      { reason: detail as CandidateGroupInvalidReason },
      error
    )
  }
  if (token === 'APPEND_ONLY_VIOLATION') {
    return appError(
      'INVALID_REQUEST',
      { field: detail === 'audit_events' ? 'audit_events' : 'snapshots', reason: 'append_only' },
      error
    )
  }
  if (token === 'INVALID_REQUEST' && detail === 'revision') {
    return appError('INVALID_REQUEST', { field: 'revision', reason: 'schema_invalid' }, error)
  }
  if (message.includes('FOREIGN KEY constraint failed')) {
    return appError('LINEAGE_INVALID', { reason: 'dangling_reference' }, error)
  }
  if (
    message.includes('UNIQUE constraint failed') ||
    message.includes('PRIMARY KEY must be unique')
  ) {
    return appError(
      'INVALID_REQUEST',
      { field: 'unique_constraint', reason: 'schema_invalid' },
      error
    )
  }
  if (message.includes('CHECK constraint failed')) {
    return appError(
      'INVALID_REQUEST',
      { field: 'database_constraint', reason: 'schema_invalid' },
      error
    )
  }
  return corrupt(databaseKind, 'unreadable', error)
}

export function isBusyError(error: unknown): boolean {
  const shape = asShape(error)
  const primary = primarySqliteCode(shape)
  return primary === 5 || primary === 6
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof AppError) {
    return isUniqueConstraintError(error.getInternalCause())
  }
  const message = messageOf(asShape(error))
  return (
    message.includes('UNIQUE constraint failed') || message.includes('PRIMARY KEY must be unique')
  )
}
