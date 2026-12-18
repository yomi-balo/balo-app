import { describe, expect, it } from 'vitest';
import { Clock, Users } from 'lucide-react';
import { render, screen } from '@/test/utils';
import { FeatureTiles } from './feature-tiles';

describe('FeatureTiles', () => {
  it('renders a tile per item: an icon tile, an h3 and a body', () => {
    const { container } = render(
      <FeatureTiles
        items={[
          { icon: Clock, title: 'Pick your hours', body: 'Work when it suits you.' },
          { icon: Users, title: 'Meet the team', body: 'Talk to real people.' },
        ]}
      />
    );

    expect(container.querySelectorAll('ul.mk4-tile-grid > li.mk4-value-card')).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 3, name: 'Pick your hours' })).toBeVisible();
    expect(screen.getByText('Talk to real people.')).toBeVisible();
    for (const svg of container.querySelectorAll('.mk4-icon-tile > svg')) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
  });
});
