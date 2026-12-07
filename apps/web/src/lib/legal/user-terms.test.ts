import { describe, it } from 'vitest';
import { assertLegalContent } from '@/test/legal-suites';
import { USER_TERMS_DOCUMENT } from './user-terms';

describe('User T&Cs content', () => {
  it('passes the structural checks', () => {
    assertLegalContent(USER_TERMS_DOCUMENT, {
      sections: 20,
      preamble: 7,
      afters: 0,
      clausesByDepth: { 2: 101, 3: 46, 4: 3, 5: 8 },
    });
  });
});
