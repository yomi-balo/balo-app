import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockSearch, mockCapture } = vi.hoisted(() => ({
  mockSearch: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('../_actions/search-home-featuring-candidates', () => ({
  searchHomeFeaturingCandidatesAction: (...a: unknown[]) => mockSearch(...a),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { FeaturedExpertSearch } from './featured-expert-search';
import type { FeaturingSearchResultDto } from '../_lib/featured-experts-types';

const DANA: FeaturingSearchResultDto = {
  expertProfileId: 'p-1',
  username: 'dana-lee',
  name: 'Dana Lee',
  headline: 'Agentforce architect',
  countryCode: 'AU',
  avatarUrl: 'https://cdn.example.com/dana.png',
};
const SAM: FeaturingSearchResultDto = {
  expertProfileId: 'p-2',
  username: 'sam-ng',
  name: 'Sam Ng',
  headline: 'Data Cloud specialist',
  countryCode: null,
  avatarUrl: null,
};

interface Overrides {
  featuredIds?: ReadonlySet<string>;
  full?: boolean;
  pendingIds?: ReadonlySet<string>;
}

function renderSearch(overrides: Overrides = {}) {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <FeaturedExpertSearch
      featuredIds={overrides.featuredIds ?? new Set()}
      full={overrides.full ?? false}
      pendingIds={overrides.pendingIds ?? new Set()}
      onAdd={onAdd}
      onRemove={onRemove}
    />
  );
  return { ...view, onAdd, onRemove };
}

function input(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Search approved experts to feature' });
}

async function typeAndSettle(value: string): Promise<void> {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  mockSearch.mockResolvedValue({ success: true, results: [DANA, SAM] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('FeaturedExpertSearch', () => {
  it('shows the ticket placeholder and requests nothing for an empty query', async () => {
    renderSearch();

    expect(input()).toHaveAttribute('placeholder', 'Search approved experts by name or headline');
    expect(input()).toHaveAttribute('maxlength', '80');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('debounces a burst of keystrokes into one request for the trimmed query', async () => {
    renderSearch();

    fireEvent.change(input(), { target: { value: 'd' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(input(), { target: { value: 'da' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(mockSearch).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: '  dan ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch).toHaveBeenCalledWith({ query: 'dan' });
  });

  it('lists results with Add, a country badge and a No photo flag', async () => {
    renderSearch();

    await typeAndSettle('a');

    const dana = await screen.findByRole('option', { name: 'Add Dana Lee to the home page' });
    expect(dana).toHaveTextContent('AU');
    expect(dana).toHaveTextContent('+ Add');
    const sam = screen.getByRole('option', { name: 'Add Sam Ng to the home page' });
    expect(sam).toHaveTextContent('No photo');
  });

  it('highlights the first case-insensitive match in the name and headline', async () => {
    renderSearch();

    await typeAndSettle('AGENT');

    await screen.findByRole('option', { name: 'Add Dana Lee to the home page' });
    expect(document.querySelector('mark')?.textContent).toBe('Agent');
  });

  it('shows a featured result with a Featured mark and Remove', async () => {
    renderSearch({ featuredIds: new Set(['p-1']) });

    await typeAndSettle('a');

    const dana = await screen.findByRole('option', { name: 'Remove Dana Lee from the home page' });
    expect(dana).toHaveTextContent('Featured');
    expect(dana).toHaveTextContent('Remove');
  });

  it('says so when nothing matches, quoting the trimmed query', async () => {
    mockSearch.mockResolvedValue({ success: true, results: [] });
    renderSearch();

    await typeAndSettle(' zzz ');

    expect(
      await screen.findByText(
        'No approved expert matches “zzz”. Experts appear here once they are approved and visible in search.'
      )
    ).toBeInTheDocument();
  });

  it('keeps the no-match message, and requests nothing more, when only whitespace is added', async () => {
    mockSearch.mockResolvedValue({ success: true, results: [] });
    renderSearch();
    await typeAndSettle('zz');
    await screen.findByText(/No approved expert matches “zz”/);

    await typeAndSettle('zz ');

    expect(screen.getByText(/No approved expert matches “zz”/)).toBeInTheDocument();
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(mockSearch).toHaveBeenCalledTimes(1);
  });

  it('announces Searching… in a status region and marks the list busy while loading', async () => {
    mockSearch.mockReturnValue(new Promise(() => undefined));
    renderSearch();

    await typeAndSettle('zz');

    expect(await screen.findByRole('status')).toHaveTextContent('Searching…');
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows the action error inline when the search is refused', async () => {
    mockSearch.mockResolvedValue({ success: false, error: 'You do not have permission.' });
    renderSearch();

    await typeAndSettle('a');

    expect(await screen.findByText('You do not have permission.')).toBeInTheDocument();
  });

  it('reports a thrown search to Sentry and shows calm copy', async () => {
    const boom = new Error('network');
    mockSearch.mockRejectedValue(boom);
    renderSearch();

    await typeAndSettle('a');

    expect(
      await screen.findByText("Search isn't working right now. Try again in a moment.")
    ).toBeInTheDocument();
    expect(mockCapture).toHaveBeenCalledWith(boom);
  });

  it('drops a slower earlier response so it cannot overwrite a later one', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    mockSearch
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce({ success: true, results: [SAM] });
    renderSearch();

    await typeAndSettle('first');
    await typeAndSettle('second');
    await screen.findByRole('option', { name: 'Add Sam Ng to the home page' });
    await act(async () => {
      resolveFirst({ success: true, results: [DANA] });
    });

    expect(screen.getByRole('option', { name: 'Add Sam Ng to the home page' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Add Dana Lee to the home page' })).toBeNull();
  });

  it('adds on click and keeps the list open', async () => {
    const { onAdd } = renderSearch();
    await typeAndSettle('a');

    fireEvent.click(await screen.findByRole('option', { name: 'Add Sam Ng to the home page' }));

    expect(onAdd).toHaveBeenCalledWith({ ...SAM, isPublic: true });
    expect(
      screen.getByRole('option', { name: 'Add Dana Lee to the home page' })
    ).toBeInTheDocument();
  });

  it('removes a featured result on click', async () => {
    const { onAdd, onRemove } = renderSearch({ featuredIds: new Set(['p-1']) });
    await typeAndSettle('a');

    fireEvent.click(
      await screen.findByRole('option', { name: 'Remove Dana Lee from the home page' })
    );

    expect(onRemove).toHaveBeenCalledWith({ ...DANA, isPublic: true });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('explains the cap and refuses to add when full, but still lets staff remove', async () => {
    const { onAdd, onRemove } = renderSearch({ full: true, featuredIds: new Set(['p-1']) });
    await typeAndSettle('a');

    expect(
      await screen.findByText(
        '12 of 12 featured, which is the most the home page draws from. Remove someone to add another.'
      )
    ).toBeInTheDocument();
    const dana = screen.getByRole('option', { name: 'Remove Dana Lee from the home page' });
    const sam = screen.getByRole('option', { name: 'Add Sam Ng to the home page' });
    expect(sam).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(dana).toHaveAttribute('aria-selected', 'true'));

    // The blocked Add is skipped by the arrows, so Enter can never reach it.
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(sam).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(sam);
    expect(onAdd).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();

    fireEvent.click(dana);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('ignores a select while that expert has a change in flight', async () => {
    const { onAdd } = renderSearch({ pendingIds: new Set(['p-2']) });
    await typeAndSettle('a');

    fireEvent.click(await screen.findByRole('option', { name: 'Add Sam Ng to the home page' }));

    expect(onAdd).not.toHaveBeenCalled();
  });

  it('moves the active row with the arrows and acts on it with Enter', async () => {
    const { onAdd } = renderSearch();
    await typeAndSettle('a');
    const dana = await screen.findByRole('option', { name: 'Add Dana Lee to the home page' });
    const sam = screen.getByRole('option', { name: 'Add Sam Ng to the home page' });
    await waitFor(() => expect(dana).toHaveAttribute('aria-selected', 'true'));

    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    await waitFor(() => expect(sam).toHaveAttribute('aria-selected', 'true'));
    expect(dana).toHaveAttribute('aria-selected', 'false');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    await waitFor(() => expect(dana).toHaveAttribute('aria-selected', 'true'));
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    await waitFor(() => expect(sam).toHaveAttribute('aria-selected', 'true'));
    fireEvent.keyDown(input(), { key: 'Enter' });

    expect(onAdd).toHaveBeenCalledWith({ ...SAM, isPublic: true });
  });

  it('removes the active featured row with Enter', async () => {
    const { onRemove } = renderSearch({ featuredIds: new Set(['p-1']) });
    await typeAndSettle('a');
    const dana = await screen.findByRole('option', { name: 'Remove Dana Lee from the home page' });
    await waitFor(() => expect(dana).toHaveAttribute('aria-selected', 'true'));

    fireEvent.keyDown(input(), { key: 'Enter' });

    expect(onRemove).toHaveBeenCalledWith({ ...DANA, isPublic: true });
  });

  it('clears the query on the first Escape, closing the list, and stays closed on the second', async () => {
    renderSearch();
    await typeAndSettle('a');
    await screen.findByRole('listbox');

    fireEvent.keyDown(input(), { key: 'Escape' });

    expect(input()).toHaveValue('');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  describe('accessibility', () => {
    // `region` is off: the page shell supplies the landmarks.
    async function expectNoViolations(): Promise<void> {
      expect(
        await axe(document.body, { rules: { region: { enabled: false } } })
      ).toHaveNoViolations();
    }

    it('has no violations with results open', async () => {
      renderSearch({ featuredIds: new Set(['p-1']) });
      await typeAndSettle('a');
      await screen.findByRole('option', { name: 'Remove Dana Lee from the home page' });

      await expectNoViolations();
    });

    it('has no violations with the empty listbox closed', async () => {
      renderSearch();

      await expectNoViolations();
    });

    it('has no violations on the no-match message beside an empty listbox', async () => {
      mockSearch.mockResolvedValue({ success: true, results: [] });
      renderSearch();
      await typeAndSettle('zzz');
      await screen.findByText(/No approved expert matches/);

      expect(screen.queryAllByRole('option')).toHaveLength(0);
      await expectNoViolations();
    });

    it('has no violations while Searching…', async () => {
      mockSearch.mockReturnValue(new Promise(() => undefined));
      renderSearch();
      await typeAndSettle('zz');
      await screen.findByText('Searching…');

      await expectNoViolations();
    });

    it('has no violations on the full note with results', async () => {
      renderSearch({ full: true, featuredIds: new Set(['p-1']) });
      await typeAndSettle('a');
      await screen.findByRole('note');
      await screen.findByRole('option', { name: 'Add Sam Ng to the home page' });

      await expectNoViolations();
    });

    it('has no violations on the error message', async () => {
      mockSearch.mockResolvedValue({ success: false, error: 'You do not have permission.' });
      renderSearch();
      await typeAndSettle('a');
      await screen.findByRole('alert');

      await expectNoViolations();
    });
  });
});
