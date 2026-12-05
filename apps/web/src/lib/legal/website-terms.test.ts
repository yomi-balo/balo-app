import { describeLegalContent } from '@/test/legal-suites';
import { WEBSITE_TERMS_DOCUMENT } from './website-terms';

describeLegalContent(WEBSITE_TERMS_DOCUMENT, {
  sections: 7,
  preamble: 3,
  afters: 0,
  clausesByDepth: { 2: 27, 3: 10, 4: 0, 5: 0 },
});
