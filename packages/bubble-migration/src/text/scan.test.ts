import { describe, expect, it } from 'vitest';
import { scanBbcode } from './index';

describe('scanBbcode', () => {
  it('reports no BBCode for plain text and unknown brackets', () => {
    expect(scanBbcode('plain [1] [foo]x[/foo]')).toEqual({ hasBbcode: false, tags: {} });
    expect(scanBbcode('')).toEqual({ hasBbcode: false, tags: {} });
  });

  it('counts each known tag opened, including raw and void tags', () => {
    const result = scanBbcode('[B]a[/b][b]c[/b][ul][li]x[/li][/ul][img]u[/img][hr][url=a]z[/url]');
    expect(result.hasBbcode).toBe(true);
    expect(result.tags).toEqual({ b: 2, ul: 1, li: 1, img: 1, hr: 1, url: 1 });
  });

  it('counts a stray close as BBCode but not as an opened tag', () => {
    expect(scanBbcode('x[/b]')).toEqual({ hasBbcode: true, tags: {} });
  });
});
