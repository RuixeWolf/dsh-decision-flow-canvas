/**
 * Foundation-level Session primitives.
 *
 * Creation and preparation are separate on purpose: a persistent provisioning
 * saga persists the host-issued Session ID right after creation and only then
 * hardens the Session. This combined helper exists for foundation verification
 * only. It creates at most once, never sends a prompt and never reports ready
 * after an unknown outcome, an error-attached identity or a failed hardening.
 */
import type {
  FoundationHostPort,
  FoundationPreparationRequest,
  FoundationProvisionOutcome,
} from '../../application/ports/foundation-host.js'

/** Input of the combined foundation verification call. */
export interface FoundationProvisionRequest {
  readonly workspaceId: string
  readonly suggestedSessionId: string | null
  readonly agentPreset: string | null
  readonly authorizedRoot: string
  readonly enclosureSegments: readonly string[]
}

/**
 * Creates one Session through the separated create step and prepares it only
 * when creation returned a clean host-issued identity. Any other outcome stops
 * with an explicit not-ready result; creation is never retried.
 * @param port - foundation Host port, real or fake.
 * @param request - workspace, optional suggested identity and enclosure request.
 * @returns the combined outcome with the recorded Session ID when one exists.
 */
export async function provisionFoundationSession(
  port: FoundationHostPort,
  request: FoundationProvisionRequest
): Promise<FoundationProvisionOutcome> {
  const created = await port.createSession({
    workspaceId: request.workspaceId,
    suggestedSessionId: request.suggestedSessionId,
    agentPreset: request.agentPreset,
  })
  if (!created.ok) {
    return {
      status: 'not-ready',
      sessionId: null,
      created: false,
      stage: 'create',
      reason: created.error.code,
      preparation: null,
    }
  }
  const outcome = created.value
  if (outcome.status === 'created-with-error') {
    return {
      status: 'not-ready',
      sessionId: outcome.sessionId,
      created: true,
      stage: 'create',
      reason: outcome.reason,
      preparation: null,
    }
  }
  if (outcome.status !== 'created') {
    return {
      status: 'not-ready',
      sessionId: null,
      created: false,
      stage: 'create',
      reason: outcome.reason,
      preparation: null,
    }
  }
  const preparationRequest: FoundationPreparationRequest = {
    sessionId: outcome.sessionId,
    authorizedRoot: request.authorizedRoot,
    enclosureSegments: request.enclosureSegments,
  }
  const prepared = await port.prepareExistingSession(preparationRequest)
  if (!prepared.ok) {
    return {
      status: 'not-ready',
      sessionId: outcome.sessionId,
      created: true,
      stage: 'prepare',
      reason: prepared.error.code,
      preparation: null,
    }
  }
  if (!prepared.value.ready) {
    return {
      status: 'not-ready',
      sessionId: outcome.sessionId,
      created: true,
      stage: 'prepare',
      reason: prepared.value.reason,
      preparation: prepared.value,
    }
  }
  return {
    status: 'ready',
    sessionId: outcome.sessionId,
    created: true,
    preparation: prepared.value,
  }
}
