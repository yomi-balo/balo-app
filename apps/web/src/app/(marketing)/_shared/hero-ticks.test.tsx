import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/utils';
import { HeroTicks } from './hero-ticks';

describe('HeroTicks', () => {
  it('renders one list item per tick, each with a decorative check icon', () => {
    const { container } = render(<HeroTicks items={['No fee', 'Free intro calls']} />);

    expect(container.querySelector('ul.mk4-ticks')).not.toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Free intro calls')).toBeVisible();
    for (const svg of container.querySelectorAll('li > svg')) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
  });
});
