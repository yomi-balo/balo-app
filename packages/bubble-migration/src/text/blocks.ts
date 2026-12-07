import { resolveLink, textOf } from './links';
import { tokenize, type BbcodeTag } from './tokenize';
import { buildTree, type ElementNode, type TreeNode } from './tree';
import { WarningCounter } from './warnings';
import type { TextWarning } from './types';

type LinkMark = { k: 'a'; href: string; id: number };
export type Mark = LinkMark | { k: 'strong' } | { k: 'em' };

export interface Piece {
  text: string;
  marks: readonly Mark[];
}

export interface ListItemBlock {
  pieces: Piece[];
  sub: ListBlock | null;
}

export interface ListBlock {
  t: 'list';
  ordered: boolean;
  items: ListItemBlock[];
}

export type Block =
  | { t: 'line'; pieces: Piece[] }
  | { t: 'blank' }
  | { t: 'heading'; level: 2 | 3; pieces: Piece[] }
  | ListBlock
  | { t: 'quote'; lines: Piece[][] }
  | { t: 'hr' };

export interface ParseOptions {
  /** Whether links are kept as links; when false their text is kept unlinked (an empty link shows its address). */
  links: boolean;
}

export interface Parsed {
  blocks: Block[];
  images: string[];
  warnings: TextWarning[];
}

type Item =
  | { k: 'text'; text: string; marks: readonly Mark[] }
  | { k: 'br' }
  | { k: 'sep' }
  | { k: 'block'; block: Block };

interface Env {
  links: boolean;
  nextLinkId: number;
  warnings: WarningCounter;
}

interface FlatItem {
  level: number;
  ordered: boolean;
  pieces: Piece[];
}

const MAX_LIST_LEVEL = 31;
const TRANSPARENT = new Set([
  'u',
  's',
  'sub',
  'sup',
  'code',
  'size',
  'color',
  'highlight',
  'font',
  'center',
  'right',
  'left',
  'justify',
  'indent',
  'ml',
  'img',
]);
const LINK_TAGS = new Set(['url', 'email', 'youtube', 'video']);
const LINE_BREAK = /\r\n|\r|\n/;

const MARK_ORDER: Record<Mark['k'], number> = { a: 0, strong: 1, em: 2 };

/** Add a mark keeping the canonical order (link, strong, em) and never repeating one already open. */
function withMark(marks: readonly Mark[], mark: Mark): readonly Mark[] {
  if (marks.some((existing) => existing.k === mark.k)) return marks;
  return [...marks, mark].sort((a, b) => MARK_ORDER[a.k] - MARK_ORDER[b.k]);
}

function markKey(marks: readonly Mark[]): string {
  return marks.map((mark) => (mark.k === 'a' ? `a:${mark.href}` : mark.k)).join('|');
}

export function piecesText(pieces: readonly Piece[]): string {
  return pieces.map((piece) => piece.text).join('');
}

function isBlankPieces(pieces: readonly Piece[]): boolean {
  return pieces.every((piece) => piece.text.trim() === '');
}

function mergeAdjacent(pieces: readonly Piece[]): Piece[] {
  const merged: Piece[] = [];
  for (const piece of pieces) {
    const last = merged[merged.length - 1];
    if (last !== undefined && markKey(last.marks) === markKey(piece.marks)) {
      merged[merged.length - 1] = { text: last.text + piece.text, marks: last.marks };
    } else {
      merged.push(piece);
    }
  }
  return merged;
}

/** Trim the start of the first piece (dropping it if it empties) and likewise the end of the last. */
function trimEdges(pieces: Piece[]): Piece[] {
  while (pieces.length > 0) {
    const first = pieces[0];
    const text = first?.text.trimStart() ?? '';
    if (first !== undefined && text !== '') {
      pieces[0] = { text, marks: first.marks };
      break;
    }
    pieces.shift();
  }
  while (pieces.length > 0) {
    const last = pieces[pieces.length - 1];
    const text = last?.text.trimEnd() ?? '';
    if (last !== undefined && text !== '') {
      pieces[pieces.length - 1] = { text, marks: last.marks };
      break;
    }
    pieces.pop();
  }
  return pieces;
}

/** Merge adjacent pieces with equal marks, trim both ends and drop empty pieces. */
function finishPieces(pieces: readonly Piece[]): Piece[] {
  return trimEdges(mergeAdjacent(pieces));
}

