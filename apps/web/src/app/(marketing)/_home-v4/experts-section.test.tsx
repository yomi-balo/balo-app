import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { ExpertsSection } from './experts-section';

const mockTrack = vi.mocked(track);
const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

function makeExpert(overrides: Partial<ExpertCardData> = {}): ExpertCardData {
  return {
    id: 'e1',
    username: 'leora',
    name: 'Leora G.',
    initials: 'LG',
    avatarUrl: null,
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
    expertise: [{ product: 'Data Cloud', skills: ['technical'] }],
    ...overrides,
  };
}

beforeEach(() => {
  mockTrack.mockClear();
  mockPush.mockClear();
});

describe('v4 ExpertsSection — real expert profile cards', () => {
  it('renders nothing for zero experts', () => {
    const { container } = render(<ExpertsSection experts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the real ExpertCard with its rate and a Book action', () => {
    render(<ExpertsSection experts={[makeExpert()]} />);

    expect(screen.getByText('Leora G.')).toBeInTheDocument();
    expect(screen.getAllByText('Data Cloud').length).toBeGreaterThan(0);
    expect(screen.getByText(/12\.5/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Book/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /View profile/ })).toBeInTheDocument();
  });

  it('gives a not-bookable expert a Message link to the profile composer', () => {
    render(<ExpertsSection experts={[makeExpert({ bookable: false })]} />);

    expect(screen.getByRole('link', { name: /Message/ })).toHaveAttribute(
      'href',
      '/experts/leora?message=1'
    );
  });

  it('tracks the Book click as v4 and deep-links with src=home_spotlight', async () => {
    const user = userEvent.setup();
    render(<ExpertsSection experts={[makeExpert({ id: 'e2', username: 'gustavo' })]} />);

    await user.click(screen.getByRole('button', { name: /Book/ }));

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e2',
      action: 'book',
      position: 0,
      home_version: 'v4',
    });
    expect(mockPush).toHaveBeenCalledWith('/experts/gustavo?book=1&src=home_spotlight');
  });

  it('renders a null-username expert without click handlers or tracking', () => {
    render(<ExpertsSection experts={[makeExpert({ username: null })]} />);

    expect(screen.queryByRole('button', { name: /Book/ })).not.toBeInTheDocument();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('lays three experts out in the flat v4 grid with no accessibility violations', async () => {
    const { container } = render(
      <ExpertsSection
        experts={[
          makeExpert({ id: 'e1' }),
          makeExpert({ id: 'e2', username: 'b' }),
          makeExpert({ id: 'e3', username: 'c' }),
        ]}
      />
    );

    expect(container.querySelectorAll('.mk4-expert-grid > .mk4-expert-frame')).toHaveLength(3);
    expect(container.querySelector('.mk-xc-frame')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });
});
