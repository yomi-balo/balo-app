import { describe, it } from 'vitest';
import { assertReferenceParity } from '@/test/legal-suites';
import { WEBSITE_TERMS_DOCUMENT } from './website-terms';

/**
 * Pins the ported text to the reference copy of the published document, line for line (one line
 * is one clause: number, wording, markers). The first PR that changes wording deletes this test
 * and `docs/legal/balo-website-terms.md`.
 */
describe('Website T&Cs reference parity', () => {
  it('matches the reference copy line for line', () => {
    assertReferenceParity(WEBSITE_TERMS_DOCUMENT, 'balo-website-terms.md');
  });
});
