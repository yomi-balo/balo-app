import type { LegalDocumentContent } from './legal-catalog';
import { clauseLabel, type TermsNode } from './terms';

/** The generated header, which names the document's own source module. */
export function legalMarkdownHeader(doc: Pick<LegalDocumentContent, 'sourceModule'>): string {
  return `<!-- Generated from apps/web/src/lib/legal/${doc.sourceModule} by pnpm --filter web legal:publish. Do not edit. -->`;
}

/**
 * The lines of one clause and its descendants. Depth 2 is flush, depth 3 a bullet, 4 a nested one.
 * A deeper node's `after` follows its subtree, indented to the clause's own level.
 */
function clauseLines(node: TermsNode, path: readonly number[]): string[] {
  const label = clauseLabel(path);
  const line = `${label} ${node.text}`;
  const own = path.length === 2 ? line : `${'  '.repeat(path.length - 3)}- ${line}`;
  const nested = (node.children ?? []).flatMap((child, position) =>
    clauseLines(child, [...path, position + 1])
  );
  const after =
    node.after !== undefined && path.length > 2
      ? [`${'  '.repeat(path.length - 2)}${node.after}`]
      : [];
  return [own, ...nested, ...after];
}

/**
 * A document as Markdown, one line per clause (number, wording and `**`/`*` markers). Labels come
 * from clause position, which reproduces the published document's own numbering. Committed under
 * `docs/legal/` for the diff the approver reads. A depth-2 clause's `after` is a flush block of
 * its own.
 */
export function renderLegalMarkdown(doc: LegalDocumentContent): string {
  const blocks: string[] = [
    legalMarkdownHeader(doc),
    `# ${doc.title}`,
    doc.lastUpdatedLine,
    ...(doc.preamble ?? []),
  ];
  doc.sections.forEach((section, sectionPosition) => {
    blocks.push(`## ${sectionPosition + 1}. ${section.title}`, ...(section.intro ?? []));
    section.clauses.forEach((clause, position) => {
      blocks.push(clauseLines(clause, [sectionPosition + 1, position + 1]).join('\n'));
      if (clause.after !== undefined) {
        blocks.push(clause.after);
      }
    });
  });
  return `${blocks.join('\n\n')}\n`;
}
