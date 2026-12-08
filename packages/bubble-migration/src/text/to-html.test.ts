import { describe, expect, it } from 'vitest';
import { toHtml } from './index';
import type { HtmlProfile } from './index';

const A = ' rel="noopener noreferrer nofollow" target="_blank"';
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

interface Row {
  name: string;
  input: string;
  project: string;
  overview: string;
  work: string;
}

const ROWS: Row[] = [
  {
    name: 'b',
    input: '[b]x[/b]',
    project: '<p><strong>x</strong></p>',
    overview: '<p><strong>x</strong></p>',
    work: '<p><strong>x</strong></p>',
  },
  {
    name: 'i',
    input: '[i]x[/i]',
    project: '<p><em>x</em></p>',
    overview: '<p><em>x</em></p>',
    work: '<p><em>x</em></p>',
  },
  {
    name: 'h1',
    input: '[h1]x[/h1]',
    project: '<h2>x</h2>',
    overview: '<h2>x</h2>',
    work: '<p>x</p>',
  },
  {
    name: 'h2',
    input: '[h2]x[/h2]',
    project: '<h2>x</h2>',
    overview: '<h2>x</h2>',
    work: '<p>x</p>',
  },
  {
    name: 'h3',
    input: '[h3]x[/h3]',
    project: '<h3>x</h3>',
    overview: '<h3>x</h3>',
    work: '<p>x</p>',
  },
  {
    name: 'h4',
    input: '[h4]x[/h4]',
    project: '<h3>x</h3>',
    overview: '<h3>x</h3>',
    work: '<p>x</p>',
  },
  {
    name: 'ml ul li',
    input: '[ml][ul][li]a[/li][li]b[/li][/ul][/ml]',
    project: '<ul><li>a</li><li>b</li></ul>',
    overview: '<ul><li>a</li><li>b</li></ul>',
    work: '<ul><li>a</li><li>b</li></ul>',
  },
  {
    name: 'ml ol li',
    input: '[ml][ol][li]a[/li][li]b[/li][/ol][/ml]',
    project: '<ol><li>a</li><li>b</li></ol>',
    overview: '<ol><li>a</li><li>b</li></ol>',
    work: '<ul><li>a</li><li>b</li></ul>',
  },
  {
    name: 'url with target',
    input: '[url=https://example.com/a]x[/url]',
    project: `<p><a href="https://example.com/a"${A}>x</a></p>`,
    overview: `<p><a href="https://example.com/a"${A}>x</a></p>`,
    work: '<p>x</p>',
  },
  {
    name: 'url as content',
    input: '[url]https://example.com[/url]',
    project: `<p><a href="https://example.com"${A}>https://example.com</a></p>`,
    overview: `<p><a href="https://example.com"${A}>https://example.com</a></p>`,
    work: '<p>https://example.com</p>',
  },
  {
    name: 'email',
    input: '[email]a@b.co[/email]',
    project: `<p><a href="mailto:a@b.co"${A}>a@b.co</a></p>`,
    overview: `<p><a href="mailto:a@b.co"${A}>a@b.co</a></p>`,
    work: '<p>a@b.co</p>',
  },
  {
    name: 'youtube id',
    input: '[youtube]dQw4w9WgXcQ[/youtube]',
    project: `<p><a href="${YT}"${A}>${YT}</a></p>`,
    overview: `<p><a href="${YT}"${A}>${YT}</a></p>`,
    work: `<p>${YT}</p>`,
  },
  {
    name: 'video url',
    input: '[video]https://example.com/v.mp4[/video]',
    project: `<p><a href="https://example.com/v.mp4"${A}>https://example.com/v.mp4</a></p>`,
    overview: `<p><a href="https://example.com/v.mp4"${A}>https://example.com/v.mp4</a></p>`,
    work: '<p>https://example.com/v.mp4</p>',
  },
  {
    name: 'quote',
    input: '[quote]x[/quote]',
    project: '<p>x</p>',
    overview: '<blockquote><p>x</p></blockquote>',
    work: '<p>x</p>',
  },
  {
    name: 'blockquote',
    input: '[blockquote]x[/blockquote]',
    project: '<p>x</p>',
    overview: '<blockquote><p>x</p></blockquote>',
    work: '<p>x</p>',
  },
  {
    name: 'hr',
    input: 'a[hr]b',
    project: '<p>a</p><p>b</p>',
    overview: '<p>a</p><hr /><p>b</p>',
    work: '<p>a</p><p>b</p>',
  },
  ...['u', 's', 'sub', 'sup', 'code'].map((tag) => ({
    name: tag,
    input: `[${tag}]x[/${tag}]`,
    project: '<p>x</p>',
    overview: '<p>x</p>',
    work: '<p>x</p>',
  })),
  ...[
    'size=20',
    'color=red',
    'highlight=yellow',
    'font=Arial',
    'center',
    'right',
    'left',
    'justify',
    'indent',
  ].map((open) => {
    const tag = open.split('=')[0] ?? open;
    return {
      name: tag,
      input: `[${open}]x[/${tag}]`,
      project: '<p>x</p>',
      overview: '<p>x</p>',
      work: '<p>x</p>',
    };
  }),
];

