import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { LegalDocumentContent } from '../legal-catalog';
import { LEGAL_DOCUMENTS, getLegalDocument } from '../legal-documents';
import { LegalPdfDocument, renderLegalPdfToBuffer } from './legal-pdf-document';

const SYNTHETIC: LegalDocumentContent = {
  title: 'Synthetic',
  version: '2026-01-01',
  lastUpdatedLine: '*Last Updated: 1 January 2026*',
  preamble: ['Preamble paragraph.'],
  sourceModule: 'synthetic.ts',
  sections: [
    {
      id: 'one',
      title: 'One',
      clauses: [
        {
          text: 'Parent.',
          after: 'Trailing paragraph.',
          children: [{ text: 'Child text.' }],
        },
      ],
    },
  ],
};

/** The text of an element tree, expanding function components, in document order. */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join('|');
  }
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (typeof element.type === 'function') {
    const render = element.type as (props: unknown) => ReactNode;
    return textOf(render(element.props));
  }
  return textOf(element.props.children);
}

async function pdfPageCount(doc: LegalDocumentContent): Promise<{ head: string; pages: number }> {
  const buffer = await renderLegalPdfToBuffer(doc);
  return {
    head: buffer.subarray(0, 5).toString('latin1'),
    pages: (buffer.toString('latin1').match(/\/Type \/Page(?!s)/g) ?? []).length,
  };
}

describe('LegalPdfDocument', () => {
  it.each(LEGAL_DOCUMENTS)('renders a multi-page PDF for $key', async (doc) => {
    const { head, pages } = await pdfPageCount(doc);
    expect(head).toBe('%PDF-');
    expect(pages).toBeGreaterThan(1);
  });

  it('embeds each Geist weight it uses as its own font', async () => {
    const doc = getLegalDocument('project-terms');
    const pdf = (await renderLegalPdfToBuffer(doc)).toString('latin1');
    const fonts = new Set(
      [...pdf.matchAll(/\/BaseFont \/[A-Z]{6}\+(Geist-\w+)/g)].map((m) => m[1])
    );
    expect([...fonts].sort()).toEqual([
      'Geist-Bold',
      'Geist-Medium',
      'Geist-Regular',
      'Geist-SemiBold',
    ]);
  });

  it('prints the preamble after the date line and before the first section', () => {
    const text = textOf(<LegalPdfDocument doc={SYNTHETIC} />);
    expect(text.indexOf('Last Updated: 1 January 2026')).toBeLessThan(
      text.indexOf('Preamble paragraph.')
    );
    expect(text.indexOf('Preamble paragraph.')).toBeLessThan(text.indexOf('1. One'));
  });

  it('prints a clause after-paragraph after the clause children', () => {
    const text = textOf(<LegalPdfDocument doc={SYNTHETIC} />);
    expect(text.indexOf('Child text.')).toBeGreaterThan(-1);
    expect(text.indexOf('Trailing paragraph.')).toBeGreaterThan(text.indexOf('Child text.'));
  });
});
