import { appError, type AppResult } from '../shared/errors/index.js';
import type { NodeId, Revision } from '../shared/ids.js';
import { err, ok } from '../shared/result.js';
import type {
  GateKind,
  GateMode,
  ManifestState,
  NodeMutationAction,
  NodePhase,
} from '../shared/vocabulary.js';
import { assertHandoffValid, type HandoffFacts } from './copy-dispatch.js';
import { assertNoUnresolvedBlockingDecisions, type DecisionRecord } from './decisions.js';
import { assertNodeActionAllowed } from './locks.js';

export interface GateModes {
  readonly implementation: GateMode;
  readonly acceptance: GateMode;
}

/** Implementation and acceptance default to manual independently. */
export function defaultGateModes(): GateModes {
  return { implementation: 'manual', acceptance: 'manual' };
}

export function setGateMode(modes: GateModes, kind: GateKind, mode: GateMode): GateModes {
  return kind === 'implementation'
    ? { ...modes, implementation: mode }
    : { ...modes, acceptance: mode };
}

export function resolveGateModes(
  workflowModes: GateModes,
  nodeOverrides: Partial<GateModes> = {},
): GateModes {
  return {
    implementation: nodeOverrides.implementation ?? workflowModes.implementation,
    acceptance: nodeOverrides.acceptance ?? workflowModes.acceptance,
  };
}

export type GateDecisionFact = Pick<DecisionRecord, 'id' | 'blocking' | 'status'>;

interface GateRequestBase {
  readonly mode: GateMode;
  readonly nodeId: NodeId;
  readonly nodePhase: NodePhase;
  /** Optimistic revision supplied by the approving caller. */
  readonly expectedRevision: Revision;
  /** Current stored node revision. */
  readonly currentRevision: Revision;
  readonly currentDecisionRevision: Revision;
  readonly decisions: readonly GateDecisionFact[];
}

export interface ImplementationGateRequest extends GateRequestBase {
  readonly kind: 'implementation';
  readonly plan: {
    readonly summary: string;
    readonly decisionRevision: Revision;
  };
}

export interface ManifestFact {
  readonly state: ManifestState;
  readonly valid: boolean;
  readonly decisionRevision: Revision;
}

export interface AcceptanceEvidenceFact {
  readonly present: boolean;
  readonly passed: boolean;
  readonly decisionRevision: Revision;
}

export interface AcceptanceGateRequest extends GateRequestBase {
  readonly kind: 'acceptance';
  readonly manifest: ManifestFact | null;
  readonly handoff: HandoffFacts | null;
  readonly evidence: AcceptanceEvidenceFact | null;
}

export type GateRequest = ImplementationGateRequest | AcceptanceGateRequest;

export interface GateApproval {
  readonly kind: GateKind;
  readonly mode: GateMode;
  readonly nodeId: NodeId;
  readonly nodeRevision: Revision;
  readonly decisionRevision: Revision;
}

/**
 * Single mandatory guard set for both manual and automatic gates. Mode only
 * selects who acts; it never bypasses a check and never selects a
 * recommendation or invents an answer.
 */
export function evaluateGate(request: GateRequest): AppResult<GateApproval> {
  if (request.expectedRevision !== request.currentRevision) {
    return err(
      appError('CONFLICT_REVISION', {
        entity: 'node',
        expected: request.expectedRevision,
        actual: request.currentRevision,
      }),
    );
  }
  const lockAction: NodeMutationAction =
    request.kind === 'implementation' ? 'request_implementation' : 'record_acceptance';
  const lockCheck = assertNodeActionAllowed(
    { id: request.nodeId, phase: request.nodePhase },
    lockAction,
  );
  if (!lockCheck.ok) return err(lockCheck.error);

  const unresolved = assertNoUnresolvedBlockingDecisions(request.decisions);
  if (!unresolved.ok) return err(unresolved.error);

  if (request.kind === 'implementation') {
    if (request.plan.summary.trim().length === 0) {
      return err(appError('INVALID_REQUEST', { field: 'plan.summary', reason: 'empty_value' }));
    }
    if (request.plan.decisionRevision !== request.currentDecisionRevision) {
      return err(
        appError('GATE_STALE', { gate: 'implementation', reason: 'decision_revision_stale' }),
      );
    }
  } else {
    if (request.evidence === null || !request.evidence.present) {
      return err(
        appError('GATE_STALE', { gate: 'acceptance', reason: 'acceptance_evidence_missing' }),
      );
    }
    if (!request.evidence.passed) {
      return err(
        appError('GATE_STALE', { gate: 'acceptance', reason: 'acceptance_evidence_rejected' }),
      );
    }
    if (request.evidence.decisionRevision !== request.currentDecisionRevision) {
      return err(
        appError('GATE_STALE', { gate: 'acceptance', reason: 'acceptance_evidence_stale' }),
      );
    }
    if (request.manifest === null || request.manifest.state === 'missing') {
      return err(appError('GATE_STALE', { gate: 'acceptance', reason: 'manifest_missing' }));
    }
    if (
      (request.manifest.state !== 'current' && request.manifest.state !== 'frozen') ||
      !request.manifest.valid
    ) {
      return err(appError('GATE_STALE', { gate: 'acceptance', reason: 'manifest_stale' }));
    }
    if (request.manifest.decisionRevision !== request.currentDecisionRevision) {
      return err(
        appError('GATE_STALE', {
          gate: 'acceptance',
          reason: 'manifest_decision_revision_stale',
        }),
      );
    }
    if (request.handoff === null) {
      return err(appError('HANDOFF_INVALID', { reason: 'missing' }));
    }
    const handoff = assertHandoffValid(request.handoff, request.currentDecisionRevision);
    if (!handoff.ok) return err(handoff.error);
  }

  return ok({
    kind: request.kind,
    mode: request.mode,
    nodeId: request.nodeId,
    nodeRevision: request.currentRevision,
    decisionRevision: request.currentDecisionRevision,
  });
}
