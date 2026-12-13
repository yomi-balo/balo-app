import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import type { LookupSelection } from '../_lib/lookup-view';
import { LookupDrillIn } from './lookup-drill-in';

const { mockAction, mockTimelineAction, mockFollowUpsAction } = vi.hoisted(() => ({
  mockAction: vi.fn(),
  mockTimelineAction: vi.fn(),
  mockFollowUpsAction: vi.fn(),
}));
vi.mock('../_actions/fetch-lookup-follow-ups', () => ({
  fetchLookupFollowUpsAction: mockFollowUpsAction,
}));
vi.mock('../_actions/fetch-lookup-money-block', () => ({
  fetchLookupMoneyBlockAction: mockAction,
}));
vi.mock('../_actions/fetch-lookup-timeline', () => ({
  fetchLookupTimelineAction: mockTimelineAction,
}));

beforeEach(() => {
  mockAction.mockClear();
  mockTimelineAction.mockClear();
  mockFollowUpsAction.mockReset();
  mockFollowUpsAction.mockReturnValue(new Promise(() => {}));
  // Never resolves by default — most tests here assert on the header/Open-link matrix, not the
  // Timeline section's own fetch lifecycle (covered by lookup-timeline-section.test.tsx), so a
  // pending promise avoids an unrelated post-test state update warning.
  mockTimelineAction.mockReturnValue(new Promise(() => {}));
});

function selection(
  overrides: Partial<LookupSelection> & Pick<LookupSelection, 'type' | 'id'>
): LookupSelection {
  return {
    key: `${overrides.type}:${overrides.id}`,
    title: 'Title',
    sub: 'Sub line',
    publicExpertUsername: null,
    engagementType: null,
    expertApplicationReviewable: null,
    expertIdentityState: null,
    via: 'search',
    ...overrides,
  };
}

