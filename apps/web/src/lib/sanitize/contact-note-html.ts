import 'server-only';

import sanitizeHtml from 'sanitize-html';
import { RICH_TEXT_LINK_POLICY } from '@balo/shared/rich-text';
import { isDescriptionEmpty } from '@/components/balo/rich-text/plain-text';
import { WORK_HISTORY_HTML_ALLOWED_TAGS } from './allowed-tags';

/**
 * The SECURITY BOUNDARY for the note staff add to a proposal emailed to a client's contact
 * (BAL-694) — run before the note is persisted AND published, because the email template
 * renders it with `dangerouslySetInnerHTML`. Never trust client HTML.
 *
 * Allows exactly what the `light` editor produces: the `minimal` tag set
 * ({@link WORK_HISTORY_HTML_ALLOWED_TAGS}) plus `a`, hardened by {@link RICH_TEXT_LINK_POLICY}
 * (http / https / mailto only, every link forced to `rel="noopener noreferrer nofollow"` and
 * `target="_blank"`). Everything else is dropped; scripts and styles lose their content too.
 * An effectively empty value (the editor's bare `<p></p>`) returns `''`.
 */
export function sanitizeContactNoteHtml(dirty: string): string {
  const safe = sanitizeHtml(dirty, {
    allowedTags: [...WORK_HISTORY_HTML_ALLOWED_TAGS, 'a'],
    allowedAttributes: {
      a: [...RICH_TEXT_LINK_POLICY.attributes],
    },
    allowedSchemes: [...RICH_TEXT_LINK_POLICY.schemes],
    allowProtocolRelative: RICH_TEXT_LINK_POLICY.allowProtocolRelative,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        rel: RICH_TEXT_LINK_POLICY.rel,
        target: RICH_TEXT_LINK_POLICY.target,
      }),
    },
  });
  return isDescriptionEmpty(safe) ? '' : safe;
}
