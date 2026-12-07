import { describe, it } from 'vitest';
import { assertReferenceParity } from '@/test/legal-suites';
import { getLegalDocument } from './legal-documents';

/**
 * Pins the ported text to the reference copy of the published document, line for line (one line
 * is one clause: number, wording, markers). The first PR that changes wording deletes this test
 * and `docs/legal/balo-projects-msa.md`.
 */
describe('Projects MSA reference parity', () => {
  it('matches the reference copy line for line', () => {
    assertReferenceParity(getLegalDocument('project-terms'), 'balo-projects-msa.md');
  });
});
