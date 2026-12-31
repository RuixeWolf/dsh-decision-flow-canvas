import { z } from 'zod'
import { GATE_MODES } from '../vocabulary.js'
import { jsonValueSchema, workflowIdSchema } from './primitives.js'

export const jsonObjectSchema = z.record(z.string(), jsonValueSchema)
export const stringListSchema = z.array(z.string().max(2000))

export const operationResourcesSchema = z.array(
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('staging_path'),
      pathKind: z.enum(['file', 'directory']),
      rootId: z.string().min(1).max(120),
      relativePath: z.string().min(1).max(1000),
      marker: z.string().min(1).max(256),
      publishIntent: z
        .strictObject({
          destination: z.string().min(1).max(1024),
          manifestHash: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .optional(),
    }),
    z.strictObject({
      kind: z.literal('native_session'),
      sessionRef: z.string().min(1).max(256),
    }),
  ])
)

export const operationPayloadWrapperSchema = z.strictObject({
  request: jsonValueSchema,
  callMarker: z.string().min(1).max(256).nullable(),
})

export const workflowCreationPayloadSchema = z.strictObject({
  title: z.string().min(1).max(200),
  description: z.string().max(4000),
  implementationMode: z.enum(GATE_MODES),
  acceptanceMode: z.enum(GATE_MODES),
  stages: z.array(z.string().min(1).max(80)).max(20),
})

export const workflowCreationResultSchema = z.strictObject({
  workflowId: workflowIdSchema,
  workspaceId: z.string().min(1).max(256),
  rootPath: z.string().min(1).max(1000),
  title: z.string().min(1).max(200),
})
