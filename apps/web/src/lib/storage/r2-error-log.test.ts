import { describe, expect, it } from 'vitest';
import { describeR2ErrorForLog, isR2NotFoundError } from './r2-error-log';

const KEY =
  'project-documents/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333';

describe('describeR2ErrorForLog', () => {
  it('returns the S3 error code and HTTP status from an AWS SDK error', () => {
    const error = Object.assign(new Error(`The specified key does not exist: ${KEY}`), {
      name: 'NoSuchKey',
      $metadata: { httpStatusCode: 404 },
    });
    expect(describeR2ErrorForLog(error)).toEqual({ errorName: 'NoSuchKey', httpStatus: 404 });
  });

  it('never carries the message, so a key echoed by the vendor stays out of the log', () => {
    const error = Object.assign(new Error(`Access denied for ${KEY}`), {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    });
    expect(JSON.stringify(describeR2ErrorForLog(error))).not.toContain(KEY);
  });

  it('returns a null status for a plain Error', () => {
    expect(describeR2ErrorForLog(new Error(KEY))).toEqual({ errorName: 'Error', httpStatus: null });
  });

  it('returns unknown for a non-object throw', () => {
    expect(describeR2ErrorForLog(KEY)).toEqual({ errorName: 'unknown', httpStatus: null });
    expect(describeR2ErrorForLog(null)).toEqual({ errorName: 'unknown', httpStatus: null });
  });

  it('ignores a non-numeric status and a non-string name', () => {
    expect(describeR2ErrorForLog({ name: 42, $metadata: { httpStatusCode: '500' } })).toEqual({
      errorName: 'unknown',
      httpStatus: null,
    });
  });
});

describe('isR2NotFoundError', () => {
  it('is true for NoSuchKey, NotFound and an HTTP 404', () => {
    expect(isR2NotFoundError({ name: 'NoSuchKey' })).toBe(true);
    expect(isR2NotFoundError({ name: 'NotFound' })).toBe(true);
    expect(isR2NotFoundError({ name: 'Other', $metadata: { httpStatusCode: 404 } })).toBe(true);
  });

  it('is false for AccessDenied/403, a 500 and a non-object', () => {
    expect(isR2NotFoundError({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).toBe(
      false
    );
    expect(isR2NotFoundError({ name: 'InternalError', $metadata: { httpStatusCode: 500 } })).toBe(
      false
    );
    expect(isR2NotFoundError('NoSuchKey')).toBe(false);
    expect(isR2NotFoundError(null)).toBe(false);
  });
});
