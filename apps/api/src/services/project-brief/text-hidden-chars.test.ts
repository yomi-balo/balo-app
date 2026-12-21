import { describe, it, expect, vi } from 'vitest';
import { holdsHiddenCharacters, scanTextHiddenChars } from './text-hidden-chars.js';

const { logWarn } = vi.hoisted(() => ({ logWarn: vi.fn() }));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ warn: logWarn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const PARSE_ID = '33333333-3333-3333-3333-333333333333';

function textFile(text: string): { data: Uint8Array; mediaType: string } {
  return { data: new TextEncoder().encode(text), mediaType: 'text/plain' };
}

describe('holdsHiddenCharacters', () => {
  it.each([
    ['a Unicode Tag character', 'ok\u{E0041}'],
    ['the first Tag code point', '\u{E0000}'],
    ['the last Tag code point', '\u{E007F}'],
    ['a bidi override', 'a\u202Eb'],
    ['a bidi embedding start', '\u202A'],
    ['a bidi isolate', 'a\u2066b'],
    ['the last bidi isolate control', '\u2069'],
    ['a zero-width space', 'a\u200Bb'],
    ['a word joiner', 'a\u2060b'],
    ['a byte-order mark inside the text', 'a\uFEFFb'],
  ])('finds %s', (_label, text) => {
    expect(holdsHiddenCharacters(text)).toBe(true);
  });

  it.each([
    ['plain ASCII', 'A clean transcript.'],
    ['accented and CJK text', 'Café 日本語'],
    ['an empty string', ''],
    ['the code point just below the Tag block', '\u{DFFFF}'],
    ['the code point just above the Tag block', '\u{E0080}'],
    ['the code point just below the bidi embeddings', '\u2029'],
    ['the code point just above the bidi embeddings', '\u202F'],
    ['an ordinary space and newline', 'a b\nc'],
    ['a zero-width non-joiner in Persian text', 'می\u200Cخواهم'],
    ['a zero-width joiner in an emoji sequence', '\u{1F469}\u200D\u{1F4BB}'],
  ])('does not flag %s', (_label, text) => {
    expect(holdsHiddenCharacters(text)).toBe(false);
  });
});

describe('scanTextHiddenChars', () => {
  it('returns hidden_text_chars and warns with the signal only when a text file holds one', () => {
    logWarn.mockClear();

    const scan = scanTextHiddenChars([textFile('Scope\u{E0049}')], PARSE_ID);

    expect(scan).toEqual({ signals: ['hidden_text_chars'] });
    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logWarn.mock.calls[0])).not.toContain('Scope');
  });

  it('flags when only a later file holds one', () => {
    const scan = scanTextHiddenChars([textFile('clean'), textFile('x\u200By')], PARSE_ID);

    expect(scan.signals).toEqual(['hidden_text_chars']);
  });

  it('raises nothing for clean text and does not warn', () => {
    logWarn.mockClear();

    expect(scanTextHiddenChars([textFile('clean text')], PARSE_ID)).toEqual({ signals: [] });
    expect(logWarn).not.toHaveBeenCalled();
  });

  it('does not count a leading byte-order mark', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('WEBVTT')]);

    expect(scanTextHiddenChars([{ data: withBom, mediaType: 'text/plain' }], PARSE_ID)).toEqual({
      signals: [],
    });
  });

  it('does count a byte-order mark that is not leading', () => {
    expect(scanTextHiddenChars([textFile('a\uFEFFb')], PARSE_ID).signals).toEqual([
      'hidden_text_chars',
    ]);
  });

  it('raises no flag for a transcript with emoji ZWJ sequences and ZWNJ', () => {
    logWarn.mockClear();
    const transcript =
      'Great call \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u{1F469}\u200D\u{1F4BB}\nمی\u200Cخواهم';

    expect(scanTextHiddenChars([textFile(transcript)], PARSE_ID)).toEqual({ signals: [] });
    expect(logWarn).not.toHaveBeenCalled();
  });

  it('ignores files that are not text', () => {
    const pdf = { data: new TextEncoder().encode('\u{E0041}'), mediaType: 'application/pdf' };

    expect(scanTextHiddenChars([pdf], PARSE_ID)).toEqual({ signals: [] });
  });

  it('survives bytes that are not valid UTF-8', () => {
    const junk = { data: new Uint8Array([0xff, 0xfe, 0x41]), mediaType: 'text/plain' };

    expect(() => scanTextHiddenChars([junk], PARSE_ID)).not.toThrow();
  });
});
