import { describe, expect, it } from 'vitest'
import type { HostRuntimeFacts } from '../../src/plugin/host/index.js'
import DecisionFlowService from '../../src/plugin/index.js'
import { toRemoteError } from '../../src/plugin/remote-errors.js'
import { createCapabilityReport } from '../../src/shared/capability-report.js'
import { appError } from '../../src/shared/errors/error.js'
import { invalidRequestDescriptor } from '../../src/shared/remote/errors.js'
import type { FoundationStatus, FoundationStatusRequest } from '../../src/shared/remote/types.js'

type StatusHandler = (this: Record<string, unknown>, request: unknown) => Promise<FoundationStatus>

const statusHandler = DecisionFlowService.prototype.status as unknown as StatusHandler

function fakeThis(facts: HostRuntimeFacts): Record<string, unknown> {
  return {
    generationState: 'gen-test-1',
    serviceVersion: '9.9.9',
    hostServices: { facts },
  }
}

const RC2_FACTS: HostRuntimeFacts = {
  dshVersion: '0.4.0-rc.2',
  platform: 'win32',
  arch: 'x64',
  node: '24.22.3',
  electron: '44.11.5',
}

describe('DecisionFlowService.status read-only Remote handler', () => {
  it('returns the closed status DTO for the running rc.2 target', async () => {
    const status = await statusHandler.call(fakeThis(RC2_FACTS), {
      view: 'all',
    } satisfies FoundationStatusRequest)
    expect(status.schemaVersion).toBe(1)
    expect(status.generation).toBe('gen-test-1')
    expect(status.pluginVersion).toBe('9.9.9')
    expect(Number.isNaN(Date.parse(status.capturedAt))).toBe(false)
    expect(status.runtime).toEqual({
      dshVersion: '0.4.0-rc.2',
      targetHostVersion: '0.4.0-rc.2',
      hostMatchesTarget: true,
      platform: 'win32',
      arch: 'x64',
      node: '24.22.3',
      electron: '44.11.5',
    })
    const report = createCapabilityReport()
    expect(status.capabilities.reportHostVersion).toBe('0.4.0-rc.2')
    expect(status.capabilities.reportBasis).toBe('p2-foundation')
    expect(status.capabilities.entries).toHaveLength(report.capabilities.length)
    expect(status.capabilities.entries.map((entry) => entry.key)).toEqual(
      report.capabilities.map((entry) => entry.key)
    )
    expect(
      status.capabilities.entries.find((entry) => entry.key === 'host.sessions')
    ).toMatchObject({
      capId: 'CAP-03',
      status: 'yes',
    })
    expect(
      status.capabilities.entries.find((entry) => entry.key === 'host.safeBoundaryFork')
    ).toMatchObject({
      capId: 'CAP-06',
      status: 'partial',
    })
    expect(status.renderer).toEqual({
      graphRenderer: 'react-flow',
      pinnedVersion: '13.1.0',
      styleKeys: ['node_modules/@xyflow/react/dist/style.css', 'src/client/styles/panel.css'],
      canvasMode: 'empty-compatibility-canvas',
      nodeDragging: false,
      nodeConnecting: false,
      businessEdges: false,
    })
    expect(JSON.parse(JSON.stringify(status))).toEqual(status)
    for (const view of ['runtime', 'capabilities', 'renderer'] as const) {
      const scoped = await statusHandler.call(fakeThis(RC2_FACTS), { view })
      expect(scoped.runtime.dshVersion).toBe('0.4.0-rc.2')
    }
  })

  it('reports a mismatched host version without claiming target equality', async () => {
    const status = await statusHandler.call(
      fakeThis({ ...RC2_FACTS, dshVersion: '0.4.0-rc.3', electron: null }),
      { view: 'runtime' }
    )
    expect(status.runtime.dshVersion).toBe('0.4.0-rc.3')
    expect(status.runtime.hostMatchesTarget).toBe(false)
    expect(status.runtime.electron).toBeNull()
    const unknown = await statusHandler.call(fakeThis({ ...RC2_FACTS, dshVersion: null }), {
      view: 'runtime',
    })
    expect(unknown.runtime.dshVersion).toBeNull()
    expect(unknown.runtime.hostMatchesTarget).toBe(false)
  })

  it('rejects invalid requests with a namespaced RemoteError and no mutation or raw echo', async () => {
    const cases: readonly [unknown, string, string][] = [
      [{ view: 'all', token: 'sk-secret' }, 'unknown-field', 'token'],
      [{}, 'missing-field', 'view'],
      [{ view: 'bogus' }, 'invalid-view', 'view'],
      ['all', 'not-object', '$'],
      [null, 'not-object', '$'],
    ]
    for (const [input, reason, field] of cases) {
      let caught: unknown
      try {
        await statusHandler.call(fakeThis(RC2_FACTS), input)
      } catch (error) {
        caught = error
      }
      expect(caught, JSON.stringify(input)).toBeInstanceOf(Error)
      const remote = caught as {
        code: string
        details: Record<string, unknown>
        isDSHRemoteError: boolean
      }
      expect(remote.code).toBe('decision-flow/invalid-request')
      expect(remote.details).toEqual({ field, reason })
      expect(String((caught as Error).message)).not.toContain('sk-secret')
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('builds RemoteErrors only from closed namespaced descriptors', () => {
    const error = toRemoteError(invalidRequestDescriptor('view', 'invalid-view'))
    expect(error.code).toBe('decision-flow/invalid-request')
    expect(error.details).toEqual({ field: 'view', reason: 'invalid-view' })
    expect((error as unknown as { message: string }).message).toBe(
      'decision flow: the request was rejected'
    )
    const capability = toRemoteError({
      code: 'decision-flow/capability-unavailable',
      params: {
        capability: 'host.sessions',
        operation: 'createSession',
        reason: 'host_version_unverified',
      },
    })
    expect(capability.code).toBe('decision-flow/capability-unavailable')
    expect(capability.details).toEqual({
      capability: 'host.sessions',
      operation: 'createSession',
      reason: 'host_version_unverified',
    })
    const unavailable = toRemoteError({
      code: 'decision-flow/host-unavailable',
      params: { reason: 'service-missing' },
    })
    expect(unavailable.code).toBe('decision-flow/host-unavailable')
    expect(unavailable.details).toEqual({ reason: 'service-missing' })
    const hostError = toRemoteError({
      code: 'decision-flow/host-error',
      params: { operation: 'createSession', reason: 'unknown-outcome' },
    })
    expect(hostError.code).toBe('decision-flow/host-error')
    const stale = toRemoteError({
      code: 'decision-flow/stale-response',
      params: { reason: 'generation-regressed' },
    })
    expect(stale.code).toBe('decision-flow/stale-response')
  })

  it('maps unexpected handler failures to a sanitized namespaced host error', async () => {
    const boom = fakeThis(RC2_FACTS)
    Object.defineProperty(boom, 'hostServices', {
      get() {
        throw new Error('C:\\Users\\secret raw stack')
      },
    })
    const caught = await statusHandler.call(boom, { view: 'all' }).catch((error: unknown) => error)
    expect((caught as { code: string }).code).toBe('decision-flow/host-error')
    expect((caught as { details: unknown }).details).toEqual({
      operation: 'capabilities',
      reason: 'unknown-outcome',
    })
    expect(JSON.stringify(caught)).not.toContain('secret')

    const appFailure = fakeThis(RC2_FACTS)
    Object.defineProperty(appFailure, 'hostServices', {
      get() {
        throw appError('CAPABILITY_UNAVAILABLE', {
          capability: 'host.sessions',
          operation: 'createSession',
          reason: 'service_unavailable',
        })
      },
    })
    const mapped = await statusHandler
      .call(appFailure, { view: 'all' })
      .catch((error: unknown) => error)
    expect((mapped as { code: string }).code).toBe('decision-flow/capability-unavailable')
    expect((mapped as { details: unknown }).details).toEqual({
      capability: 'host.sessions',
      operation: 'createSession',
      reason: 'service_unavailable',
    })
  })
})
