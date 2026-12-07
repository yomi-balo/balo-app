import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { WEBSITE_TERMS_DOCUMENT } from '@/lib/legal/website-terms';
import Page, { metadata } from './page';

describe('terms page', () => {
  it('titles the page with the document name', () => {
    render(<Page />);
    expect(
      screen.getByRole('heading', { level: 1, name: WEBSITE_TERMS_DOCUMENT.title })
    ).toBeInTheDocument();
  });

  it('sets the metadata title without a robots override', () => {
    expect(metadata.title).toBe(`${WEBSITE_TERMS_DOCUMENT.title} — Balo`);
    expect(metadata.robots).toBeUndefined();
  });

  it('links the current version PDF for download', () => {
    render(<Page />);
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      '/legal/balo-website-terms-2025-01-24.pdf'
    );
  });

  it('renders the first section heading', () => {
    render(<Page />);
    const [first] = WEBSITE_TERMS_DOCUMENT.sections;
    expect(first).toBeDefined();
    expect(
      screen.getByRole('heading', { level: 2, name: `1. ${first?.title}` })
    ).toBeInTheDocument();
  });
});