function pushText(text: string, marks: readonly Mark[], out: Item[]): void {
  const parts = text.split(LINE_BREAK);
  parts.forEach((part, index) => {
    if (index > 0) out.push({ k: 'br' });
    if (part !== '') out.push({ k: 'text', text: part, marks });
  });
}

function sharedMarks(a: readonly Mark[], b: readonly Mark[]): readonly Mark[] {
  let n = 0;
  for (;;) {
    const left = a[n];
    const right = b[n];
    if (left === undefined || right === undefined || markKey([left]) !== markKey([right])) break;
    n += 1;
  }
  return a.slice(0, n);
}

/**
 * Items to one line of pieces: a line break becomes a space carrying the marks shared by the
 * text on both sides, so a link or mark run continues across it.
 */
function itemsToPieces(items: readonly Item[]): Piece[] {
  const pieces: Piece[] = [];
  let before: readonly Mark[] | null = null;
  let pendingBreaks = 0;
  for (const item of items) {
    if (item.k === 'text') {
      if (pendingBreaks > 0) {
        const marks = before === null ? [] : sharedMarks(before, item.marks);
        pieces.push({ text: ' '.repeat(pendingBreaks), marks });
        pendingBreaks = 0;
      }
      pieces.push({ text: item.text, marks: item.marks });
      before = item.marks;
    } else if (item.k === 'br' || item.k === 'sep') {
      pendingBreaks += 1;
    }
  }
  if (pendingBreaks > 0) pieces.push({ text: ' '.repeat(pendingBreaks), marks: [] });
  return finishPieces(pieces);
}

/** Accumulates lines; a blank line is kept as a `blank` block unless it directly follows a block. */
class LineBuilder {
  readonly blocks: Block[] = [];
  private line: Piece[] = [];
  private afterBlock = false;

  text(item: { text: string; marks: readonly Mark[] }): void {
    this.line.push({ text: item.text, marks: item.marks });
    if (item.text.trim() !== '') this.afterBlock = false;
  }

  lineBreak(): void {
    if (isBlankPieces(this.line)) {
      this.line = [];
      if (!this.afterBlock) this.blocks.push({ t: 'blank' });
    } else {
      this.flush();
    }
    this.afterBlock = false;
  }

  block(block: Block): void {
    this.flush();
    this.blocks.push(block);
    this.afterBlock = true;
  }

  flush(): void {
    if (!isBlankPieces(this.line)) {
      this.blocks.push({ t: 'line', pieces: finishPieces(this.line) });
    }
    this.line = [];
  }
}

/** Every `sep` becomes one space carrying the marks shared by the text on either side of it. */
function resolveSeparators(items: readonly Item[]): Item[] {
  const resolved: Item[] = [];
  let before: readonly Mark[] = [];
  const pending: number[] = [];
  for (const item of items) {
    if (item.k === 'sep') {
      pending.push(resolved.length);
      resolved.push(item);
      continue;
    }
    if (item.k === 'text') {
      for (const index of pending) {
        resolved[index] = { k: 'text', text: ' ', marks: sharedMarks(before, item.marks) };
      }
      pending.length = 0;
      before = item.marks;
    } else {
      before = [];
    }
    resolved.push(item);
  }
  for (const index of pending) resolved[index] = { k: 'text', text: ' ', marks: [] };
  return resolved;
}

/** Items to lines and the blocks found among them. */
function itemsToBlocks(unresolved: readonly Item[]): Block[] {
  const builder = new LineBuilder();
  for (const item of resolveSeparators(unresolved)) {
    if (item.k === 'text') builder.text(item);
    else if (item.k === 'br') builder.lineBreak();
    else if (item.k === 'block') builder.block(item.block);
  }
  builder.flush();
  return builder.blocks;
}

