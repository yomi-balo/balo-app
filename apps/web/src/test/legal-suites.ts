import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LegalDocumentContent } from '@/lib/legal/legal-catalog';
import { renderLegalMarkdown } from '@/lib/legal/legal-markdown';
import {
  buildClauseIndex,
  resolveClauseRefs,
  splitEmphasis,
  type TermsNode,
} from '@/lib/legal/terms';

export interface LegalContentExpectations {
  sections: number;
  preamble: number;
  afters: number;
  /** Clause count at depth 2 (`1.1`), 3 (`1.1.1`), 4 (`(a)`) and 5 (`i.`). */
  clausesByDepth: Readonly<Record<2 | 3 | 4 | 5, number>>;
}

interface Visited {
  node: TermsNode;
  depth: number;
}

function visit(nodes: readonly TermsNode[], depth: number, out: Visited[]): void {
  for (const node of nodes) {
    out.push({ node, depth });
    visit(node.children ?? [], depth + 1, out);
  }
}

function collectClauses(doc: LegalDocumentContent): Visited[] {
  const out: Visited[] = [];
  for (const section of doc.sections) {
    visit(section.clauses, 2, out);
  }
  return out;
}

function collectTexts(doc: LegalDocumentContent): string[] {
  return [
    doc.title,
    doc.lastUpdatedLine,
    ...(doc.preamble ?? []),
    ...doc.sections.flatMap((s) => [s.title, ...(s.intro ?? [])]),
    ...collectClauses(doc).flatMap(({ node }) => [node.text, ...(node.after ? [node.after] : [])]),
  ];
}

/** Structural checks every ported document has to pass. */
export function describeLegalContent(
  doc: LegalDocumentContent,
  expected: LegalContentExpectations
): void {
  describe(`${doc.title} content`, () => {
    it('has the expected counts', () => {
      const clauses = collectClauses(doc);
      const atDepth = (depth: number): number => clauses.filter((c) => c.depth === depth).length;
      expect(doc.sections).toHaveLength(expected.sections);
      expect(doc.preamble ?? []).toHaveLength(expected.preamble);
      expect(clauses.filter((c) => c.node.after !== undefined)).toHaveLength(expected.afters);
      expect({ 2: atDepth(2), 3: atDepth(3), 4: atDepth(4), 5: atDepth(5) }).toEqual(
        expected.clausesByDepth
      );
    });

    it('has no empty title, text, intro, preamble or after', () => {
      for (const text of collectTexts(doc)) {
        expect(text.trim()).not.toBe('');
      }
      for (const section of doc.sections) {
        expect(section.clauses.length).toBeGreaterThan(0);
      }
    });

    it('uses no clause reference tokens', () => {
      for (const text of collectTexts(doc)) {
        expect(text).not.toContain('{{clause:');
      }
    });

    it('splits emphasis without throwing and leaves no asterisk', () => {
      for (const text of collectTexts(doc)) {
        for (const run of splitEmphasis(text)) {
          expect(run.text).not.toContain('*');
        }
      }
    });

    it('builds a clause index and resolves every string', () => {
      const index = buildClauseIndex(doc.sections);
      for (const text of collectTexts(doc)) {
        expect(() => resolveClauseRefs(text, index)).not.toThrow();
      }
      expect(index.size).toBeGreaterThanOrEqual(doc.sections.length);
    });

    it('has an ISO version', () => {
      expect(doc.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
}

const nonBlankLines = (markdown: string): string[] =>
  markdown
    .replace(/^<!--[\s\S]*?-->/, '')
    .split('\n')
    .filter((line) => line.trim() !== '');

/**
 * Pins a ported document to its reference copy under `docs/legal/`, line for line (one line is one
 * clause: number, wording, markers).
 */
export function expectReferenceParity(doc: LegalDocumentContent, referenceFile: string): void {
  describe(`${doc.title} parity with the published document`, () => {
    it('matches the reference copy line for line', () => {
      const reference = readFileSync(
        fileURLToPath(new URL(`../../../../docs/legal/${referenceFile}`, import.meta.url)),
        'utf8'
      );
      expect(nonBlankLines(renderLegalMarkdown(doc))).toEqual(nonBlankLines(reference));
    });
  });
}
