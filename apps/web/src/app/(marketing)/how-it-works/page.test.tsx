import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { GLOBAL_FORBIDDEN, forbiddenTermsIn } from '@/lib/copy/forbidden-terms';
import { rememberPendingHomeProject } from '@/lib/marketing/pending-home-project';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import HowItWorksPage, { metadata } from './page';

interface PanelStubProps {
  open?: unknown;
  seed?: unknown;
  resumeDraft?: unknown;
  isLoggedIn?: unknown;
}

vi.mock('@/lib/marketing/resolve-is-logged-in', () => ({ resolveIsLoggedIn: vi.fn() }));
// A data-attribute stub for the lazily mounted panel, so this file never pulls in the real
// `ProjectRequestPanel` and its auth-modal mock surface.
vi.mock('../_home/home-project-panel', () => ({
  HomeProjectPanel: (props: PanelStubProps) => (
    <div
      data-testid="home-project-panel-stub"
      data-open={String(props.open)}
      data-resume-draft={String(props.resumeDraft)}
      data-is-logged-in={String(props.isLoggedIn)}
    />
  ),
}));
vi.mock('../_home/use-home-project-panel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_home/use-home-project-panel')>()),
  prefetchHomeProjectPanel: vi.fn(),
}));
vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/how-it-works',
}));

const mockTrack = vi.mocked(track);
const mockResolve = vi.mocked(resolveIsLoggedIn);

async function renderPage(): Promise<ReturnType<typeof render>> {
  const ui = await HowItWorksPage();
  return render(ui);
}

const startButtonsIn = (root: HTMLElement): HTMLElement[] =>
  within(root).getAllByRole('button', { name: 'Start a project' });

function section(container: HTMLElement, selector: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`missing ${selector}`);
  return el;
}

function ctaCalls(): unknown[][] {
  return mockTrack.mock.calls.filter(([event]) => event === MARKETING_PAGE_EVENTS.CTA_CLICKED);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockResolve.mockResolvedValue(false);
  globalThis.sessionStorage.clear();
});

describe('/how-it-works — metadata', () => {
  it('is indexable, with a title, description and canonical', () => {
    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe('How it works — Balo');
    expect(metadata.description).toContain('Describe the job.');
    expect(metadata.alternates?.canonical).toBe('/how-it-works');
  });
});

