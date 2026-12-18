import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { ExpertsSectionSkeleton } from './experts-section-skeleton';

describe('ExpertsSectionSkeleton', () => {
  it('keeps the experts anchor and heading while the cards load', () => {
    const { container } = render(<ExpertsSectionSkeleton />);

    const section = container.querySelector('section#experts');
    expect(section).not.toBeNull();
    expect(section).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Meet a few of the top 1%.' })
    ).toBeInTheDocument();
  });

  it('holds the grid with three flat placeholders that pulse only when motion is allowed', () => {
    const { container } = render(<ExpertsSectionSkeleton />);

    const grid = container.querySelector('.mk4-expert-grid');
    expect(grid).toHaveAttribute('aria-hidden', 'true');
    const cards = container.querySelectorAll('.mk4-expert-grid > .mk4-expert-skel');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card).toHaveClass('motion-safe:animate-pulse');
      expect(card.className).not.toContain('shadow');
    }
  });

  it('offers no links or buttons until the real section replaces it', () => {
    render(<ExpertsSectionSkeleton />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ExpertsSectionSkeleton />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
