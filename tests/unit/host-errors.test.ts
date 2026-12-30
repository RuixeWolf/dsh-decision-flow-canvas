import { describe, expect, it } from 'vitest';
import {
  HostOperationError,
  mapHostError,
  parseErrorDto,
  toErrorDto,
  translateError,
  type NativeSessionId,
  type NativeSessionRef,
} from '../../src/index.js';

const SECRET_TEXT = 'SECRET_TOKEN_XYZ at C:\\Users\\alice\\project\\secret.txt';
const REF: NativeSessionRef = { nativeSessionId: 'session-42' as NativeSessionId };

describe('host failure to stable error mapping', () => {
  it('maps permission denial to PERMISSION_DENIED without exposing raw exceptions', () => {
    const raw = new Error(SECRET_TEXT);
    const hostError = HostOperationError.permissionDenied('followup', raw);
    expect(hostError).toBeInstanceOf(Error);
    expect(hostError.kind).toBe('permission_denied');
    expect(hostError.operation).toBe('followup');
    expect(hostError.sessionRef).toBeNull();
    expect(hostError.getInternalCause()).toBe(raw);
    expect(hostError.message).not.toContain('SECRET');

    const mapped = mapHostError(hostError, { operation: 'followup', sessionRef: REF });
    expect(mapped.code).toBe('PERMISSION_DENIED');
    expect(mapped.params).toEqual({ operation: 'followup' });
    expect(mapped.getInternalCause()).toBe(raw);
    const dto = toErrorDto(mapped);
    expect(JSON.stringify(dto)).not.toContain('SECRET');
    expect(translateError('en', mapped)).not.toContain('SECRET');
    expect(parseErrorDto(dto)).toEqual({ ok: true, value: dto });
  });

  it('maps missing sessions to MISSING_NATIVE_SESSION with an explicit session reference', () => {
    const mapped = mapHostError(HostOperationError.missingSession('readSession', REF.nativeSessionId), {
      operation: 'readSession',
      sessionRef: REF,
    });
    expect(mapped.code).toBe('MISSING_NATIVE_SESSION');
    expect(mapped.params).toEqual({
      operation: 'readSession',
      sessionRef: REF.nativeSessionId,
    });
    const dto = toErrorDto(mapped);
    expect(parseErrorDto(dto).ok).toBe(true);

    const withoutExplicitRef = mapHostError(HostOperationError.missingSession('cancel', ''), {
      operation: 'cancel',
      sessionRef: REF,
    });
    expect(withoutExplicitRef.code).toBe('MISSING_NATIVE_SESSION');
    expect(withoutExplicitRef.params).toEqual({
      operation: 'cancel',
      sessionRef: REF.nativeSessionId,
    });

    const withoutAnyRef = mapHostError(HostOperationError.missingSession('subscribe', 'unknown'), {
      operation: 'subscribe',
    });
    expect(withoutAnyRef.params).toEqual({ operation: 'subscribe', sessionRef: 'unknown' });
  });

  it('maps unknown outcomes to NATIVE_OUTCOME_UNKNOWN with an internal cause only', () => {
    const raw = new Error(SECRET_TEXT);
    const mapped = mapHostError(
      HostOperationError.unknownOutcome('followup', REF.nativeSessionId, raw),
      { operation: 'followup', sessionRef: REF },
    );
    expect(mapped.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(mapped.params).toEqual({
      operation: 'followup',
      sessionRef: REF.nativeSessionId,
    });
    expect(mapped.getInternalCause()).toBe(raw);
    expect(JSON.stringify(mapped)).not.toContain('SECRET');
    expect(JSON.stringify(toErrorDto(mapped))).not.toContain('SECRET');
    expect(translateError('zh-CN', mapped)).not.toContain('SECRET');
    expect(parseErrorDto(toErrorDto(mapped)).ok).toBe(true);

    const noSession = mapHostError(HostOperationError.unknownOutcome('createSession'), {
      operation: 'createSession',
    });
    expect(noSession.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(noSession.params).toEqual({ operation: 'createSession', sessionRef: null });
    expect(parseErrorDto(toErrorDto(noSession)).ok).toBe(true);
  });

  it('maps arbitrary raw host exceptions and thrown values to NATIVE_OUTCOME_UNKNOWN', () => {
    const raw = new Error(SECRET_TEXT);
    (raw as Error & { code?: string }).code = 'EPERM';
    const mapped = mapHostError(raw, { operation: 'cancel', sessionRef: REF });
    expect(mapped.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(mapped.params).toEqual({ operation: 'cancel', sessionRef: REF.nativeSessionId });
    expect(mapped.getInternalCause()).toBe(raw);
    expect(mapped.message).not.toContain('SECRET');
    expect(JSON.stringify(mapped)).not.toContain('SECRET');
    expect(JSON.stringify(toErrorDto(mapped))).not.toContain('EPERM');
    expect(parseErrorDto(toErrorDto(mapped)).ok).toBe(true);

    const thrownString = mapHostError('raw SECRET string', { operation: 'navigate' });
    expect(thrownString.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(thrownString.params).toEqual({ operation: 'navigate', sessionRef: null });
    expect(thrownString.getInternalCause()).toBe('raw SECRET string');
    expect(JSON.stringify(thrownString)).not.toContain('SECRET');

    const thrownObject = { message: SECRET_TEXT };
    const mappedObject = mapHostError(thrownObject, { operation: 'awaitIdle' });
    expect(mappedObject.code).toBe('NATIVE_OUTCOME_UNKNOWN');
    expect(mappedObject.getInternalCause()).toBe(thrownObject);
    expect(JSON.stringify(mappedObject)).not.toContain('SECRET');

    // A HostOperationError with a null session ref falls back to the context ref.
    const fallback = mapHostError(HostOperationError.unknownOutcome('followup'), {
      operation: 'followup',
      sessionRef: REF,
    });
    expect(fallback.params).toEqual({ operation: 'followup', sessionRef: REF.nativeSessionId });
  });
});
