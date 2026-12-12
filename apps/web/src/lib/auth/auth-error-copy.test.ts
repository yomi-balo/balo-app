import { describe, it, expect } from 'vitest';
import { resolveAuthNotice, resolveErrorMessage, SESSION_EXPIRED_MESSAGE } from './auth-error-copy';

describe('resolveAuthNotice', () => {
  it('shows a retired login as a notice', () => {
    expect(resolveAuthNotice('account_inactive')).toBe('retired_login');
  });

  it.each([null, '', 'account_suspended', 'account_deleted', 'auth_failed', 'toString'])(
    'has no notice for %s',
    (code) => {
      expect(resolveAuthNotice(code)).toBeUndefined();
    }
  );
});

describe('resolveErrorMessage', () => {
  it('surfaces no error line for a code shown as a notice, not even the generic fallback', () => {
    expect(resolveErrorMessage('account_inactive')).toBeUndefined();
  });

  it('keeps the two account refusals as error lines', () => {
    expect(resolveErrorMessage('account_suspended')).toBe(
      'Your account has been suspended. Please contact support.'
    );
    expect(resolveErrorMessage('account_deleted')).toBe(
      'Your account is no longer active. Please contact support.'
    );
  });

  it('maps a known code, falls back for an unknown one, and is silent when absent', () => {
    expect(resolveErrorMessage('session_expired')).toBe(SESSION_EXPIRED_MESSAGE);
    expect(resolveErrorMessage('something_new')).toBe('Authentication failed. Please try again.');
    expect(resolveErrorMessage(null)).toBeUndefined();
  });
});
