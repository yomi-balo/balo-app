/**
 * Whole-phrase matching over free text, shared by the AI-output scan (`apps/api`) and the
 * request-risk detector.
 *
 * Both sides are normalised the same way — NFKC, lower-cased, every run of characters outside
 * `[a-z0-9]` collapsed to one space, one space of padding at each end — so punctuation, markdown
 * (`**ignore previous instructions**`) and case never hide a phrase, and a phrase only matches on
 * word boundaries ("wire up" never matches "wire transfer").
 *
 * A bounded character scan, no regex (SonarCloud S5852). PURE.
 */

function isAsciiLowerOrDigit(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
}

/** The normalised form: lower-case `[a-z0-9]` words separated by single spaces, padded both ends. */
export function normalizeForPhraseMatch(text: string): string {
  let out = ' ';
  let lastWasSpace = true;
  for (const ch of text.normalize('NFKC').toLowerCase()) {
    if (isAsciiLowerOrDigit(ch)) {
      out += ch;
      lastWasSpace = false;
    } else if (!lastWasSpace) {
      out += ' ';
      lastWasSpace = true;
    }
  }
  return lastWasSpace ? out : `${out} `;
}

/** The phrases (as given) that occur in `text` as whole words. Order follows `phrases`. */
export function findPhraseMatches(text: string, phrases: readonly string[]): string[] {
  const haystack = normalizeForPhraseMatch(text);
  return phrases.filter((phrase) => {
    const needle = normalizeForPhraseMatch(phrase).trim();
    return needle !== '' && haystack.includes(` ${needle} `);
  });
}
