import { describe, expect, it } from 'vitest';
import type { LegalDocumentContent } from './legal-catalog';
import { getLegalDocument } from './legal-documents';
import { legalMarkdownHeader, renderLegalMarkdown } from './legal-markdown';

const SYNTHETIC: LegalDocumentContent = {
  title: 'Synthetic',
  version: '2026-01-01',
  lastUpdatedLine: '*Last Updated: 1 January 2026*',
  preamble: ['First preamble.', 'Second preamble.'],
  sourceModule: 'synthetic.ts',
  sections: [
    {
      id: 'one',
      title: 'One',
      intro: ['Intro line.'],
      clauses: [
        {
          text: 'Parent.',
          after: 'Flush after.',
          children: [
            { text: 'Child.', children: [{ text: 'Grandchild.', after: 'Deep after.' }] },
            { text: 'Second child.', after: 'Child after.' },
          ],
        },
        { text: 'Plain.' },
      ],
    },
  ],
};

describe('renderLegalMarkdown', () => {
  it('renders a preamble and every depth of after exactly', () => {
    expect(renderLegalMarkdown(SYNTHETIC)).toBe(
      [
        '<!-- Generated from apps/web/src/lib/legal/synthetic.ts by pnpm --filter web legal:publish. Do not edit. -->',
        '# Synthetic',
        '*Last Updated: 1 January 2026*',
        'First preamble.',
        'Second preamble.',
        '## 1. One',
        'Intro line.',
        [
          '1.1 Parent.',
          '- 1.1.1 Child.',
          '  - (a) Grandchild.',
          '    Deep after.',
          '- 1.1.2 Second child.',
          '  Child after.',
        ].join('\n'),
        'Flush after.',
        '1.2 Plain.',
      ].join('\n\n') + '\n'
    );
  });

  it('names the document source module in the header', () => {
    expect(legalMarkdownHeader(SYNTHETIC)).toContain('lib/legal/synthetic.ts by');
  });

  it('keeps the MSA header naming project-terms.ts', () => {
    expect(renderLegalMarkdown(getLegalDocument('project-terms')).split('\n')[0]).toBe(
      '<!-- Generated from apps/web/src/lib/legal/project-terms.ts by pnpm --filter web legal:publish. Do not edit. -->'
    );
  });
});
