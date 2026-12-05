import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@/test/utils';
import { MarketingFooter } from './marketing-footer';

describe('MarketingFooter — Legal nav', () => {
  it('has a nav named Legal with exactly the three legal links', () => {
    render(<MarketingFooter />);
    const links = within(screen.getByRole('navigation', { name: 'Legal' })).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
      ['Client terms', '/terms-client'],
    ]);
  });
});
