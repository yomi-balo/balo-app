import { expectReferenceParity } from '@/test/legal-suites';
import { getLegalDocument } from './legal-documents';

/**
 * Pins the ported text to the reference copy of the published document, line for line (one line
 * is one clause: number, wording, markers). The first PR that changes wording deletes this test
 * and `docs/legal/balo-projects-msa.md`.
 */
expectReferenceParity(getLegalDocument('project-terms'), 'balo-projects-msa.md');
