import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  AppError,
  appError,
  ERROR_CODES,
  ERROR_PARAM_KEYS,
  isErrorCode,
  parseErrorDto,
  pathKeyForDisplayPath,
  toErrorDto,
  validateErrorParams,
  type ErrorCode,
  type ErrorParamsMap,
} from '../../src/index.js'
import { testUuid } from '../helpers/fixtures.js'

const SAMPLE_PARAMS: { readonly [C in ErrorCode]: ErrorParamsMap[C] } = {
  INVALID_REQUEST: { field: 'title', reason: 'empty_value' },
  INVALID_TRANSITION: { from: 'completed', to: 'analyzing' },
  RELATION_IMMUTABLE: { field: 'parentNodeId' },
  LINEAGE_INVALID: { reason: 'cycle' },
  CANDIDATE_GROUP_INVALID: { reason: 'preferred_not_member' },
  CONFLICT_REVISION: { entity: 'node', expected: 1, actual: 2 },
  NODE_BUSY: { reason: 'active_run' },
  NODE_UNHEALTHY: { health: 'integrity_mismatch' },
  NODE_NOT_COMPLETED: { phase: 'implementing' },
  NODE_LOCKED: { nodeId: testUuid(1), action: 'revise_decision' },
  HANDOFF_INVALID: { reason: 'stale_revision' },
  DECISION_ANSWER_INVALID: { decisionId: testUuid(2), reason: 'option_not_found' },
  UNRESOLVED_DECISIONS: { count: 2 },
  DECISION_READONLY: { decisionId: testUuid(3) },
  GATE_STALE: { gate: 'acceptance', reason: 'manifest_stale' },
  CAPABILITY_UNAVAILABLE: {
    capability: 'host.safeBoundaryFork',
    operation: 'forkSession',
    reason: 'cut_point_outside_verified_boundary',
  },
  PERMISSION_DENIED: { operation: 'cancel' },
  MISSING_NATIVE_SESSION: { operation: 'readSession', sessionRef: 'session-1' },
  NATIVE_OUTCOME_UNKNOWN: { operation: 'followup', sessionRef: 'session-1' },
  PERSISTENCE_BUSY: { reason: 'sqlite_busy' },
  OPERATION_IDEMPOTENCY_CONFLICT: { existingOperationId: testUuid(4) },
  OPERATION_STATE_INVALID: { from: 'pending', to: 'failed' },
  RECOVERY_REQUIRED: { operationId: testUuid(5), reason: 'unknown_outcome' },
  SCHEMA_VERSION_UNSUPPORTED: { databaseKind: 'workflow', found: 3, supported: 2 },
  MIGRATION_FAILED: { databaseKind: 'workflow', reason: 'backup' },
  MIGRATION_CHECKSUM_MISMATCH: { databaseKind: 'workflow', version: 1 },
  MIGRATION_LOCK_TIMEOUT: { databaseKind: 'global' },
  DATABASE_MISSING: { databaseKind: 'workflow' },
  DATABASE_CORRUPT: { databaseKind: 'workflow', reason: 'integrity_check_failed' },
  NATIVE_SESSION_ALREADY_BOUND: { nativeSessionId: 'session-1' },
  BINDING_REGISTRY_INCOMPLETE: { missingRoots: 2 },
  PATH_UNSAFE: { reason: 'collision' },
  FILE_LINK_UNSAFE: { reason: 'hard_link' },
  FILE_LIMIT_EXCEEDED: { limit: 'single_file_bytes', actual: 65, maximum: 64 },
  FILE_CHANGED: { reason: 'identity_changed' },
  FILE_INTEGRITY_MISMATCH: { reason: 'hash_mismatch' },
  FILE_LOCKED: { reason: 'busy_or_locked' },
  DESTINATION_EXISTS: { targetPathKey: 'artifacts/report.md' },
  CROSS_VOLUME_UNSUPPORTED: { reason: 'device_mismatch' },
  STAGING_OWNERSHIP_INVALID: { reason: 'sidecar_mismatch' },
  FILE_IO_FAILED: { operation: 'rename', reason: 'io_error' },
  WORKFLOW_NOT_FOUND: { workflowId: testUuid(6) },
  NODE_NOT_FOUND: { nodeId: testUuid(7) },
  ROOT_ALREADY_EXISTS: { workflowId: testUuid(8) },
  WORKSPACE_NOT_FOUND: { workspaceId: 'workspace-1' },
  WORKSPACE_NOT_EMPTY: {},
  ROOT_PROVISIONING_FAILED: { stage: 'prepare', reason: 'read-only-not-applied' },
}

