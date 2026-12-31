import { describe, expect, it } from 'vitest'
import {
  appError,
  checkFoundationGeneration,
  FOUNDATION_REMOTE_SCHEMA_VERSION,
  FOUNDATION_STATUS_VIEWS,
  FOUNDATION_STYLE_KEYS,
  FOUNDATION_TARGET_HOST_VERSION,
  invalidRequestDescriptor,
  mapFoundationErrorToRemote,
  validateFoundationStatusRequest,
  type FoundationStatus,
} from '../../src/index.js'

function sampleStatus(): FoundationStatus {
  return {
    schemaVersion: FOUNDATION_REMOTE_SCHEMA_VERSION,
    generation: 'gen-1',
    capturedAt: '2026-12-30T09:00:00.000Z',
    pluginVersion: '0.1.0',
    runtime: {
      dshVersion: FOUNDATION_TARGET_HOST_VERSION,
      targetHostVersion: FOUNDATION_TARGET_HOST_VERSION,
      hostMatchesTarget: true,
      platform: 'win32',
      arch: 'x64',
      node: '24.22.3',
      electron: '44.11.5',
    },
    capabilities: {
      reportHostVersion: FOUNDATION_TARGET_HOST_VERSION,
      reportBasis: 'p2-foundation',
      entries: [{ key: 'host.sessions', capId: 'CAP-03', status: 'yes', limits: ['rc.2 only'] }],
    },
    renderer: {
      graphRenderer: 'react-flow',
      pinnedVersion: '13.1.0',
      styleKeys: [...FOUNDATION_STYLE_KEYS],
      canvasMode: 'empty-compatibility-canvas',
      nodeDragging: false,
      nodeConnecting: false,
      businessEdges: false,
    },
  }
}

describe('foundation Remote request validation', () => {
  it('accepts every closed view and rejects everything else with safe field names', () => {
    expect(FOUNDATION_STATUS_VIEWS).toEqual(['runtime', 'capabilities', 'renderer', 'all'])
    for (const view of FOUNDATION_STATUS_VIEWS) {
      expect(validateFoundationStatusRequest({ view })).toEqual({ ok: true, value: { view } })
    }
    expect(validateFoundationStatusRequest(null)).toEqual({
      ok: false,
      reason: 'not-object',
      field: '$',
    })
    expect(validateFoundationStatusRequest('all')).toEqual({
      ok: false,
      reason: 'not-object',
      field: '$',
    })
    expect(validateFoundationStatusRequest([])).toEqual({
      ok: false,
      reason: 'not-object',
      field: '$',
    })
    expect(validateFoundationStatusRequest({ view: 'all', extra: 'secret' })).toEqual({
      ok: false,
      reason: 'unknown-field',
      field: 'extra',
    })
    expect(validateFoundationStatusRequest({})).toEqual({
      ok: false,
      reason: 'missing-field',
      field: 'view',
    })
    expect(validateFoundationStatusRequest({ view: 'everything' })).toEqual({
      ok: false,
      reason: 'invalid-view',
      field: 'view',
    })
    expect(validateFoundationStatusRequest({ view: 1 })).toEqual({
      ok: false,
      reason: 'invalid-view',
      field: 'view',
    })
    const longKey = validateFoundationStatusRequest({ ['k'.repeat(120)]: 1 })
    expect(longKey.ok).toBe(false)
    if (!longKey.ok) expect(longKey.field.length).toBeLessThanOrEqual(40)
    // Contract input accepts no executable or structured payload.
    expect(validateFoundationStatusRequest({ view: { toString: () => 'all' } }).ok).toBe(false)
  })
})

describe('foundation generation guard', () => {
  it('treats the first and same generation as current and a regressing generation as stale', () => {
    expect(checkFoundationGeneration(null, 'g1')).toEqual({ status: 'fresh', generation: 'g1' })
    expect(checkFoundationGeneration('g1', 'g1')).toEqual({ status: 'same', generation: 'g1' })
    expect(checkFoundationGeneration('g2', 'g1')).toEqual({
      status: 'regressed',
      previous: 'g2',
      current: 'g1',
    })
    // Within one Client scope any different generation is a late/foreign
    // response and is rejected; a remounted scope starts fresh with its new Host.
    expect(checkFoundationGeneration('g1', 'gen-new')).toEqual({
      status: 'regressed',
      previous: 'g1',
      current: 'gen-new',
    })
    expect(checkFoundationGeneration(null, 'gen-new')).toEqual({
      status: 'fresh',
      generation: 'gen-new',
    })
  })

  it('keeps the closed status DTO JSON-safe with no absolute paths or raw host objects', () => {
    const status = sampleStatus()
    const json = JSON.stringify(status)
    expect(JSON.parse(json)).toEqual(status)
    expect(json).not.toMatch(/[A-Za-z]:\\\\/)
    expect(json).not.toContain('/Users/')
    expect(status.renderer.styleKeys).toEqual([
      'node_modules/@xyflow/react/dist/style.css',
      'src/client/styles/panel.css',
    ])
    expect(status.renderer.nodeDragging).toBe(false)
    expect(status.renderer.nodeConnecting).toBe(false)
    expect(status.renderer.businessEdges).toBe(false)
    expect(Object.isFrozen(FOUNDATION_STYLE_KEYS)).toBe(true)
  })
})

