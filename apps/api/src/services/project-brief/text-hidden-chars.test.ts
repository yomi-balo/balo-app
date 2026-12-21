import { describe, it, expect, vi } from 'vitest';
import {
  holdsHiddenCharacters,
  scanTextHiddenChars,
  ZERO_WIDTH_FLAG_THRESHOLD,
} from './text-hidden-chars.js';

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
    ['bidi isolates at the threshold', '\u2066\u2067\u2068\u2069\u2066'],
    ['the first supplementary variation selector', '\u{E0100}'],
    ['the last supplementary variation selector', 'a\u{E01EF}'],
    ['zero-width spaces at the threshold', '\u200B'.repeat(ZERO_WIDTH_FLAG_THRESHOLD)],
    ['mixed zero-width characters at the threshold', 'a\u200Bb\u2060c\uFEFFd\u200Be\u2060'],
    ['a leading byte-order mark plus enough others', '\uFEFF' + '\u200B'.repeat(4)],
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
    ['the code point just below the supplementary selectors', '\u{E00FF}'],
    ['the code point just above the supplementary selectors', '\u{E01F0}'],
    ['emoji variation selectors', '\u2764\uFE0F \u263A\uFE0E \u{1F44D}\uFE0F'],
    ['one zero-width space', 'a\u200Bb'],
    ['a single bidi isolate', 'a\u2066b'],
    ['a single bidi isolate pop', '\u2069'],
    ['bidi isolates one short of the threshold', '\u2066'.repeat(ZERO_WIDTH_FLAG_THRESHOLD - 1)],
    ['one word joiner', 'a\u2060b'],
    ['a single byte-order mark inside the text', 'a\uFEFFb'],
    [
      'zero-width characters one short of the threshold',
      '\u200B'.repeat(ZERO_WIDTH_FLAG_THRESHOLD - 1),
    ],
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
    const scan = scanTextHiddenChars([textFile('clean'), textFile('x\u202Ey')], PARSE_ID);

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

  it('counts byte-order marks that are not leading toward the zero-width threshold', () => {
    const marks = Array.from({ length: ZERO_WIDTH_FLAG_THRESHOLD }, () => '\uFEFF').join('a');

    expect(scanTextHiddenChars([textFile(`a${marks}b`)], PARSE_ID).signals).toEqual([
      'hidden_text_chars',
    ]);
  });

  it('does not flag a single stray zero-width character', () => {
    expect(scanTextHiddenChars([textFile('a\u200Bb')], PARSE_ID)).toEqual({ signals: [] });
  });

  it('does not add up zero-width characters across files', () => {
    const file = textFile('\u200B'.repeat(ZERO_WIDTH_FLAG_THRESHOLD - 1));

    expect(scanTextHiddenChars([file, file], PARSE_ID)).toEqual({ signals: [] });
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
