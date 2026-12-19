import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { MarketingPageSkeleton } from './marketing-page-skeleton';

describe('MarketingPageSkeleton', () => {
  it('renders a busy status region with an announced label with no gradient', () => {
    const { container } = render(<MarketingPageSkeleton />);

    const shell = screen.getByRole('status');
    expect(shell).toHaveTextContent('Loading page…');
    expect(shell).toHaveAttribute('aria-busy', 'true');
    expect(shell).toHaveClass('animate-pulse');
    expect(container.innerHTML).not.toContain('gradient');
  });
});
