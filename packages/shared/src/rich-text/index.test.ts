import { describe, expect, it } from 'vitest';
import { htmlToPlainText as notificationsHtmlToPlainText } from '../notifications';
import {
  DESCRIPTION_MIN_TEXT,
  MESSAGE_MAX_TEXT,
  RESPONSIBILITIES_MAX_TEXT,
  PROJECT_HTML_ALLOWED_TAGS,
  PROPOSAL_OVERVIEW_ALLOWED_TAGS,
  RICH_TEXT_LINK_POLICY,
  WORK_HISTORY_HTML_ALLOWED_TAGS,
  htmlToPlainText,
  normalizeLinkUrl,
  stripHtmlTags,
} from './index';

describe('rich-text allow-lists', () => {
  it('overview is the project list plus blockquote and hr', () => {
    expect(PROPOSAL_OVERVIEW_ALLOWED_TAGS).toEqual([
      ...PROJECT_HTML_ALLOWED_TAGS,
      'blockquote',
      'hr',
    ]);
  });

  it.each(['a', 'h2', 'h3', 'ol'])('work-history has no %s', (tag) => {
    expect(WORK_HISTORY_HTML_ALLOWED_TAGS).not.toContain(tag);
  });
});

describe('RICH_TEXT_LINK_POLICY', () => {
  it('pins the link hardening values', () => {
    expect(RICH_TEXT_LINK_POLICY).toEqual({
      attributes: ['href', 'target', 'rel'],
      schemes: ['http', 'https', 'mailto'],
      allowProtocolRelative: false,
      rel: 'noopener noreferrer nofollow',
      target: '_blank',
    });
  });

  it('is frozen, arrays included', () => {
    expect(Object.isFrozen(RICH_TEXT_LINK_POLICY)).toBe(true);
    expect(Object.isFrozen(RICH_TEXT_LINK_POLICY.attributes)).toBe(true);
    expect(Object.isFrozen(RICH_TEXT_LINK_POLICY.schemes)).toBe(true);
  });
});

describe('helpers', () => {
  it('pins the minimum description length and the responsibilities limit', () => {
    expect(DESCRIPTION_MIN_TEXT).toBe(10);
    expect(RESPONSIBILITIES_MAX_TEXT).toBe(1000);
    expect(MESSAGE_MAX_TEXT).toBe(4000);
  });

  it('is the same function the notifications entry point re-exports', () => {
    expect(htmlToPlainText).toBe(notificationsHtmlToPlainText);
  });

  it('stripHtmlTags replaces each tag with a space and keeps text', () => {
    expect(stripHtmlTags('<p>a<strong>b</strong></p>c')).toBe(' a b  c');
  });

  it('htmlToPlainText strips tags, decodes entities and collapses whitespace', () => {
    expect(
      htmlToPlainText('<p>Fish &amp; chips&nbsp;&lt;3&gt;</p>\n<p>&quot;Q&quot; &#39;s&#39;</p>')
    ).toBe(`Fish & chips <3> "Q" 's'`);
  });

  it('htmlToPlainText returns an empty string for tags only', () => {
    expect(htmlToPlainText('<p> </p><br>')).toBe('');
  });

  it.each([
    ['example.com', 'https://example.com'],
    ['http://a.test', 'http://a.test'],
    ['mailto:a@b.test', 'mailto:a@b.test'],
    ['javascript:alert(1)', null],
    ['  ', null],
  ])('normalizeLinkUrl(%s)', (input, expected) => {
    expect(normalizeLinkUrl(input)).toBe(expected);
  });
});
