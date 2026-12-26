import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import { ShowingNowSection } from './showing-now-section';

describe('ShowingNowSection', () => {
  it('lists each option with its 90-day count, or its pin line when pinned', () => {
    render(
      <ShowingNowSection
        shown={[
          {
            id: 'a',
            label: 'Get an org health check',
            pinnedUntilLabel: 'Pinned until 31 Jan',
            last90Days: 2,
          },
          { id: 'b', label: 'Fix or tidy our org', pinnedUntilLabel: null, last90Days: 11 },
          { id: 'c', label: 'Connect another system', pinnedUntilLabel: null, last90Days: 1 },
        ]}
      />
    );
    expect(screen.getByRole('heading', { name: 'Clients see these now' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Pinned until 31 Jan')).toBeInTheDocument();
    expect(screen.getByText('11 requests in 90 days')).toBeInTheDocument();
    expect(screen.getByText('1 request in 90 days')).toBeInTheDocument();
  });
});