describe('toHtml mapping table', () => {
  it.each(ROWS)('$name maps per profile', (row) => {
    expect(toHtml(row.input, 'project').html).toBe(row.project);
    expect(toHtml(row.input, 'message').html).toBe(row.project);
    expect(toHtml(row.input, 'proposal-overview').html).toBe(row.overview);
    expect(toHtml(row.input, 'work-history').html).toBe(row.work);
  });

  it('removes [img] and returns its URL', () => {
    const result = toHtml('a[img] https://x.test/i.png [/img]b', 'project');
    expect(result.html).toBe('<p>ab</p>');
    expect(result.images).toEqual(['https://x.test/i.png']);
  });

  it('keeps tag matching case-insensitive', () => {
    expect(toHtml('[B]x[/b]', 'project').html).toBe('<p><strong>x</strong></p>');
  });
});

describe('toHtml lists', () => {
  const nested = '[ml][ul][li]a[/li][li indent=1]b[/li][li indent=2]c[/li][li]d[/li][/ul][/ml]';

  it('nests by indent 0/1/2/0', () => {
    expect(toHtml(nested, 'project').html).toBe(
      '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>'
    );
  });

  it('nests exactly one level for a jump and keeps the enclosing type', () => {
    expect(toHtml('[ol][li]a[/li][li indent=3]b[/li][/ol]', 'project').html).toBe(
      '<ol><li>a<ol><li>b</li></ol></li></ol>'
    );
  });

  it('nests an ol inside a ul', () => {
    expect(toHtml('[ul][li]a[/li][ol][li]n[/li][/ol][/ul]', 'project').html).toBe(
      '<ul><li>a<ol><li>n</li></ol></li></ul>'
    );
  });

  it('ignores whitespace between list tags and joins line breaks in an item', () => {
    expect(toHtml('[ul]\n  [li]a\nb[/li]\n  [li]c[/li]\n[/ul]', 'project').html).toBe(
      '<ul><li>a b</li><li>c</li></ul>'
    );
  });

  it('unwraps an li outside a list', () => {
    expect(toHtml('[li]a[/li]', 'project').html).toBe('<p>a</p>');
  });

  it('closes an li left open by the next li', () => {
    expect(toHtml('[ul][li]a[li]b[/ul]', 'project').html).toBe('<ul><li>a</li><li>b</li></ul>');
  });
});

