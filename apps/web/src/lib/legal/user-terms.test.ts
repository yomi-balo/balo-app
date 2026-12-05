import { describeLegalContent } from '@/test/legal-suites';
import { USER_TERMS_DOCUMENT } from './user-terms';

describeLegalContent(USER_TERMS_DOCUMENT, {
  sections: 20,
  preamble: 7,
  afters: 0,
  clausesByDepth: { 2: 101, 3: 46, 4: 3, 5: 8 },
});
