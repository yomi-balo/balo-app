import { PROPOSAL_CLAUSE_MAX_ITEMS } from '@balo/shared/project-requests';
import type { TermRow } from './contract';
import { scanBbcode, toClauses, toHtml, toPlainText, type TextWarningCode } from './text';
import { BUBBLE_DEFAULT_TERMS, type TextFieldEntry } from './text-fields';

export interface FieldCensus {
  typeKey: string;
  caption: string;
  targets: readonly string[];
  rows: number;
  nonEmpty: number;
  withBbcode: number;
  tagCounts: Record<string, number>;
  images: number;
  unknownTags: number;
  warnings: Partial<Record<TextWarningCode, number>>;
  defaultsSkipped: number;
  lockedSkipped: number;
  maxTextLength: number;
  p95TextLength: number;
  /** Present for per-term row sources only; counts exclude skipped rows. */
  maxTermsPerProject?: number;
  projectsOverMaxItems?: number;
  termsWithoutProject?: number;
}

/** `Locked` counts as set only for a JSON `true` or the string `"true"`. */
export function isLockedValue(value: unknown): boolean {
  return value === true || value === 'true';
}

/** Nearest rank: sorted[ceil(0.95n) - 1]; 0 for no values. */
function p95(lengths: readonly number[]): number {
  if (lengths.length === 0) return 0;
  const sorted = [...lengths].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1] ?? 0;
}

class Tally {
  rows = 0;
  nonEmpty = 0;
  withBbcode = 0;
  images = 0;
  defaultsSkipped = 0;
  lockedSkipped = 0;
  readonly tagCounts: Record<string, number> = {};
  readonly warnings: Partial<Record<TextWarningCode, number>> = {};
  readonly lengths: number[] = [];

  addWarnings(list: readonly { code: TextWarningCode; count: number }[]): void {
    for (const { code, count } of list) this.warnings[code] = (this.warnings[code] ?? 0) + count;
  }

  addScan(value: string): void {
    const scan = scanBbcode(value);
    if (scan.hasBbcode) this.withBbcode++;
    for (const [tag, count] of Object.entries(scan.tags)) {
      this.tagCounts[tag] = (this.tagCounts[tag] ?? 0) + (count ?? 0);
    }
  }

  finish(entry: TextFieldEntry): FieldCensus {
    return {
      typeKey: entry.typeKey,
      caption: entry.caption,
      targets: entry.targets,
      rows: this.rows,
      nonEmpty: this.nonEmpty,
      withBbcode: this.withBbcode,
      tagCounts: this.tagCounts,
      images: this.images,
      unknownTags: this.warnings.unknown_tag ?? 0,
      warnings: this.warnings,
      defaultsSkipped: this.defaultsSkipped,
      lockedSkipped: this.lockedSkipped,
      maxTextLength: this.lengths.reduce((max, n) => Math.max(max, n), 0),
      p95TextLength: p95(this.lengths),
    };
  }
}

function isBlank(value: string): boolean {
  return value.trim() === '';
}

function censusValue(entry: TextFieldEntry, value: string, tally: Tally): void {
  const { output } = entry;
  if (output.kind === 'html') {
    const result = toHtml(value, output.profile, output.limits);
    tally.lengths.push(result.textLength);
    tally.images += result.images.length;
    tally.addWarnings(result.warnings);
  } else if (output.kind === 'plain') {
    const result = toPlainText(value, output.limits);
    tally.lengths.push(result.text.length);
    tally.images += result.images.length;
    tally.addWarnings(result.warnings);
  } else {
    const result = toClauses(value, { mode: output.mode, knownDefaults: BUBBLE_DEFAULT_TERMS });
    for (const clause of result.clauses) tally.lengths.push(clause.length);
    tally.images += result.images.length;
    tally.defaultsSkipped += result.skippedDefaults;
    tally.addWarnings(result.warnings);
  }
}

/** Aggregates one caption's values (null for a row that lacks it). */
export function censusField(
  entry: TextFieldEntry,
  values: readonly (string | null)[]
): FieldCensus {
  const tally = new Tally();
  for (const value of values) {
    tally.rows++;
    if (value === null || isBlank(value)) continue;
    tally.nonEmpty++;
    tally.addScan(value);
    censusValue(entry, value, tally);
  }
  return tally.finish(entry);
}

/** Aggregates a per-term type; locked rows are skipped whatever their text. */
export function censusTermRows(entry: TextFieldEntry, rows: readonly TermRow[]): FieldCensus {
  const tally = new Tally();
  const perProject = new Map<string, number>();
  let withoutProject = 0;
  for (const row of rows) {
    tally.rows++;
    if (isLockedValue(row.locked)) {
      tally.lockedSkipped++;
      continue;
    }
    if (row.content === null || isBlank(row.content)) continue;
    tally.nonEmpty++;
    tally.addScan(row.content);
    const before = tally.lengths.length;
    censusValue(entry, row.content, tally);
    const emitted = tally.lengths.length - before;
    if (row.projectId === null) withoutProject += emitted;
    else perProject.set(row.projectId, (perProject.get(row.projectId) ?? 0) + emitted);
  }
  const counts = [...perProject.values()];
  return {
    ...tally.finish(entry),
    maxTermsPerProject: counts.reduce((max, n) => Math.max(max, n), 0),
    projectsOverMaxItems: counts.filter((n) => n > PROPOSAL_CLAUSE_MAX_ITEMS).length,
    termsWithoutProject: withoutProject,
  };
}

function sortedLines(record: Readonly<Record<string, number>>): string {
  const parts = Object.entries(record)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([key, n]) => `${key}=${n}`);
  return parts.length === 0 ? 'none' : parts.join(' ');
}

function formatField(field: FieldCensus): string[] {
  const lines = [
    `${field.typeKey} · ${field.caption} -> ${field.targets.join(', ')}`,
    `  rows=${field.rows} nonEmpty=${field.nonEmpty} withBbcode=${field.withBbcode} images=${field.images} unknownTags=${field.unknownTags}`,
    `  tags: ${sortedLines(field.tagCounts)}`,
    `  warnings: ${sortedLines(field.warnings)}`,
    `  defaultsSkipped=${field.defaultsSkipped} lockedSkipped=${field.lockedSkipped}`,
    `  textLength max=${field.maxTextLength} p95=${field.p95TextLength}`,
  ];
  if (field.maxTermsPerProject !== undefined) {
    lines.push(
      `  maxTermsPerProject=${field.maxTermsPerProject} projectsOverMaxItems=${field.projectsOverMaxItems ?? 0} termsWithoutProject=${field.termsWithoutProject ?? 0}`
    );
  }
  return lines;
}

/** Counts only: no values, ids or emails. */
export function formatCensusReport(
  fields: readonly FieldCensus[],
  skippedTypes: readonly string[]
): string {
  const lines = ['Bubble text census', ...fields.flatMap((field) => ['', ...formatField(field)])];
  lines.push('', skippedTypes.length === 0 ? 'skipped types: none' : 'skipped types:');
  for (const type of skippedTypes) lines.push(`  ${type}`);
  return `${lines.join('\n')}\n`;
}
