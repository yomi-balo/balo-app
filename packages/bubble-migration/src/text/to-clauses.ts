import {
  PROPOSAL_CLAUSE_MAX_CHARS,
  PROPOSAL_CLAUSE_MAX_ITEMS,
  clauseMentionsAmount,
  normalizeClauseBody,
  stripListMarker,
} from '@balo/shared/project-requests';
import { parseBbcode, piecesText, type Block, type ListBlock } from './blocks';
import { toPlainText } from './to-plain-text';
import type { ClauseResult } from './types';
import { WarningCounter } from './warnings';

const TRAILING_PUNCTUATION = new Set(['.', '!', '?', ',', ';', ':']);

/** Lower case, one space between words, straight apostrophes, no trailing punctuation. */
function normalizeForDefaultMatch(text: string): string {
  let out = text
    .replaceAll('’', "'")
    .replaceAll('‘', "'")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .join(' ');
  let end = out.length;
  while (end > 0 && TRAILING_PUNCTUATION.has(out.charAt(end - 1))) end--;
  out = out.slice(0, end).trimEnd();
  return out;
}

function listClauses(list: ListBlock, out: string[]): void {
  for (const item of list.items) {
    out.push(normalizeClauseBody(piecesText(item.pieces)));
    if (item.sub !== null) listClauses(item.sub, out);
  }
}

/** List mode: each list item, and each non-blank line outside a list, is one clause. */
function collectListClauses(blocks: readonly Block[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.t === 'line' || block.t === 'heading')
      out.push(stripListMarker(piecesText(block.pieces)));
    else if (block.t === 'list') listClauses(block, out);
    else if (block.t === 'quote') {
      for (const line of block.lines) out.push(stripListMarker(piecesText(line)));
    }
  }
  return out;
}

const WINDOW_STEP = PROPOSAL_CLAUSE_MAX_CHARS - 100;

/** Amount check over windows of at most PROPOSAL_CLAUSE_MAX_CHARS, overlapping by 100 characters. */
function mentionsAmount(clause: string): boolean {
  if (clause.length <= PROPOSAL_CLAUSE_MAX_CHARS) return clauseMentionsAmount(clause);
  for (let start = 0; start < clause.length; start += WINDOW_STEP) {
    if (clauseMentionsAmount(clause.slice(start, start + PROPOSAL_CLAUSE_MAX_CHARS))) return true;
  }
  return false;
}

/**
 * BBCode to proposal clauses. `row`: the input is one term and stays one clause (line breaks,
 * including before dash lines, become spaces). `list`: each list item, or each non-blank line
 * outside a list, is one clause. A clause equal to a known default (case, whitespace, trailing
 * punctuation and apostrophe style ignored; whole clause only) is skipped. Never truncates.
 */
export function toClauses(
  input: string,
  opts: { mode: 'row' | 'list'; knownDefaults: readonly string[] }
): ClauseResult {
  const warnings = new WarningCounter();
  let candidates: string[];
  let images: string[];
  if (opts.mode === 'row') {
    const plain = toPlainText(input);
    warnings.addAll(plain.warnings);
    images = plain.images;
    candidates = [stripListMarker(plain.text)];
  } else {
    const parsed = parseBbcode(input, { links: false });
    warnings.addAll(parsed.warnings);
    images = parsed.images;
    candidates = collectListClauses(parsed.blocks);
  }

  const defaults = new Set(opts.knownDefaults.map(normalizeForDefaultMatch));
  const clauses: string[] = [];
  let skippedDefaults = 0;
  for (const candidate of candidates) {
    if (candidate === '') continue;
    if (defaults.has(normalizeForDefaultMatch(candidate))) {
      skippedDefaults++;
      continue;
    }
    clauses.push(candidate);
  }

  for (const clause of clauses) {
    if (clause.length > PROPOSAL_CLAUSE_MAX_CHARS) warnings.add('clause_too_long');
    if (mentionsAmount(clause)) warnings.add('amount_in_clause');
  }
  if (opts.mode === 'list' && clauses.length > PROPOSAL_CLAUSE_MAX_ITEMS) {
    warnings.add('too_many_clauses');
  }
  return { clauses, skippedDefaults, images, warnings: warnings.list() };
}
