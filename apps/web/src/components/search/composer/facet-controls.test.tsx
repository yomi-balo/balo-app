import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { SEARCH_CLEARABLE_FACETS, SEARCH_EVENTS } from '@balo/analytics/events';
import { track } from '@/lib/analytics';
import { EMPTY_FILTERS, type SearchFilters } from '@/lib/search/filters';
import type { FacetCountDTO } from '@/lib/search/search-data';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';

const { mockReplace, mockUseSearchParams } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockUseSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: vi.fn() }),
  usePathname: () => '/experts',
  useSearchParams: () => mockUseSearchParams(),
}));

vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return { ...actual, useReducedMotion: vi.fn(() => true) };
});

import { FacetControls } from './facet-controls';

const mockTrack = vi.mocked(track);

const facetCounts: {
  products: FacetCountDTO[];
  supportTypes: FacetCountDTO[];
  languages: FacetCountDTO[];
} = {
  products: [{ id: 'p1', name: 'Agentforce', count: 18 }],
  supportTypes: [{ id: 's1', name: 'Technical fix', count: 22 }],
  languages: [{ id: 'l1', name: 'English', count: 52 }],
};

const taxonomy: ProductTaxonomy = {
  groups: [{ id: 'g1', name: 'AI', items: [{ id: 'p1', name: 'Agentforce' }] }],
};

// A dense group (> DENSE_CAP=4 items) so the "+N more" button renders and the
// `product_group_expanded` analytics path can be exercised end to end.
const denseTaxonomy: ProductTaxonomy = {
  groups: [
    {
      id: 'g-platform',
      name: 'Platform',
      items: [
        { id: 'pl1', name: 'AppExchange' },
        { id: 'pl2', name: 'Heroku' },
        { id: 'pl3', name: 'Hyperforce' },
        { id: 'pl4', name: 'Salesforce Platform' },
        { id: 'pl5', name: 'Security' },
        { id: 'pl6', name: 'Shield' },
      ],
    },
  ],
};

const denseNameMap = {
  pl1: 'AppExchange',
  pl2: 'Heroku',
  pl3: 'Hyperforce',
  pl4: 'Salesforce Platform',
  pl5: 'Security',
  pl6: 'Shield',
};

function renderCommitted(overrides: Partial<SearchFilters> = {}, hasResults = true) {
  return render(
    <FacetControls
      mode="committed"
      taxonomy={taxonomy}
      facetCounts={facetCounts}
      productNameMap={{ p1: 'Agentforce' }}
      filters={{ ...EMPTY_FILTERS, ...overrides }}
      hasResults={hasResults}
      refineSurface="rail"
      productSurface="rail"
    />
  );
}

function renderPending(onPendingChange: (next: SearchFilters) => void) {
  return render(
    <FacetControls
      mode="pending"
      taxonomy={taxonomy}
      facetCounts={facetCounts}
      productNameMap={{ p1: 'Agentforce' }}
      filters={EMPTY_FILTERS}
      onPendingChange={onPendingChange}
      productSurface="sheet"
      inSheet
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mockUseSearchParams.mockReturnValue(new URLSearchParams());
  window.scrollTo = vi.fn();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('FacetControls — committed mode', () => {
  it('writes a support-type toggle to the URL (debounced)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted();
    await user.click(screen.getByRole('button', { name: 'Technical fix' }));
    vi.advanceTimersByTime(500);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace.mock.calls[0]![0]).toContain('supportTypes=s1');
  });

  it('maps the "Any time" pill to a cleared timeframe param', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('timeframe=week'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ timeframe: 'week' });
    await user.click(screen.getByRole('button', { name: 'Any time' }));
    vi.advanceTimersByTime(500);
    expect(mockReplace).toHaveBeenCalledWith('/experts', { scroll: false });
  });

  it('renders the rate range slider with two thumbs', () => {
    renderCommitted();
    expect(screen.getAllByRole('slider')).toHaveLength(2);
  });

  it('paints the support pill selected INSTANTLY — before the 500ms debounced commit', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted();
    const pill = screen.getByRole('button', { name: 'Technical fix' });
    expect(pill).toHaveAttribute('aria-pressed', 'false');
    await user.click(pill);
    // No timer advance past 0 — the optimistic mirror has already flipped it on.
    vi.advanceTimersByTime(0);
    expect(pill).toHaveAttribute('aria-pressed', 'true');
    // …and the URL commit has NOT fired yet (still inside the debounce window).
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('paints a product chip selected instantly in the rail selector', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted();
    await user.click(screen.getByRole('button', { name: /Products/ }));
    const chip = screen.getByRole('button', { name: 'Agentforce' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    await user.click(chip);
    vi.advanceTimersByTime(0);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('clears all selected products in a SINGLE debounced navigation', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('products=pl1&products=pl2'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <FacetControls
        mode="committed"
        taxonomy={denseTaxonomy}
        facetCounts={facetCounts}
        productNameMap={denseNameMap}
        filters={{ ...EMPTY_FILTERS, products: ['pl1', 'pl2'] }}
        hasResults
        refineSurface="rail"
        productSurface="rail"
      />
    );
    await user.click(screen.getByRole('button', { name: /Products/ }));
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    vi.advanceTimersByTime(500);
    // Two products removed, but only ONE router.replace (buffered single commit).
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace.mock.calls[0]![0]).not.toContain('products=');
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.COMPOSER_CLEARED, { surface: 'rail' });
  });
});