describe('toHtml line rules', () => {
  it('makes each non-blank line one paragraph and drops blank lines', () => {
    expect(toHtml('a\n\n  \nb\r\nc', 'project').html).toBe('<p>a</p><p>b</p><p>c</p>');
    expect(toHtml('a\n\nb', 'work-history').html).toBe('<p>a</p><p>b</p>');
    expect(toHtml('a\nb', 'proposal-overview').html).toBe('<p>a</p><p>b</p>');
  });

  it('message: blank-line blocks are paragraphs and single breaks are <br />', () => {
    expect(toHtml('a\nb\n\n\nc', 'message').html).toBe('<p>a<br />b</p><p>c</p>');
  });

  it('splits a bold run across two lines into two bold paragraphs', () => {
    expect(toHtml('[b]a\nb[/b]', 'project').html).toBe(
      '<p><strong>a</strong></p><p><strong>b</strong></p>'
    );
  });

  it('keeps plain text with no BBCode as escaped text', () => {
    expect(toHtml('a < b & c > d "q" \'s\'', 'project').html).toBe(
      '<p>a &lt; b &amp; c &gt; d "q" \'s\'</p>'
    );
  });

  it('never reads source as HTML', () => {
    expect(toHtml('<b>x</b><img src=x onerror=y>', 'project').html).toBe(
      '<p>&lt;b&gt;x&lt;/b&gt;&lt;img src=x onerror=y&gt;</p>'
    );
  });
});

describe('toHtml links', () => {
  it('adds https to a scheme-less url', () => {
    expect(toHtml('[url=example.com]x[/url]', 'project').html).toBe(
      `<p><a href="https://example.com"${A}>x</a></p>`
    );
  });

  it('counts a protocol-relative link apart from unsafe links', () => {
    const result = toHtml('[url=//x]y[/url]', 'project');
    expect(result.html).toBe('<p>y</p>');
    expect(result.warnings).toEqual([{ code: 'protocol_relative_link', count: 1 }]);
  });

  it('counts a lone unknown tag as stray, and leaves the text', () => {
    const result = toHtml('a [br] b [/table] c', 'project');
    expect(result.html).toBe('<p>a [br] b [/table] c</p>');
    expect(result.warnings).toEqual([{ code: 'stray_tag', count: 2 }]);
  });

  it.each([['[br]'], ['[/table]'], ['[strike]']])('counts %s as a stray tag', (input) => {
    expect(toHtml(`a ${input} b`, 'project').warnings).toEqual([{ code: 'stray_tag', count: 1 }]);
  });

  it.each([['[TBC]'], ['[Client Name]'], ['[x]']])('counts %s as bracketed text', (input) => {
    expect(toHtml(`a ${input} b`, 'project').warnings).toEqual([
      { code: 'bracketed_text', count: 1 },
    ]);
  });

  it('counts other named and numeric entities, but not a one-letter name', () => {
    const count = (input: string): unknown =>
      toHtml(input, 'project').warnings.find((w) => w.code === 'html_entity')?.count;
    expect(count('a&rsquo;b &ndash; c &apos; d &#x2019; e &#8217;')).toBe(5);
    expect(count('AT&T; and a & b;')).toBeUndefined();
  });

  it('counts html entities and still escapes them', () => {
    const result = toHtml('a &amp; b &#60; c', 'project');
    expect(result.html).toBe('<p>a &amp;amp; b &amp;#60; c</p>');
    expect(result.warnings).toEqual([{ code: 'html_entity', count: 2 }]);
  });

  it('keeps the text of an unclosed image inside a closed tag', () => {
    const { html } = toHtml('[b]before [img]hello world[/b] after', 'project');
    expect(html).toContain('hello world');
  });

  it('reads indent from the indent attribute only', () => {
    const { html } = toHtml('[ul][li size=9 indent=0]a[/li][/ul]', 'project');
    expect(html).toBe('<ul><li>a</li></ul>');
  });

  it.each(['[url=ftp://h/f]x[/url]', '[url=javascript:alert(1)]x[/url]'])(
    'unwraps %s and raises unsafe_link',
    (input) => {
      const result = toHtml(input, 'project');
      expect(result.html).toBe('<p>x</p>');
      expect(result.warnings).toEqual([{ code: 'unsafe_link', count: 1 }]);
    }
  );

  it('does not raise unsafe_link when links are dropped', () => {
    expect(toHtml('[url=//evil.com]x[/url]', 'work-history').warnings).toEqual([]);
  });

  it('unwraps an unsafe youtube value as its text', () => {
    const result = toHtml('[youtube]javascript:x[/youtube]', 'project');
    expect(result.html).toBe('<p>javascript:x</p>');
    expect(result.warnings).toEqual([{ code: 'unsafe_link', count: 1 }]);
  });
});

