import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  CAPABILITY_IDS,
  CAPABILITY_KEYS,
  CAPABILITY_STATUSES,
  capabilityReportDtoSchema,
  createCapabilityReport,
  createP0CapabilityReport,
  createRc1HistoricalCapabilityReport,
  parseBoundaryDto,
  type CapabilityAssessment,
  type CapabilityKey,
  type CapabilityReport,
} from '../../src/index.js'

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

function entry(report: CapabilityReport, key: CapabilityKey): CapabilityAssessment {
  const found = report.capabilities.find((candidate) => candidate.key === key)
  if (found === undefined) throw new Error(`missing capability ${key}`)
  return found
}

function cloneReport(
  report: CapabilityReport,
  mutate: (capabilities: CapabilityAssessment[]) => readonly unknown[]
): Record<string, unknown> {
  return {
    ...report,
    capabilities: mutate(report.capabilities.map((item) => ({ ...item }))),
  }
}

describe('evidence-driven rc.2 capability report', () => {
  it('reports DSH 0.4.0-rc.2 with unique keys covering CAP-01..CAP-13', () => {
    const report = createCapabilityReport()
    expect(report.hostVersion).toBe('0.4.0-rc.2')
    expect(report.platform).toBe('win32-x64')
    expect(report.basis).toBe('p2-foundation')
    expect(report.capabilities).toHaveLength(CAPABILITY_KEYS.length)
    expect(new Set(report.capabilities.map((item) => item.key))).toEqual(new Set(CAPABILITY_KEYS))
    expect(new Set(report.capabilities.map((item) => item.capId))).toEqual(new Set(CAPABILITY_IDS))
    expect(CAPABILITY_IDS).toHaveLength(13)
    expect(CAPABILITY_KEYS).toHaveLength(14)
    expect(createCapabilityReport()).toBe(report)
    expect(Object.isFrozen(report)).toBe(true)
    expect(Object.isFrozen(report.capabilities)).toBe(true)
    for (const item of report.capabilities) {
      expect(CAPABILITY_STATUSES).toContain(item.status)
      expect(Object.isFrozen(item)).toBe(true)
      expect(Object.isFrozen(item.evidenceRefs)).toBe(true)
      expect(Object.isFrozen(item.limits)).toBe(true)
      if (item.status !== 'yes') expect(item.limits.length, item.key).toBeGreaterThan(0)
      if (item.status === 'yes' || item.status === 'partial') {
        expect(item.evidenceRefs.length, item.key).toBeGreaterThan(0)
      }
      for (const ref of item.evidenceRefs) {
        expect(existsSync(join(PROJECT_ROOT, ref)), `${item.key}: ${ref}`).toBe(true)
      }
    }
  })

  it('promotes only rc.2-executed capabilities and keeps safe-boundary Fork partial', () => {
    const report = createCapabilityReport()
    const promoted = report.capabilities
      .filter((item) => item.status === 'yes')
      .map((item) => item.key)
    expect(promoted).toEqual(['host.environment', 'host.sessions'])
    for (const item of report.capabilities) {
      if (item.status === 'yes') {
        expect(item.evidenceRefs, item.key).toContain(
          'docs/development/evidence/p2-foundation/host-check.json'
        )
        expect(item.limits.join(' '), item.key).toContain('rc.2')
      }
    }

    const fork = entry(report, 'host.safeBoundaryFork')
    expect(fork.capId).toBe('CAP-06')
    expect(fork.status).toBe('partial')
    expect(fork.limits.join(' ')).toContain('Not re-executed on DSH Desktop 0.4.0-rc.2')
    expect(fork.limits.join(' ')).toContain('historical rc.1')
    expect(fork.evidenceRefs.length).toBeGreaterThan(0)

    const remote = entry(report, 'host.remoteApi')
    expect(remote.status).toBe('partial')
    expect(remote.limits.join(' ')).toContain('rc.2 verified')
    expect(remote.limits.join(' ')).toContain('unit/contract tests')

    const lifecycle = entry(report, 'host.bundleLifecycle')
    expect(lifecycle.status).toBe('partial')
    expect(lifecycle.limits.join(' ')).toContain('restart-survival was not executed')

    const embedded = entry(report, 'host.embeddedConversation')
    expect(embedded.status).toBe('unknown')
    expect(embedded.evidenceRefs).toEqual([])
    expect(embedded.limits.join(' ').toLowerCase()).toContain('no public embedding')

    const sessions = entry(report, 'host.sessions')
    expect(sessions.status).toBe('yes')
    expect(sessions.evidenceRefs).toContain(
      'docs/development/evidence/p2-foundation/host-check.json'
    )
    expect(sessions.limits.join(' ')).toContain('No prompt, Agent turn')

    for (const item of report.capabilities) {
      if (item.status === 'unknown') expect(item.evidenceRefs, item.key).toEqual([])
    }
  })

  it('keeps the historical rc.1 report scoped and separate from the rc.2 target', () => {
    const rc1 = createRc1HistoricalCapabilityReport()
    expect(createP0CapabilityReport()).toBe(rc1)
    expect(rc1.hostVersion).toBe('0.4.0-rc.1')
    expect(rc1.basis).toBe('p0-runtime-probe')
    expect(rc1).not.toBe(createCapabilityReport())
    expect(entry(rc1, 'host.environment').status).toBe('yes')
    expect(entry(rc1, 'host.environment').limits.join(' ')).toContain('0.4.0-rc.1')
    // Historical rc.1 claims never replace the rc.2 target version.
    for (const item of rc1.capabilities) {
      expect(item.evidenceRefs.join(' ')).not.toContain('p2-foundation')
    }
    for (const item of createCapabilityReport().capabilities) {
      // Historical rc.1 refs may only appear where the limits label them as
      // historical rc.1 evidence rather than a rc.2 compatibility claim.
      if (item.evidenceRefs.some((ref) => ref.includes('runtime-probe'))) {
        expect(item.limits.join(' '), item.key).toContain('historical rc.1')
        expect(item.status, item.key).not.toBe('yes')
      }
    }
    expect(entry(rc1, 'host.scopedToolsPrompts').status).toBe('yes')
    expect(entry(createCapabilityReport(), 'host.scopedToolsPrompts').status).toBe('unknown')
  })

  it('accepts both report bases through the strict capability DTO and round-trips JSON', () => {
    for (const report of [createCapabilityReport(), createRc1HistoricalCapabilityReport()]) {
      const parsed = parseBoundaryDto(capabilityReportDtoSchema, report)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) continue
      expect(JSON.parse(JSON.stringify(parsed.value))).toEqual(parsed.value)
      expect(
        parseBoundaryDto(capabilityReportDtoSchema, JSON.parse(JSON.stringify(parsed.value)))
      ).toEqual(parsed)
    }
    const report = createCapabilityReport()
    const withNo = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.nativeDelete'
          ? {
              ...item,
              status: 'no' as const,
              limits: ['Native deletion is not supported by this adapter.'],
            }
          : item
      )
    )
    expect(parseBoundaryDto(capabilityReportDtoSchema, withNo).ok).toBe(true)
  })

  it('rejects unknown fields, duplicate keys and non-yes entries without limits or evidence', () => {
    const report = createCapabilityReport()
    const withExtra = { ...report, extra: 'not allowed' }
    expect(parseBoundaryDto(capabilityReportDtoSchema, withExtra).ok).toBe(false)
    const entryExtra = cloneReport(report, (capabilities) => [
      { ...capabilities[0], note: 'extra' } as CapabilityAssessment,
      ...capabilities.slice(1),
    ])
    expect(parseBoundaryDto(capabilityReportDtoSchema, entryExtra).ok).toBe(false)
    const duplicate = cloneReport(report, (capabilities) => [
      capabilities[0] as CapabilityAssessment,
      ...capabilities,
    ])
    expect(parseBoundaryDto(capabilityReportDtoSchema, duplicate).ok).toBe(false)
    const noLimits = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.safeBoundaryFork' ? { ...item, limits: [] } : item
      )
    )
    const noLimitsResult = parseBoundaryDto(capabilityReportDtoSchema, noLimits)
    expect(noLimitsResult.ok).toBe(false)
    if (!noLimitsResult.ok) {
      expect(noLimitsResult.error.params).toEqual({
        field: 'capabilities.5.limits',
        reason: 'schema_invalid',
      })
    }
    const noEvidence = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.sessions' ? { ...item, evidenceRefs: [] } : item
      )
    )
    expect(parseBoundaryDto(capabilityReportDtoSchema, noEvidence).ok).toBe(false)
    const wrongVersion = { ...report, hostVersion: 'latest' }
    expect(parseBoundaryDto(capabilityReportDtoSchema, wrongVersion).ok).toBe(false)
    const wrongBasis = { ...report, basis: 'self-reported' }
    expect(parseBoundaryDto(capabilityReportDtoSchema, wrongBasis).ok).toBe(false)
    const wrongPlatform = { ...report, platform: 'linux-x64' }
    expect(parseBoundaryDto(capabilityReportDtoSchema, wrongPlatform).ok).toBe(false)
    const unknownStatus = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.sessions' ? { ...item, status: 'maybe' } : item
      )
    )
    expect(parseBoundaryDto(capabilityReportDtoSchema, unknownStatus).ok).toBe(false)
    expect(parseBoundaryDto(capabilityReportDtoSchema, { ...report, capabilities: [] }).ok).toBe(
      false
    )
  })
})
