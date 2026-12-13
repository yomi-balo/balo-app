import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { listSourceFiles, stripComments, toDisplayPath } from '@balo/shared/testing';

/**
 * ⚠⚠ INVARIANT (BAL-686, ADR-1046) — `engagements.expert_profile_id` HAS ONE WRITER:
 * `engagementHandoversRepository.reassignDeliveringExpert`.
 *
 * The column names the expert who delivers an engagement, and `review_engagement_expert_fk` ties
 * every review to it. The handover writes it inside one transaction that also refuses when a review
 * exists, re-projects the upcoming consultations and records one audit row. A second writer would
 * move the expert without those guards: a review could be orphaned (or the FK error surface), and
 * the consultation read model and the audit trail would disagree with the engagement.
 *
 * WHAT IS SCANNED. Production repository source only — every non-test `.ts` file under
 * `packages/db/src/repositories/`. Test factories and fixtures seed the column directly and sit
 * outside this rule.
 *
 *   1. Every inline `.set({ … })` payload that follows `.update(engagements)` and names
 *      `expertProfileId`. The ONLY one allowed is in `engagement-handovers.ts`, and it must still
 *      be there. A `.set` after another table's `.update(…)` (a consultation, a credit session)
 *      is not this column.
 *   2. No `onConflictDoUpdate` payload in ANY repository file that follows `.insert(engagements)`
 *      names `expertProfileId`: an upsert would rewrite the expert through the insert path.
 *   3. No source updates `engagements` in raw SQL while naming the expert column, either as the
 *      literal `expert_profile_id` or in Drizzle's interpolated style (`UPDATE ${engagements} SET
 *      ${engagements.expertProfileId} = …`).
 *
 * Inserts are fine: `insertEngagementRowTx` stamps the expert when the row is created.
 *
 * ⚠ COVERAGE BOUNDARY. The matcher sees INLINE object literals after a literal
 * `.update(engagements)`. A payload built in a variable (`.set(patch)`, `{ ...patch }`) or an
 * aliased table escapes it. No such write targets `engagements` today; the positive control below
 * proves the matcher reaches the real writer, so an empty offender list is a real result rather
 * than a scan that matched nothing.
 *
 * ⚠ COMMENTS ARE STRIPPED FIRST (`@balo/shared/testing`'s `stripComments`): docblocks name the
 * column in prose to explain it.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPOSITORIES_ROOT = 'packages/db/src/repositories';
const HANDOVER_FILE = `${REPOSITORIES_ROOT}/engagement-handovers.ts`;
const INSERT_FILE = `${REPOSITORIES_ROOT}/_shared/engagement-supertype.ts`;
const COLUMN = 'expertProfileId';

/** Brace-match a `{ ... }` object literal starting at the `{` found at `openIndex`. */
function braceMatch(src: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < src.length; i += 1) {
    const char = src.charAt(i);
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return src.slice(openIndex, i + 1);
      }
    }
  }
  throw new Error(`Unbalanced braces from index ${openIndex} while brace-matching a payload.`);
}

interface RepositorySource {
  file: string;
  raw: string;
  stripped: string;
}

interface PayloadBlock {
  source: RepositorySource;
  /** The table named by the `.update(<table>)` that precedes the `.set(`; null when none does. */
  table: string | null;
  block: string;
}

/** Every non-test source file under the repositories tree, comment-stripped. */
function readRepositorySources(): RepositorySource[] {
  return listSourceFiles({ repoRoot: REPO_ROOT, rootNames: [REPOSITORIES_ROOT] }).map((abs) => {
    const raw = readFileSync(abs, 'utf8');
    return { file: toDisplayPath(REPO_ROOT, abs), raw, stripped: stripComments(raw) };
  });
}

/**
 * The table in the `.update(<table>)` call that ends right before `index`, or null. Looks back a
 * bounded window and anchors on the end, so the match is linear.
 */
function updatedTableBefore(stripped: string, index: number): string | null {
  const window = stripped.slice(Math.max(0, index - 80), index);
  const match = /\.update\(\s*(?:\w+\.)?(\w+)\s*\)\s*$/.exec(window);
  return match?.[1] ?? null;
}

/**
 * Every inline `.set({ … })` payload in the given sources, with the table of the `.update(…)` it
 * follows. A matched block is skipped over whole.
 */