describe('toHtml warnings', () => {
  it('keeps unknown tags literal and counts a matched pair', () => {
    const result = toHtml('[foo]x[/foo]', 'project');
    expect(result.html).toBe('<p>[foo]x[/foo]</p>');
    expect(result.warnings).toEqual([{ code: 'unknown_tag', count: 1 }]);
  });

  it('counts a lone bracketed word as bracketed text, and a number as nothing', () => {
    expect(toHtml('see [1] and [x]', 'project').warnings).toEqual([
      { code: 'bracketed_text', count: 1 },
    ]);
  });

  it('counts unbalanced and too-deep tags', () => {
    expect(toHtml('[b]x', 'project').warnings).toEqual([{ code: 'unbalanced_tag', count: 1 }]);
    expect(toHtml('x[/b]', 'project').warnings).toEqual([{ code: 'unbalanced_tag', count: 1 }]);
    const deep = `${'[b]'.repeat(40)}x${'[/b]'.repeat(40)}`;
    const result = toHtml(deep, 'project');
    expect(result.warnings).toEqual([{ code: 'too_deep', count: 8 }]);
    expect(result.html).toContain('x');
  });

  it('measures text length and raises both limits', () => {
    const result = toHtml('[b]hello[/b]', 'project', { minTextLength: 10, maxTextLength: 3 });
    expect(result.textLength).toBe(5);
    expect(result.warnings).toEqual([
      { code: 'over_limit', count: 1 },
      { code: 'under_limit', count: 1 },
    ]);
  });

  it('raises no limit warning for empty input', () => {
    expect(toHtml('', 'project', { minTextLength: 10, maxTextLength: 3 })).toEqual({
      html: '',
      textLength: 0,
      images: [],
      warnings: [],
    });
    expect(toHtml(' \n [b][/b] ', 'project', { minTextLength: 10 }).warnings).toEqual([]);
  });

  it('is deterministic', () => {
    const profiles: HtmlProfile[] = ['project', 'proposal-overview', 'work-history', 'message'];
    const input = '[h1]T[/h1][ul][li]a[/li][/ul][b]x[/b] [url=a.co]l[/url][foo]';
    for (const profile of profiles) {
      expect(toHtml(input, profile)).toEqual(toHtml(input, profile));
    }
  });

  it('carries codes and counts only, never source text', () => {
    const result = toHtml('[secretword]x[/secretword][url=//secret.test]y[/url]', 'project');
    expect(JSON.stringify(result.warnings)).not.toContain('secret');
  });

  it('uses the href as the text of an empty link', () => {
    expect(toHtml('[url=https://x.test][/url]', 'project').html).toContain('>https://x.test</a>');
  });

  it('separates text after a nested list from the item text', () => {
    const { html } = toHtml('[ul][li]a[ul][li]b[/li][/ul]tail[/li][/ul]', 'project');
    expect(html).toContain('a tail');
  });

  it('keeps the address of an empty link where links are off', () => {
    expect(toHtml('[url=https://x.test][/url]', 'work-history').html).toContain('https://x.test');
  });

  it('merges text that is left with identical marks once a link is dropped from later lines', () => {
    const { html } = toHtml('[url=https://x.test/][b]a[/b]\n[b]b[/b][/url]', 'project');
    expect(html).toContain('<strong>a</strong>');
    expect(html).toContain('<strong>b</strong>');
    expect(html).not.toContain('</strong><strong>');
  });
});
