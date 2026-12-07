import { describe, expect, it } from 'vitest';
import { toClauses } from './index';

const FIXED =
  "This is a fixed fee contract. Any increase in costs will only be charged if it's approved by the client.";
const TM =
  "This is a time & materials contract. Any increase in costs will only be charged if it's approved by the client.";
const DEFAULTS = [FIXED, TM];

const row = (input: string) => toClauses(input, { mode: 'row', knownDefaults: DEFAULTS });
const list = (input: string) => toClauses(input, { mode: 'list', knownDefaults: DEFAULTS });

describe('toClauses modes', () => {
  const term = 'A term\n- with a dash line\nand more';

  it('keeps a term with line breaks and dash lines as one clause in row mode', () => {
    expect(row(term).clauses).toEqual(['A term - with a dash line and more']);
  });

  it('splits the same input in list mode and strips the marker', () => {
    expect(list(term).clauses).toEqual(['A term', 'with a dash line', 'and more']);
  });

  it('makes each list item one clause and joins line breaks inside an item', () => {
    expect(list('[ul][li]one\ntwo[/li][li]three[/li][/ul]').clauses).toEqual(['one two', 'three']);
    expect(row('[ul][li]one[/li][li]two[/li][/ul]').clauses).toEqual(['one - two']);
  });

  it('strips markup and drops blank clauses in both modes', () => {
    expect(row('  [b]x[/b]  \n\n ').clauses).toEqual(['x']);
    expect(list('\n[b]x[/b]\n \n\ny\n').clauses).toEqual(['x', 'y']);
    expect(row('').clauses).toEqual([]);
    expect(list('').clauses).toEqual([]);
  });

  it('returns image URLs', () => {
    expect(row('a[img]u.png[/img]').images).toEqual(['u.png']);
    expect(list('a[img]u.png[/img]').images).toEqual(['u.png']);
  });
});

describe('toClauses known defaults', () => {
  it.each([
    ['verbatim fixed', FIXED],
    ['verbatim t&m', TM],
    ['curly apostrophe', FIXED.replace("it's", 'it’s')],
    ['upper case', FIXED.toUpperCase()],
    ['extra spacing', `  ${FIXED.replaceAll(' ', '   ')}  `],
    ['no trailing period', FIXED.slice(0, -1)],
    ['trailing exclamation', `${FIXED.slice(0, -1)}!!`],
  ])('skips %s in both modes', (_name, text) => {
    for (const result of [row(text), list(text)]) {
      expect(result.clauses).toEqual([]);
      expect(result.skippedDefaults).toBe(1);
    }
  });

  it('keeps a clause that only resembles a default', () => {
    const second = "Any increase in costs will only be charged if it's approved by the client.";
    expect(list(second).clauses).toEqual([second]);
    expect(row(`${FIXED} Extra.`).clauses).toEqual([`${FIXED} Extra.`]);
    expect(list(`${FIXED} Extra.`).skippedDefaults).toBe(0);
  });

  it('skips a default among other list clauses', () => {
    const result = list(`Mine\n${FIXED}\n${TM}\nYours`);
    expect(result.clauses).toEqual(['Mine', 'Yours']);
    expect(result.skippedDefaults).toBe(2);
  });
});

describe('toClauses warnings', () => {
  it('raises too_many_clauses for 21 items in list mode only', () => {
    const items = Array.from({ length: 21 }, (_, n) => `item ${n}`).join('\n');
    expect(list(items).warnings).toEqual([{ code: 'too_many_clauses', count: 1 }]);
    expect(list(items).clauses).toHaveLength(21);
    expect(row(items).warnings).toEqual([]);
    expect(list(Array.from({ length: 20 }, (_, n) => `item ${n}`).join('\n')).warnings).toEqual([]);
  });

  it('raises clause_too_long over 500 characters without truncating', () => {
    const long = 'a'.repeat(501);
    expect(row(long).warnings).toEqual([{ code: 'clause_too_long', count: 1 }]);
    expect(row(long).clauses).toEqual([long]);
    expect(row('a'.repeat(500)).warnings).toEqual([]);
  });

  it('raises amount_in_clause for a rate', () => {
    expect(list('Billed at $150/hr').warnings).toEqual([{ code: 'amount_in_clause', count: 1 }]);
  });

  it('skips the amount check on a clause over 500 characters', () => {
    expect(row('9'.repeat(600)).warnings).toEqual([{ code: 'clause_too_long', count: 1 }]);
  });

  it('does not count a skipped default toward any warning', () => {
    expect(list(FIXED).warnings).toEqual([]);
  });

  it('strips one leading marker in row mode and matches defaults after it', () => {
    expect(row('- Client provides sandbox access').clauses).toEqual([
      'Client provides sandbox access',
    ]);
    const skipped = toClauses('* Default term.', { mode: 'row', knownDefaults: ['default term'] });
    expect(skipped.clauses).toEqual([]);
    expect(skipped.skippedDefaults).toBe(1);
  });

  it('finds an amount deep inside a long clause, and stays fast on a digit run', () => {
    const long = `${'word '.repeat(160)}costs $500 per hour ${'word '.repeat(60)}`;
    const codes = row(long).warnings.map((w) => w.code);
    expect(codes).toContain('clause_too_long');
    expect(codes).toContain('amount_in_clause');
    const started = performance.now();
    row('9'.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('strips one leading marker from a list item and matches defaults after it', () => {
    expect(list('[ul][li]- Client provides access[/li][/ul]').clauses).toEqual([
      'Client provides access',
    ]);
    const skipped = toClauses('[ul][li]- Default term[/li][/ul]', {
      mode: 'list',
      knownDefaults: ['default term'],
    });
    expect(skipped.clauses).toEqual([]);
    expect(skipped.skippedDefaults).toBe(1);
  });
});
