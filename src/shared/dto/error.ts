import { z } from 'zod';
import { ERROR_CODES, validateErrorParams } from '../errors/error-codes.js';
import type { ErrorDto } from '../errors/error.js';
import type { AppResult } from '../errors/error.js';
import { parseBoundaryDto } from './parse.js';

export const errorCodeSchema = z.enum(ERROR_CODES);

export const errorParamValueSchema = z.union([
  // Path-key diagnostics may expand under Unicode case folding (up to ~3x);
  // validateErrorParams still enforces per-code bounds and safe syntax.
  z.string().max(4096),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const errorDtoSchema = z
  .strictObject({
    code: errorCodeSchema,
    params: z.record(z.string(), errorParamValueSchema),
  })
  .superRefine((value, context) => {
    if (!validateErrorParams(value.code, value.params)) {
      context.addIssue({
        code: 'custom',
        path: ['params'],
        message: 'invalid_error_params',
      });
    }
  });

export function parseErrorDto(input: unknown): AppResult<ErrorDto> {
  return parseBoundaryDto(errorDtoSchema, input) as AppResult<ErrorDto>;
}
