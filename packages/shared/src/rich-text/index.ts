/**
 * The single source of truth for the project-brief rich-text allow-list (ADR-1022).
 *
 * This file is intentionally CLIENT-SAFE (no `server-only`, no Node deps) so it can
 * be imported by BOTH the server sanitiser (`project-html.ts`) AND the client
 * rich-text editor config — keeping what the editor can produce in lockstep with
 * what the server keeps. The server sanitiser is the security boundary; the editor
 * restriction is UX only.
 */
export const PROJECT_HTML_ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'a',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
] as const;

export type ProjectHtmlAllowedTag = (typeof PROJECT_HTML_ALLOWED_TAGS)[number];

/**
 * The WIDENED allow-list for the FULL proposal-overview editor (A6.2 / BAL-288).
 *
 * A superset of {@link PROJECT_HTML_ALLOWED_TAGS} — the overview is a richer
 * authoring surface than the brief, so it additionally permits `blockquote`
 * (callout/quote blocks) and `hr` (section breaks) per decided Q3. The brief
 * list stays untouched (milestone light-text and the project brief keep reusing
 * it via `sanitizeProjectHtml`).
 *
 * Like the brief list, this is intentionally CLIENT-SAFE (no `server-only`, no
 * Node deps) so it can be the SINGLE SOURCE shared by BOTH the full overview
 * editor's TipTap config AND the server sanitiser (`sanitizeProposalOverviewHtml`)
 * — keeping what the editor can produce in lockstep with what the server keeps.
 * The server sanitiser remains the security boundary.
 */
export const PROPOSAL_OVERVIEW_ALLOWED_TAGS = [
  ...PROJECT_HTML_ALLOWED_TAGS,
  'blockquote',
  'hr',
] as const;

export type ProposalOverviewAllowedTag = (typeof PROPOSAL_OVERVIEW_ALLOWED_TAGS)[number];

/**
 * The NARROW allow-list for a work-history entry's responsibilities — exactly what the `minimal`
 * editor variant produces: paragraphs, line breaks, bold, italic and bullet lists. No headings,
 * no ordered lists, and NO `a`: the text renders on the public expert profile, where a crafted
 * request must not be able to plant a heading or a clickable off-platform link.
 *
 * CLIENT-SAFE like the two lists above, and the SINGLE SOURCE for both the `minimal` editor's
 * node/mark set and the server sanitiser (`sanitizeResponsibilitiesHtml`).
 */
export const WORK_HISTORY_HTML_ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'ul',
  'li',
] as const;

/** Link hardening shared by every rich-text sanitiser and the Bubble text converter. */
export const RICH_TEXT_LINK_POLICY = Object.freeze({
  attributes: Object.freeze(['href', 'target', 'rel'] as const),
  schemes: Object.freeze(['http', 'https', 'mailto'] as const),
  allowProtocolRelative: false,
  rel: 'noopener noreferrer nofollow',
  target: '_blank',
});

/** The visible-text limit for a work-history entry's responsibilities. */
export const RESPONSIBILITIES_MAX_TEXT = 1000;

/** Max plain-text characters per conversation message. */
export const MESSAGE_MAX_TEXT = 4000;

/** Min plain-text length for a valid brief (design §2.3). */
export const DESCRIPTION_MIN_TEXT = 10;

/**
 * Normalise a user-entered link URL: prepend `https://` when no scheme is
 * present, then accept ONLY http(s)/mailto schemes. Returns the normalised URL,
 * or `null` when the scheme is unsafe (caller toasts + keeps the popover open).
 */
export function normalizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;

  // mailto: passes through untouched.
  if (/^mailto:/i.test(trimmed)) return trimmed;

  // A bare scheme that isn't http/https is rejected outright (javascript:, data:, …).
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (schemeMatch) {
    const scheme = (schemeMatch[1] ?? '').toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return null;
    return trimmed;
  }

  // No scheme → default to https.
  return `https://${trimmed}`;
}

/**
 * Strip HTML tags with a single LINEAR SCAN (no regex) — each `<…>` span becomes a space so
 * word boundaries survive. Deliberately not `/<[^>]*>/g`: that pattern re-scans overlapping
 * start positions and is a SonarCloud S5852 super-linear-regex hotspot. Provably O(n).
 *
 * Input is sanitised/Tiptap HTML, where a literal `>` in text is already an entity, so a raw
 * `>` only ever closes a tag.
 */
export function stripHtmlTags(html: string): string {
  let out = '';
  let inTag = false;
  for (const ch of html) {
    if (ch === '<') {
      inTag = true;
    } else if (ch === '>' && inTag) {
      inTag = false;
      out += ' ';
    } else if (!inTag) {
      out += ch;
    }
  }
  return out;
}

/**
 * Strip tags + decode the handful of entities the editor emits, collapse whitespace runs, and
 * trim. Returns the human-visible text of a fragment of HTML.
 */
export function htmlToPlainText(html: string): string {
  return stripHtmlTags(html)
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
    .trim();
}