function indentOf(attr: string): number {
  const match = /\bindent\s*=\s*["']?(\d{1,3})/i.exec(attr);
  const value = match === null ? 0 : Number.parseInt(match[1] ?? '0', 10);
  return Math.min(value, MAX_LIST_LEVEL);
}

function isListElement(node: TreeNode): node is ElementNode & { name: 'ul' | 'ol' } {
  return node.kind === 'el' && (node.name === 'ul' || node.name === 'ol');
}

function inlineItem(
  nodes: readonly TreeNode[],
  level: number,
  ordered: boolean,
  flat: FlatItem[],
  env: Env
): void {
  const items: Item[] = [];
  for (const node of nodes) {
    if (isListElement(node)) items.push({ k: 'sep' });
    else walk([node], [], false, items, env);
  }
  const pieces = itemsToPieces(items);
  if (pieces.length > 0) flat.push({ level, ordered, pieces });
}

function flattenChild(
  child: TreeNode,
  base: number,
  ordered: boolean,
  flat: FlatItem[],
  env: Env
): void {
  if (child.kind === 'text') {
    if (child.value.trim() !== '') inlineItem([child], base, ordered, flat, env);
  } else if (child.name === 'li') {
    const level = Math.min(base + indentOf(child.attr), MAX_LIST_LEVEL);
    inlineItem(child.children, level, ordered, flat, env);
    for (const nested of child.children) {
      if (isListElement(nested)) flattenList(nested, level + 1, nested.name === 'ol', flat, env);
    }
  } else if (isListElement(child)) {
    flattenList(child, Math.min(base + 1, MAX_LIST_LEVEL), child.name === 'ol', flat, env);
  } else if (child.name === 'ml') {
    flattenList(child, base, ordered, flat, env);
  } else {
    inlineItem([child], base, ordered, flat, env);
  }
}

function flattenList(
  container: ElementNode,
  base: number,
  ordered: boolean,
  flat: FlatItem[],
  env: Env
): void {
  for (const child of container.children) flattenChild(child, base, ordered, flat, env);
}

/** Nest the flat items: any increase of level nests exactly one level. */
function buildList(flat: readonly FlatItem[]): ListBlock | null {
  let root: ListBlock | null = null;
  const stack: ListBlock[] = [];
  let previous = -1;

  for (const item of flat) {
    const level = Math.min(item.level, previous + 1);
    previous = level;
    stack.length = Math.min(stack.length, level + 1);
    while (stack.length < level + 1) {
      const list: ListBlock = { t: 'list', ordered: item.ordered, items: [] };
      const parent = stack[stack.length - 1];
      const parentItem = parent?.items[parent.items.length - 1];
      if (parentItem === undefined) root ??= list;
      else parentItem.sub = list;
      stack.push(list);
    }
    stack[level]?.items.push({ pieces: item.pieces, sub: null });
  }
  return root;
}

interface WalkCtx {
  marks: readonly Mark[];
  blocks: boolean;
  out: Item[];
  env: Env;
}

function walkLink(node: ElementNode, ctx: WalkCtx): void {
  const { marks, blocks, out, env } = ctx;
  const isMedia = node.name === 'youtube' || node.name === 'video';
  const { href, value } = resolveLink(node);
  if (!env.links) {
    if (isMedia || textOf(node.children).trim() === '') pushText(href ?? value, marks, out);
    else walk(node.children, marks, blocks, out, env);
    return;
  }
  if (href === null) {
    const protocolRelative = node.name !== 'email' && value.trim().startsWith('//');
    env.warnings.add(protocolRelative ? 'protocol_relative_link' : 'unsafe_link');
    if (isMedia) pushText(value, marks, out);
    else walk(node.children, marks, blocks, out, env);
    return;
  }
  const inner = withMark(marks, { k: 'a', href, id: (env.nextLinkId += 1) });
  if (isMedia || textOf(node.children).trim() === '') pushText(isMedia ? href : value, inner, out);
  else walk(node.children, inner, blocks, out, env);
}

function walkHeading(node: ElementNode, ctx: WalkCtx): void {
  const items: Item[] = [];
  walk(node.children, [], false, items, ctx.env);
  const pieces = itemsToPieces(items);
  const level = node.name === 'h1' || node.name === 'h2' ? 2 : 3;
  if (pieces.length > 0) ctx.out.push({ k: 'block', block: { t: 'heading', level, pieces } });
}

function walkList(node: ElementNode, ctx: WalkCtx): void {
  const flat: FlatItem[] = [];
  flattenList(node, 0, node.name === 'ol', flat, ctx.env);
  const list = buildList(flat);
  if (list !== null) ctx.out.push({ k: 'block', block: list });
}

function walkQuote(node: ElementNode, ctx: WalkCtx): void {
  const items: Item[] = [];
  walk(node.children, [], false, items, ctx.env);
  const lines: Piece[][] = [];
  for (const block of itemsToBlocks(items)) {
    if (block.t === 'line') lines.push(block.pieces);
  }
  if (lines.length > 0) ctx.out.push({ k: 'block', block: { t: 'quote', lines } });
}

/** Block elements: built as a block at flow level, unwrapped (text kept inline) anywhere else. */
const BLOCK_WALKERS: Partial<Record<BbcodeTag, (node: ElementNode, ctx: WalkCtx) => void>> = {
  h1: walkHeading,
  h2: walkHeading,
  h3: walkHeading,
  h4: walkHeading,
  ul: walkList,
  ol: walkList,
  quote: walkQuote,
  blockquote: walkQuote,
  hr: (_node, ctx) => ctx.out.push({ k: 'block', block: { t: 'hr' } }),
};

function walkElement(node: ElementNode, ctx: WalkCtx): void {
  const { name } = node;
  const { marks, blocks, out, env } = ctx;
  const blockWalker = BLOCK_WALKERS[name];
  if (blockWalker !== undefined) {
    if (blocks) blockWalker(node, ctx);
    else if (name !== 'hr') walk(node.children, marks, blocks, out, env);
  } else if (name === 'b' || name === 'i') {
    const mark: Mark = name === 'b' ? { k: 'strong' } : { k: 'em' };
    walk(node.children, withMark(marks, mark), blocks, out, env);
  } else if (LINK_TAGS.has(name)) {
    walkLink(node, ctx);
  } else if (name === 'li') {
    walk(node.children, marks, blocks, out, env);
    out.push(blocks ? { k: 'br' } : { k: 'sep' });
  } else if (TRANSPARENT.has(name)) {
    walk(node.children, marks, blocks, out, env);
  }
}

function walk(
  nodes: readonly TreeNode[],
  marks: readonly Mark[],
  blocks: boolean,
  out: Item[],
  env: Env
): void {
  for (const node of nodes) {
    if (node.kind === 'text') pushText(node.value, marks, out);
    else walkElement(node, { marks, blocks, out, env });
  }
}

function blockPieceLists(block: Block): Piece[][] {
  if (block.t === 'line' || block.t === 'heading') return [block.pieces];
  if (block.t === 'quote') return block.lines;
  if (block.t !== 'list') return [];
  return block.items.flatMap((item) => [
    item.pieces,
    ...(item.sub === null ? [] : blockPieceLists(item.sub)),
  ]);
}

/**
 * A link is anchored in the first block (line or list item) it appears in; its text in later
 * blocks is kept unlinked, so one link cannot repeat its href once per line.
 */
function keepLinksInFirstBlock(blocks: readonly Block[], warnings: WarningCounter): void {
  const seen = new Set<number>();
  const split = new Set<number>();
  for (const block of blocks) {
    for (const pieces of blockPieceLists(block)) {
      const here = new Set<number>();
      let stripped = false;
      pieces.forEach((piece, index) => {
        const link = piece.marks.find((mark): mark is LinkMark => mark.k === 'a');
        if (link === undefined) return;
        if (seen.has(link.id)) {
          split.add(link.id);
          stripped = true;
          pieces[index] = { text: piece.text, marks: piece.marks.filter((mark) => mark.k !== 'a') };
        } else {
          here.add(link.id);
        }
      });
      for (const id of here) seen.add(id);
      if (stripped) {
        const merged = mergeAdjacent(pieces);
        pieces.length = 0;
        for (const piece of merged) pieces.push(piece);
      }
    }
  }
  warnings.add('link_split', split.size);
}

const HTML_ENTITY = /&(?:amp|nbsp|lt|gt|quot|#\d+|#x[0-9a-f]+);/gi;

function countHtmlEntities(input: string): number {
  let count = 0;
  for (const _entity of input.matchAll(HTML_ENTITY)) count += 1;
  return count;
}

/** Parse BBCode into the block model. Never throws; bad nesting is repaired and counted. */
export function parseBbcode(input: string, options: ParseOptions): Parsed {
  const warnings = new WarningCounter();
  const images: string[] = [];
  if (input === '') return { blocks: [], images, warnings: [] };
  warnings.add('html_entity', countHtmlEntities(input));
  const tree = buildTree(tokenize(input, warnings), warnings, images);
  const items: Item[] = [];
  walk(tree, [], true, items, { links: options.links, nextLinkId: 0, warnings });
  const blocks = itemsToBlocks(items);
  keepLinksInFirstBlock(blocks, warnings);
  return { blocks, images, warnings: warnings.list() };
}
