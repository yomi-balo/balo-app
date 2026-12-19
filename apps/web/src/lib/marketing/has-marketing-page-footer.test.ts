import { describe, expect, it } from 'vitest';
import { MARKETING_PAGE_FOOTER_PATHS, hasMarketingPageFooter } from './has-marketing-page-footer';

describe('hasMarketingPageFooter', () => {
  it('pins the four content paths', () => {
    expect(MARKETING_PAGE_FOOTER_PATHS).toEqual([
      '/how-it-works',
      '/for-experts',
      '/pricing',
      '/contact',
    ]);
  });

  it.each(['/how-it-works', '/for-experts', '/pricing', '/contact'])('is true for %s', (path) => {
    expect(hasMarketingPageFooter(path)).toBe(true);
  });

  it.each(['/', '/anon', '/v3'])('is true for the marketing home path %s', (path) => {
    expect(hasMarketingPageFooter(path)).toBe(true);
  });

  it('ignores a query string or hash', () => {
    expect(hasMarketingPageFooter('/pricing?ref=nav')).toBe(true);
    expect(hasMarketingPageFooter('/for-experts#join')).toBe(true);
    expect(hasMarketingPageFooter('/how-it-works?x=1#faq')).toBe(true);
  });

  it.each([
    '/contact/extra',
    '/experts',
    '/experts/jane',
    '/help',
    '/pricing/extra',
    '/how-it-works-2',
    '',
  ])('is false for %s', (path) => {
    expect(hasMarketingPageFooter(path)).toBe(false);
  });
});
