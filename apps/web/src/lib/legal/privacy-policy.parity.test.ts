import { expectReferenceParity } from '@/test/legal-suites';
import { PRIVACY_POLICY_DOCUMENT } from './privacy-policy';

/**
 * Pins the ported text to the reference copy of the policy, line for line (one line is one
 * clause: number, wording, markers). The first PR that changes wording deletes this test and
 * `docs/legal/balo-privacy-policy.md`.
 */
expectReferenceParity(PRIVACY_POLICY_DOCUMENT, 'balo-privacy-policy.md');
