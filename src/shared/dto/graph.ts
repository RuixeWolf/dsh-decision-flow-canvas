import { z } from 'zod';
import { EDGE_KINDS } from '../vocabulary.js';
import { isoTimestampSchema, nodeIdSchema } from './primitives.js';
import { nodePhaseSchema } from './node.js';

export const edgeKindSchema = z.enum(EDGE_KINDS);

export const graphNodeDtoSchema = z.strictObject({
  id: nodeIdSchema,
  parentNodeId: nodeIdSchema.nullable(),
  sourceNodeId: nodeIdSchema.nullable(),
  phase: nodePhaseSchema,
  archivedAt: isoTimestampSchema.nullable(),
});

export const graphEdgeDtoSchema = z.strictObject({
  id: z.string().min(1).max(200),
  from: nodeIdSchema,
  to: nodeIdSchema,
  kind: edgeKindSchema,
});

export const graphProjectionDtoSchema = z.strictObject({
  nodes: z.array(graphNodeDtoSchema),
  edges: z.array(graphEdgeDtoSchema),
});

export type GraphProjectionDto = Readonly<z.infer<typeof graphProjectionDtoSchema>>;
