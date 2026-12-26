import { REQUEST_STARTER_LABEL_MAX, REQUEST_STARTER_TEXT_MAX } from '@balo/shared/project-requests';
import type { RequestStarterMatchOutput } from './prompts.js';

export type StarterMatchInterpretation =
  | { kind: 'existing'; starterId: string }
  | { kind: 'new'; label: string; text: string; closestStarterId: string | null }
  | { kind: 'withheld' }
  | { kind: 'invalid' };

/** Company names shorter than this match too much ordinary text to be a useful check. */
const MIN_COMPANY_NAME_LENGTH = 3;

const CURRENCY_PATTERN = /[$€£¥₹]/;
const PERCENT_PATTERN = /\d\s?%|%\s?\d/;
const URL_PATTERN = /https?:\/\/|www\.|[a-z0-9]\.(?:com|net|org|io|ai|au|co|app|dev)\b/i;

/** A bare number this long (a year, a count, an id) is a figure, not a product version. */
const FIGURE_DIGIT_RUN = 4;
/** Digits joined by spaces, dashes or brackets this long read as a phone number. */
const PHONE_DIGIT_COUNT = 7;

function usableSentence(value: string | null, max: number): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.length > max ? null : trimmed;
}

function isAlphanumeric(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** Whole-word, case-insensitive: "Force" is not found in "Salesforce". Linear scan, no regex. */
function mentionsCompany(value: string, companyName: string | null): boolean {
  const name = companyName?.trim().toLowerCase() ?? '';
  if (name.length < MIN_COMPANY_NAME_LENGTH) return false;
  const haystack = value.toLowerCase();
  let from = haystack.indexOf(name);
  while (from !== -1) {
    const end = from + name.length;
    if (!isAlphanumeric(haystack[from - 1]) && !isAlphanumeric(haystack[end])) return true;
    from = haystack.indexOf(name, from + 1);
  }
  return false;
}

/** True when `value` holds a digit run of 4+, or digits split by separators totalling 7+. */
function hasLongNumber(value: string): boolean {
  let plainRun = 0;
  let spacedDigits = 0;
  for (const char of value) {
    if (char >= '0' && char <= '9') {
      plainRun += 1;
      spacedDigits += 1;
      if (plainRun >= FIGURE_DIGIT_RUN || spacedDigits >= PHONE_DIGIT_COUNT) return true;
    } else {
      plainRun = 0;
      if (!' -().+'.includes(char)) spacedDigits = 0;
    }
  }
  return false;
}

/**
 * Wording a starter must not carry, as every client sees it once staff approve it: an email, a
 * URL, a money amount, a percentage or a long number. A short number ("Dynamics 365") is fine.
 */
function carriesSpecifics(value: string): boolean {
  return (
    value.includes('@') ||
    URL_PATTERN.test(value) ||
    CURRENCY_PATTERN.test(value) ||
    PERCENT_PATTERN.test(value) ||
    hasLongNumber(value)
  );
}

function isClientSpecific(value: string, companyName: string | null): boolean {
  return mentionsCompany(value, companyName) || carriesSpecifics(value);
}

/**
 * Turn the model's answer into a decision the repository can record. Pure.
 *
 * The model names starters by ref only, so an unknown ref is `invalid`, never a lookup by label.
 * A new starter is shown to every client once staff approve it, so its wording must be generic:
 * the requesting company's name (as a whole word), an email, a URL, an amount, a percentage or a
 * long number in its label or text is `withheld`, never `invalid`, because a retry would spend
 * three more paid calls on the same request. A `new` decision from an answer that flagged
 * injection is `withheld` too. Only a malformed answer (missing or over-long wording) is
 * `invalid`.
 */
export function interpretStarterMatch(
  output: RequestStarterMatchOutput,
  refs: ReadonlyMap<string, string>,
  companyName: string | null
): StarterMatchInterpretation {
  if (output.decision === 'existing') {
    const starterId = output.starterRef === null ? undefined : refs.get(output.starterRef);
    return starterId === undefined ? { kind: 'invalid' } : { kind: 'existing', starterId };
  }

  if (output.suspectedInjection) return { kind: 'withheld' };

  const label = usableSentence(output.newLabel, REQUEST_STARTER_LABEL_MAX);
  const text = usableSentence(output.newText, REQUEST_STARTER_TEXT_MAX);
  if (label === null || text === null) return { kind: 'invalid' };
  if (isClientSpecific(label, companyName) || isClientSpecific(text, companyName)) {
    return { kind: 'withheld' };
  }

  const closestStarterId =
    output.closestStarterRef === null ? undefined : refs.get(output.closestStarterRef);
  return { kind: 'new', label, text, closestStarterId: closestStarterId ?? null };
}