describe('/how-it-works — structure', () => {
  it('renders one h1 with the reference text, signed out and signed in', async () => {
    const out = await renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('From brief to delivered.');
    expect(out.container.querySelector('main.mk4-page')).not.toBeNull();
    out.unmount();

    mockResolve.mockResolvedValue(true);
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('From brief to delivered.');
  });

  it('tells the panel whether the visitor is signed in', async () => {
    mockResolve.mockResolvedValue(true);
    const { container } = await renderPage();
    await userEvent
      .setup()
      .click(startButtonsIn(section(container, '.mk4-hiw-hero'))[0] as HTMLElement);

    expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
      'data-is-logged-in',
      'true'
    );
  });

  it('renders the six sections in order', async () => {
    const { container } = await renderPage();
    const main = container.querySelector('main') as HTMLElement;
    const headings = Array.from(main.querySelectorAll('h2')).map((h) => h.textContent);
    expect(headings).toEqual([
      'Two ways to work with an expert',
      'What you can count on',
      'Questions, answered',
      'Ready when you are.',
    ]);
    expect(main.querySelector('#journey')).not.toBeNull();
    expect(main.querySelector('#final')).not.toBeNull();
  });

  it('lists five project steps and three quick steps with real headings', async () => {
    const { container } = await renderPage();
    const panels = container.querySelectorAll('[role="tabpanel"]');
    expect(panels[0]?.querySelectorAll('ol.mk4-hiw-steps > li')).toHaveLength(5);
    expect(panels[1]?.querySelectorAll('ol.mk4-hiw-steps > li')).toHaveLength(3);
    expect(screen.getByRole('heading', { level: 3, name: 'Describe the job' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Pay to the minute', hidden: true })
    ).toBeInTheDocument();
  });

  it('keeps every product mock decorative, with no images inside', async () => {
    const { container } = await renderPage();
    const stages = container.querySelectorAll('.mk4-hiw-stage');
    expect(stages).toHaveLength(8);
    for (const stage of stages) {
      expect(stage).toHaveAttribute('aria-hidden', 'true');
      expect(stage.querySelector('img')).toBeNull();
    }
    for (const badge of container.querySelectorAll('.mk4-hiw-step-num')) {
      expect(badge).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('renders the four "count on" tiles', async () => {
    await renderPage();
    for (const title of [
      'Top 1% only',
      'Free to start',
      'Pay for outcomes',
      'Never start from zero',
    ]) {
      expect(screen.getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
    }
  });

  it('renders the LEAP Legal Software quote with its logo', async () => {
    const { container } = await renderPage();
    expect(
      screen.getByText(
        'They made what could have been quite a complex project feel straightforward and well managed from start to finish.'
      )
    ).toBeInTheDocument();
    expect(screen.getByAltText('LEAP Legal Software')).toBeInTheDocument();
    expect(screen.getByText('~30 objects archived, zero downtime')).toBeInTheDocument();
    expect(container.querySelector('.mk4-hiw-quote-mark')).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps the single Legal footer landmark', async () => {
    await renderPage();
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'Legal' })).toBeInTheDocument();
  });

  it('carries no fee, margin or payout language', async () => {
    const { container } = await renderPage();
    const main = container.querySelector('main') as HTMLElement;
    const footer = within(main).getByRole('contentinfo');
    const body = Array.from(main.children)
      .filter((child) => child !== footer)
      .map((child) => child.textContent ?? '')
      .join(' ');

    expect(body.length).toBeGreaterThan(500);
    expect(forbiddenTermsIn(body, GLOBAL_FORBIDDEN)).toEqual([]);
  });

  it('has no accessibility violations in light and dark mode', async () => {
    const { container } = await renderPage();
    expect(await axe(container)).toHaveNoViolations();

    document.documentElement.classList.add('dark');
    try {
      expect(await axe(container)).toHaveNoViolations();
    } finally {
      document.documentElement.classList.remove('dark');
    }
  }, 20000);
});

describe('/how-it-works — project panel', () => {
  it.each([
    ['hero', '.mk4-hiw-hero'],
    ['final', '#final'],
  ])('opens the panel from the %s "Start a project" button', async (_name, selector) => {
    const { container } = await renderPage();
    await userEvent.setup().click(startButtonsIn(section(container, selector))[0] as HTMLElement);

    expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
      'data-open',
      'true'
    );
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });

  it('opens the panel from the bigger-job card on the quick-question tab', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    await user.click(screen.getByRole('tab', { name: 'Ask a quick question' }));
    await user.click(startButtonsIn(section(container, '.mk4-hiw-bigger'))[0] as HTMLElement);

    expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
      'data-open',
      'true'
    );
  });

  it('reopens the saved draft once after sign-in, with exactly one panel', async () => {
    rememberPendingHomeProject();
    mockResolve.mockResolvedValue(true);
    await act(async () => {
      await renderPage();
    });

    const panel = await screen.findByTestId('home-project-panel-stub');
    expect(panel).toHaveAttribute('data-resume-draft', 'true');
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });
});

describe('/how-it-works — CTA tracking', () => {
  it('reports every tracked CTA with its page, placement and label', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    const hero = section(container, '.mk4-hiw-hero');
    const band = section(container, '#final');

    await user.click(startButtonsIn(hero)[0] as HTMLElement);
    await user.click(within(hero).getByRole('link', { name: 'Find an expert' }));
    await user.click(screen.getByRole('tab', { name: 'Ask a quick question' }));
    await user.click(startButtonsIn(section(container, '.mk4-hiw-bigger'))[0] as HTMLElement);
    await user.click(startButtonsIn(band)[0] as HTMLElement);
    await user.click(within(band).getByRole('link', { name: 'Talk to our team' }));

    expect(ctaCalls().map(([, props]) => props)).toEqual([
      { page: 'how-it-works', placement: 'hero', label: 'Start a project' },
      { page: 'how-it-works', placement: 'hero', label: 'Find an expert' },
      { page: 'how-it-works', placement: 'bigger-job', label: 'Start a project' },
      { page: 'how-it-works', placement: 'final', label: 'Start a project' },
      { page: 'how-it-works', placement: 'final', label: 'Talk to our team' },
    ]);
  });

  it('points the links at /experts and /contact', async () => {
    const { container } = await renderPage();
    expect(
      within(section(container, '.mk4-hiw-hero')).getByRole('link', { name: 'Find an expert' })
    ).toHaveAttribute('href', '/experts');
    expect(
      within(section(container, '#final')).getByRole('link', { name: 'Talk to our team' })
    ).toHaveAttribute('href', '/contact');
  });

  it('leaves the FAQ heading link untracked', async () => {
    const user = userEvent.setup();
    await renderPage();
    const link = screen.getByRole('link', { name: /Talk to our team →/ });
    expect(link).toHaveAttribute('href', '/contact');

    await user.click(link);
    expect(ctaCalls()).toEqual([]);
  });

  it('reports a FAQ toggle and a mode switch', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: /What does it cost to get started/ }));
    await user.click(screen.getByRole('tab', { name: 'Ask a quick question' }));

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
      page: 'how-it-works',
      question_index: 1,
      expanded: true,
    });
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.MODE_SWITCHED, {
      page: 'how-it-works',
      mode: 'quick',
    });
  });
});
