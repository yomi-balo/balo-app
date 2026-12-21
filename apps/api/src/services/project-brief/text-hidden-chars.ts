import { createLogger } from '@balo/shared/logging';

const log = createLogger('project-brief-text-hidden-chars');

/** Plain-text media type of every text document the parse sends (`text/vtt` is mapped to it). */
const TEXT_MEDIA_TYPE = 'text/plain';

/** Unicode Tag characters: invisible, and a known channel for smuggling instructions to a model. */
const TAG_RANGE = { first: 0xe0000, last: 0xe007f } as const;

/** Bidirectional embedding, override and isolate controls: they reorder what a reader sees. */
const BIDI_RANGES = [
  { first: 0x202a, last: 0x202e },
  { first: 0x2066, last: 0x2069 },
] as const;

/**
 * Zero-width and format characters that render as nothing. U+200C (ZWNJ) and U+200D (ZWJ) are
 * deliberately absent: they occur legitimately in emoji sequences and in Persian and Indic text.
 */
const ZERO_WIDTH_CODE_POINTS: ReadonlySet<number> = new Set([0x200b, 0x2060, 0xfeff]);

export interface TextHiddenCharsScan {
  /** `hidden_text_chars` when any text file holds an invisible character, else empty. */
  signals: readonly 'hidden_text_chars'[];
}

function inRange(codePoint: number, range: { first: number; last: number }): boolean {
  return codePoint >= range.first && codePoint <= range.last;
}

function isHiddenCodePoint(codePoint: number): boolean {
  return (
    inRange(codePoint, TAG_RANGE) ||
    BIDI_RANGES.some((range) => inRange(codePoint, range)) ||
    ZERO_WIDTH_CODE_POINTS.has(codePoint)
  );
}

/** True when the text holds an invisible character. A leading byte-order mark is not one. */
export function holdsHiddenCharacters(text: string): boolean {
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined && isHiddenCodePoint(codePoint)) return true;
  }
  return false;
}

/**
 * Flag text a reader cannot see in the plain-text documents (`.txt`, `.vtt`): Unicode Tag
 * characters, bidi controls and zero-width/format characters (not ZWNJ or ZWJ). Flag only — the text still reaches
 * the model unchanged. The UTF-8 decoder drops a leading BOM, so only a BOM further in counts.
 *
 * Runs on the bytes the worker already holds and never throws. Logs the signal name only, never
 * file names, keys or text.
 */
export function scanTextHiddenChars(
  files: readonly { data: Uint8Array; mediaType: string }[],
  parseId: string
): TextHiddenCharsScan {
  const decoder = new TextDecoder('utf-8');
  const found = files
    .filter((file) => file.mediaType === TEXT_MEDIA_TYPE)
    .some((file) => holdsHiddenCharacters(decoder.decode(file.data)));
  if (!found) return { signals: [] };
  log.warn(
    { parseId, signals: ['hidden_text_chars'] },
    'Project brief text file holds hidden characters'
  );
  return { signals: ['hidden_text_chars'] };
}
