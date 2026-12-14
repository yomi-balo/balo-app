import { describe, it, expect } from 'vitest';
import { magicAuthFailure, signInCodeSchema, statusOf, workosCodeOf } from './magic-auth';

describe('statusOf', () => {
  it('reads a numeric status', () => {
    expect(statusOf({ status: 429 })).toBe(429);
  });

  it.each([null, 'boom', {}, { status: '400' }])('returns undefined for %j', (value) => {
    expect(statusOf(value)).toBeUndefined();
  });
});

describe('workosCodeOf', () => {
  it('prefers the error code and falls back to rawData.code', () => {
    expect(workosCodeOf({ code: 'a', rawData: { code: 'b' } })).toBe('a');
    expect(workosCodeOf({ rawData: { code: 'b' } })).toBe('b');
  });

  it.each([null, 'boom', {}, { code: 4 }])('returns undefined for %j', (value) => {
    expect(workosCodeOf(value)).toBeUndefined();
  });
});

describe('magicAuthFailure', () => {
  it('maps a 429 to rate_limited', () => {
    expect(magicAuthFailure({ status: 429 })).toBe('rate_limited');
  });

  it.each([400, 401, 404, 422])('maps a %i to invalid_code', (status) => {
    expect(magicAuthFailure({ status })).toBe('invalid_code');
  });

  it.each(['user_suspended', 'sso_required', 'mfa_enrollment', 'email_verification_required'])(
    'maps the account-state code %s to failed even on a 4xx',
    (code) => {
      expect(magicAuthFailure({ status: 400, code })).toBe('failed');
      expect(magicAuthFailure({ status: 403, rawData: { code } })).toBe('failed');
    }
  );

  it('maps an unknown 4xx code to invalid_code', () => {
    expect(magicAuthFailure({ status: 400, code: 'invalid_one_time_code' })).toBe('invalid_code');
  });

  it('maps a 5xx and a non-SDK error to failed', () => {
    expect(magicAuthFailure({ status: 503 })).toBe('failed');
    expect(magicAuthFailure(new Error('network down'))).toBe('failed');
    expect(magicAuthFailure('boom')).toBe('failed');
  });
});

describe('signInCodeSchema', () => {
  it('accepts six digits and strips spaces', () => {
    expect(signInCodeSchema.parse('123456')).toBe('123456');
    expect(signInCodeSchema.parse(' 123 456 ')).toBe('123456');
  });

  it.each(['12345', '1234567', 'abcdef', '12345a', '', '1'.repeat(17)])('rejects %j', (value) => {
    expect(signInCodeSchema.safeParse(value).success).toBe(false);
  });
});
