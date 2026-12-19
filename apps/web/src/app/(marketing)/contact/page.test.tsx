import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { CONTACT_INBOX_EMAIL } from '@balo/shared/contact';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { rememberPendingHomeProject } from '@/lib/marketing/pending-home-project';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import ContactPage, { metadata } from './page';
import { CONTACT_PHONE } from './_components/copy';

const { mockResolveIsLoggedIn } = vi.hoisted(() => ({ mockResolveIsLoggedIn: vi.fn() }));

vi.mock('@/lib/marketing/resolve-is-logged-in', () => ({
  resolveIsLoggedIn: mockResolveIsLoggedIn,
}));
vi.mock('./_actions/submit-contact-message', () => ({ submitContactMessage: vi.fn() }));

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
  usePathname: () => '/contact',
}));

const mockTrack = vi.mocked(track);

async function renderPage(isLoggedIn = false): Promise<ReturnType<typeof render>> {
  mockResolveIsLoggedIn.mockResolvedValue(isLoggedIn);
  const ui = await ContactPage();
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

describe('/contact — metadata', () => {
  it('is indexable and carries a title, description and canonical', () => {
    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe('Contact — Balo');
    expect(metadata.description).toEqual(expect.any(String));
    expect(metadata.alternates?.canonical).toBe('/contact');
  });
});

describe('/contact — structure', () => {
  it.each([false, true])(
    'renders one h1 and hands the session state to the panel (signed in: %s)',
    async (flag) => {
      const user = userEvent.setup();
      await renderPage(flag);

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Talk to our team.');

      await user.click(screen.getByRole('button', { name: 'Start a project' }));
      expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
        'data-is-logged-in',
        String(flag)
      );
    }
  );

  it('lists Email, Phone and Help centre as links, and no Office row', async () => {
    const { container } = await renderPage();

    const rows = Array.from(container.querySelectorAll('.mk4-ct-detail'));
    expect(rows.map((row) => row.querySelector('.mk4-ct-detail-label')?.textContent)).toEqual([
      'Email',
      'Phone',
      'Help centre',
    ]);
    expect(screen.queryByText(/office/i)).not.toBeInTheDocument();

    expect(screen.getByRole('link', { name: CONTACT_INBOX_EMAIL })).toHaveAttribute(
      'href',
      `mailto:${CONTACT_INBOX_EMAIL}`
    );
    expect(screen.getByRole('link', { name: CONTACT_PHONE.display })).toHaveAttribute(
      'href',
      'tel:+61410123644'
    );
    expect(screen.getByRole('link', { name: /Answers to common questions/ })).toHaveAttribute(
      'href',
      '/help'
    );
  });

  it('shows the form and the skip-the-form card', async () => {
    await renderPage();

    expect(screen.getByRole('radiogroup', { name: 'What’s this about?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Ready to start? Skip the form.' })
    ).toBeInTheDocument();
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

describe('/contact — skip the form', () => {
  it('Start a project opens the panel and reports the skip-form placement', async () => {
    const user = userEvent.setup();
    await renderPage();

    expect(screen.queryByTestId('home-project-panel-stub')).not.toBeInTheDocument();
    const card = screen
      .getByRole('heading', { name: 'Ready to start? Skip the form.' })
      .closest('section') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Start a project' }));

    expect(await screen.findByTestId('home-project-panel-stub')).toHaveAttribute(
      'data-open',
      'true'
    );
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'contact',
      placement: 'skip-form',
      label: 'Start a project',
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
