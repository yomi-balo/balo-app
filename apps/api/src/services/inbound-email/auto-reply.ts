/**
 * Whether an inbound email is an automatic reply (out-of-office, bounce, list mail) and so must be
 * dropped. Header names are matched case-insensitively; a header may arrive as a string or an
 * array of strings.
 *
 * Rule (RFC 3834 plus the de-facto vendor headers):
 *   - `Auto-Submitted` present and not `no` → automatic;
 *   - `X-Autoreply` or `X-Autorespond` present → automatic;
 *   - `Precedence` of `bulk`, `junk` or `auto_reply` → automatic.
 */

type HeaderValue = string | string[];

const AUTOMATIC_PRECEDENCE: ReadonlySet<string> = new Set(['bulk', 'junk', 'auto_reply']);

function headerValues(headers: Record<string, HeaderValue>, name: string): string[] | null {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) {
      return (Array.isArray(value) ? value : [value]).map((entry) => entry.trim().toLowerCase());
    }
  }
  return null;
}

function hasAutoSubmitted(headers: Record<string, HeaderValue>): boolean {
  const values = headerValues(headers, 'auto-submitted');
  return values?.some((value) => value !== 'no') === true;
}

function hasAutomaticPrecedence(headers: Record<string, HeaderValue>): boolean {
  const values = headerValues(headers, 'precedence');
  return values?.some((value) => AUTOMATIC_PRECEDENCE.has(value)) === true;
}

export function isAutoReply(headers: Record<string, HeaderValue>): boolean {
  return (
    hasAutoSubmitted(headers) ||
    headerValues(headers, 'x-autoreply') !== null ||
    headerValues(headers, 'x-autorespond') !== null ||
    hasAutomaticPrecedence(headers)
  );
}
