import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import { rememberPendingHomeProject } from '@/lib/marketing/pending-home-project';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import type { MarketingHomeData } from '@/lib/marketing/load-home-data';
import { MarketingHomeV4 } from './marketing-home-v4';
import { V4_SECTIONS } from './sections';

const mockTrack = vi.mocked(track);

interface PanelStubProps {
  open?: unknown;
  seed?: unknown;
  resumeDraft?: unknown;
  isLoggedIn?: unknown;
}

// A data-attribute stub for the lazily mounted panel, so this file never pulls in the real
// `ProjectRequestPanel` and its auth-modal mock surface.
vi.mock('../_home/home-project-panel', () => ({
  HomeProjectPanel: (props: PanelStubProps) => (
    <div
      data-testid="home-project-panel-stub"
      data-open={String(props.open)}
      data-resume-draft={String(props.resumeDraft)}
      data-is-logged-in={String(props.isLoggedIn)}
      data-seed={JSON.stringify(props.seed ?? null)}
    />
  ),
}));
// The prefetch is a perf hint. Fired in the same tick as a click it races the stubbed panel's own
// lazy import under vitest, so it is stubbed out here and covered in `start-project-button.test.tsx`.
vi.mock('../_home/use-home-project-panel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_home/use-home-project-panel')>()),
  prefetchHomeProjectPanel: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));
// jsdom has no `matchMedia`; the testimonial carousel reads the viewport through this hook.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

function makeExpert(id: string, username: string | null): ExpertCardData {
  return {
    id,
    username,
    name: `Expert ${id}`,
    initials: 'EX',
    avatarUrl: `https://cdn.example.com/${id}.jpg`,
    headline: `Headline ${id}`,
    bio: null,
    countryCode: null,
    rate: null,
    nextAvailableAt: null,
    bookable: true,
    languages: [],
    agency: null,
    distinctions: { isSalesforceMvp: false, isSalesforceCta: false, isCertifiedTrainer: false },
    rating: null,
    ratingCount: 0,
    yearsExperience: null,
    consultationCount: 0,
    expertise: [{ product: 'Agentforce', skills: ['technical'] }],
  };
}

function makeHomeData(overrides: Partial<MarketingHomeData> = {}): MarketingHomeData {
  return {
    taxonomy: { groups: [] },
    productNameMap: {},
    chips: [],
    benchTiles: [],
    expertTotal: 42,
    spotlight: [makeExpert('e1', 'one'), makeExpert('e2', 'two'), makeExpert('e3', 'three')],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.sessionStorage.clear();
});

describe('MarketingHomeV4 — structure', () => {
  it('renders one h1 and a v4 root that never carries v3 classes', () => {
    const { container } = render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Make your Salesforce investment pay off.'
    );
    expect(container.querySelector('main.mk4-page')).not.toBeNull();
    expect(container.querySelector('.mk-page')).toBeNull();
  });

  it('renders the sections in V4_SECTIONS order with the ids from that list', () => {
    const { container } = render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    const ids = Array.from(container.querySelectorAll('main > section[id]')).map((el) => el.id);
    expect(ids).toEqual([...V4_SECTIONS]);
  });

  it('omits the whole experts section when there are no spotlight experts', () => {
    const { container } = render(
      <MarketingHomeV4 data={makeHomeData({ spotlight: [] })} isLoggedIn={false} />
    );

    expect(container.querySelector('#experts')).toBeNull();
    expect(screen.queryByText('Browse all experts')).not.toBeInTheDocument();
    expect(Array.from(container.querySelectorAll('main > section[id]')).map((el) => el.id)).toEqual(
      V4_SECTIONS.filter((id) => id !== 'experts')
    );
  });

  it('lays out one to three experts as cards in the same grid', () => {
    const { container, rerender } = render(
      <MarketingHomeV4
        data={makeHomeData({ spotlight: [makeExpert('e1', 'one')] })}
        isLoggedIn={false}
      />
    );
    expect(container.querySelectorAll('#experts .mk4-expert-frame')).toHaveLength(1);

    rerender(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);
    expect(container.querySelectorAll('#experts .mk4-expert-frame')).toHaveLength(3);
  });

  it('shows the faces row only with at least three photos', () => {
    const { container, rerender } = render(
      <MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />
    );
    expect(container.querySelectorAll('#final .mk4-face')).toHaveLength(3);

    rerender(
      <MarketingHomeV4
        data={makeHomeData({ spotlight: [makeExpert('e1', 'one'), makeExpert('e2', 'two')] })}
        isLoggedIn={false}
      />
    );
    expect(container.querySelector('#final .mk4-faces')).toBeNull();
  });

  it('keeps the single Legal footer landmark', () => {
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'Legal' })).toBeInTheDocument();
  });

  it('exposes the hero illustration as three captioned steps', () => {
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    const steps = within(screen.getByRole('list', { name: 'How it works' })).getAllByRole(
      'listitem'
    );
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('You describe the job');
    expect(steps[2]).toHaveTextContent('You pay for the outcome, on terms agreed up front');
  });

  it('has no accessibility violations in light and dark mode', async () => {
    const { container } = render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);
    expect(await axe(container)).toHaveNoViolations();

    document.documentElement.classList.add('dark');
    try {
      expect(await axe(container)).toHaveNoViolations();
    } finally {
      document.documentElement.classList.remove('dark');
    }
  }, 20000);
});

