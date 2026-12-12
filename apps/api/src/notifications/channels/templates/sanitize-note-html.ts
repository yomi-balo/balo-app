import sanitizeHtml from 'sanitize-html';
import { RICH_TEXT_LINK_POLICY, WORK_HISTORY_HTML_ALLOWED_TAGS } from '@balo/shared/rich-text';

/**
 * The second sanitising boundary for a staff note rendered into an email with
 * `dangerouslySetInnerHTML` (BAL-694). The web action sanitises before publishing, but the API
 * does not trust the queue payload: this re-runs the same allow-list — the `minimal` tag set
 * plus `a` (http / https / mailto only, every link forced to `rel="noopener noreferrer nofollow"`
 * and `target="_blank"`). Everything else is dropped; scripts and styles lose their content too.
 */
export function sanitizeNoteHtml(dirty: string): string {
  return sanitizeHtml(dirty, {
    allowedTags: [...WORK_HISTORY_HTML_ALLOWED_TAGS, 'a'],
    allowedAttributes: { a: [...RICH_TEXT_LINK_POLICY.attributes] },
    allowedSchemes: [...RICH_TEXT_LINK_POLICY.schemes],
    allowProtocolRelative: RICH_TEXT_LINK_POLICY.allowProtocolRelative,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        rel: RICH_TEXT_LINK_POLICY.rel,
        target: RICH_TEXT_LINK_POLICY.target,
      }),
    },
  });
}
