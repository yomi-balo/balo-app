import { describe, expect, it } from 'vitest';
import { toPlainText } from './index';

describe('toPlainText', () => {
  it('strips tags and keeps text unescaped', () => {
    expect(toPlainText('[b]a[/b] <i>& [url=x.co]b[/url]').text).toBe('a <i>& b');
  });

  it('puts list items on their own "- " lines without indent', () => {
    expect(toPlainText('[ul][li]a[/li][li indent=1]b[/li][/ul]').text).toBe('- a\n- b');
  });

  it('puts each heading on its own line', () => {
    expect(toPlainText('[h1]T[/h1]body[h3]U[/h3]end').text).toBe('T\nbody\nU\nend');
  });

  it('collapses three or more line breaks to two and trims', () => {
    expect(toPlainText('\n\na\n\n\n\nb\n\n').text).toBe('a\n\nb');
  });

  it('returns the image URLs and limit warnings', () => {
    const result = toPlainText('x[img]u.png[/img]', { minTextLength: 5, maxTextLength: 0 });
    expect(result.images).toEqual(['u.png']);
    expect(result.warnings).toEqual([
      { code: 'over_limit', count: 1 },
      { code: 'under_limit', count: 1 },
    ]);
  });

  it('returns an empty string for empty input', () => {
    expect(toPlainText('')).toEqual({ text: '', images: [], warnings: [] });
  });

  it('keeps the address of an empty link', () => {
    const { text } = toPlainText('see [url=https://x.test][/url] now');
    expect(text).toContain('https://x.test');
    expect(text).not.toMatch(/ {2}/);
  });
});