describe('MarketingHomeV4 — CTA tracking', () => {
  it('every v4 CTA emits its own placement, all tagged v4', async () => {
    const user = userEvent.setup();
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    const clickable = [
      screen.getByRole('link', { name: 'Browse all experts' }),
      ...within(document.querySelector<HTMLElement>('#how-it-works') as HTMLElement).getAllByRole(
        'button',
        { name: 'Start a project' }
      ),
      ...within(document.querySelector<HTMLElement>('#packages') as HTMLElement).getAllByRole(
        'link'
      ),
      ...within(document.querySelector<HTMLElement>('#paths') as HTMLElement).getAllByRole('link'),
      ...within(document.querySelector<HTMLElement>('#final') as HTMLElement).getAllByRole(
        'button',
        { name: 'Start a project' }
      ),
      screen.getByRole('link', { name: 'Talk to our team' }),
    ];
    for (const el of clickable) await user.click(el);

    const ctaCalls = mockTrack.mock.calls.filter(
      ([event]) => event === MARKETING_HOME_EVENTS.CTA_CLICKED
    );
    const placements = new Set(
      ctaCalls.map(([, props]) => (props as { placement: string }).placement)
    );
    expect(placements).toEqual(new Set(['experts', 'how-it-works', 'packages', 'paths', 'final']));
    for (const [, props] of ctaCalls) {
      expect((props as { home_version: string }).home_version).toBe('v4');
    }
  });

  it('packages: "All packages" and each card are labelled and land on /experts', async () => {
    const user = userEvent.setup();
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    const packages = within(document.querySelector<HTMLElement>('#packages') as HTMLElement);
    const links = packages.getAllByRole('link');
    expect(links).toHaveLength(5);
    for (const link of links) expect(link).toHaveAttribute('href', '/experts');
    await user.click(packages.getByRole('link', { name: /Org health check/ }));
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.CTA_CLICKED, {
      placement: 'packages',
      label: 'Org health check',
      home_version: 'v4',
    });
    expect(packages.queryByText(/PRICE/)).not.toBeInTheDocument();
    expect(packages.getAllByText('Explore')).toHaveLength(4);
  });

  it('paths link to /experts, /contact and /expert/apply', () => {
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);

    const hrefs = within(document.querySelector<HTMLElement>('#paths') as HTMLElement)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual(['/experts', '/contact', '/expert/apply']);
  });
});

describe('MarketingHomeV4 — one shared project panel', () => {
  it('hero submit then the final button still yields exactly one panel instance', async () => {
    const user = userEvent.setup();
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn={false} />);
    expect(screen.queryByTestId('home-project-panel-stub')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('What do you need done?'), 'Get Agentforce live');
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));
    const panel = await screen.findByTestId('home-project-panel-stub');
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel).toHaveAttribute('data-is-logged-in', 'false');
    expect(panel).toHaveAttribute('data-seed', JSON.stringify({ title: 'Get Agentforce live' }));

    await user.click(
      within(document.querySelector<HTMLElement>('#final') as HTMLElement).getByRole('button', {
        name: 'Start a project',
      })
    );
    await waitFor(() => {
      expect(screen.getByTestId('home-project-panel-stub')).toHaveAttribute('data-seed', 'null');
    });
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });

  it('the how-it-works button opens the same single panel unseeded', async () => {
    const user = userEvent.setup();
    render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn />);

    await user.click(
      within(document.querySelector<HTMLElement>('#how-it-works') as HTMLElement).getByRole(
        'button',
        { name: 'Start a project' }
      )
    );
    const panel = await screen.findByTestId('home-project-panel-stub');
    expect(panel).toHaveAttribute('data-seed', 'null');
    expect(panel).toHaveAttribute('data-is-logged-in', 'true');
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });

  it('reopens the saved draft once after sign-in, whichever button started it', async () => {
    rememberPendingHomeProject();
    await act(async () => {
      render(<MarketingHomeV4 data={makeHomeData()} isLoggedIn />);
    });

    const panel = await screen.findByTestId('home-project-panel-stub');
    expect(panel).toHaveAttribute('data-resume-draft', 'true');
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });
});
