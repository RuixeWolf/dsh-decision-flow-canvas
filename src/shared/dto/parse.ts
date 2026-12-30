import type { z } from 'zod';
import { appError, type AppResult } from '../errors/error.js';
import { err, ok } from '../result.js';

/**
 * Validates an untrusted boundary payload. Any failure becomes a stable
 * INVALID_REQUEST with only the field path and a machine reason; no raw input
 * is echoed back.
 */
export function parseBoundaryDto<T>(
  schema: z.ZodType<T, unknown>,
  input: unknown,
): AppResult<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const firstIssue = parsed.error.issues[0];
  let rawField = (firstIssue?.path ?? []).map((part) => String(part)).join('.');
  const issueRecord = firstIssue as { code?: string; keys?: unknown } | undefined;
  if (issueRecord?.code === 'unrecognized_keys' && Array.isArray(issueRecord.keys)) {
    const firstKey = issueRecord.keys[0];
    if (typeof firstKey === 'string') {
      rawField = rawField.length > 0 ? `${rawField}.${firstKey}` : firstKey;
    }
  }
  const field = rawField.length === 0 ? '$' : rawField.slice(0, 120);
  return err(appError('INVALID_REQUEST', { field, reason: 'schema_invalid' }));
}

/**
 * Boundary command helper: the domain mutation callback is invoked only after
 * the payload has passed strict validation.
 */
export function runValidatedBoundary<T, R>(
  schema: z.ZodType<T, unknown>,
  input: unknown,
  apply: (dto: T) => AppResult<R>,
): AppResult<R> {
  const parsed = parseBoundaryDto(schema, input);
  if (!parsed.ok) return parsed;
  return apply(parsed.value);
}
