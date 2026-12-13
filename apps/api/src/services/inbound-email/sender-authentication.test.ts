import { describe, expect, it } from 'vitest';
import { hasFailedSenderAuthentication } from './sender-authentication.js';

describe('hasFailedSenderAuthentication', () => {
  it.each([
    ['all pass', 'mx.brevo.example; spf=pass smtp.mailfrom=acme.com; dkim=pass; dmarc=pass'],
    ['softfail', 'mx.brevo.example; spf=softfail smtp.mailfrom=acme.com'],
    ['neutral and none', 'mx.brevo.example; spf=neutral; dmarc=none'],
    ['a fail only inside a comment', 'mx.brevo.example; dkim=fail (spf=fail upstream) header.d=a'],
    ['a longer verdict that merely starts with fail', 'mx.example; spf=failure'],
  ])('is false for %s', (_label, value) => {
    expect(hasFailedSenderAuthentication({ 'Authentication-Results': value })).toBe(false);
  });

  it.each([
    ['spf fail', 'mx.brevo.example; spf=fail smtp.mailfrom=acme.com; dmarc=pass'],
    ['dmarc fail', 'mx.brevo.example; spf=pass; dmarc=fail (p=reject) header.from=acme.com'],
    ['upper case', 'MX.BREVO.EXAMPLE; SPF=FAIL'],
    ['newline-folded clauses', 'mx.brevo.example;\r\n\tspf=pass;\r\n\tdmarc=fail'],
  ])('is true for %s', (_label, value) => {
    expect(hasFailedSenderAuthentication({ 'Authentication-Results': value })).toBe(true);
  });

  it('is false when the header is missing or there are no headers', () => {
    expect(hasFailedSenderAuthentication({})).toBe(false);
    expect(hasFailedSenderAuthentication({ Subject: 'spf=fail dmarc=fail' })).toBe(false);
  });

  it('matches the header name case-insensitively', () => {
    expect(hasFailedSenderAuthentication({ 'authentication-results': 'x; spf=fail' })).toBe(true);
    expect(hasFailedSenderAuthentication({ 'AUTHENTICATION-RESULTS': 'x; dmarc=fail' })).toBe(true);
  });

  it('reads every instance of an array-valued header, failing if any fails', () => {
    expect(
      hasFailedSenderAuthentication({
        'Authentication-Results': ['mx1; spf=pass; dmarc=pass', 'mx2; dmarc=fail'],
      })
    ).toBe(true);
    expect(
      hasFailedSenderAuthentication({
        'Authentication-Results': ['mx1; spf=pass', 'mx2; dmarc=pass'],
      })
    ).toBe(false);
  });

  it('reads separate header keys that differ only by case', () => {
    expect(
      hasFailedSenderAuthentication({
        'Authentication-Results': 'mx1; spf=pass',
        'authentication-results': 'mx2; spf=fail',
      })
    ).toBe(true);
  });
});
