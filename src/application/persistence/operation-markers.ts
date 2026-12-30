import { canonicalJson, type JsonValue } from '../../shared/canonical-json.js';
import type { NodeId, OperationId, WorkflowId } from '../../shared/ids.js';
import type { DigestPort } from '../ports/digest.js';

export function operationCallMarker(kind: string, operationId: OperationId): string {
  return `dfc:${kind}:${operationId}`;
}

export function operationRequestDigest(
  digest: DigestPort,
  input: {
    readonly kind: string;
    readonly workflowId: WorkflowId;
    readonly nodeId: NodeId | null;
    readonly request: JsonValue;
  },
): string {
  return digest.sha256Hex(
    canonicalJson({
      kind: input.kind,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      request: input.request,
    }),
  );
}
