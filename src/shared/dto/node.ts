import { z } from 'zod';
import { NODE_HEALTHS, NODE_PHASES, WORKFLOW_LIFECYCLES } from '../vocabulary.js';
import {
  candidateGroupIdSchema,
  isoTimestampSchema,
  nativeSessionIdSchema,
  nodeIdSchema,
  revisionSchema,
  stageIdSchema,
  workflowIdSchema,
} from './primitives.js';

export const nodePhaseSchema = z.enum(NODE_PHASES);
export const nodeHealthSchema = z.enum(NODE_HEALTHS);
export const workflowLifecycleSchema = z.enum(WORKFLOW_LIFECYCLES);

export const nodeSnapshotDtoSchema = z.strictObject({
  id: nodeIdSchema,
  workflowId: workflowIdSchema,
  candidateGroupId: candidateGroupIdSchema,
  stageId: stageIdSchema.nullable(),
  parentNodeId: nodeIdSchema.nullable(),
  sourceNodeId: nodeIdSchema.nullable(),
  nativeSessionId: nativeSessionIdSchema.nullable(),
  phase: nodePhaseSchema,
  health: nodeHealthSchema,
  archivedAt: isoTimestampSchema.nullable(),
  revision: revisionSchema,
});
export type NodeSnapshotDto = Readonly<z.infer<typeof nodeSnapshotDtoSchema>>;

export const workflowSnapshotDtoSchema = z.strictObject({
  id: workflowIdSchema,
  lifecycle: workflowLifecycleSchema,
  archivedAt: isoTimestampSchema.nullable(),
  revision: revisionSchema,
});
export type WorkflowSnapshotDto = Readonly<z.infer<typeof workflowSnapshotDtoSchema>>;
