import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_IDS,
  CAPABILITY_KEYS,
  CAPABILITY_STATUSES,
  capabilityReportDtoSchema,
  createP0CapabilityReport,
  parseBoundaryDto,
  type CapabilityAssessment,
  type CapabilityKey,
  type CapabilityReport,
} from '../../src/index.js';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function entry(report: CapabilityReport, key: CapabilityKey): CapabilityAssessment {
  const found = report.capabilities.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`missing capability ${key}`);
  return found;
}

function cloneReport(
  report: CapabilityReport,
  mutate: (capabilities: CapabilityAssessment[]) => readonly unknown[],
): Record<string, unknown> {
  return {
    ...report,
    capabilities: mutate(report.capabilities.map((item) => ({ ...item }))),
  };
}

describe('evidence-driven capability report', () => {
  it('reports DSH 0.4.0-rc.1 with unique keys covering CAP-01..CAP-13', () => {
    const report = createP0CapabilityReport();
    expect(report.hostVersion).toBe('0.4.0-rc.1');
    expect(report.platform).toBe('win32-x64');
    expect(report.basis).toBe('p0-runtime-probe');
    expect(report.capabilities).toHaveLength(CAPABILITY_KEYS.length);
    expect(new Set(report.capabilities.map((item) => item.key))).toEqual(new Set(CAPABILITY_KEYS));
    expect(new Set(report.capabilities.map((item) => item.capId))).toEqual(new Set(CAPABILITY_IDS));
    expect(CAPABILITY_IDS).toHaveLength(13);
    expect(CAPABILITY_KEYS).toHaveLength(14);
    expect(createP0CapabilityReport()).toBe(report);
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.capabilities)).toBe(true);
    for (const item of report.capabilities) {
      expect(CAPABILITY_STATUSES).toContain(item.status);
      expect(Object.isFrozen(item)).toBe(true);
      expect(Object.isFrozen(item.evidenceRefs)).toBe(true);
      expect(Object.isFrozen(item.limits)).toBe(true);
      if (item.status !== 'yes') expect(item.limits.length, item.key).toBeGreaterThan(0);
      if (item.status === 'yes' || item.status === 'partial') {
        expect(item.evidenceRefs.length, item.key).toBeGreaterThan(0);
      }
      for (const ref of item.evidenceRefs) {
        expect(existsSync(join(PROJECT_ROOT, ref)), `${item.key}: ${ref}`).toBe(true);
      }
    }
  });

  it('keeps safe-boundary Fork partial and never promotes unverified capabilities to yes', () => {
    const report = createP0CapabilityReport();
    const fork = entry(report, 'host.safeBoundaryFork');
    expect(fork.capId).toBe('CAP-06');
    expect(fork.status).toBe('partial');
    expect(fork.limits.length).toBeGreaterThan(0);
    expect(fork.limits.join(' ')).toContain('quiescent');
    expect(fork.evidenceRefs.length).toBeGreaterThan(0);

    const embedded = entry(report, 'host.embeddedConversation');
    expect(embedded.capId).toBe('CAP-07');
    expect(embedded.status).toBe('unknown');
    expect(embedded.status).not.toBe('yes');
    expect(embedded.evidenceRefs).toEqual([]);
    expect(embedded.limits.length).toBeGreaterThan(0);
    expect(embedded.limits.join(' ').toLowerCase()).toContain('no public embedding');

    const nativeJump = entry(report, 'host.nativeJump');
    expect(nativeJump.capId).toBe('CAP-07');
    expect(nativeJump.status).toBe('yes');
    expect(nativeJump.limits.length).toBeGreaterThan(0);
    expect(nativeJump.limits.join(' ').toLowerCase()).toContain('does not imply embedded');

    const nativeDelete = entry(report, 'host.nativeDelete');
    expect(nativeDelete.capId).toBe('CAP-11');
    expect(nativeDelete.status).toBe('partial');
    expect(nativeDelete.evidenceRefs.length).toBeGreaterThan(0);
    expect(nativeDelete.limits.join(' ')).toContain('remain unverified');
    expect(nativeDelete.limits.join(' ')).toContain('P1 does not implement');

    const installUpdate = entry(report, 'host.installUpdate');
    expect(installUpdate.capId).toBe('CAP-12');
    expect(installUpdate.status).toBe('partial');
    expect(installUpdate.evidenceRefs.length).toBeGreaterThan(0);
    expect(installUpdate.limits.join(' ')).toContain('synthetic');
    expect(installUpdate.limits.join(' ')).toContain('P1 does not implement');

    // Only capabilities without executed verification remain unknown.
    expect(
      report.capabilities.filter((item) => item.status === 'unknown').map((item) => item.key),
    ).toEqual(['host.embeddedConversation']);
  });

  it('records verified ranges and explicit limitations for every risky capability', () => {
    const report = createP0CapabilityReport();
    expect(entry(report, 'host.environment').status).toBe('yes');
    expect(entry(report, 'host.bundleLifecycle').status).toBe('yes');
    expect(entry(report, 'host.sessions').status).toBe('yes');
    expect(entry(report, 'host.scopedToolsPrompts').status).toBe('yes');
    expect(entry(report, 'host.durableWaitResume').status).toBe('yes');
    expect(entry(report, 'host.writeGuard').status).toBe('yes');
    expect(entry(report, 'host.sqlite').status).toBe('yes');
    expect(entry(report, 'host.filePreviewExport').status).toBe('yes');
    expect(entry(report, 'host.remoteApi').status).toBe('partial');
    expect(entry(report, 'host.nativeDelete').status).toBe('partial');
    expect(entry(report, 'host.installUpdate').status).toBe('partial');

    expect(entry(report, 'host.scopedToolsPrompts').limits.join(' ')).toContain('Probe-path');
    expect(entry(report, 'host.durableWaitResume').limits.join(' ')).toContain('not exercised');
    expect(entry(report, 'host.writeGuard').limits.join(' ')).toContain('not an OS-level');
    expect(entry(report, 'host.sqlite').limits.join(' ')).toContain('P1 does not implement');
    expect(entry(report, 'host.remoteApi').limits.join(' ')).toContain('unverified');
    expect(entry(report, 'host.filePreviewExport').limits.join(' ')).toContain('subset only');
    for (const item of report.capabilities) {
      expect(item.limits.length, item.key).toBeGreaterThan(0);
    }
  });

  it('accepts the static report through the strict capability DTO and round-trips JSON', () => {
    const report = createP0CapabilityReport();
    const parsed = parseBoundaryDto(capabilityReportDtoSchema, report);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(JSON.parse(JSON.stringify(parsed.value))).toEqual(parsed.value);
    expect(parseBoundaryDto(capabilityReportDtoSchema, JSON.parse(JSON.stringify(parsed.value)))).toEqual(
      parsed,
    );
    const withNo = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.nativeDelete'
          ? { ...item, status: 'no' as const, limits: ['Native deletion is not supported by this adapter.'] }
          : item,
      ),
    );
    expect(parseBoundaryDto(capabilityReportDtoSchema, withNo).ok).toBe(true);
  });

  it('rejects unknown fields, duplicate keys and non-yes entries without limits or evidence', () => {
    const report = createP0CapabilityReport();
    const withExtra = { ...report, extra: 'not allowed' };
    expect(parseBoundaryDto(capabilityReportDtoSchema, withExtra).ok).toBe(false);
    const entryExtra = cloneReport(report, (capabilities) => [
      { ...capabilities[0], note: 'extra' } as CapabilityAssessment,
      ...capabilities.slice(1),
    ]);
    expect(parseBoundaryDto(capabilityReportDtoSchema, entryExtra).ok).toBe(false);
    const duplicate = cloneReport(report, (capabilities) => [
      capabilities[0] as CapabilityAssessment,
      ...capabilities,
    ]);
    expect(parseBoundaryDto(capabilityReportDtoSchema, duplicate).ok).toBe(false);
    const noLimits = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.safeBoundaryFork' ? { ...item, limits: [] } : item,
      ),
    );
    const noLimitsResult = parseBoundaryDto(capabilityReportDtoSchema, noLimits);
    expect(noLimitsResult.ok).toBe(false);
    if (!noLimitsResult.ok) {
      expect(noLimitsResult.error.params).toEqual({
        field: 'capabilities.5.limits',
        reason: 'schema_invalid',
      });
    }
    const noEvidence = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.sessions' ? { ...item, evidenceRefs: [] } : item,
      ),
    );
    expect(parseBoundaryDto(capabilityReportDtoSchema, noEvidence).ok).toBe(false);
    const wrongVersion = { ...report, hostVersion: 'latest' };
    expect(parseBoundaryDto(capabilityReportDtoSchema, wrongVersion).ok).toBe(false);
    const wrongPlatform = { ...report, platform: 'linux-x64' };
    expect(parseBoundaryDto(capabilityReportDtoSchema, wrongPlatform).ok).toBe(false);
    const unknownStatus = cloneReport(report, (capabilities) =>
      capabilities.map((item) =>
        item.key === 'host.sessions' ? { ...item, status: 'maybe' } : item,
      ),
    );
    expect(parseBoundaryDto(capabilityReportDtoSchema, unknownStatus).ok).toBe(false);
    expect(parseBoundaryDto(capabilityReportDtoSchema, { ...report, capabilities: [] }).ok).toBe(false);
  });
});
