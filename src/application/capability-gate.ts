import type { CapabilityAssessment, CapabilityKey, CapabilityReport } from '../shared/capability.js';
import { appError, type AppResult } from '../shared/errors/index.js';
import { err, ok } from '../shared/result.js';
import type { HostOperation } from '../shared/vocabulary.js';

export function findCapability(
  report: CapabilityReport,
  key: CapabilityKey,
): CapabilityAssessment | null {
  return report.capabilities.find((entry) => entry.key === key) ?? null;
}

/**
 * Every host operation checks the capability report first. Missing, partial
 * or unverified capabilities fail closed with CAPABILITY_UNAVAILABLE; partial
 * capabilities are only accepted when the caller has already checked the
 * verified boundary and explicitly allows partial support.
 */
export function requireHostCapability(
  report: CapabilityReport,
  key: CapabilityKey,
  operation: HostOperation,
  options: { readonly acceptPartial?: boolean } = {},
): AppResult<CapabilityAssessment> {
  const entry = findCapability(report, key);
  if (entry === null || entry.status === 'no' || entry.status === 'unknown') {
    return err(
      appError('CAPABILITY_UNAVAILABLE', {
        capability: key,
        operation,
        reason: 'capability_not_verified',
      }),
    );
  }
  if (entry.status === 'partial' && options.acceptPartial !== true) {
    return err(
      appError('CAPABILITY_UNAVAILABLE', {
        capability: key,
        operation,
        reason: 'capability_not_verified',
      }),
    );
  }
  return ok(entry);
}
