import { describe, expect, it } from 'vitest';
import { isMarketingHomePath } from './is-marketing-home-path';

describe('isMarketingHomePath', () => {
  it('matches the bare root path', () => {
    expect(isMarketingHomePath('/')).toBe(true);
  });

  it('ignores a query string', () => {
    expect(isMarketingHomePath('/?utm_source=x')).toBe(true);
  });

  it('ignores a hash', () => {
    expect(isMarketingHomePath('/#hero')).toBe(true);
  });

  it('ignores both a query string and a hash', () => {
    expect(isMarketingHomePath('/?ref=y#hero')).toBe(true);
  });

  it('does not match a nested marketing route', () => {
    expect(isMarketingHomePath('/experts')).toBe(false);
    expect(isMarketingHomePath('/experts/some-username')).toBe(false);
  });

  it('does not match an empty string', () => {
    expect(isMarketingHomePath('')).toBe(false);
  });

  it('does not match a lookalike path', () => {
    expect(isMarketingHomePath('//')).toBe(false);
  });

  // BAL-504 — the anonymous home's own route.
  it('matches the anon home path', () => {
    expect(isMarketingHomePath('/anon')).toBe(true);
  });

  it('ignores a query string on the anon home path', () => {
    expect(isMarketingHomePath('/anon?x')).toBe(true);
  });

  it('ignores a hash on the anon home path', () => {
    expect(isMarketingHomePath('/anon#y')).toBe(true);
  });

  it('does not match a lookalike or nested anon path', () => {
    expect(isMarketingHomePath('/anonymous')).toBe(false);
    expect(isMarketingHomePath('/anon/x')).toBe(false);
  });
});

// BAL-715 — the previous home, kept at `/v3` as a noindex preview (TEMPORARY).
describe('isMarketingHomePath — v3 preview', () => {
  it('matches the v3 preview path', () => {
    expect(isMarketingHomePath('/v3')).toBe(true);
  });

  it('ignores a query string and a hash on the v3 preview path', () => {
    expect(isMarketingHomePath('/v3?a')).toBe(true);
    expect(isMarketingHomePath('/v3#b')).toBe(true);
    expect(isMarketingHomePath('/v3?a#b')).toBe(true);
  });

  it('does not match a nested or lookalike v3 path', () => {
    expect(isMarketingHomePath('/v3/x')).toBe(false);
    expect(isMarketingHomePath('/v3x')).toBe(false);
    expect(isMarketingHomePath('/v2')).toBe(false);
  });
});
