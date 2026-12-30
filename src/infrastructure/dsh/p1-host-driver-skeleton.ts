import type { HostAdapter } from '../../application/ports/host-adapter.js';
import {
  hostFail,
  isVerifiedForkCutPoint,
  type HostResult,
} from '../../application/ports/host-contract.js';
import type { CapabilityKey } from '../../shared/capability.js';
import { createP0CapabilityReport } from '../../shared/capability-report.js';
import type { CapabilityUnavailableReason, HostOperation } from '../../shared/vocabulary.js';

function unwired<T>(
  capability: CapabilityKey,
  operation: HostOperation,
  reason: CapabilityUnavailableReason = 'not_wired_in_p1',
): HostResult<T> {
  return hostFail('CAPABILITY_UNAVAILABLE', { capability, operation, reason });
}

/**
 * Real driver skeleton for P1. It reports only the evidence-backed P0
 * capability matrix and refuses every unwired host operation with
 * CAPABILITY_UNAVAILABLE. It imports no Cordis or DSH module, creates no
 * Session and performs no file or host I/O.
 */
export function createP1HostDriverSkeleton(): HostAdapter {
  const report = createP0CapabilityReport();
  return {
    capabilities: (): Promise<typeof report> => Promise.resolve(report),
    createSession: () => Promise.resolve(unwired('host.sessions', 'createSession')),
    forkSession: (input) =>
      Promise.resolve(
        isVerifiedForkCutPoint(input.cutPoint)
          ? unwired('host.safeBoundaryFork', 'forkSession')
          : unwired('host.safeBoundaryFork', 'forkSession', 'cut_point_outside_verified_boundary'),
      ),
    readSession: () => Promise.resolve(unwired('host.sessions', 'readSession')),
    getRunState: () => Promise.resolve(unwired('host.sessions', 'getRunState')),
    subscribe: () => unwired('host.sessions', 'subscribe'),
    followup: () => Promise.resolve(unwired('host.sessions', 'followup')),
    cancel: () => Promise.resolve(unwired('host.sessions', 'cancel')),
    awaitIdle: () => Promise.resolve(unwired('host.sessions', 'awaitIdle')),
    navigate: () => Promise.resolve(unwired('host.nativeJump', 'navigate')),
  };
}
