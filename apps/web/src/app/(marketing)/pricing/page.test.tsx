import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { rememberPendingHomeProject } from '@/lib/marketing/pending-home-project';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import PricingPage, { metadata } from './page';
import { COMPARISON, FAQ } from './_components/copy';

const { mockResolveIsLoggedIn } = vi.hoisted(() => ({ mockResolveIsLoggedIn: vi.fn() }));

vi.mock('@/lib/marketing/resolve-is-logged-in', () => ({
  resolveIsLoggedIn: mockResolveIsLoggedIn,
}));

interface PanelStubProps {
  open?: unknown;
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
    />
  ),
}));
// The prefetch is a perf hint that races the stubbed panel's own lazy import under vitest.
vi.mock('../_home/use-home-project-panel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_home/use-home-project-panel')>()),
  prefetchHomeProjectPanel: vi.fn(),
}));
vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pricing',
}));

const mockTrack = vi.mocked(track);

async function renderPage(isLoggedIn = false): Promise<ReturnType<typeof render>> {
  mockResolveIsLoggedIn.mockResolvedValue(isLoggedIn);
  const ui = await PricingPage();
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(ui);
  });
  return result as ReturnType<typeof render>;
}

beforeEach(() => {
  vi.clearAllMocks();
  stubPicks.experts = [];
  globalThis.sessionStorage.clear();
});

describe('/pricing — metadata', () => {
  it('is indexable and carries a title, description and canonical', () => {
    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe('Pricing — Balo');
    expect(metadata.description).toEqual(expect.any(String));
    expect(metadata.alternates?.canonical).toBe('/pricing');
  });
});

describe('/pricing — structure', () => {
  it.each([false, true])(
    'renders one h1 and hands the session state to the panel (signed in: %s)',
    async (flag) => {
      const user = userEvent.setup();
      await renderPage(flag);

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Pay for outcomes.Not the bench.'
      );

      await user.click(screen.getByRole('button', { name: 'Start a project' }));
      expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
        'data-is-logged-in',
        String(flag)
      );
    }
  );

  it('renders the three ticks and the section headings', async () => {
    await renderPage();

    for (const tick of ['Free to send a brief', 'Free intro calls', 'No minimum spend']) {
      expect(screen.getByText(tick)).toBeInTheDocument();
    }
    for (const name of [
      'Senior experts, without the agency overhead',
      'How you pay',
      'Pricing questions',
      'See what your project would cost.',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
  });

  it('keeps a single contentinfo landmark and a v4 root', async () => {
    const { container } = await renderPage();

    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    expect(container.querySelector('main.mk4-page')).not.toBeNull();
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

describe('/pricing — comparison table', () => {
  it('is a real table with 3 column headers, 6 row headers and labelled cells', async () => {
    const { container } = await renderPage();

    const table = screen.getByRole('table', {
      name: 'How Balo compares with a typical Salesforce agency',
    });
    const columns = Array.from(table.querySelectorAll('th[scope="col"]'));
    expect(columns.map((th) => th.textContent)).toEqual([...COMPARISON.columns]);
    expect(table.querySelectorAll('th[scope="row"]')).toHaveLength(6);

    const cells = container.querySelectorAll('tbody td');
    expect(cells).toHaveLength(12);
    cells.forEach((td, index) => {
      const column = COMPARISON.columns[index % 2 === 0 ? 1 : 2];
      expect(td).toHaveAttribute('data-label', column);
    });
  });

  it('renders every row verbatim', async () => {
    await renderPage();

    for (const row of COMPARISON.rows) {
      const header = screen.getByRole('rowheader', { name: row.label });
      const tr = header.closest('tr') as HTMLElement;
      expect(within(tr).getByText(row.agency)).toBeInTheDocument();
      expect(within(tr).getByText(row.balo)).toBeInTheDocument();
    }
  });
});

describe('/pricing — how you pay and FAQ', () => {
  it('shows the two pay cards with their chips', async () => {
    await renderPage();

    for (const name of ['Projects', 'Quick questions']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
    for (const chip of ['Fixed price', 'Time & materials', 'Retainers', 'Pay per session']) {
      expect(screen.getByText(chip)).toBeInTheDocument();
    }
  });

  it('renders the four questions with the first open, and a plain Talk to our team link', async () => {
    await renderPage();

    const buttons = screen.getAllByRole('button', { expanded: true });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(FAQ[0]?.question ?? '');
    for (const item of FAQ) {
      expect(screen.getByRole('button', { name: new RegExp(item.question) })).toBeInTheDocument();
    }

    const heading = screen.getByRole('heading', { level: 2, name: 'Pricing questions' });
    const link = within(heading.parentElement as HTMLElement).getByRole('link', {
      name: /Talk to our team/,
    });
    expect(link).toHaveAttribute('href', '/contact');
  });

  it('tracks a FAQ toggle and does not track the heading link', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: /Can I set a budget/ }));
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
      page: 'pricing',
      question_index: 1,
      expanded: true,
    });

    const heading = screen.getByRole('heading', { level: 2, name: 'Pricing questions' });
    await user.click(
      within(heading.parentElement as HTMLElement).getByRole('link', { name: /Talk to our team/ })
    );
    expect(mockTrack).not.toHaveBeenCalledWith(
      MARKETING_PAGE_EVENTS.CTA_CLICKED,
      expect.anything()
    );
  });
});

describe('/pricing — closing band', () => {
  it('Start a project opens the panel and reports the final placement', async () => {
    const user = userEvent.setup();
    await renderPage();

    expect(screen.queryByTestId('home-project-panel-stub')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start a project' }));

    expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
      'data-open',
      'true'
    );
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'pricing',
      placement: 'final',
      label: 'Start a project',
    });
  });

  it('Talk to our team in the band links to /contact and reports the final placement', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();

    const band = container.querySelector('.mk4-final-actions') as HTMLElement;
    const link = within(band).getByRole('link', { name: 'Talk to our team' });
    expect(link).toHaveAttribute('href', '/contact');
    await user.click(link);

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'pricing',
      placement: 'final',
      label: 'Talk to our team',
    });
  });

  it('reopens the saved draft once after sign-in', async () => {
    rememberPendingHomeProject();
    await renderPage(true);

    const panel = await screen.findByTestId('home-project-panel-stub');
    expect(panel).toHaveAttribute('data-resume-draft', 'true');
    expect(screen.getAllByTestId('home-project-panel-stub')).toHaveLength(1);
  });
});
