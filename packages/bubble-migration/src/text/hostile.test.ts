import { describe, expect, it } from 'vitest';
import { toClauses, toHtml, toPlainText } from './index';
import type { HtmlProfile } from './index';

const PROFILE_TAGS: Record<HtmlProfile, ReadonlySet<string>> = {
  project: new Set(['p', 'br', 'strong', 'em', 'a', 'h2', 'h3', 'ul', 'ol', 'li']),
  message: new Set(['p', 'br', 'strong', 'em', 'a', 'h2', 'h3', 'ul', 'ol', 'li']),
  'proposal-overview': new Set([
    'p',
    'br',
    'strong',
    'em',
    'a',
    'h2',
    'h3',
    'ul',
    'ol',
    'li',
    'blockquote',
    'hr',
  ]),
  'work-history': new Set(['p', 'br', 'strong', 'em', 'ul', 'li']),
};
const PROFILES = Object.keys(PROFILE_TAGS) as HtmlProfile[];

const HOSTILE: Array<[string, string]> = [
  ['script', '<script>alert(1)</script>'],
  ['javascript link', '[url=javascript:alert(1)]x[/url]'],
  ['data link', '[url=data:text/html,<script>alert(1)</script>]x[/url]'],
  ['quote in href', '[url=http://a" onclick="x]y[/url]'],
  ['single quotes', "[url='x' onmouseover=y]z[/url]"],
  ['onclick in href', '[url=http://a.test/ onclick=alert(1)]y[/url]'],
  ['obfuscated scheme', '[url=java\tscript:alert(1)]y[/url]'],
  ['url content', '[url]javascript:alert(1)[/url]'],
  ['email', '[email]"><script>x</script>[/email]'],
  ['youtube', '[youtube]" onload="x[/youtube]'],
  ['unclosed', '[b][i]unclosed'],
  ['mis-nested', '[b][i]x[/b]y[/i]'],
  ['stray closers', '[/b][/i][/url][/ul]'],
  ['html entities', '&lt;script&gt; &#60;script&#62;'],
  ['raw tags unclosed', '[img]x[youtube]y[video]z[code]w'],
];

function assertSafe(html: string, profile: HtmlProfile): void {
  const allowed = PROFILE_TAGS[profile];
  for (const match of html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)(?=[\s/>])([^<>]*)>/g)) {
    const name = (match[1] ?? '').toLowerCase();
    expect(allowed.has(name), `${name} in ${profile}`).toBe(true);
    const attrs = [...(match[2] ?? '').matchAll(/\s([a-zA-Z-]+)=/g)].map((m) => m[1]);
    if (name === 'a') {
      for (const attr of attrs) expect(['href', 'target', 'rel']).toContain(attr);
    } else {
      expect(attrs).toEqual([]);
    }
  }
  for (const match of html.matchAll(/href="([^"]*)"/g)) {
    expect(match[1] ?? '').toMatch(/^(?:https?:\/\/|mailto:)/i);
  }
  expect(html).not.toMatch(/<script/i);
}

// A hang guard, not a benchmark: it catches a quadratic regression (minutes) while leaving room
// for a shared CI runner collecting coverage. The output-size bounds are the real assertions.
const HANG_GUARD_MS = 15_000;

