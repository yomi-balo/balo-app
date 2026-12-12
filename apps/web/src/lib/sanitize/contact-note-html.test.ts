import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { sanitizeContactNoteHtml } from './contact-note-html';

describe('sanitizeContactNoteHtml', () => {
  it('keeps the light-editor formatting', () => {
    const out = sanitizeContactNoteHtml(
      '<p>Hi <strong>there</strong> <em>friend</em></p><ul><li>one</li></ul>'
    );
    expect(out).toContain('<strong>there</strong>');
    expect(out).toContain('<em>friend</em>');
    expect(out).toContain('<ul><li>one</li></ul>');
  });

  it('drops <script> with its content', () => {
    const out = sanitizeContactNoteHtml('<p>hi</p><script>alert(1)</script>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('alert(1)');
    expect(out).toContain('<p>hi</p>');
  });

  it('strips event handlers and unlisted tags, keeping their text', () => {
    const out = sanitizeContactNoteHtml('<h2 onclick="x()">Title</h2><img src=x onerror="y()">');
    expect(out).not.toContain('onclick');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<h2');
    expect(out).toContain('Title');
  });

  it('hardens links: rel and target are forced', () => {
    const out = sanitizeContactNoteHtml('<p><a href="https://example.com" rel="x">go</a></p>');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain('target="_blank"');
  });

  it('allows mailto links', () => {
    expect(sanitizeContactNoteHtml('<a href="mailto:a@b.co">mail</a>')).toContain(
      'href="mailto:a@b.co"'
    );
  });

  it('strips javascript: hrefs', () => {
    const out = sanitizeContactNoteHtml('<a href="javascript:alert(1)">x</a>');
    expect(out).not.toContain('javascript:');
  });

  it('strips protocol-relative hrefs', () => {
    const out = sanitizeContactNoteHtml('<a href="//evil.example.com">x</a>');
    expect(out).not.toContain('evil.example.com');
  });

  it('returns an empty string for an effectively empty note', () => {
    expect(sanitizeContactNoteHtml('<p></p>')).toBe('');
    expect(sanitizeContactNoteHtml('')).toBe('');
    expect(sanitizeContactNoteHtml('<script>alert(1)</script>')).toBe('');
  });
});
