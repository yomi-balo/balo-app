import { htmlToPlainText } from '@balo/shared/rich-text';
import { parseBbcode, type Block, type ListBlock, type Mark, type Piece } from './blocks';
import { PROFILES, type ProfileSpec } from './profiles';
import sanitizeHtml from 'sanitize-html';
import type { HtmlProfile, HtmlResult, TextLimits } from './types';
import { WarningCounter, checkTextLimits } from './warnings';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sameMark(a: Mark, b: Mark): boolean {
  return a.k === b.k && (a.k !== 'a' || (b.k === 'a' && a.href === b.href));
}

function openTag(mark: Mark): string {
  return mark.k === 'a' ? `<a href="${escapeHtml(mark.href)}">` : `<${mark.k}>`;
}

function closeTag(mark: Mark): string {
  return `</${mark.k}>`;
}

function sharedPrefix(open: readonly Mark[], marks: readonly Mark[]): number {
  let shared = 0;
  for (;;) {
    const a = open[shared];
    const b = marks[shared];
    if (a === undefined || b === undefined || !sameMark(a, b)) return shared;
    shared += 1;
  }
}

function closeAll(marks: readonly Mark[]): string {
  return [...marks]
    .reverse()
    .map((mark) => closeTag(mark))
    .join('');
}

/** Marks are canonically ordered, so a mark shared with the previous piece stays open across it. */
function renderPieces(pieces: readonly Piece[]): string {
  let html = '';
  let open: readonly Mark[] = [];
  for (const piece of pieces) {
    const shared = sharedPrefix(open, piece.marks);
    html += closeAll(open.slice(shared));
    html += piece.marks.slice(shared).map(openTag).join('');
    html += escapeHtml(piece.text);
    open = piece.marks;
  }
  return html + closeAll(open);
}

function renderList(list: ListBlock, spec: ProfileSpec): string {
  const tag = list.ordered && spec.orderedLists ? 'ol' : 'ul';
  const items = list.items
    .map((item) => {
      const sub = item.sub === null ? '' : renderList(item.sub, spec);
      return `<li>${renderPieces(item.pieces)}${sub}</li>`;
    })
    .join('');
  return `<${tag}>${items}</${tag}>`;
}

function renderBlock(block: Exclude<Block, { t: 'line' | 'blank' }>, spec: ProfileSpec): string {
  if (block.t === 'heading') {
    const tag = spec.heading(block.level);
    return `<${tag}>${renderPieces(block.pieces)}</${tag}>`;
  }
  if (block.t === 'list') return renderList(block, spec);
  if (block.t === 'quote') {
    const lines = block.lines.map((line) => `<p>${renderPieces(line)}</p>`).join('');
    return spec.quote === 'blockquote' ? `<blockquote>${lines}</blockquote>` : lines;
  }
  return spec.hr ? '<hr />' : '';
}

function renderBlocks(blocks: readonly Block[], spec: ProfileSpec): string {
  let html = '';
  let group: Piece[][] = [];

  const flushGroup = (): void => {
    if (group.length > 0) {
      html += `<p>${group.map(renderPieces).join('<br />')}</p>`;
      group = [];
    }
  };

  for (const block of blocks) {
    if (block.t === 'line') {
      if (spec.paragraphs === 'groups') group.push(block.pieces);
      else html += `<p>${renderPieces(block.pieces)}</p>`;
    } else {
      flushGroup();
      if (block.t !== 'blank') html += renderBlock(block, spec);
    }
  }
  flushGroup();
  return html;
}

/**
 * BBCode to sanitised HTML for one profile. Escapes the source (nothing is ever read as HTML),
 * renders the profile's elements, then runs the same `sanitize-html` options the web sanitiser
 * for that profile uses. Never truncates; limits only raise warnings.
 */
export function toHtml(input: string, profile: HtmlProfile, limits: TextLimits = {}): HtmlResult {
  const spec = PROFILES[profile];
  const parsed = parseBbcode(input, { links: spec.links });
  const rendered = renderBlocks(parsed.blocks, spec);
  const html = rendered === '' ? '' : sanitizeHtml(rendered, spec.sanitize);
  const textLength = html === '' ? 0 : htmlToPlainText(html).length;

  const warnings = new WarningCounter();
  warnings.addAll(parsed.warnings);
  checkTextLimits(textLength, limits, warnings);
  return { html, textLength, images: parsed.images, warnings: warnings.list() };
}
