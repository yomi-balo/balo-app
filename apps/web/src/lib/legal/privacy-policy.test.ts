import { describe, expect, it } from 'vitest';
import { assertLegalContent } from '@/test/legal-suites';
import { PRIVACY_POLICY_DOCUMENT, PRIVACY_POLICY_VERSION } from './privacy-policy';

describe('Privacy Policy content', () => {
  it('passes the structural checks', () => {
    assertLegalContent(PRIVACY_POLICY_DOCUMENT, {
      sections: 19,
      preamble: 0,
      afters: 1,
      clausesByDepth: { 2: 68, 3: 73, 4: 0, 5: 0 },
    });
  });
});

describe('privacy policy', () => {
  it('is version 2026-12-06 and its Last Updated line names that date', () => {
    expect(PRIVACY_POLICY_VERSION).toBe('2026-12-06');
    expect(PRIVACY_POLICY_DOCUMENT.lastUpdatedLine).toBe('*Last Updated: 6 December 2026*');
  });

  it('names its own source module', () => {
    expect(PRIVACY_POLICY_DOCUMENT.sourceModule).toBe('privacy-policy.ts');
  });
});
