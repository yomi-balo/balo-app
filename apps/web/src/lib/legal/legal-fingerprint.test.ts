import { describe, expect, it } from 'vitest';
import type { LegalDocumentContent } from './legal-catalog';
import { getLegalDocument } from './legal-documents';
import { legalDocumentFingerprint } from './legal-fingerprint';

const MSA_FINGERPRINT = 'e6da848d6ed6d67d46c3e0e5405ca45f9e0c4cd31e503d2a9fd8e9a3f7e33dd0';

const SAMPLE: LegalDocumentContent = {
  title: 'Sample',
  version: '2026-01-01',
  lastUpdatedLine: '*Last Updated: 1 January 2026*',
  sections: [{ id: 'one', title: 'One', clauses: [{ text: 'Clause.' }] }],
  sourceModule: 'sample.ts',
};

describe('legalDocumentFingerprint', () => {
  it('reproduces the published MSA fingerprint', () => {
    expect(legalDocumentFingerprint(getLegalDocument('project-terms'))).toBe(MSA_FINGERPRINT);
  });

  it('moves when a preamble is added', () => {
    expect(legalDocumentFingerprint({ ...SAMPLE, preamble: ['Intro.'] })).not.toBe(
      legalDocumentFingerprint(SAMPLE)
    );
  });

  it('does not move when only the source module changes', () => {
    expect(legalDocumentFingerprint({ ...SAMPLE, sourceModule: 'renamed.ts' })).toBe(
      legalDocumentFingerprint(SAMPLE)
    );
  });

  it('moves when a clause changes', () => {
    const edited: LegalDocumentContent = {
      ...SAMPLE,
      sections: [{ id: 'one', title: 'One', clauses: [{ text: 'Clause!' }] }],
    };
    expect(legalDocumentFingerprint(edited)).not.toBe(legalDocumentFingerprint(SAMPLE));
  });
});
