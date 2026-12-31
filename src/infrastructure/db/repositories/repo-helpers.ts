import { appError, type AppResult } from '../../../shared/errors/index.js'
import { isIsoTimestamp, isRevision, isUuid } from '../../../shared/ids.js'
import type { DatabaseKind, RevisionEntity } from '../../../shared/vocabulary.js'
import { mapSqliteError } from '../errors.js'

export function guard<T>(databaseKind: DatabaseKind, work: () => T): AppResult<T> {
  try {
    return { ok: true, value: work() }
  } catch (error) {
    return { ok: false, error: mapSqliteError(error, databaseKind) }
  }
}

export function invalidField(field: string): Error {
  return new Error(field)
}

export function requireField(condition: unknown, field: string): asserts condition {
  if (!condition) {
    throw appError('INVALID_REQUEST', { field, reason: 'schema_invalid' })
  }
}

export function requireUuid(field: string, value: unknown): string {
  requireField(isUuid(value), field)
  return value
}

export function requireRevision(field: string, value: unknown): number {
  requireField(isRevision(value), field)
  return value
}

export function requireTimestamp(field: string, value: unknown): void {
  requireField(isIsoTimestamp(value), field)
}

export function requireText(
  field: string,
  value: unknown,
  allowEmpty = false,
  max = 20000
): string {
  requireField(
    typeof value === 'string' && value.length <= max && (allowEmpty || value.length > 0),
    field
  )
  return value
}

export function conflictRevision(entity: RevisionEntity, expected: number, actual: number): never {
  throw appError('CONFLICT_REVISION', { entity, expected, actual })
}