describe('LookupDrillIn — the Open-link matrix', () => {
  it('project_request always renders Open, linking to /projects/{id}', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'project_request', id: 'r1' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: /open/i })).toHaveAttribute('href', '/projects/r1');
  });

  it('a published expert renders Open, linking to /experts/{username}', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x1', publicExpertUsername: 'priya' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: /open/i })).toHaveAttribute('href', '/experts/priya');
  });

  it('an unpublished expert renders no Open link and the not-public copy', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'expert', id: 'x2' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('link', { name: /open/i })).not.toBeInTheDocument();
    expect(screen.getByText(/isn't public yet/i)).toBeInTheDocument();
  });

  it('F12 — an expert opened FROM RECENT renders no Open link, even with a live profile, and says why', () => {
    render(
      <LookupDrillIn
        selection={selection({
          type: 'expert',
          id: 'x1',
          publicExpertUsername: null,
          via: 'recent',
        })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: /open/i })).not.toBeInTheDocument();
    expect(screen.getByText(/recent links can go stale/i)).toBeInTheDocument();
  });

  it.each(['user', 'company', 'agency'] as const)(
    '%s renders no Open link and the no-page copy',
    (type) => {
      render(<LookupDrillIn selection={selection({ type, id: 'z1' })} onTabSelect={vi.fn()} />);
      expect(screen.queryByRole('link', { name: /open/i })).not.toBeInTheDocument();
      expect(screen.getByText(/there's no .* page yet/i)).toBeInTheDocument();
    }
  );

  it('credit_session renders no Open link and the receipt-is-client-view copy', () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: /open/i })).not.toBeInTheDocument();
    expect(screen.getByText(/the receipt is the client's own view/i)).toBeInTheDocument();
  });

  it('a PROJECT engagement renders Open, linking to /engagements/{id} (BAL-555 C1)', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'engagement', id: 'e1', engagementType: 'project' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: /open/i })).toHaveAttribute('href', '/engagements/e1');
  });

  it('a CASE engagement renders no Open link and the no-staff-page copy (BAL-555 C1 — no admin lens)', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'engagement', id: 'e2', engagementType: 'case' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: /open/i })).not.toBeInTheDocument();
    expect(screen.getByText(/no staff page for a case/i)).toBeInTheDocument();
  });

  it('mounts the Money section only for credit_session', () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('tab', { name: 'Money' })).toBeInTheDocument();
  });

  it('does not render a Money tab for any other type', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'company', id: 'co1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('tab', { name: 'Money' })).not.toBeInTheDocument();
    expect(mockAction).not.toHaveBeenCalled();
  });

  it('renders no tab or tablist element for a single-tab type (labelled section, not a tab bar)', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'company', id: 'co1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it.each(['company', 'agency'] as const)('BAL-594 — a %s renders a Domains link', (type) => {
    render(<LookupDrillIn selection={selection({ type, id: 'p1' })} onTabSelect={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Domains' })).toHaveAttribute(
      'href',
      `/admin/domains/${type}/p1`
    );
  });

  it('BAL-594 — a user renders no Domains link', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'user', id: 'u1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('link', { name: 'Domains' })).not.toBeInTheDocument();
  });

  it.each(['company', 'agency'] as const)('BAL-691 — a %s renders an Ownership link', (type) => {
    render(<LookupDrillIn selection={selection({ type, id: 'p1' })} onTabSelect={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Ownership' })).toHaveAttribute(
      'href',
      `/admin/ownership/${type}/p1`
    );
  });

  it('BAL-691 — a user renders no Ownership link', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'user', id: 'u1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('link', { name: 'Ownership' })).not.toBeInTheDocument();
  });

  it('BAL-630 — a company renders a Company details link', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'company', id: 'co1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.getByRole('link', { name: 'Company details' })).toHaveAttribute(
      'href',
      '/admin/companies/co1'
    );
  });

  it('BAL-630 — an agency renders no Company details link', () => {
    render(
      <LookupDrillIn selection={selection({ type: 'agency', id: 'ag1' })} onTabSelect={vi.fn()} />
    );
    expect(screen.queryByRole('link', { name: 'Company details' })).not.toBeInTheDocument();
  });

  it('BAL-593 — a reviewable expert application renders an Application link alongside Open when public', () => {
    render(
      <LookupDrillIn
        selection={selection({
          type: 'expert',
          id: 'x1',
          publicExpertUsername: 'priya',
          expertApplicationReviewable: true,
        })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: /open/i })).toHaveAttribute('href', '/experts/priya');
    expect(screen.getByRole('link', { name: /application/i })).toHaveAttribute(
      'href',
      '/admin/applications/x1'
    );
  });

  it('BAL-593 — an unpublished but reviewable expert application renders only the Application link', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x2', expertApplicationReviewable: true })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: /^open$/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /application/i })).toHaveAttribute(
      'href',
      '/admin/applications/x2'
    );
  });

  it('BAL-593 — an expert with no reviewability signal renders no Application link', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x3', expertApplicationReviewable: null })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: /application/i })).not.toBeInTheDocument();
  });

  it('BAL-692 — a dormant expert renders a Dormant profile link and the dormant no-page line', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x9', expertIdentityState: 'dormant' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: 'Dormant profile' })).toHaveAttribute(
      'href',
      '/admin/expert-identity/x9'
    );
    expect(
      screen.getByText('This profile is dormant, so there’s no public page to open.')
    ).toBeInTheDocument();
  });

  it('BAL-692 — an unfinished expert gets the link but keeps the not-public-yet line', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x8', expertIdentityState: 'unfinished' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('link', { name: 'Dormant profile' })).toHaveAttribute(
      'href',
      '/admin/expert-identity/x8'
    );
    expect(screen.getByText(/isn't public yet/)).toBeInTheDocument();
  });

  it('BAL-692 — an expert with no identity state renders no Dormant profile link', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'expert', id: 'x7', expertIdentityState: null })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('link', { name: 'Dormant profile' })).not.toBeInTheDocument();
  });

  it('BAL-692 — a Recent dormant expert keeps the stale-link line, ahead of the dormant line', () => {
    render(
      <LookupDrillIn
        selection={selection({
          type: 'expert',
          id: 'x6',
          via: 'recent',
          expertIdentityState: 'dormant',
        })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByText(/Recent links can go stale/)).toBeInTheDocument();
  });

  it('renders the type eyebrow and title', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'user', id: 'u1', title: 'Dana Whitfield' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByText('User')).toBeInTheDocument();
    expect(screen.getByText('Dana Whitfield')).toBeInTheDocument();
  });
});

