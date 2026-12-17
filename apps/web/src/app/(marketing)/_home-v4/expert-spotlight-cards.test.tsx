import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { ExpertSpotlightCards } from './expert-spotlight-cards';

const mockTrack = vi.mocked(track);

function makeExpert(overrides: Partial<ExpertCardData> = {}): ExpertCardData {
  return {
    id: 'e1',
    username: 'leora',
    name: 'Leora G.',
    initials: 'LG',
    avatarUrl: 'https://cdn.example.com/leora.jpg',
    headline: 'AppExchange and Data Cloud',
    bio: null,
    countryCode: null,
    rate: 12.5,
    nextAvailableAt: null,
    bookable: true,
    languages: [],
    agency: null,
    distinctions: { isSalesforceMvp: false, isSalesforceCta: false, isCertifiedTrainer: false },
    rating: null,
    ratingCount: 0,
    yearsExperience: null,
    consultationCount: 0,
    expertise: [
      { product: 'Data Cloud', skills: ['technical'] },
      { product: 'AppExchange', skills: ['strategy'] },
      { product: 'Tableau', skills: ['admin'] },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  mockTrack.mockClear();
});

describe('ExpertSpotlightCards', () => {
  it('links the whole card to the expert profile and shows name, headline and photo', () => {
    render(<ExpertSpotlightCards experts={[makeExpert()]} />);

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/experts/leora');
    expect(link).toHaveTextContent('Leora G.');
    expect(link).toHaveTextContent('AppExchange and Data Cloud');
    const photo = link.querySelector('img');
    expect(photo).not.toBeNull();
    expect(photo).toHaveAttribute('alt', '');
  });

  it('shows at most the first two product chips', () => {
    render(<ExpertSpotlightCards experts={[makeExpert()]} />);

    expect(screen.getByText('Data Cloud')).toBeInTheDocument();
    expect(screen.getByText('AppExchange')).toBeInTheDocument();
    expect(screen.queryByText('Tableau')).not.toBeInTheDocument();
  });

  it('shows fewer chips when the expert has fewer products, and none when there are none', () => {
    const { rerender } = render(
      <ExpertSpotlightCards
        experts={[makeExpert({ expertise: [{ product: 'Data Cloud', skills: ['technical'] }] })]}
      />
    );
    expect(screen.getAllByText('Data Cloud')).toHaveLength(1);

    rerender(<ExpertSpotlightCards experts={[makeExpert({ expertise: [] })]} />);
    expect(screen.queryByText('Data Cloud')).not.toBeInTheDocument();
  });

  it('omits the headline when it is null', () => {
    render(<ExpertSpotlightCards experts={[makeExpert({ headline: null })]} />);
    expect(screen.queryByText('AppExchange and Data Cloud')).not.toBeInTheDocument();
  });

  it('shows no rate and no Book or Message action', () => {
    render(<ExpertSpotlightCards experts={[makeExpert()]} />);

    expect(screen.queryByText(/12\.5/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/min/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Book/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Message/)).not.toBeInTheDocument();
  });

  it('falls back to initials when there is no photo', () => {
    render(<ExpertSpotlightCards experts={[makeExpert({ avatarUrl: null })]} />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('LG')).toBeInTheDocument();
  });

  it('falls back to initials when the photo fails to load', () => {
    const { container } = render(<ExpertSpotlightCards experts={[makeExpert()]} />);

    const photo = container.querySelector('img');
    expect(photo).not.toBeNull();
    fireEvent.error(photo as HTMLImageElement);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('LG')).toBeInTheDocument();
  });

  it('renders a null-username expert as a plain card with no link and no tracking', async () => {
    const user = userEvent.setup();
    render(<ExpertSpotlightCards experts={[makeExpert({ username: null })]} />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    await user.click(screen.getByText('Leora G.'));
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('tracks the profile click with the expert id and position', async () => {
    const user = userEvent.setup();
    render(
      <ExpertSpotlightCards
        experts={[
          makeExpert({ id: 'e1', username: 'leora' }),
          makeExpert({ id: 'e2', username: 'gustavo', name: 'Gustavo C.' }),
        ]}
      />
    );

    await user.click(screen.getByRole('link', { name: /Gustavo C\./ }));

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e2',
      action: 'profile',
      position: 1,
      home_version: 'v4',
    });
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ExpertSpotlightCards experts={[makeExpert()]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
