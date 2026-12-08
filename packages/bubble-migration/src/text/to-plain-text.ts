import { parseBbcode, piecesText, type Block, type ListBlock } from './blocks';
import type { PlainTextResult, TextLimits } from './types';
import { WarningCounter, checkTextLimits } from './warnings';

function listLines(list: ListBlock, out: string[]): void {
  for (const item of list.items) {
    out.push(`- ${piecesText(item.pieces)}`);
    if (item.sub !== null) listLines(item.sub, out);
  }
}

/** One text line per block line, list item and heading; blank lines are kept as empty lines. */
export function blocksToText(blocks: readonly Block[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    if (block.t === 'line' || block.t === 'heading') lines.push(piecesText(block.pieces));
    else if (block.t === 'blank') lines.push('');
    else if (block.t === 'list') listLines(block, lines);
    else if (block.t === 'quote') {
      for (const line of block.lines) lines.push(piecesText(line));
    }
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * BBCode to plain text: tags stripped, text kept, nothing escaped. Each block and list item is
 * its own line, list items are prefixed `- `, three or more line breaks collapse to two.
 */
export function toPlainText(input: string, limits: TextLimits = {}): PlainTextResult {
  const parsed = parseBbcode(input, { links: false });
  const text = blocksToText(parsed.blocks);
  const warnings = new WarningCounter();
  warnings.addAll(parsed.warnings);
  checkTextLimits(text.length, limits, warnings);
  return { text, images: parsed.images, warnings: warnings.list() };
}
