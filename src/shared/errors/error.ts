import type { ErrorParams, ErrorCode } from './error-codes.js';
import type { Result } from '../result.js';

/** JSON primitives only: no objects, arrays, errors, causes or stack traces. */
export type ErrorParamValue = string | number | boolean | null;

export interface ErrorDto {
  readonly code: ErrorCode;
  readonly params: Readonly<Record<string, ErrorParamValue>>;
}

/**
 * Stable application error. `params` are safe typed values; an internal cause
 * reference may be retained for diagnostics but is kept in a private field and
 * is never enumerated, serialized to DTOs, localized or logged.
 */
export class AppError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C;
  readonly params: ErrorParams<C>;
  readonly #internalCause: unknown;

  constructor(code: C, params: ErrorParams<C>, options: { readonly cause?: unknown } = {}) {
    super(code);
    this.name = 'AppError';
    this.code = code;
    this.params = Object.freeze({ ...params }) as ErrorParams<C>;
    this.#internalCause = options.cause;
  }

  getInternalCause(): unknown {
    return this.#internalCause;
  }

  toJSON(): ErrorDto {
    return toErrorDto(this);
  }
}

export function appError<C extends ErrorCode>(
  code: C,
  params: ErrorParams<C>,
  cause?: unknown,
): AppError<C> {
  return new AppError(code, params, cause === undefined ? {} : { cause });
}

/** Boundary serializer: strips everything except the stable code and params. */
export function toErrorDto(error: AppError): ErrorDto {
  return {
    code: error.code,
    params: { ...error.params } as Readonly<Record<string, ErrorParamValue>>,
  };
}

export type AppResult<T> = Result<T, AppError>;