function sampleParams<C extends ErrorCode>(code: C): ErrorParamsMap[C] {
  return SAMPLE_PARAMS[code]
}

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

function collectFiles(directory: string, predicate: (path: string) => boolean): string[] {
  const collected: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      collected.push(...collectFiles(fullPath, predicate))
    } else if (predicate(fullPath.replaceAll('\\', '/'))) {
      collected.push(fullPath)
    }
  }
  return collected
}

describe('P1 error catalogue', () => {
  it('contains all 47 error codes with no duplicates', () => {
    expect(ERROR_CODES).toEqual([
      'INVALID_REQUEST',
      'INVALID_TRANSITION',
      'RELATION_IMMUTABLE',
      'LINEAGE_INVALID',
      'CANDIDATE_GROUP_INVALID',
      'CONFLICT_REVISION',
      'NODE_BUSY',
      'NODE_UNHEALTHY',
      'NODE_NOT_COMPLETED',
      'NODE_LOCKED',
      'HANDOFF_INVALID',
      'DECISION_ANSWER_INVALID',
      'UNRESOLVED_DECISIONS',
      'DECISION_READONLY',
      'GATE_STALE',
      'CAPABILITY_UNAVAILABLE',
      'PERMISSION_DENIED',
      'MISSING_NATIVE_SESSION',
      'NATIVE_OUTCOME_UNKNOWN',
      'PERSISTENCE_BUSY',
      'OPERATION_IDEMPOTENCY_CONFLICT',
      'OPERATION_STATE_INVALID',
      'RECOVERY_REQUIRED',
      'SCHEMA_VERSION_UNSUPPORTED',
      'MIGRATION_FAILED',
      'MIGRATION_CHECKSUM_MISMATCH',
      'MIGRATION_LOCK_TIMEOUT',
      'DATABASE_MISSING',
      'DATABASE_CORRUPT',
      'NATIVE_SESSION_ALREADY_BOUND',
      'BINDING_REGISTRY_INCOMPLETE',
      'PATH_UNSAFE',
      'FILE_LINK_UNSAFE',
      'FILE_LIMIT_EXCEEDED',
      'FILE_CHANGED',
      'FILE_INTEGRITY_MISMATCH',
      'FILE_LOCKED',
      'DESTINATION_EXISTS',
      'CROSS_VOLUME_UNSUPPORTED',
      'STAGING_OWNERSHIP_INVALID',
      'FILE_IO_FAILED',
      'WORKFLOW_NOT_FOUND',
      'NODE_NOT_FOUND',
      'ROOT_ALREADY_EXISTS',
      'WORKSPACE_NOT_FOUND',
      'WORKSPACE_NOT_EMPTY',
      'ROOT_PROVISIONING_FAILED',
    ])
    expect(new Set(ERROR_CODES).size).toBe(47)
    for (const code of ERROR_CODES) {
      expect(isErrorCode(code)).toBe(true)
      expect(ERROR_PARAM_KEYS[code].length, code).toBeGreaterThanOrEqual(
        code === 'WORKSPACE_NOT_EMPTY' ? 0 : 1
      )
    }
    expect(isErrorCode('NOT_A_REAL_CODE')).toBe(false)
    expect(isErrorCode('node_busy')).toBe(false)
    expect(isErrorCode(undefined)).toBe(false)
    expect(isErrorCode(42)).toBe(false)
  })

  it('validates typed params for every code and rejects extra, missing or mistyped fields', () => {
    for (const code of ERROR_CODES) {
      const params = sampleParams(code)
      expect(validateErrorParams(code, params), code).toBe(true)
      expect(validateErrorParams(code, { ...params, cause: 'secret' }), `${code}:extra`).toBe(false)
      const keys = Object.keys(params)
      const missing = { ...params } as Record<string, unknown>
      if (keys.length > 0) {
        delete missing[keys[0] as string]
        expect(validateErrorParams(code, missing), `${code}:missing`).toBe(false)
      }
      expect(validateErrorParams(code, null), `${code}:null`).toBe(false)
      expect(validateErrorParams(code, []), `${code}:array`).toBe(false)
    }
    expect(validateErrorParams('NODE_BUSY', { reason: 'something_else' })).toBe(false)
    expect(validateErrorParams('UNKNOWN_CODE' as ErrorCode, {})).toBe(false)
    expect(validateErrorParams('UNKNOWN_CODE' as ErrorCode, { reason: 'active_run' })).toBe(false)
    expect(validateErrorParams('NODE_BUSY', { reason: 7 })).toBe(false)
    expect(
      validateErrorParams('NODE_LOCKED', { nodeId: 'not-a-uuid', action: 'revise_decision' })
    ).toBe(false)
    expect(validateErrorParams('NODE_LOCKED', { nodeId: testUuid(1), action: 'view' })).toBe(false)
    expect(validateErrorParams('UNRESOLVED_DECISIONS', { count: 0 })).toBe(false)
    expect(
      validateErrorParams('CONFLICT_REVISION', { entity: 'node', expected: -1, actual: 1 })
    ).toBe(false)
    expect(
      validateErrorParams('NATIVE_OUTCOME_UNKNOWN', { operation: 'followup', sessionRef: null })
    ).toBe(true)
    expect(
      validateErrorParams('NATIVE_OUTCOME_UNKNOWN', { operation: 'followup', sessionRef: 7 })
    ).toBe(false)
    expect(
      validateErrorParams('MISSING_NATIVE_SESSION', {
        operation: 'readSession',
        sessionRef: 'bad ref',
      })
    ).toBe(false)
    expect(
      validateErrorParams('FILE_LIMIT_EXCEEDED', { limit: 'entries', actual: 2, maximum: 2 })
    ).toBe(false)
    expect(
      validateErrorParams('FILE_LIMIT_EXCEEDED', { limit: 'entries', actual: 3, maximum: 2 })
    ).toBe(true)
    expect(validateErrorParams('DESTINATION_EXISTS', { targetPathKey: '../escape' })).toBe(false)
    expect(validateErrorParams('DESTINATION_EXISTS', { targetPathKey: 'C:/escape' })).toBe(false)
    expect(
      validateErrorParams('FILE_IO_FAILED', { operation: 'rename', reason: 'raw os text' })
    ).toBe(false)
    expect(
      validateErrorParams('CAPABILITY_UNAVAILABLE', {
        capability: 'host.unknown',
        operation: 'forkSession',
        reason: 'capability_not_verified',
      })
    ).toBe(false)
  })

  it('serializes every code through the strict DTO boundary and round-trips JSON', () => {
    for (const code of ERROR_CODES) {
      const error = appError(code, sampleParams(code))
      expect(error).toBeInstanceOf(AppError)
      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('AppError')
      expect(error.message).toBe(code)
      expect(Object.isFrozen(error.params)).toBe(true)
      const dto = toErrorDto(error)
      expect(Object.keys(dto).sort()).toEqual(['code', 'params'])
      expect(dto).toEqual({ code, params: { ...sampleParams(code) } })
      const parsed = parseErrorDto(dto)
      expect(parsed.ok, code).toBe(true)
      if (parsed.ok) {
        expect(parsed.value).toEqual(dto)
        const roundTripped = parseErrorDto(JSON.parse(JSON.stringify(parsed.value)))
        expect(roundTripped).toEqual({ ok: true, value: dto })
      }
      expect(JSON.parse(JSON.stringify(error))).toEqual(dto)
    }
  })

  it('accepts long and Unicode-expanded targetPathKey values within the aligned DTO bound', () => {
    const longKey = 'a'.repeat(400)
    const expandedKey = pathKeyForDisplayPath(
      Array.from({ length: 3 }, () => 'ß'.repeat(200)).join('/')
    )
    expect(expandedKey.length).toBeGreaterThan(1024)
    expect(expandedKey.length).toBeLessThanOrEqual(4096)
    for (const targetPathKey of [longKey, expandedKey, 'b'.repeat(4096)]) {
      const error = appError('DESTINATION_EXISTS', { targetPathKey })
      expect(validateErrorParams(error.code, error.params)).toBe(true)
      expect(parseErrorDto(toErrorDto(error))).toEqual({
        ok: true,
        value: { code: 'DESTINATION_EXISTS', params: { targetPathKey } },
      })
    }
    expect(validateErrorParams('DESTINATION_EXISTS', { targetPathKey: 'b'.repeat(4097) })).toBe(
      false
    )
  })

  it('keeps internal cause references out of DTOs, JSON and error text', () => {
    const secretCause = new Error('SECRET_TOKEN_123 at C:\\Users\\alice\\private.txt')
    secretCause.stack = 'SECRET_STACK_FRAME'
    const error = appError('PERMISSION_DENIED', { operation: 'followup' }, secretCause)
    expect(error.getInternalCause()).toBe(secretCause)
    const dto = toErrorDto(error)
    expect(dto).toEqual({ code: 'PERMISSION_DENIED', params: { operation: 'followup' } })
    expect(JSON.stringify(dto)).not.toContain('SECRET')
    expect(JSON.stringify(error)).not.toContain('SECRET')
    expect(error.message).not.toContain('SECRET')
    expect(Object.keys(error)).not.toContain('cause')
    expect(Object.keys(error)).not.toContain('#internalCause')
    expect(parseErrorDto(dto)).toEqual({ ok: true, value: dto })
  })

  it('rejects unknown error codes and non-DTO error shapes instead of treating them as success', () => {
    const unknown = parseErrorDto({ code: 'UNKNOWN_ERROR_CODE', params: {} })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.error.code).toBe('INVALID_REQUEST')
      expect(unknown.error.params).toEqual({ field: 'code', reason: 'schema_invalid' })
    }
    const causeField = parseErrorDto({
      code: 'NODE_BUSY',
      params: { reason: 'active_run' },
      cause: 'SECRET_CAUSE',
    })
    expect(causeField.ok).toBe(false)
    if (!causeField.ok) {
      expect(causeField.error.code).toBe('INVALID_REQUEST')
      expect(causeField.error.params).toEqual({ field: 'cause', reason: 'schema_invalid' })
      expect(JSON.stringify(causeField.error)).not.toContain('SECRET')
    }
    const causeInParams = parseErrorDto({
      code: 'NODE_BUSY',
      params: { reason: 'active_run', cause: 'SECRET_CAUSE' },
    })
    expect(causeInParams.ok).toBe(false)
    const nestedParams = parseErrorDto({
      code: 'NODE_BUSY',
      params: { reason: { nested: 'SECRET' } },
    })
    expect(nestedParams.ok).toBe(false)
    expect(parseErrorDto(null).ok).toBe(false)
    expect(parseErrorDto('NODE_BUSY').ok).toBe(false)
    expect(parseErrorDto({ code: 'NODE_BUSY' }).ok).toBe(false)
  })

  it('has every error code referenced by this change specs in the catalogue', () => {
    const specFiles = collectFiles(join(PROJECT_ROOT, 'openspec'), (path) => {
      if (!path.endsWith('/spec.md')) return false
      return (
        path.includes('/foundation-safe-files/') ||
        path.includes('/specs/workflow-domain/') ||
        path.includes('/specs/platform-contracts/') ||
        path.includes('/specs/persistence-migration/') ||
        path.includes('/specs/durable-operations/') ||
        path.includes('/specs/safe-file-store/')
      )
    })
    expect(specFiles.length).toBeGreaterThanOrEqual(2)
    const tokenPattern = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g
    const referenced = new Set<string>()
    for (const specFile of specFiles) {
      const source = readFileSync(specFile, 'utf8')
      for (const match of source.matchAll(tokenPattern)) {
        const code = match[0]
        if (code !== undefined) referenced.add(code)
      }
    }
    for (const code of referenced) {
      expect(
        isErrorCode(code),
        `${relative(PROJECT_ROOT, specFileLabel(specFiles))}: ${code}`
      ).toBe(true)
    }
    for (const code of [
      'NATIVE_SESSION_ALREADY_BOUND',
      'OPERATION_IDEMPOTENCY_CONFLICT',
      'CONFLICT_REVISION',
      'HANDOFF_INVALID',
    ]) {
      expect(referenced.has(code), code).toBe(true)
    }
  })
})

function specFileLabel(files: readonly string[]): string {
  return files[0] ?? 'openspec'
}
