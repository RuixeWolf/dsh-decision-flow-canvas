import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  appError,
  CAPABILITY_KEYS,
  CAPABILITY_STATUSES,
  CATALOGS,
  ERROR_CODES,
  ERROR_PARAM_KEYS,
  extractPlaceholders,
  parseCatalogJson,
  requiredMessageKeys,
  resolveLocale,
  translate,
  translateCapabilityName,
  translateCapabilityStatus,
  translateError,
  validateCatalogSet,
  type CatalogSet,
  type ErrorCode,
  type ErrorParamsMap,
  type MessageCatalog,
} from '../../src/index.js'
import { testUuid } from '../helpers/fixtures.js'

const SOURCE_DIR = fileURLToPath(new URL('../../src/shared/i18n/', import.meta.url))
const RAW_ZH = readFileSync(join(SOURCE_DIR, 'zh-CN.json'), 'utf8')
const RAW_EN = readFileSync(join(SOURCE_DIR, 'en.json'), 'utf8')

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

describe('bilingual message catalogs', () => {
  it('parses the real zh-CN and en JSON sources without duplicate or missing keys', () => {
    const zhParsed = parseCatalogJson(RAW_ZH)
    const enParsed = parseCatalogJson(RAW_EN)
    expect(zhParsed.ok).toBe(true)
    expect(enParsed.ok).toBe(true)
    if (!zhParsed.ok || !enParsed.ok) return
    expect(zhParsed.value).toEqual(CATALOGS['zh-CN'])
    expect(enParsed.value).toEqual(CATALOGS.en)
    expect(Object.keys(CATALOGS['zh-CN'])).toEqual(Object.keys(CATALOGS.en))
    expect(validateCatalogSet(CATALOGS)).toEqual([])
    expect(Object.isFrozen(CATALOGS)).toBe(true)
    expect(new Set(requiredMessageKeys()).size).toBe(requiredMessageKeys().length)
  })

  it('rejects duplicate keys and malformed flat catalog fixtures', () => {
    const duplicate = parseCatalogJson('{"a":"first","a":"second"}')
    expect(duplicate.ok).toBe(false)
    if (!duplicate.ok) {
      expect(duplicate.error.some((issue) => issue.includes('duplicate key "a"'))).toBe(true)
    }
    const duplicateWithWhitespace = parseCatalogJson('{\n  "x": "1",\n  "x": "2"\n}')
    expect(duplicateWithWhitespace.ok).toBe(false)

    const invalidSources = [
      '[]',
      '"text"',
      '{"a": 1}',
      '{"a": null}',
      '{"a": "x",}',
      '{"a": "unterminated}',
      '{"a": ""}',
      '{"a": "x"} trailing',
      '{"a" "x"}',
      '{"a": "x" "b": "y"}',
      '{"": "x"}',
      '{"a": "x"',
      '{"a\\q": "x"}',
      '{"a": "line\nbreak"}',
    ]
    for (const source of invalidSources) {
      const parsed = parseCatalogJson(source)
      expect(parsed.ok, source).toBe(false)
    }
    const escaped = parseCatalogJson('{"a":"line\\n\\"quoted\\" {x} 客户"}')
    expect(escaped.ok).toBe(true)
    if (escaped.ok) expect(escaped.value.a).toBe('line\n"quoted" {x} 客户')
    expect(parseCatalogJson('{}')).toEqual({ ok: true, value: {} })
  })

  it('fails validation when any language entry is missing, added or has mismatched placeholders', () => {
    const baseZh = CATALOGS['zh-CN']
    const baseEn = CATALOGS.en

    const missingEn: MessageCatalog = { ...baseEn }
    delete (missingEn as Record<string, string>)['error.INVALID_REQUEST']
    const missingIssues = validateCatalogSet({ 'zh-CN': baseZh, en: missingEn })
    expect(missingIssues.length).toBeGreaterThan(0)
    expect(missingIssues).toContain('en: missing required key "error.INVALID_REQUEST"')
    expect(missingIssues).toContain('en: missing key "error.INVALID_REQUEST" present in zh-CN')

    const missingZh: MessageCatalog = { ...baseZh }
    delete (missingZh as Record<string, string>)['capability.name.host.sessions']
    const missingZhIssues = validateCatalogSet({ 'zh-CN': missingZh, en: baseEn })
    expect(missingZhIssues.length).toBeGreaterThan(0)
    expect(missingZhIssues).toContain('zh-CN: missing required key "capability.name.host.sessions"')

    const extraZh: MessageCatalog = { ...baseZh, 'capability.status.extra': '多余' }
    const extraIssues = validateCatalogSet({ 'zh-CN': extraZh, en: baseEn })
    expect(extraIssues.length).toBeGreaterThan(0)
    expect(extraIssues).toContain('en: missing key "capability.status.extra" present in zh-CN')

    const placeholderMismatch: MessageCatalog = {
      ...baseEn,
      'error.NODE_BUSY': 'Node is busy right now',
    }
    const placeholderIssues = validateCatalogSet({ 'zh-CN': baseZh, en: placeholderMismatch })
    expect(placeholderIssues.length).toBeGreaterThan(0)
    expect(placeholderIssues.some((issue) => issue.includes('error.NODE_BUSY'))).toBe(true)

    const capabilityPlaceholder: MessageCatalog = {
      ...baseEn,
      'capability.status.yes': 'Verified {unexpected}',
    }
    const capabilityIssues = validateCatalogSet({ 'zh-CN': baseZh, en: capabilityPlaceholder })
    expect(capabilityIssues.length).toBeGreaterThan(0)
    expect(capabilityIssues.some((issue) => issue.includes('must not contain placeholders'))).toBe(
      true
    )

    const nonString: CatalogSet = {
      'zh-CN': { ...baseZh, 'capability.status.no': 7 as unknown as string },
      en: baseEn,
    }
    expect(validateCatalogSet(nonString).length).toBeGreaterThan(0)
  })

  it('provides exactly one zh-CN and one en entry for every error code', () => {
    for (const code of ERROR_CODES) {
      const key = `error.${code}`
      expect(Object.hasOwn(CATALOGS['zh-CN'], key), `${key}:zh`).toBe(true)
      expect(Object.hasOwn(CATALOGS.en, key), `${key}:en`).toBe(true)
      expect(Object.keys(CATALOGS['zh-CN']).filter((candidate) => candidate === key)).toHaveLength(
        1
      )
      expect(Object.keys(CATALOGS.en).filter((candidate) => candidate === key)).toHaveLength(1)
      expect(extractPlaceholders(CATALOGS['zh-CN'][key] as string)).toEqual(
        [...ERROR_PARAM_KEYS[code]].sort()
      )
      expect(extractPlaceholders(CATALOGS.en[key] as string)).toEqual(
        [...ERROR_PARAM_KEYS[code]].sort()
      )
    }
  })

  it('covers capability statuses and names in both languages', () => {
    expect(CAPABILITY_STATUSES).toEqual(['yes', 'partial', 'no', 'unknown'])
    expect(CAPABILITY_STATUSES.map((status) => translateCapabilityStatus('zh-CN', status))).toEqual(
      ['已验证', '部分验证', '不支持', '未验证']
    )
    expect(CAPABILITY_STATUSES.map((status) => translateCapabilityStatus('en', status))).toEqual([
      'Verified',
      'Partially verified',
      'Not supported',
      'Unverified',
    ])
    for (const key of CAPABILITY_KEYS) {
      const zh = translateCapabilityName('zh-CN', key)
      const en = translateCapabilityName('en', key)
      expect(zh.length, key).toBeGreaterThan(0)
      expect(en.length, key).toBeGreaterThan(0)
      expect(zh, key).not.toBe(key)
      expect(en, key).not.toBe(key)
    }
    expect(
      CAPABILITY_KEYS.filter(
        (key) => translateCapabilityName('zh-CN', key) !== translateCapabilityName('en', key)
      ).length
    ).toBeGreaterThan(0)
  })

  it('translates every error with its placeholders and preserves the stable machine code', () => {
    for (const code of ERROR_CODES) {
      const error = appError(code, sampleParams(code))
      const zh = translateError('zh-CN', error)
      const en = translateError('en', error)
      expect(zh.length, code).toBeGreaterThan(0)
      expect(en.length, code).toBeGreaterThan(0)
      expect(zh, code).not.toBe(code)
      expect(en, code).not.toBe(code)
      expect(zh, code).not.toMatch(/\{[A-Za-z][A-Za-z0-9_]*\}/)
      expect(en, code).not.toMatch(/\{[A-Za-z][A-Za-z0-9_]*\}/)
      expect(error.code).toBe(code)
      expect(translateError('zh-CN', error).length).toBe(zh.length)
    }
    const unknownSession = translateError(
      'en',
      appError('NATIVE_OUTCOME_UNKNOWN', { operation: 'createSession', sessionRef: null })
    )
    expect(unknownSession).toBe('Native outcome is unknown (createSession): ')
  })

  it('never translates user-provided content in parameter values', () => {
    const userTitle = '用户标题 Quarterly Plan — 客户方案 A/B'
    const zh = translate('zh-CN', 'error.INVALID_REQUEST', {
      field: userTitle,
      reason: 'schema_invalid',
    })
    const en = translate('en', 'error.INVALID_REQUEST', {
      field: userTitle,
      reason: 'schema_invalid',
    })
    expect(zh).toContain(userTitle)
    expect(en).toContain(userTitle)
    expect(zh).toBe(`请求无效：${userTitle}（schema_invalid）`)
    expect(en).toBe(`Invalid request: ${userTitle} (schema_invalid)`)
    expect(
      translate('zh-CN', 'error.INVALID_REQUEST', {
        field: 'error.NODE_BUSY',
        reason: 'schema_invalid',
      })
    ).toContain('error.NODE_BUSY')
    const userFile = '报告 draft (final).md'
    expect(
      translate('en', 'error.INVALID_REQUEST', { field: userFile, reason: 'schema_invalid' })
    ).toContain(userFile)
  })

  it('falls back to en on missing locales/keys and handles missing or null params', () => {
    expect(resolveLocale('zh-CN')).toBe('zh-CN')
    expect(resolveLocale('en')).toBe('en')
    expect(resolveLocale('zh')).toBe('en')
    expect(resolveLocale('fr-FR')).toBe('en')
    expect(resolveLocale(undefined)).toBe('en')
    expect(resolveLocale(null)).toBe('en')
    expect(translate('fr-FR', 'capability.status.yes')).toBe('Verified')
    expect(translate(undefined, 'capability.status.partial')).toBe('Partially verified')
    expect(translate('zh-CN', 'unknown.key')).toBe('unknown.key')
    expect(translate('en', 'unknown.key')).toBe('unknown.key')
    expect(translate('en', 'error.NODE_BUSY', {})).toBe('Node is busy: {reason}')
    expect(translate('en', 'error.NODE_BUSY', { reason: null })).toBe('Node is busy: ')
    expect(translate('en', 'error.NODE_BUSY', { reason: undefined })).toBe('Node is busy: ')
    expect(translate('en', 'error.NODE_BUSY', { reason: 42, extra: 'ignored' })).toBe(
      'Node is busy: 42'
    )
    expect(translate('en', 'capability.name.host.sessions', { extra: 'x' })).toBe(
      'Workspace and native Session'
    )
  })
})