// The runner's 5 s default is too tight for the large inputs under coverage on CI.
describe('hostile input', { timeout: 30_000 }, () => {
  describe.each(PROFILES)('%s', (profile) => {
    it.each(HOSTILE)('stays inside the allow-list: %s', (_name, input) => {
      const result = toHtml(input, profile);
      assertSafe(result.html, profile);
    });

    it('never produces a link in work-history', () => {
      if (profile === 'work-history') {
        expect(toHtml('[url=https://a.test]x[/url]', profile).html).not.toContain('<a');
      }
    });
  });

  it('plain text and clauses do not throw on hostile inputs', () => {
    for (const [, input] of HOSTILE) {
      expect(() => toPlainText(input)).not.toThrow();
      expect(() => toClauses(input, { mode: 'list', knownDefaults: [] })).not.toThrow();
      expect(() => toClauses(input, { mode: 'row', knownDefaults: [] })).not.toThrow();
    }
  });

  describe('1 MB values', () => {
    const MB = 1_000_000;
    const big: Array<[string, string]> = [
      ['[b] x N', '[b]'.repeat(MB / 3)],
      ['[img] x N', '[img]'.repeat(MB / 5)],
      ['[img]x[/img] x N', '[img]x[/img]'.repeat(MB / 12)],
      ['[ x N', '['.repeat(MB)],
      ['[b [b x N', '[b '.repeat(MB / 3)],
      ['[url= x N', '[url=a'.repeat(MB / 6)],
      ['[li] x N', '[ul]' + '[li]a'.repeat(MB / 5)],
      ['digits', '9'.repeat(MB)],
      ['punctuation', '. '.repeat(MB / 2)],
      ['mixed', '[b]a[/b] [i]b\n[ul][li]c[/li][/ul] [url=x.co]d[/url] <x> & '.repeat(MB / 60)],
    ];

    it.each(big)(
      'converts %s quickly',
      (_name, input) => {
        for (const profile of PROFILES) {
          const started = performance.now();
          const result = toHtml(input, profile);
          assertSafeBounded(result.html, profile);
          expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
        }
        const started = performance.now();
        toPlainText(input);
        toClauses(input, { mode: 'list', knownDefaults: ['x'] });
        toClauses(input, { mode: 'row', knownDefaults: ['x'] });
        expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
      },
      20_000
    );
  });

  describe('output blow-up', () => {
    const shapes: Array<[string, string]> = [
      ['link around many marked runs', `[url=https://x.test/]${'a[b]b[/b]'.repeat(4000)}[/url]`],
      ['link address from inner text', `[url]${'a[b]b[/b]'.repeat(4000)}[/url]`],
      [
        'stacked bold and italic',
        '[b][i]'.repeat(15) + `${'x'.repeat(40)}\n`.repeat(800) + '[/i][/b]'.repeat(15),
      ],
      ['long address', `[url=https://x.test/${'a'.repeat(100_000)}]t[/url]`],
      ['alternating link marks', `[url=https://x.test/][i]a[/i]b[/url]`.repeat(4000)],
    ];

    it.each(shapes)('stays small and fast: %s', (_name, input) => {
      for (const profile of PROFILES) {
        const started = performance.now();
        const { html } = toHtml(input, profile);
        expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
        expect(html.length).toBeLessThanOrEqual(input.length * 3 + 1000);
      }
    });

    const lines = 'ab\n'.repeat(60_000);
    const splitShapes: Array<[string, string]> = [
      ['multi-line link with a long href', `[url=https://x.test/${'a'.repeat(236)}]${lines}[/url]`],
      [
        'multi-line link with closed marks inside',
        `[url=https://x.test/${'a'.repeat(236)}]${'[b][i]ab[/i][/b]\n'.repeat(30_000)}[/url]`,
      ],
    ];

    it.each(splitShapes)('anchors a link once: %s', (_name, input) => {
      for (const profile of PROFILES) {
        const started = performance.now();
        const { html, warnings } = toHtml(input, profile);
        expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
        expect(html.length).toBeLessThanOrEqual(input.length * 3 + 1000);
        if (profile !== 'work-history') {
          expect(warnings).toContainEqual({ code: 'link_split', count: 1 });
        }
      }
    });

    const href = `https://x.test/${'a'.repeat(236)}`;
    const inBlockShapes: Array<[string, string]> = [
      [
        'multi-line link inside a list item',
        `[ul][li][url=${href}]${'a\n'.repeat(100_000)}[/url][/li][/ul]`,
      ],
      [
        'link broken by stray list items in a heading',
        `[h2][url=${href}]${'a[li]'.repeat(100_000)}[/url][/h2]`,
      ],
      [
        'linked list item holding nested lists',
        `[ul][li][url=${href}]${'a[ul][li]b[/li][/ul]c'.repeat(8000)}[/url][/li][/ul]`,
      ],
      ['multi-line link inside a heading', `[h2][url=${href}]${'a\n'.repeat(100_000)}[/url][/h2]`],
    ];

    it.each(inBlockShapes)('keeps one anchor across line breaks: %s', (_name, input) => {
      for (const profile of PROFILES) {
        const started = performance.now();
        const { html } = toHtml(input, profile);
        expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
        expect(html.length).toBeLessThanOrEqual(input.length * 3 + 1000);
      }
    });

    it('merges a long run after a link is dropped without a stack overflow', () => {
      const input = `[url=http://a.co]z\n${'[b]x[/b]y'.repeat(62_000)}[/url]`;
      for (const profile of PROFILES) {
        const started = performance.now();
        const { html } = toHtml(input, profile);
        expect(performance.now() - started).toBeLessThan(HANG_GUARD_MS);
        expect(html.length).toBeLessThanOrEqual(input.length * 3 + 1000);
      }
    });

    it('re-opens marks per line within a documented constant factor', () => {
      const input = `[b][i]${'ab\n'.repeat(20_000)}[/i][/b]`;
      for (const profile of PROFILES) {
        const { html } = toHtml(input, profile);
        expect(html.length).toBeLessThanOrEqual(input.length * 20 + 1000);
      }
    });

    it('opens one anchor for adjacent pieces sharing a link', () => {
      const { html } = toHtml('[url=https://x.test/]a[b]b[/b]c[/url]', 'project');
      expect(html.match(/<a /g)).toHaveLength(1);
    });
  });
});

function assertSafeBounded(html: string, profile: HtmlProfile): void {
  const names = new Set<string>();
  for (const match of html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)/g)) {
    names.add((match[1] ?? '').toLowerCase());
  }
  for (const name of names) {
    expect(PROFILE_TAGS[profile].has(name), `${name} in ${profile}`).toBe(true);
  }
}