describe('namespaced foundation Remote error mapping', () => {
  it('maps capability gating errors to decision-flow/capability-unavailable with safe params', () => {
    expect(
      mapFoundationErrorToRemote(
        appError('CAPABILITY_UNAVAILABLE', {
          capability: 'host.sessions',
          operation: 'createSession',
          reason: 'capability_not_verified',
        })
      )
    ).toEqual({
      code: 'decision-flow/capability-unavailable',
      params: {
        capability: 'host.sessions',
        operation: 'createSession',
        reason: 'capability_not_verified',
      },
    })
    for (const reason of ['service_unavailable', 'host_version_unverified'] as const) {
      const mapped = mapFoundationErrorToRemote(
        appError('CAPABILITY_UNAVAILABLE', {
          capability: 'host.remoteApi',
          operation: 'listSessions',
          reason,
        })
      )
      expect(mapped.code).toBe('decision-flow/capability-unavailable')
      if (mapped.code === 'decision-flow/capability-unavailable')
        expect(mapped.params.reason).toBe(reason)
    }
  })

  it('sanitizes host failures without copying raw messages, paths or stacks', () => {
    const raw = new Error(
      'EACCES: C:\\Users\\Ruixue\\secret-project\\file.txt denied for token sk-secret'
    )
    const denied = mapFoundationErrorToRemote(
      appError('PERMISSION_DENIED', { operation: 'applyReadOnly' }, raw)
    )
    expect(denied).toEqual({
      code: 'decision-flow/host-error',
      params: { operation: 'applyReadOnly', reason: 'permission-denied' },
    })
    const unknown = mapFoundationErrorToRemote(
      appError(
        'NATIVE_OUTCOME_UNKNOWN',
        { operation: 'createSession', sessionRef: 'session-123' },
        raw
      )
    )
    expect(unknown).toEqual({
      code: 'decision-flow/host-error',
      params: { operation: 'createSession', reason: 'unknown-outcome' },
    })
    const missing = mapFoundationErrorToRemote(
      appError('MISSING_NATIVE_SESSION', { operation: 'readSession', sessionRef: 'session-123' })
    )
    expect(missing).toEqual({
      code: 'decision-flow/host-error',
      params: { operation: 'readSession', reason: 'missing-session' },
    })
    const serialized = JSON.stringify([denied, unknown, missing])
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain('session-123')
    expect(serialized).not.toContain('C:\\\\')
    expect(serialized).not.toContain('sk-')
  })

  it('collapses unmapped project errors and unsafe operations to a generic namespaced failure', () => {
    const other = mapFoundationErrorToRemote(
      appError('INVALID_TRANSITION', { from: 'draft', to: 'completed' } as never)
    )
    expect(other).toEqual({
      code: 'decision-flow/host-error',
      params: { operation: 'unknown', reason: 'unavailable' },
    })
    const descriptor = invalidRequestDescriptor('view-name.v2', 'invalid-view')
    expect(descriptor).toEqual({
      code: 'decision-flow/invalid-request',
      params: { field: 'view-name.v2', reason: 'invalid-view' },
    })
    const unsafeChars = invalidRequestDescriptor('view & <stuff>', 'invalid-view')
    expect(unsafeChars.code).toBe('decision-flow/invalid-request')
    if (unsafeChars.code === 'decision-flow/invalid-request')
      expect(unsafeChars.params.field).toBe('$')
    const unsafe = invalidRequestDescriptor('a'.repeat(120), 'unknown-field')
    expect(unsafe.code).toBe('decision-flow/invalid-request')
    if (unsafe.code === 'decision-flow/invalid-request') expect(unsafe.params.field).toBe('$')
  })
})
