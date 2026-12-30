import type { NativeSessionRef } from '../../application/ports/host-contract.js';
import { appError, type AppError } from '../../shared/errors/index.js';
import type { HostOperation } from '../../shared/vocabulary.js';

export type HostFailureKind = 'permission_denied' | 'missing_session' | 'unknown_outcome';

export interface HostOperationErrorOptions {
  readonly sessionRef?: string | null;
  readonly cause?: unknown;
}

/**
 * Project-owned host boundary failure. It may wrap a raw host exception as an
 * internal cause, but that cause is never copied into public error params.
 */
export class HostOperationError extends Error {
  readonly kind: HostFailureKind;
  readonly operation: HostOperation;
  readonly sessionRef: string | null;
  readonly #internalCause: unknown;

  constructor(kind: HostFailureKind, operation: HostOperation, options: HostOperationErrorOptions = {}) {
    super(`Host operation failed (${kind})`);
    this.name = 'HostOperationError';
    this.kind = kind;
    this.operation = operation;
    this.sessionRef = options.sessionRef ?? null;
    this.#internalCause = options.cause;
  }

  getInternalCause(): unknown {
    return this.#internalCause;
  }

  static permissionDenied(operation: HostOperation, cause?: unknown): HostOperationError {
    return new HostOperationError(
      'permission_denied',
      operation,
      cause === undefined ? {} : { cause },
    );
  }

  static missingSession(
    operation: HostOperation,
    sessionRef: string,
    cause?: unknown,
  ): HostOperationError {
    return new HostOperationError('missing_session', operation, {
      sessionRef,
      ...(cause === undefined ? {} : { cause }),
    });
  }

  static unknownOutcome(
    operation: HostOperation,
    sessionRef: string | null = null,
    cause?: unknown,
  ): HostOperationError {
    return new HostOperationError('unknown_outcome', operation, {
      sessionRef,
      ...(cause === undefined ? {} : { cause }),
    });
  }
}

export interface HostErrorContext {
  readonly operation: HostOperation;
  readonly sessionRef?: NativeSessionRef | null;
}

/**
 * Maps host failures to the stable P1 error catalogue:
 * permission denial -> PERMISSION_DENIED, missing session ->
 * MISSING_NATIVE_SESSION, everything unconfirmed (including raw exceptions)
 * -> NATIVE_OUTCOME_UNKNOWN. Raw host messages never enter params or DTOs;
 * the original value is kept only as a private internal cause.
 */
export function mapHostError(error: unknown, context: HostErrorContext): AppError {
  const fallbackRef = context.sessionRef?.nativeSessionId ?? null;
  if (error instanceof HostOperationError) {
    const cause = error.getInternalCause();
    const sessionRef =
      error.sessionRef !== null && error.sessionRef.length > 0 ? error.sessionRef : fallbackRef;
    switch (error.kind) {
      case 'permission_denied':
        return appError('PERMISSION_DENIED', { operation: error.operation }, cause);
      case 'missing_session':
        return appError(
          'MISSING_NATIVE_SESSION',
          { operation: error.operation, sessionRef: sessionRef ?? 'unknown' },
          cause,
        );
      case 'unknown_outcome':
        return appError(
          'NATIVE_OUTCOME_UNKNOWN',
          { operation: error.operation, sessionRef },
          cause,
        );
    }
  }
  return appError(
    'NATIVE_OUTCOME_UNKNOWN',
    { operation: context.operation, sessionRef: fallbackRef },
    error,
  );
}
