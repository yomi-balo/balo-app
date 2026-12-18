import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import { isPublicRoute } from '@/lib/auth/route-config';
import ContactPage, { metadata as contactMetadata } from './contact/page';

describe('/contact placeholder', () => {
  it('is reachable signed out', () => {
    expect(isPublicRoute('/contact')).toBe(true);
  });

  it('renders one "coming soon" heading and a way back home', () => {
    render(<ContactPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Contact' })).toBeInTheDocument();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('is kept out of search results', () => {
    expect(contactMetadata.robots).toEqual({ index: false });
  });

  it('offers Find an expert', () => {
    render(<ContactPage />);
    expect(screen.getByRole('link', { name: 'Find an expert' })).toHaveAttribute(
      'href',
      '/experts'
    );
  });
});

describe('marketing pages are public', () => {
  it.each(['/how-it-works', '/for-experts', '/pricing'])('%s is reachable signed out', (path) => {
    expect(isPublicRoute(path)).toBe(true);
  });
});
