import { describe, expect, it } from 'vitest';
import { toHtml } from '@balo/bubble-migration/text';
import type { HtmlProfile } from '@balo/bubble-migration/text';
import { sanitizeProjectHtml, sanitizeProposalOverviewHtml } from './project-html';
import { sanitizeResponsibilitiesHtml } from './work-history-html';

const SANITISERS: Record<HtmlProfile, (html: string) => string> = {
  project: sanitizeProjectHtml,
  message: sanitizeProjectHtml,
  'proposal-overview': sanitizeProposalOverviewHtml,
  'work-history': sanitizeResponsibilitiesHtml,
};
const PROFILES = Object.keys(SANITISERS) as HtmlProfile[];

const CORPUS: string[] = [
  'plain text',
  'line one\nline two\n\nparagraph two',
  '[b]bold[/b] [i]italic[/i] [u]under[/u] [s]strike[/s]',
  '[h1]one[/h1][h2]two[/h2][h3]three[/h3][h4]four[/h4]',
  '[ul][li]a[/li][li]b[/li][/ul]',
  '[ol][li]a[/li][li]b[/li][/ol]',
  '[ul][li]a[ul][li]nested[/li][/ul][/li][li]b[/li][/ul]',
  '[ol][li]a[ol][li]x[/li][/ol][/li][/ol]',
  '[ul][li]a[ol][li]x[/li][/ol][/li][/ul]',
  '[url=https://example.test/path?q=1]link[/url]',
  '[url]https://example.test[/url]',
  '[url=//example.test]protocol relative[/url]',
  '[email]someone@example.test[/email]',
  '[quote]quoted text[/quote]',
  '[quote][b]bold quote[/b][/quote]',
  '[hr]',
  'before[hr]after',
  '[code]x = 1[/code]',
  '[img]https://example.test/a.png[/img]',
  '[youtube]https://www.youtube.com/watch?v=dQw4w9WgXcQ[/youtube]',
  '[unknown]text[/unknown]',
  '[b][i]unclosed',
  '[b][i]x[/b]y[/i]',
  '[/b][/i][/url][/ul]',
  '<script>alert(1)</script>',
  '&lt;script&gt; &#60;b&#62; & < >',
  '[url=javascript:alert(1)]x[/url]',
  '[url=data:text/html,<script>alert(1)</script>]x[/url]',
  '[url=http://a" onclick="x]y[/url]',
  "[url='x' onmouseover=y]z[/url]",
  '[url=java\tscript:alert(1)]y[/url]',
  '[email]"><script>x</script>[/email]',
  '[youtube]" onload="x[/youtube]',
  '[img]x[youtube]y[video]z[code]w',
  '[ul]' + '[li]a'.repeat(50),
  '[b]'.repeat(100) + 'deep' + '[/b]'.repeat(100),
  '[quote]'.repeat(30) + 'q' + '[/quote]'.repeat(30),
  '[ul][li]'.repeat(30) + 'x',
  '[url=https://x.test/]' + 'a[b]b[/b]'.repeat(50) + '[/url]',
  '[b][i]'.repeat(15) + 'stacked',
  '[url=https://x.test/][/url]',
  '[ul][li]a[ul][li]b[/li][/ul]tail[/li][/ul]',
  '[url=https://x.test/]one\ntwo\nthree[/url]',
  '[url=http://a.co]z\n' + '[b]x[/b]y'.repeat(2000) + '[/url]',
  'fish &amp; chips',
  '',
  '   ',
];

describe('bubble text converter parity with the web sanitisers', () => {
  describe.each(PROFILES)('%s', (profile) => {
    it.each(CORPUS.map((input) => [JSON.stringify(input.slice(0, 40)), input] as const))(
      'sanitiser leaves converter output unchanged: %s',
      (_name, input) => {
        const { html } = toHtml(input, profile);
        expect(SANITISERS[profile](html)).toBe(html);
      }
    );
  });
});
