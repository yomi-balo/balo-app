import { expectReferenceParity } from '@/test/legal-suites';
import { USER_TERMS_DOCUMENT } from './user-terms';

/**
 * Pins the ported text to the reference copy of the published document, line for line (one line
 * is one clause: number, wording, markers). The first PR that changes wording deletes this test
 * and `docs/legal/balo-user-terms.md`.
 */
expectReferenceParity(USER_TERMS_DOCUMENT, 'balo-user-terms.md');
