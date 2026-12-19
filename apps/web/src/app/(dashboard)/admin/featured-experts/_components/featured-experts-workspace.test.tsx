import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/utils';
import { axe } from '@/test/axe';

const {
  mockRefresh,
  mockSetFeatured,
  mockSearch,
  mockToastSuccess,
  mockToastError,
  mockToastInfo,
  mockCapture,
} = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockSetFeatured: vi.fn(),
  mockSearch: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockToastInfo: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('motion/react', async () => {
  const { createMotionStub } = await import('@/test/motion-stub');
  return createMotionStub();
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('../_actions/set-expert-featured-on-home', () => ({
  setExpertFeaturedOnHomeAction: (...a: unknown[]) => mockSetFeatured(...a),
}));
vi.mock('../_actions/search-home-featuring-candidates', () => ({
  searchHomeFeaturingCandidatesAction: (...a: unknown[]) => mockSearch(...a),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
    info: (...a: unknown[]) => mockToastInfo(...a),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { FeaturedExpertsWorkspace } from './featured-experts-workspace';
import type { FeaturedExpertDto } from '../_lib/featured-experts-types';

const DANA: FeaturedExpertDto = {
  expertProfileId: 'p-1',
  username: 'dana-lee',
  name: 'Dana Lee',
  headline: 'Agentforce architect',
  countryCode: 'AU',
  avatarUrl: 'https://cdn.example.com/dana.png',
  isPublic: true,
};
const SAM: FeaturedExpertDto = {
  expertProfileId: 'p-2',
  username: 'sam-ng',
  name: 'Sam Ng',
  headline: 'Data Cloud specialist',
  countryCode: null,
  avatarUrl: null,
  isPublic: true,
};
const BEN: FeaturedExpertDto = {
  expertProfileId: 'p-3',
  username: 'ben-carter',
  name: 'Ben Carter',
  headline: 'Field Service for trades',
  countryCode: 'AU',
  avatarUrl: 'https://cdn.example.com/ben.png',
  isPublic: false,
};
const NOOR: FeaturedExpertDto = {
  expertProfileId: 'p-4',
  username: 'noor-ali',
  name: 'Noor Ali',
  headline: 'CPQ delivery',
  countryCode: 'GB',
  avatarUrl: 'https://cdn.example.com/noor.png',
  isPublic: true,
};
const PRIYA: FeaturedExpertDto = {
  expertProfileId: 'p-5',
  username: 'priya-raman',
  name: 'Priya Raman',
  headline: 'Service Cloud',
  countryCode: 'IN',
  avatarUrl: 'https://cdn.example.com/priya.png',
  isPublic: true,
};
const THREE_PUBLIC = [DANA, NOOR, PRIYA];

function twelve(): FeaturedExpertDto[] {
  return Array.from({ length: 12 }, (_, index) => ({
    ...DANA,
    expertProfileId: `bulk-${index}`,
    username: `bulk-${index}`,
    name: `Bulk ${index}`,
  }));
}

function rowNames(): string[] {
  const list = screen.getByRole('list', { name: 'Featured experts' });
  return within(list)
    .getAllByRole('listitem')
    .map(
      (item) => within(item).getByText(/^[A-Z][a-z]+ [A-Z][a-z]+$|^Bulk \d+$/).textContent ?? ''
    );
}

async function searchFor(value: string): Promise<void> {
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
  await screen.findAllByRole('option', {}, { timeout: 2000 });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSetFeatured.mockResolvedValue({ success: true, changed: true });
  mockSearch.mockResolvedValue({
    success: true,
    results: [
      {
        expertProfileId: SAM.expertProfileId,
        username: SAM.username,
        name: SAM.name,
        headline: SAM.headline,
        countryCode: SAM.countryCode,
        avatarUrl: SAM.avatarUrl,
      },
      {
        expertProfileId: DANA.expertProfileId,
        username: DANA.username,
        name: DANA.name,
        headline: DANA.headline,
        countryCode: DANA.countryCode,
        avatarUrl: DANA.avatarUrl,
      },
    ],
  });
});

describe('FeaturedExpertsWorkspace', () => {
  it('shows the page copy, the "N of 12" pill and each row with its country, headline and profile link', () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Home page experts' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /The home page shows 3 of these at a time, drawn at random, with experts from the visitor.s country first\./
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Featured' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Only add experts who have agreed to appear on the home page. Their photo, headline and rate are shown publicly.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('2 of 12')).toBeInTheDocument();
    expect(rowNames()).toEqual(['Dana Lee', 'Sam Ng']);
    expect(screen.getByText('Agentforce architect')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'View profile' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/experts/dana-lee',
      '/experts/sam-ng',
    ]);
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('flags an expert with no photo', () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

    expect(screen.getAllByText('No photo')).toHaveLength(1);
  });

  it('dims a not-public expert, tags it, hides View profile and still counts it toward the cap', () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, BEN]} canManage />);

    expect(screen.getByText('Not public right now')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Not shown on the home page. They come back on their own if they become public again.'
      )
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'View profile' })).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Remove Ben Carter from the home page' })
    ).toBeEnabled();
    expect(screen.getByText('2 of 12')).toBeInTheDocument();
  });

  it('counts only featured, public experts in the country coverage', () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, SAM, BEN, NOOR]} canManage />);

    const coverage = screen.getByRole('list', { name: 'Featured experts by country' });
    expect(within(coverage).getByText('AU').parentElement).toHaveTextContent('AU 1');
    expect(within(coverage).getByText('GB').parentElement).toHaveTextContent('GB 1');
    expect(within(coverage).getByText('NZ').parentElement).toHaveTextContent('NZ 0');
    expect(within(coverage).getByText('· 1 with no country set')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Shown first to visitors from their own country. Anyone else sees a random 3.'
      )
    ).toBeInTheDocument();
  });

  it('warns when fewer than 3 featured experts are public', () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, BEN]} canManage />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'The home page has room for 3. With 1 featured expert on show, it shows one card.'
    );
  });

  it('shows no warning with 3 public experts, or with nobody featured', () => {
    const { rerender } = render(<FeaturedExpertsWorkspace featured={THREE_PUBLIC} canManage />);
    expect(screen.queryByRole('status')).toBeNull();

    rerender(<FeaturedExpertsWorkspace featured={[]} canManage />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('invites staff to search when nobody is featured', () => {
    render(<FeaturedExpertsWorkspace featured={[]} canManage />);

    expect(screen.getByText('No one is featured yet')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Until you add someone, the home page invites visitors to browse every expert. Search above to add the first.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('0 of 12')).toBeInTheDocument();
  });

  it('marks the pill as full at 12 flagged experts', () => {
    render(<FeaturedExpertsWorkspace featured={twelve()} canManage />);

    expect(screen.getByText('12 of 12')).toHaveAttribute('data-variant', 'warning');
  });

  it('is read-only without the permission: no search, no Remove, the lock note and shorter empty copy', () => {
    const { rerender } = render(
      <FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage={false} />
    );

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByText(/You can see this list but not change it/)).toBeInTheDocument();

    rerender(<FeaturedExpertsWorkspace featured={[]} canManage={false} />);
    expect(
      screen.getByText(
        'Until you add someone, the home page invites visitors to browse every expert.'
      )
    ).toBeInTheDocument();
  });

  describe('adding from search', () => {
    it('puts the expert at the top before the action resolves, then toasts and refreshes', async () => {
      let resolveAction: (value: { success: true; changed: true }) => void = () => undefined;
      mockSetFeatured.mockReturnValue(new Promise((resolve) => (resolveAction = resolve)));
      render(<FeaturedExpertsWorkspace featured={[DANA]} canManage />);

      await searchFor('sam');
      expect(
        screen.getByRole('option', { name: 'Remove Dana Lee from the home page' })
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('option', { name: 'Add Sam Ng to the home page' }));

      expect(mockSetFeatured).toHaveBeenCalledWith({
        expertProfileId: 'p-2',
        featured: true,
        source: 'search',
      });
      await waitFor(() => expect(rowNames()).toEqual(['Sam Ng', 'Dana Lee']));
      expect(screen.getByText('2 of 12')).toBeInTheDocument();
      expect(
        await screen.findByRole('option', { name: 'Remove Sam Ng from the home page' })
      ).toHaveTextContent('Featured');

      await act(async () => resolveAction({ success: true, changed: true }));

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          'Added Sam Ng. They can now appear on the home page.'
        )
      );
      expect(mockRefresh).toHaveBeenCalled();
    });

    it('removes a featured expert straight from the results', async () => {
      render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

      await searchFor('dana');
      fireEvent.click(screen.getByRole('option', { name: 'Remove Dana Lee from the home page' }));

      await waitFor(() =>
        expect(mockSetFeatured).toHaveBeenCalledWith({
          expertProfileId: 'p-1',
          featured: false,
          source: 'search',
        })
      );
    });

    it('blocks Add at 12 and shows why, while the server stays the authority', async () => {
      render(<FeaturedExpertsWorkspace featured={twelve()} canManage />);

      await searchFor('sam');

      expect(
        screen.getByText(
          '12 of 12 featured, which is the most the home page draws from. Remove someone to add another.'
        )
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('option', { name: 'Add Sam Ng to the home page' }));
      expect(mockSetFeatured).not.toHaveBeenCalled();
    });
  });

  describe('removing from the list', () => {
    it('offers no Undo when the removed expert is not public, since featuring would be refused', async () => {
      render(<FeaturedExpertsWorkspace featured={[BEN]} canManage />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Ben Carter from the home page' }));

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          'Removed Ben Carter from the home page.',
          undefined
        )
      );
    });

    it('removes with source "list" and offers Undo that features the expert again at the top', async () => {
      const { rerender } = render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Dana Lee from the home page' }));

      await waitFor(() =>
        expect(mockSetFeatured).toHaveBeenCalledWith({
          expertProfileId: 'p-1',
          featured: false,
          source: 'list',
        })
      );
      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          'Removed Dana Lee from the home page.',
          expect.objectContaining({
            action: expect.objectContaining({ label: 'Undo', onClick: expect.any(Function) }),
          })
        )
      );
      expect(mockRefresh).toHaveBeenCalled();

      rerender(<FeaturedExpertsWorkspace featured={[SAM]} canManage />);
      expect(rowNames()).toEqual(['Sam Ng']);

      let resolveUndo: (value: { success: true; changed: true }) => void = () => undefined;
      mockSetFeatured.mockReturnValue(new Promise((resolve) => (resolveUndo = resolve)));
      const options = mockToastSuccess.mock.calls[0]?.[1] as {
        action: { onClick: () => void };
      };
      act(() => options.action.onClick());

      expect(mockSetFeatured).toHaveBeenLastCalledWith({
        expertProfileId: 'p-1',
        featured: true,
        source: 'undo',
      });
      await waitFor(() => expect(rowNames()).toEqual(['Dana Lee', 'Sam Ng']));
      await act(async () => resolveUndo({ success: true, changed: true }));
    });

    it('disables Remove and marks the row busy while an undo is in flight, and ignores a second click', async () => {
      const { rerender } = render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Dana Lee from the home page' }));
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
      rerender(<FeaturedExpertsWorkspace featured={[SAM]} canManage />);

      let resolveUndo: (value: { success: true; changed: true }) => void = () => undefined;
      mockSetFeatured.mockReturnValue(new Promise((resolve) => (resolveUndo = resolve)));
      const options = mockToastSuccess.mock.calls[0]?.[1] as {
        action: { onClick: () => void };
      };
      act(() => options.action.onClick());

      const remove = await screen.findByRole('button', {
        name: 'Remove Dana Lee from the home page',
      });
      await waitFor(() => expect(remove).toBeDisabled());
      expect(remove.closest('li')).toHaveAttribute('aria-busy', 'true');
      expect(
        screen.getByRole('button', { name: 'Remove Sam Ng from the home page' })
      ).toBeEnabled();

      fireEvent.click(remove);
      expect(mockSetFeatured).toHaveBeenCalledTimes(2);

      await act(async () => resolveUndo({ success: true, changed: true }));
      await waitFor(() => expect(remove).toBeEnabled());
      expect(remove.closest('li')).toHaveAttribute('aria-busy', 'false');
    });
  });

  describe('a change in flight from search', () => {
    it('disables that result, marks it busy and sends no second action on another select', async () => {
      let resolveAction: (value: { success: true; changed: true }) => void = () => undefined;
      mockSetFeatured.mockReturnValue(new Promise((resolve) => (resolveAction = resolve)));
      render(<FeaturedExpertsWorkspace featured={[DANA]} canManage />);

      await searchFor('sam');
      fireEvent.click(screen.getByRole('option', { name: 'Add Sam Ng to the home page' }));
      await waitFor(() => expect(mockSetFeatured).toHaveBeenCalledTimes(1));

      const sam = await screen.findByRole('option', { name: 'Remove Sam Ng from the home page' });
      await waitFor(() => expect(sam).toHaveAttribute('aria-disabled', 'true'));
      expect(sam).toHaveAttribute('aria-busy', 'true');
      expect(
        screen.getByRole('option', { name: 'Remove Dana Lee from the home page' })
      ).not.toHaveAttribute('aria-disabled', 'true');

      fireEvent.click(sam);
      expect(mockSetFeatured).toHaveBeenCalledTimes(1);

      await act(async () => resolveAction({ success: true, changed: true }));
      await waitFor(() => expect(sam).not.toHaveAttribute('aria-disabled', 'true'));
      expect(sam).toHaveAttribute('aria-busy', 'false');
    });
  });

  describe('outcomes', () => {
    it('shows an info toast and refreshes when the list had already changed', async () => {
      mockSetFeatured.mockResolvedValue({
        success: true,
        changed: false,
        message: 'Dana Lee was already off the home page.',
      });
      render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Dana Lee from the home page' }));

      await waitFor(() =>
        expect(mockToastInfo).toHaveBeenCalledWith('Dana Lee was already off the home page.')
      );
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(mockRefresh).toHaveBeenCalled();
    });

    it('toasts the server error, such as a full list, and refreshes to the saved state', async () => {
      mockSetFeatured.mockResolvedValue({
        success: false,
        code: 'pool_full',
        error: 'The list is full (12). Remove someone to add another.',
      });
      render(<FeaturedExpertsWorkspace featured={[DANA]} canManage />);

      await searchFor('sam');
      fireEvent.click(screen.getByRole('option', { name: 'Add Sam Ng to the home page' }));

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith(
          'The list is full (12). Remove someone to add another.'
        )
      );
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(mockRefresh).toHaveBeenCalled();
    });

    it('reports an unexpected throw to Sentry, toasts a calm message and refreshes', async () => {
      const boom = new Error('network');
      mockSetFeatured.mockRejectedValue(boom);
      render(<FeaturedExpertsWorkspace featured={[DANA, SAM]} canManage />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Sam Ng from the home page' }));

      await waitFor(() => expect(mockCapture).toHaveBeenCalledWith(boom));
      expect(mockToastError).toHaveBeenCalledWith(
        'Something went wrong. Check the list before trying again.'
      );
      expect(mockRefresh).toHaveBeenCalled();
    });
  });

  it('has no accessibility violations', async () => {
    render(<FeaturedExpertsWorkspace featured={[DANA, SAM, BEN]} canManage />);
    // `region` is off: the page shell supplies the landmarks.
    const results = await axe(document.body, { rules: { region: { enabled: false } } });
    expect(results).toHaveNoViolations();
  });
});
