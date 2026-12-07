import sanitizeHtml, { type IOptions } from 'sanitize-html';
import {
  PROJECT_HTML_ALLOWED_TAGS,
  PROPOSAL_OVERVIEW_ALLOWED_TAGS,
  RICH_TEXT_LINK_POLICY,
  WORK_HISTORY_HTML_ALLOWED_TAGS,
} from '@balo/shared/rich-text';
import type { HtmlProfile } from './types';

export interface ProfileSpec {
  /** Whether links survive as anchors; when false their text is kept. */
  links: boolean;
  /** Whether a numbered list stays numbered. */
  orderedLists: boolean;
  /** The element a heading of the given level becomes. */
  heading: (level: 2 | 3) => 'h2' | 'h3' | 'p';
  /** A quote becomes a blockquote, or paragraphs. */
  quote: 'blockquote' | 'p';
  hr: boolean;
  /** `lines`: each non-blank line is a paragraph. `groups`: blank-line-separated paragraphs with `<br />`. */
  paragraphs: 'lines' | 'groups';
  /** The options of the matching web sanitiser, so the converter's output passes it unchanged. */
  sanitize: IOptions;
}

const LINK_OPTIONS = {
  allowedAttributes: { a: [...RICH_TEXT_LINK_POLICY.attributes] },
  allowedSchemes: [...RICH_TEXT_LINK_POLICY.schemes],
  allowProtocolRelative: RICH_TEXT_LINK_POLICY.allowProtocolRelative,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', {
      rel: RICH_TEXT_LINK_POLICY.rel,
      target: RICH_TEXT_LINK_POLICY.target,
    }),
  },
} satisfies IOptions;

const PROJECT_SANITIZE: IOptions = {
  allowedTags: [...PROJECT_HTML_ALLOWED_TAGS],
  ...LINK_OPTIONS,
};

const WORK_HISTORY_SANITIZE: IOptions = {
  allowedTags: [...WORK_HISTORY_HTML_ALLOWED_TAGS],
  allowedAttributes: {},
  transformTags: { h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p', ol: 'ul' },
};

const PROJECT_SPEC: ProfileSpec = {
  links: true,
  orderedLists: true,
  heading: (level) => (level === 2 ? 'h2' : 'h3'),
  quote: 'p',
  hr: false,
  paragraphs: 'lines',
  sanitize: PROJECT_SANITIZE,
};

export const PROFILES: Record<HtmlProfile, ProfileSpec> = {
  project: PROJECT_SPEC,
  message: { ...PROJECT_SPEC, paragraphs: 'groups' },
  'proposal-overview': {
    ...PROJECT_SPEC,
    quote: 'blockquote',
    hr: true,
    sanitize: { allowedTags: [...PROPOSAL_OVERVIEW_ALLOWED_TAGS], ...LINK_OPTIONS },
  },
  'work-history': {
    links: false,
    orderedLists: false,
    heading: () => 'p',
    quote: 'p',
    hr: false,
    paragraphs: 'lines',
    sanitize: WORK_HISTORY_SANITIZE,
  },
};