describe('LookupDrillIn — the tab shell (C2)', () => {
  it('a credit session renders role="tablist" with exactly two tabs', () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
  });

  it('BAL-555 fix round F3 — the visible tabpanel is labelled by its matching tab id', () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );
    const panel = screen.getByRole('tabpanel');
    const timelineTab = screen.getByRole('tab', { name: 'Timeline' });
    expect(panel).toHaveAttribute('id', 'lookup-drill-in-panel-timeline');
    expect(panel).toHaveAttribute('aria-labelledby', 'lookup-drill-in-tab-timeline');
    expect(timelineTab).toHaveAttribute('id', 'lookup-drill-in-tab-timeline');
  });

  it('switching to the Money tab shows the money panel and calls onTabSelect', async () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    const onTabSelect = vi.fn();
    const user = userEvent.setup();
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={onTabSelect}
      />
    );

    await user.click(screen.getByRole('tab', { name: 'Money' }));
    expect(onTabSelect).toHaveBeenCalledWith('money');
    await waitFor(() => expect(mockAction).toHaveBeenCalledWith('s1'));
  });

  it('BAL-555 fix round F2 — paging state survives a tab round-trip (Timeline stays mounted, hidden)', async () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    mockTimelineAction.mockReset();
    mockTimelineAction.mockResolvedValueOnce({
      ok: true,
      entries: [
        {
          id: 'newer',
          action: 'engagement.accepted',
          summary: 'Delivery accepted',
          occurredAtIso: '2026-02-01T00:00:00.000Z',
          instantKey: '2026-02-01 00:00:00.000000+00',
        },
      ],
      hasEarlier: true,
      earlier: { createdAtPrecise: '2026-02-01 00:00:00.000000+00', seq: 5 },
    });
    const user = userEvent.setup();
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('Delivery accepted')).toBeInTheDocument());

    mockTimelineAction.mockResolvedValueOnce({
      ok: true,
      entries: [
        {
          id: 'older',
          action: 'engagement.created',
          summary: 'Project created',
          occurredAtIso: '2026-01-01T00:00:00.000Z',
          instantKey: '2026-01-01 00:00:00.000000+00',
        },
      ],
      hasEarlier: false,
      earlier: null,
    });
    await user.click(screen.getByRole('button', { name: /load earlier/i }));
    await waitFor(() => expect(screen.getByText('Project created')).toBeInTheDocument());
    expect(mockTimelineAction).toHaveBeenCalledTimes(2);

    // Switch away to Money, then back to Timeline.
    await user.click(screen.getByRole('tab', { name: 'Money' }));
    await user.click(screen.getByRole('tab', { name: 'Timeline' }));

    // The already-loaded page is still there, with no additional fetch — a remount would have
    // both dropped the older row and refired the effect for page 1.
    expect(screen.getByText('Delivery accepted')).toBeInTheDocument();
    expect(screen.getByText('Project created')).toBeInTheDocument();
    expect(mockTimelineAction).toHaveBeenCalledTimes(2);
  });

  it.each(['company', 'agency'] as const)(
    '%s renders no tablist and the Timeline section directly',
    async (type) => {
      render(<LookupDrillIn selection={selection({ type, id: 'z1' })} onTabSelect={vi.fn()} />);
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      await waitFor(() => expect(mockTimelineAction).toHaveBeenCalled());
      expect(mockFollowUpsAction).not.toHaveBeenCalled();
    }
  );

  it.each(['user', 'expert', 'project_request', 'engagement'] as const)(
    'BAL-666 — %s renders exactly a Timeline tab and a Follow-ups tab',
    (type) => {
      render(<LookupDrillIn selection={selection({ type, id: 'z1' })} onTabSelect={vi.fn()} />);
      expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
        'Timeline',
        'Follow-ups',
      ]);
      expect(screen.queryByRole('tab', { name: 'Money' })).not.toBeInTheDocument();
    }
  );

  it('BAL-666 — a credit session still has Timeline and Money, never Follow-ups', () => {
    render(
      <LookupDrillIn
        selection={selection({ type: 'credit_session', id: 's1' })}
        onTabSelect={vi.fn()}
      />
    );
    expect(screen.queryByRole('tab', { name: 'Follow-ups' })).not.toBeInTheDocument();
  });

  it('BAL-666 — the Follow-ups panel mounts only once visited, then stays mounted hidden', async () => {
    const user = userEvent.setup();
    const onTabSelect = vi.fn();
    mockFollowUpsAction.mockResolvedValue({
      ok: true,
      view: {
        lens: 'person',
        subjectFirstName: 'Dana',
        origin: null,
        engagementWithoutRequest: false,
        limit: null,
        now: [],
        earlier: [],
      },
    });
    render(
      <LookupDrillIn selection={selection({ type: 'user', id: 'u1' })} onTabSelect={onTabSelect} />
    );
    expect(mockFollowUpsAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole('tab', { name: 'Follow-ups' }));
    expect(onTabSelect).toHaveBeenCalledWith('follow_ups');
    expect(mockFollowUpsAction).toHaveBeenCalledWith({ type: 'user', id: 'u1' });
    expect(await screen.findByText('Nothing is waiting on Dana')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Timeline' }));
    expect(screen.getByText('Nothing is waiting on Dana', { exact: false })).not.toBeVisible();
    expect(mockFollowUpsAction).toHaveBeenCalledTimes(1);
  });

  it('BAL-666 — a Follow-ups fetch failure renders through the shared retry notice', async () => {
    const user = userEvent.setup();
    mockFollowUpsAction.mockResolvedValue({ ok: false, reason: 'unavailable' });
    render(
      <LookupDrillIn selection={selection({ type: 'expert', id: 'x1' })} onTabSelect={vi.fn()} />
    );
    await user.click(screen.getByRole('tab', { name: 'Follow-ups' }));
    expect(await screen.findByText('Follow-ups could not be loaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