function findSetPayloads(sources: RepositorySource[]): PayloadBlock[] {
  const blocks: PayloadBlock[] = [];
  for (const source of sources) {
    const { stripped } = source;
    const pattern = /\.set\(\s*\{/g;
    let match = pattern.exec(stripped);
    while (match !== null) {
      const openBraceIndex = stripped.indexOf('{', match.index);
      const block = braceMatch(stripped, openBraceIndex);
      blocks.push({ source, table: updatedTableBefore(stripped, match.index), block });
      pattern.lastIndex = openBraceIndex + block.length;
      match = pattern.exec(stripped);
    }
  }
  return blocks;
}

/**
 * The table in the last `.insert(<table>)` that starts before `index`, or null. An upsert's
 * `set: { … }` follows the `.insert(<table>).values(…)` it belongs to.
 */
function insertedTableBefore(stripped: string, index: number): string | null {
  let table: string | null = null;
  for (const match of stripped.matchAll(/\.insert\(\s*(?:\w+\.)?(\w+)\s*\)/g)) {
    if (match.index >= index) break;
    table = match[1] ?? null;
  }
  return table;
}

/** Every `onConflictDoUpdate` payload's `set: { … }` block in `source`, with the table inserted into. */
function findConflictSets(source: RepositorySource): PayloadBlock[] {
  const sets: PayloadBlock[] = [];
  const { stripped } = source;
  const pattern = /\bset:\s*\{/g;
  let match = pattern.exec(stripped);
  while (match !== null) {
    const openBraceIndex = stripped.indexOf('{', match.index);
    const block = braceMatch(stripped, openBraceIndex);
    sets.push({ source, table: insertedTableBefore(stripped, match.index), block });
    pattern.lastIndex = openBraceIndex + block.length;
    match = pattern.exec(stripped);
  }
  return sets;
}

/**
 * Whether `source` holds a raw-SQL `UPDATE engagements SET …` that names the expert column, either
 * as the literal `expert_profile_id` or through Drizzle's interpolated `${engagements}` /
 * `${engagements.expertProfileId}` style.
 */
function rawSqlWritesExpert(source: RepositorySource): boolean {
  const opener = /update\s+(?:"?engagements"?|\$\{\s*(?:\w+\.)?engagements\s*\})\s+set/gi;
  const interpolatedColumn = /\$\{\s*(?:\w+\.)?engagements\.expertProfileId\s*\}/;
  let match = opener.exec(source.stripped);
  while (match !== null) {
    const tail = source.stripped.slice(match.index, match.index + 400);
    if (tail.toLowerCase().includes('expert_profile_id') || interpolatedColumn.test(tail)) {
      return true;
    }
    match = opener.exec(source.stripped);
  }
  return false;
}

describe('INVARIANT: engagements.expert_profile_id has one writer — the engagement handover (BAL-686)', () => {
  const sources = readRepositorySources();
  const sets = findSetPayloads(sources);
  const engagementSets = sets.filter((b) => b.table === 'engagements');
  const conflictSets = sources.flatMap(findConflictSets);

  it('⚠ POSITIVE CONTROL — the matcher reaches upserts and the table each one inserts into', () => {
    expect(conflictSets.length).toBeGreaterThan(0);
    expect(conflictSets.some((b) => b.table !== null)).toBe(true);
    const insertSource = sources.find((s) => s.file === INSERT_FILE);
    expect(insertSource, `${INSERT_FILE} must exist`).toBeDefined();
    expect(
      insertSource !== undefined &&
        /\.insert\(\s*(?:\w+\.)?engagements\s*\)/.test(insertSource.stripped),
      'the engagement insert path must be a literal `.insert(engagements)` the matcher can see'
    ).toBe(true);
  });

  it('⚠ POSITIVE CONTROL — the matcher reaches update payloads and their tables (non-vacuity)', () => {
    expect(sets.length).toBeGreaterThan(0);
    expect(engagementSets.length).toBeGreaterThan(0);
    expect(sets.some((b) => b.table !== null && b.table !== 'engagements')).toBe(true);
    expect(
      sets.some((b) => b.table === 'consultations' && b.block.includes(COLUMN)),
      'the consultation re-projection names the column on another table, which must not count'
    ).toBe(true);
  });

  it('the only engagements update naming expertProfileId is the one in engagement-handovers.ts', () => {
    const writers = engagementSets
      .filter((b) => b.block.includes(COLUMN))
      .map((b) => b.source.file);
    expect(writers, `engagements.${COLUMN} written in: ${writers.join(', ') || 'none'}`).toEqual([
      HANDOVER_FILE,
    ]);
  });

  it('no repository upserts the expert onto engagements', () => {
    const upserters = conflictSets
      .filter((b) => b.table === 'engagements' && b.block.includes(COLUMN))
      .map((b) => b.source.file);
    expect(upserters).toEqual([]);
  });

  it('no repository source updates engagements.expert_profile_id in raw SQL', () => {
    expect(sources.filter(rawSqlWritesExpert).map((s) => s.file)).toEqual([]);
  });
});
