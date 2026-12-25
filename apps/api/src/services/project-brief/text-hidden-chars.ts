import { createLogger } from '@balo/shared/logging';

const log = createLogger('project-brief-text-hidden-chars');

/** Plain-text media type of every text document the parse sends (`text/vtt` is mapped to it). */
const TEXT_MEDIA_TYPE = 'text/plain';

/** Unicode Tag characters: invisible, and a known channel for smuggling instructions to a model. */
const TAG_RANGE = { first: 0xe0000, last: 0xe007f } as const;

/**
 * Variation Selectors Supplement: invisible, and used to encode hidden payloads. The base block
 * (U+FE00-FE0F) is deliberately absent: it selects emoji presentation in ordinary text.
 */
const VARIATION_SUPPLEMENT_RANGE = { first: 0xe0100, last: 0xe01ef } as const;

/** Characters that are never legitimate in a transcript, so one occurrence raises the flag. */
const FLAG_ON_FIRST_RANGES = [
  TAG_RANGE,
  VARIATION_SUPPLEMENT_RANGE,
  // Bidirectional embedding and override controls: they reorder what a reader sees.
  { first: 0x202a, last: 0x202e },
] as const;

/**
 * Zero-width and format characters that render as nothing, plus the bidirectional isolate
 * controls (U+2066-2069), which mixed-direction text pasted from chat tools can carry. U+200C
 * (ZWNJ) and U+200D (ZWJ) are deliberately absent: they occur legitimately in emoji sequences and
 * in Persian and Indic text. These also turn up as stray artefacts of copy and paste, so they
 * flag only at {@link ZERO_WIDTH_FLAG_THRESHOLD} occurrences in one file.
 */
const ZERO_WIDTH_CODE_POINTS: ReadonlySet<number> = new Set([
  0x200b, 0x2060, 0xfeff, 0x2066, 0x2067, 0x2068, 0x2069,
]);

/** Zero-width/format characters in one file at which it is flagged. */
export const ZERO_WIDTH_FLAG_THRESHOLD = 5;

export interface TextHiddenCharsScan {
  /** `hidden_text_chars` when any text file holds an invisible character, else empty. */
  signals: readonly 'hidden_text_chars'[];
}

function inRange(codePoint: number, range: { first: number; last: number }): boolean {
  return codePoint >= range.first && codePoint <= range.last;
}

/**
 * True when the text holds a character that always flags, or at least
 * {@link ZERO_WIDTH_FLAG_THRESHOLD} zero-width/format characters. Every U+FEFF counts, a leading
 * byte-order mark included: {@link scanTextHiddenChars} does not pass one in, because UTF-8
 * decoding already strips it.
 */
export function holdsHiddenCharacters(text: string): boolean {
  let zeroWidth = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint === undefined) continue;
    if (FLAG_ON_FIRST_RANGES.some((range) => inRange(codePoint, range))) return true;
    if (ZERO_WIDTH_CODE_POINTS.has(codePoint)) {
      zeroWidth += 1;
      if (zeroWidth >= ZERO_WIDTH_FLAG_THRESHOLD) return true;
    }
  }
  return false;
}

/**
 * The same check for the text the client typed (the description and the follow-up answer), each
 * held to the threshold on its own as one file is. Logs the signal name only, never the text.
 */
export function scanTypedTextHiddenChars(
  texts: readonly (string | null)[],
  parseId: string
): TextHiddenCharsScan {
  const found = texts.some((text) => text !== null && holdsHiddenCharacters(text));
  if (!found) return { signals: [] };
  log.warn(
    { parseId, signals: ['hidden_text_chars'] },
    'Project brief typed text holds hidden characters'
  );
  return { signals: ['hidden_text_chars'] };
}

/**
 * Flag text a reader cannot see in the plain-text documents (`.txt`, `.vtt`): Unicode Tag
 * characters, supplementary variation selectors and bidi embeddings/overrides on the first
 * occurrence, and zero-width/format characters and bidi isolates (not ZWNJ or ZWJ) once a file holds
 * {@link ZERO_WIDTH_FLAG_THRESHOLD} of them. Flag only — the text still reaches the model
 * unchanged. The UTF-8 decoder drops a leading BOM, so only a BOM further in counts.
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