describe('FacetControls — pending mode', () => {
  it('reports a support toggle via onPendingChange and never writes the URL', async () => {
    const onPendingChange = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPending(onPendingChange);
    await user.click(screen.getByRole('button', { name: 'Technical fix' }));
    expect(onPendingChange).toHaveBeenCalledWith(expect.objectContaining({ supportTypes: ['s1'] }));
    vi.advanceTimersByTime(500);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('reports a timeframe pill via onPendingChange (Any time → null)', async () => {
    const onPendingChange = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPending(onPendingChange);
    await user.click(screen.getByRole('button', { name: 'This week' }));
    expect(onPendingChange).toHaveBeenCalledWith(expect.objectContaining({ timeframe: 'week' }));
  });
});

describe('FacetControls — Languages section', () => {
  function renderWithLanguages(languages: FacetCountDTO[]) {
    return render(
      <FacetControls
        mode="committed"
        taxonomy={taxonomy}
        facetCounts={{ ...facetCounts, languages }}
        productNameMap={{ p1: 'Agentforce' }}
        filters={EMPTY_FILTERS}
        hasResults
        refineSurface="rail"
        productSurface="rail"
      />
    );
  }

  it('offers exactly the languages the results carry', () => {
    renderWithLanguages([
      { id: 'l1', name: 'English', count: 3 },
      { id: 'l2', name: 'Polish', count: 1 },
    ]);
    const group = screen.getByRole('group', { name: 'Languages' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['English', 'Polish']);
  });

  it('hides the section when the results offer no language to filter by', () => {
    renderWithLanguages([]);
    expect(screen.queryByText('Languages')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Languages' })).not.toBeInTheDocument();
  });
});

describe('FacetControls — per-section Clear', () => {
  it('shows no Clear control when nothing is selected', () => {
    renderCommitted();
    expect(screen.queryByRole('button', { name: /^Clear / })).not.toBeInTheDocument();
  });

  it('clears only Type of help, keeping languages, and resets the page', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('supportTypes=s1&languages=l1&page=3'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ supportTypes: ['s1'], languages: ['l1'] });
    expect(screen.getByRole('button', { name: 'Clear Languages' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear Type of help' }));
    // Painted unselected before the debounce.
    vi.advanceTimersByTime(0);
    expect(screen.getByRole('button', { name: 'Technical fix' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(mockReplace).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    const url = mockReplace.mock.calls[0]![0] as string;
    expect(url).not.toContain('supportTypes');
    expect(url).toContain('languages=l1');
    expect(url).not.toContain('page=');
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.FACET_CLEARED, {
      facet: 'support_types',
      surface: 'rail',
    });
  });

  it('clears the timeframe', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('timeframe=week'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ timeframe: 'week' });
    await user.click(screen.getByRole('button', { name: 'Clear Availability' }));
    vi.advanceTimersByTime(500);
    expect(mockReplace).toHaveBeenCalledWith('/experts', { scroll: false });
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.FACET_CLEARED, {
      facet: 'timeframe',
      surface: 'rail',
    });
  });

  it('clears the rate range', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('rateMin=2'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ rateMinDollars: 2 });
    await user.click(screen.getByRole('button', { name: 'Clear Rate' }));
    vi.advanceTimersByTime(500);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace.mock.calls[0]![0]).not.toContain('rateMin');
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.FACET_CLEARED, {
      facet: 'rate',
      surface: 'rail',
    });
  });

  it('announces the cleared facet in a polite status region', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('languages=l1'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ languages: ['l1'] });
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: 'Clear Languages' }));
    expect(status).toHaveTextContent('Languages filter cleared');
  });

  it('moves focus to the section heading after Clear so the keyboard position is kept', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('languages=l1'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderCommitted({ languages: ['l1'] });
    await user.click(screen.getByRole('button', { name: 'Clear Languages' }));
    expect(document.activeElement).toHaveClass('focus-visible:ring-2');
    expect(document.activeElement).toHaveTextContent('Languages');
  });

  it('has a Clear control for every clearable facet', () => {
    mockUseSearchParams.mockReturnValue(
      new URLSearchParams('supportTypes=s1&timeframe=week&rateMin=2&languages=l1')
    );
    renderCommitted({
      supportTypes: ['s1'],
      timeframe: 'week',
      rateMinDollars: 2,
      languages: ['l1'],
    });
    expect(screen.getAllByRole('button', { name: /^Clear (?!all)/ })).toHaveLength(
      SEARCH_CLEARABLE_FACETS.length
    );
  });

  it('shows Clear for a selected support type absent from the facet counts', () => {
    renderCommitted({ supportTypes: ['gone'] });
    expect(screen.getByRole('button', { name: 'Clear Type of help' })).toBeInTheDocument();
  });

  it('in pending mode lifts the cleared facet and never writes the URL', async () => {
    const onPendingChange = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <FacetControls
        mode="pending"
        taxonomy={taxonomy}
        facetCounts={facetCounts}
        productNameMap={{ p1: 'Agentforce' }}
        filters={{ ...EMPTY_FILTERS, languages: ['l1'], supportTypes: ['s1'] }}
        onPendingChange={onPendingChange}
        productSurface="sheet"
        inSheet
      />
    );
    await user.click(screen.getByRole('button', { name: 'Clear Languages' }));
    expect(onPendingChange).toHaveBeenCalledWith(
      expect.objectContaining({ languages: [], supportTypes: ['s1'] })
    );
    vi.advanceTimersByTime(500);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.FACET_CLEARED, {
      facet: 'languages',
      surface: 'sheet',
    });
  });
});

