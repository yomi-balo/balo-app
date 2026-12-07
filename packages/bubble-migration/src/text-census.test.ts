import { describe, expect, it } from 'vitest';
import { censusField, censusTermRows, formatCensusReport, isLockedValue } from './text-census';
import { BUBBLE_DEFAULT_TERMS, type TextFieldEntry } from './text-fields';

const HTML_ENTRY: TextFieldEntry = {
  typeKey: 't:html',
  caption: 'Body',
  targets: ['a.b'],
  output: { kind: 'html', profile: 'project' },
};
const TERM_ENTRY: TextFieldEntry = {
  typeKey: 't:terms',
  caption: 'content',
  targets: ['proposal_clauses'],
  output: {
    kind: 'clauses',
    mode: 'row',
    clauseKind: 'additional_term',
    lockedCaption: 'Locked',
    projectCaption: 'Project',
  },
};
const DEFAULT_TERM = BUBBLE_DEFAULT_TERMS[0] ?? '';

function term(content: string | null, locked: unknown, projectId: string | null) {
  return { content, locked, projectId };
}

describe('censusField', () => {
  it('counts rows, non-empty values, BBCode, tags, images and unknown tags', () => {
    const census = censusField(HTML_ENTRY, [
      '[b]bold[/b] text',
      'plain words',
      '',
      null,
      '[img]https://x.test/a.png[/img] hi [wobble]x[/wobble]',
    ]);
    expect(census.rows).toBe(5);
    expect(census.nonEmpty).toBe(3);
    expect(census.withBbcode).toBe(2);
    expect(census.tagCounts['b']).toBe(1);
    expect(census.images).toBe(1);
    expect(census.unknownTags).toBe(1);
  });

  it('measures max and nearest-rank p95 over non-empty values only', () => {
    const entry: TextFieldEntry = { ...HTML_ENTRY, output: { kind: 'plain' } };
    const values = Array.from({ length: 20 }, (_, i) => 'x'.repeat(i + 1));
    const census = censusField(entry, [...values, null, '']);
    expect(census.maxTextLength).toBe(20);
    expect(census.p95TextLength).toBe(19);
  });

  it('raises no limit warning for an empty value', () => {
    const entry: TextFieldEntry = {
      ...HTML_ENTRY,
      output: { kind: 'html', profile: 'project', limits: { minTextLength: 10 } },
    };
    expect(censusField(entry, [null, '', 'short']).warnings).toEqual({ under_limit: 1 });
  });
});

describe('censusTermRows', () => {
  it('counts a locked row with default text only as lockedSkipped', () => {
    const census = censusTermRows(TERM_ENTRY, [term(DEFAULT_TERM, true, 'p1')]);
    expect(census.lockedSkipped).toBe(1);
    expect(census.nonEmpty).toBe(0);
    expect(census.defaultsSkipped).toBe(0);
    expect(census.maxTermsPerProject).toBe(0);
  });

  it.each([
    [true, 1],
    ['true', 1],
    [false, 0],
    [null, 0],
    [undefined, 0],
    ['yes', 0],
  ])('treats Locked=%j as skipped=%i', (locked, skipped) => {
    expect(isLockedValue(locked)).toBe(skipped === 1);
    expect(censusTermRows(TERM_ENTRY, [term('A term', locked, 'p1')]).lockedSkipped).toBe(skipped);
  });

  it('counts an unlocked default as defaultsSkipped, not as a term', () => {
    const census = censusTermRows(TERM_ENTRY, [term(DEFAULT_TERM, false, 'p1')]);
    expect(census.defaultsSkipped).toBe(1);
    expect(census.maxTermsPerProject).toBe(0);
  });

  it('flags a project with more than 20 terms and a term with no project', () => {
    const rows = [
      ...Array.from({ length: 21 }, (_, i) => term(`Term ${i}`, false, 'p1')),
      term('Lonely', false, null),
      term('Other', false, 'p2'),
    ];
    const census = censusTermRows(TERM_ENTRY, rows);
    expect(census.maxTermsPerProject).toBe(21);
    expect(census.projectsOverMaxItems).toBe(1);
    expect(census.termsWithoutProject).toBe(1);
  });
});

describe('formatCensusReport', () => {
  it('lists the census warning codes by name', () => {
    const base = censusField(HTML_ENTRY, ['x']);
    const report = formatCensusReport(
      [
        {
          ...base,
          warnings: { html_entity: 2, protocol_relative_link: 3, stray_tag: 4, unsafe_link: 1 },
        },
      ],
      []
    );
    expect(report).toContain('html_entity=2 protocol_relative_link=3 stray_tag=4 unsafe_link=1');
  });

  it('prints counts and skipped types without any value', () => {
    const census = censusField(HTML_ENTRY, ['SENTINEL_VALUE [b]x[/b]']);
    const report = formatCensusReport([census], ['t:other']);
    expect(report).not.toContain('SENTINEL_VALUE');
    expect(report).toContain('t:html · Body -> a.b');
    expect(report).toContain('rows=1 nonEmpty=1 withBbcode=1');
    expect(report).toContain('t:other');
  });

  it('says so when nothing was skipped', () => {
    expect(formatCensusReport([], [])).toContain('skipped types: none');
  });
});
