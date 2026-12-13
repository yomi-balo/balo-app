import { describe, expect, it } from 'vitest';
import {
  REPLY_ADDRESS_PREFIX,
  REPLY_ROUTE_TOKEN_LENGTH,
  extractReplyRouteToken,
  formatReplyAddress,
  generateReplyRouteToken,
  hashReplyRouteToken,
} from './reply-address';

const DOMAIN = 'reply.balo.expert';

describe('generateReplyRouteToken', () => {
  it('is 52 lowercase base32 characters', () => {
    const token = generateReplyRouteToken();
    expect(REPLY_ROUTE_TOKEN_LENGTH).toBe(52);
    expect(token).toMatch(/^[a-z2-7]{52}$/);
  });

  it('is different on every call', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateReplyRouteToken()));
    expect(tokens.size).toBe(50);
  });

  it('keeps the local part within the 64-character limit', () => {
    const address = formatReplyAddress(generateReplyRouteToken(), DOMAIN);
    const localPart = address.slice(0, address.indexOf('@'));
    expect(localPart.length).toBeLessThanOrEqual(64);
  });
});

describe('hashReplyRouteToken', () => {
  it('is a 64-character hex digest', () => {
    expect(hashReplyRouteToken(generateReplyRouteToken())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable and ignores token case', () => {
    const token = generateReplyRouteToken();
    expect(hashReplyRouteToken(token)).toBe(hashReplyRouteToken(token));
    expect(hashReplyRouteToken(token.toUpperCase())).toBe(hashReplyRouteToken(token));
  });

  it('differs between tokens and never equals the token', () => {
    const a = generateReplyRouteToken();
    const b = generateReplyRouteToken();
    expect(hashReplyRouteToken(a)).not.toBe(hashReplyRouteToken(b));
    expect(hashReplyRouteToken(a)).not.toContain(a);
  });

  it('matches the known SHA-256 of a fixed input', () => {
    expect(hashReplyRouteToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});

describe('formatReplyAddress', () => {
  it('prefixes the token and appends the domain', () => {
    expect(formatReplyAddress('tok', DOMAIN)).toBe(`${REPLY_ADDRESS_PREFIX}tok@${DOMAIN}`);
    expect(REPLY_ADDRESS_PREFIX).toBe('r+');
  });
});

describe('extractReplyRouteToken', () => {
  it('round-trips a generated address', () => {
    const token = generateReplyRouteToken();
    expect(extractReplyRouteToken(formatReplyAddress(token, DOMAIN), DOMAIN)).toBe(token);
  });

  it('folds case in the domain, the prefix and the token', () => {
    const token = generateReplyRouteToken();
    const shouty = formatReplyAddress(token, DOMAIN).toUpperCase();
    expect(extractReplyRouteToken(shouty, DOMAIN)).toBe(token);
    expect(extractReplyRouteToken(formatReplyAddress(token, DOMAIN), DOMAIN.toUpperCase())).toBe(
      token
    );
  });

  it('tolerates surrounding whitespace', () => {
    const token = generateReplyRouteToken();
    expect(extractReplyRouteToken(`  ${formatReplyAddress(token, DOMAIN)} `, DOMAIN)).toBe(token);
  });

  const token = generateReplyRouteToken();
  it.each([
    ['a different domain', `r+${token}@other.example`],
    ['a subdomain of the domain', `r+${token}@sub.${DOMAIN}`],
    ['a missing prefix', `${token}@${DOMAIN}`],
    ['a wrong prefix', `x+${token}@${DOMAIN}`],
    ['a short token', `r+${token.slice(1)}@${DOMAIN}`],
    ['a long token', `r+${token}a@${DOMAIN}`],
    ['characters outside the alphabet', `r+${token.slice(1)}1@${DOMAIN}`],
    ['no at sign', `r+${token}`],
    ['an empty string', ''],
  ])('returns null for %s', (_label, address) => {
    expect(extractReplyRouteToken(address, DOMAIN)).toBeNull();
  });
});