describe('FacetControls — ProductSelector analytics wiring', () => {
  function renderDenseCommitted() {
    return render(
      <FacetControls
        mode="committed"
        taxonomy={denseTaxonomy}
        facetCounts={facetCounts}
        productNameMap={denseNameMap}
        filters={EMPTY_FILTERS}
        hasResults
        refineSurface="rail"
        productSurface="rail"
      />
    );
  }

  it('fires search_product_selector_opened (surface rail) when the rail selector expands', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderDenseCommitted();
    await user.click(screen.getByRole('button', { name: /Products/ }));
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.PRODUCT_SELECTOR_OPENED, {
      surface: 'rail',
    });
  });

  it('fires search_product_selector_searched (debounced) when the browse box receives input', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderDenseCommitted();
    await user.click(screen.getByRole('button', { name: /Products/ }));
    await user.type(screen.getByRole('textbox', { name: /Search products/i }), 'sec');
    vi.advanceTimersByTime(400);
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.PRODUCT_SELECTOR_SEARCHED, {
      had_results: true,
    });
  });

  it('fires search_product_group_expanded with the group name on "+N more"', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderDenseCommitted();
    await user.click(screen.getByRole('button', { name: /Products/ }));
    await user.click(screen.getByRole('button', { name: /2 more/ }));
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.PRODUCT_GROUP_EXPANDED, {
      group: 'Platform',
    });
  });

  it('fires search_composer_cleared with surface sheet on the in-sheet (pending) clear-all', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <FacetControls
        mode="pending"
        taxonomy={denseTaxonomy}
        facetCounts={facetCounts}
        productNameMap={denseNameMap}
        filters={{ ...EMPTY_FILTERS, products: ['pl1'] }}
        onPendingChange={vi.fn()}
        productSurface="sheet"
        inSheet
      />
    );
    // Tokens tray "Clear all" is visible because a product is selected.
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(mockTrack).toHaveBeenCalledWith(SEARCH_EVENTS.COMPOSER_CLEARED, { surface: 'sheet' });
  });
});
