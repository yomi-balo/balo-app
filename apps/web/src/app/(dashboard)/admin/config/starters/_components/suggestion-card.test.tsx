import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import type { StarterActions } from './starter-actions';
import { SUGGESTION } from './starters-fixtures';
import { SuggestionCard } from './suggestion-card';
import { SuggestionsSection } from './suggestions-section';

const makeActions = (): StarterActions => ({
  approve: vi.fn(),
  hide: vi.fn(),
  restore: vi.fn(),
  move: vi.fn(),
  openEdit: vi.fn(),
  openMerge: vi.fn(),
});

describe('SuggestionCard', () => {
  it('shows the fill-in text, counts and closest option', () => {
    render(
      <SuggestionCard suggestion={SUGGESTION} canManage busy={false} actions={makeActions()} />
    );
    expect(screen.getByRole('heading', { name: 'Clean up duplicate records' })).toBeInTheDocument();
    expect(screen.getByText(/Fills the box with: “We have duplicate/)).toBeInTheDocument();
    expect(screen.getByText(/4 requests from 3 companies/)).toBeInTheDocument();
    expect(screen.getByText(/Closest to “Live 2”/)).toBeInTheDocument();
  });

  it('says so when no existing option is close, and uses singular counts', () => {
    render(
      <SuggestionCard
        suggestion={{ ...SUGGESTION, closestStarterLabel: null, allTime: 1, companyCount: 1 }}
        canManage
        busy={false}
        actions={makeActions()}
      />
    );
    expect(screen.getByText(/1 request from 1 company/)).toBeInTheDocument();
    expect(screen.getByText(/Not close to any existing option/)).toBeInTheDocument();
  });

  it('renders no requests toggle when the suggestion has no requests', () => {
    render(
      <SuggestionCard
        suggestion={{ ...SUGGESTION, requests: [] }}
        canManage
        busy={false}
        actions={makeActions()}
      />
    );
    expect(screen.queryByRole('button', { name: /requests/i })).not.toBeInTheDocument();
  });

  it.each([
    ['Approve', 'approve'],
    ['Edit', 'openEdit'],
    ['Merge', 'openMerge'],
    ['Hide', 'hide'],
  ] as const)('%s calls %s with the id', (name, method) => {
    const actions = makeActions();
    render(<SuggestionCard suggestion={SUGGESTION} canManage busy={false} actions={actions} />);
    fireEvent.click(screen.getByRole('button', { name: `${name} ${SUGGESTION.label}` }));
    expect(actions[method]).toHaveBeenCalledWith('sug-1');
  });

  it('disables the staff buttons while busy', () => {
    render(<SuggestionCard suggestion={SUGGESTION} canManage busy actions={makeActions()} />);
    expect(screen.getByRole('button', { name: /Approve/ })).toBeDisabled();
  });

  it('renders no mutating control without canManage, but still lists the requests', () => {
    render(
      <SuggestionCard
        suggestion={SUGGESTION}
        canManage={false}
        busy={false}
        actions={makeActions()}
      />
    );
    expect(
      screen.queryByRole('button', { name: /Approve|Edit|Merge|Hide/ })
    ).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'See the requests' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close requests' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByRole('link', { name: 'Remove duplicate accounts' })).toHaveAttribute(
      'href',
      '/projects/req-1'
    );
    expect(screen.getByText('Harbour Freight Co, 18 Dec')).toBeInTheDocument();
  });
});

describe('SuggestionsSection', () => {
  it('explains the approval rule when there are suggestions', () => {
    render(
      <SuggestionsSection
        suggestions={[SUGGESTION]}
        canManage
        busy={false}
        actions={makeActions()}
      />
    );
    expect(screen.getByText("Clients won't see these until they're approved.")).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('invites rather than describing absence when there are none', () => {
    render(<SuggestionsSection suggestions={[]} canManage busy={false} actions={makeActions()} />);
    expect(screen.getByText(/New suggestions appear here/)).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
});
