import { describe, it, expect } from 'vitest';
import { sanitizeNoteHtml } from './sanitize-note-html.js';

describe('sanitizeNoteHtml', () => {
  it('keeps the light-editor markup', () => {
    expect(sanitizeNoteHtml('<p>Hi <strong>Dana</strong></p><ul><li>one</li></ul>')).toBe(
      '<p>Hi <strong>Dana</strong></p><ul><li>one</li></ul>'
    );
  });

  it('drops a script element and its content', () => {
    const out = sanitizeNoteHtml('<p>ok</p><script>alert(1)</script>');
    expect(out).toBe('<p>ok</p>');
  });

  it('drops a javascript: href and hardens a safe link', () => {
    const bad = sanitizeNoteHtml('<a href="javascript:alert(1)">x</a>');
    expect(bad).not.toContain('javascript:');
    const good = sanitizeNoteHtml('<a href="https://balo.expert/x" onclick="x()">x</a>');
    expect(good).toContain('href="https://balo.expert/x"');
    expect(good).toContain('rel="noopener noreferrer nofollow"');
    expect(good).toContain('target="_blank"');
    expect(good).not.toContain('onclick');
  });

  it('drops disallowed tags and attributes', () => {
    const out = sanitizeNoteHtml('<p style="x" onmouseover="y()"><img src=x onerror=z()>t</p>');
    expect(out).toBe('<p>t</p>');
  });
});
