import { describe, expect, it } from 'vitest';
import { EXCLUDED_EMAIL_DOMAINS, isExcluded, parseExcludedEmails } from './exclusions';

describe('parseExcludedEmails', () => {
  it('trims, lower-cases and skips blank and comment lines', () => {
    const set = parseExcludedEmails('  Dana@Example.com \n\n# a note\r\nlee@example.org\n   \n');
    expect([...set].sort()).toEqual(['dana@example.com', 'lee@example.org']);
  });

  it('is empty for an empty file', () => {
    expect(parseExcludedEmails('').size).toBe(0);
  });
});

describe('isExcluded', () => {
  it('excludes the test-account domains', () => {
    expect(EXCLUDED_EMAIL_DOMAINS).toEqual(['revido.io', 'revido.co']);
    expect(isExcluded('a@revido.io', new Set())).toBe(true);
    expect(isExcluded('A@Revido.CO', new Set())).toBe(true);
  });

  it('matches the domain exactly, not as a suffix or a subdomain', () => {
    expect(isExcluded('a@notrevido.io', new Set())).toBe(false);
    expect(isExcluded('a@mail.revido.io', new Set())).toBe(false);
    expect(isExcluded('a@revido.io.example.com', new Set())).toBe(false);
  });

  it('excludes an exact listed email only', () => {
    const listed = new Set(['dana@example.com']);
    expect(isExcluded('Dana@Example.com', listed)).toBe(true);
    expect(isExcluded('dana2@example.com', listed)).toBe(false);
    expect(isExcluded('other@example.com', listed)).toBe(false);
  });
});
