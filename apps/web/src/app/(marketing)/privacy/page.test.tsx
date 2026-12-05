import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { PRIVACY_POLICY_DOCUMENT } from '@/lib/legal/privacy-policy';
import Page, { metadata } from './page';

describe('privacy page', () => {
  it('titles the page with the document name', () => {
    render(<Page />);
    expect(
      screen.getByRole('heading', { level: 1, name: PRIVACY_POLICY_DOCUMENT.title })
    ).toBeInTheDocument();
  });

  it('sets the metadata title without a robots override', () => {
    expect(metadata.title).toBe(`${PRIVACY_POLICY_DOCUMENT.title} — Balo`);
    expect(metadata.robots).toBeUndefined();
  });

  it('links the current version PDF for download', () => {
    render(<Page />);
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      '/legal/balo-privacy-policy-2026-12-06.pdf'
    );
  });

  it('renders the first section heading', () => {
    render(<Page />);
    const [first] = PRIVACY_POLICY_DOCUMENT.sections;
    expect(first).toBeDefined();
    expect(
      screen.getByRole('heading', { level: 2, name: `1. ${first?.title}` })
    ).toBeInTheDocument();
  });
});
