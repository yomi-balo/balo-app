import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { USER_TERMS_DOCUMENT } from '@/lib/legal/user-terms';
import Page, { metadata } from './page';

describe('terms-client page', () => {
  it('titles the page with the document name', () => {
    render(<Page />);
    expect(
      screen.getByRole('heading', { level: 1, name: USER_TERMS_DOCUMENT.title })
    ).toBeInTheDocument();
  });

  it('sets the metadata title without a robots override', () => {
    expect(metadata.title).toBe(`${USER_TERMS_DOCUMENT.title} — Balo`);
    expect(metadata.robots).toBeUndefined();
  });

  it('links the current version PDF for download', () => {
    render(<Page />);
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      '/legal/balo-user-terms-2025-07-23.pdf'
    );
  });

  it('renders the first section heading', () => {
    render(<Page />);
    const [first] = USER_TERMS_DOCUMENT.sections;
    expect(first).toBeDefined();
    expect(
      screen.getByRole('heading', { level: 2, name: `1. ${first?.title}` })
    ).toBeInTheDocument();
  });
});
