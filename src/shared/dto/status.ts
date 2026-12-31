import { z } from 'zod'
import { NATIVE_RUN_STATUSES, OPERATION_STATUSES } from '../vocabulary.js'
import { errorDtoSchema } from './error.js'
import {
  isoTimestampSchema,
  nativeRunIdSchema,
  operationIdSchema,
  revisionSchema,
} from './primitives.js'

export const runStatusDtoSchema = z.strictObject({
  status: z.enum(NATIVE_RUN_STATUSES),
  runId: nativeRunIdSchema.nullable(),
  reason: z.string().max(200).nullable(),
})
export type RunStatusDto = Readonly<z.infer<typeof runStatusDtoSchema>>

export const operationStatusDtoSchema = z.strictObject({
  operationId: operationIdSchema,
  kind: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'invalid_operation_kind'),
  status: z.enum(OPERATION_STATUSES),
  revision: revisionSchema.nullable(),
  error: errorDtoSchema.nullable(),
  updatedAt: isoTimestampSchema,
})
export type OperationStatusDto = Readonly<z.infer<typeof operationStatusDtoSchema>>
