import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import type { SessionUser } from '@/lib/auth/session';
import type { AgencyDashboardView } from '../_lib/load-agency-dashboard';

const mockLoadAgencyDashboard = vi.fn();
vi.mock('../_lib/load-agency-dashboard', () => ({
  loadAgencyDashboard: (...args: unknown[]) => mockLoadAgencyDashboard(...args),
}));

import { log } from '@/lib/logging';
import { AgencyDashboard, AgencyDashboardSkeleton, AgencyDashboardSlot } from './agency-dashboard';

const MANAGER: AgencyDashboardView = {
  firstName: 'Elena',
  agencyName: 'Cloudline Partners',
  domain: 'cloudline.example',
  manages: true,
  managesBilling: true,
  memberCount: 4,
  approvedCount: 1,
  inReviewCount: 2,
  waitingInviteCount: 0,
  firstApprovedName: 'Sam Ortiz',
  liveProjectCount: 0,
  hasPayoutDetails: false,
  ownApplication: 'none',
  canOpenProjects: true,
};

const MEMBER: AgencyDashboardView = {
  ...MANAGER,
  manages: false,
  managesBilling: false,
};

const USER = { id: 'user-1' } as SessionUser;

function hrefOf(name: string | RegExp): string | null {
  return screen.getByRole('link', { name }).getAttribute('href');
}

describe('AgencyDashboard — manager (BAL-699)', () => {
  it('welcomes the manager and names the agency', () => {
    render(<AgencyDashboard view={MANAGER} />);
    expect(screen.getByRole('heading', { name: 'Welcome back, Elena' })).toBeInTheDocument();
    expect(screen.getByText('Cloudline Partners on Balo')).toBeInTheDocument();
  });

  it('lists the three set-up steps until payout details exist, with the details action open', () => {
    render(<AgencyDashboard view={MANAGER} />);
    const card = screen.getByRole('region', { name: 'Get Cloudline Partners ready' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(3);
    expect(
      within(card).getByText('Sam Ortiz @ Cloudline Partners was approved.')
    ).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Add details' })).toHaveAttribute(
      'href',
      '/expert/settings?tab=payouts'
    );
    expect(within(card).getByRole('link', { name: 'Invite' })).toHaveAttribute(
      'href',
      '/expert/settings?tab=team'
    );
  });

  it('hides the set-up list once payout details exist, keeping the tiles', () => {
    render(<AgencyDashboard view={{ ...MANAGER, hasPayoutDetails: true }} />);
    expect(screen.queryByRole('region', { name: /ready/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payout details' })).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByText('Balo pays earnings here.')).toBeInTheDocument();
  });

  it('shows the team, projects and payout tiles with their links', () => {
    render(<AgencyDashboard view={{ ...MANAGER, liveProjectCount: 2 }} />);
    expect(screen.getByText('1 approved expert, 2 in review')).toBeInTheDocument();
    expect(screen.getByText('Delivered by your experts')).toBeInTheDocument();
    expect(screen.getByText('Needed now')).toBeInTheDocument();
    expect(hrefOf('Team')).toBe('/expert/settings?tab=team');
    expect(hrefOf('Agency view')).toBe('/projects');
    expect(hrefOf('Payouts')).toBe('/expert/settings?tab=payouts');
  });

  it('omits the Projects link without oversight', () => {
    render(<AgencyDashboard view={{ ...MANAGER, canOpenProjects: false }} />);
    expect(screen.queryByRole('link', { name: 'Agency view' })).not.toBeInTheDocument();
  });

  it('shows a zero count as "0" with invitation copy, and keeps the Agency view link', () => {
    render(<AgencyDashboard view={MANAGER} />);
    const tile = screen.getByRole('heading', { name: 'Projects in delivery' }).closest('article');
    expect(tile).not.toBeNull();
    expect(within(tile as HTMLElement).getByText('0')).toBeInTheDocument();
    expect(
      within(tile as HTMLElement).getByText('Projects your experts deliver will show here')
    ).toBeInTheDocument();
    expect(screen.queryByText('None yet')).not.toBeInTheDocument();
    expect(hrefOf('Agency view')).toBe('/projects');
  });

  it.each([
    [{ approvedCount: 2, inReviewCount: 0 }, '2 approved experts, 0 in review'],
    [{ approvedCount: 0, inReviewCount: 3 }, '3 in review'],
    [{ approvedCount: 0, inReviewCount: 0, memberCount: 1 }, 'Just you so far'],
    [{ approvedCount: 0, inReviewCount: 0, memberCount: 3 }, 'None have applied as experts yet'],
  ])('summarises the team for %j', (overrides, expected) => {
    render(<AgencyDashboard view={{ ...MANAGER, ...overrides }} />);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it.each([
    [{ approvedCount: 0 }, 'Opens once an expert is approved'],
    [{ approvedCount: 1 }, 'Needed now'],
  ])('describes payout details for %j', (overrides, expected) => {
    render(<AgencyDashboard view={{ ...MANAGER, ...overrides }} />);
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('ends with Start consulting, which keeps the role at the agency', () => {
    render(<AgencyDashboard view={MANAGER} />);
    expect(
      screen.getByText('Apply as an expert. You keep your role at Cloudline Partners.')
    ).toBeInTheDocument();
    expect(hrefOf('Start consulting')).toBe('/expert/apply');
  });

  it('hides Start consulting for a manager whose own application is in review', () => {
    render(<AgencyDashboard view={{ ...MANAGER, ownApplication: 'in_review' }} />);
    expect(screen.queryByRole('link', { name: 'Start consulting' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Continue your application' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('1 approved expert, 2 in review')).toBeInTheDocument();
  });

  it('gives every set-up action a 44px touch target and lets the row wrap on a narrow screen', () => {
    render(<AgencyDashboard view={MANAGER} />);
    const card = screen.getByRole('region', { name: 'Get Cloudline Partners ready' });
    for (const action of within(card).getAllByRole('link')) {
      expect(action).toHaveClass('min-h-11');
    }
    for (const row of within(card).getAllByRole('listitem')) {
      expect(row).toHaveClass('flex-wrap');
    }
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<AgencyDashboard view={MANAGER} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('AgencyDashboard — member (BAL-699)', () => {
  it('points a member at the agency’s owners and admins, naming the party', () => {
    render(<AgencyDashboard view={MEMBER} />);
    expect(screen.getByRole('heading', { name: 'Welcome, Elena' })).toBeInTheDocument();
    expect(screen.getByText("You're part of Cloudline Partners on Balo.")).toBeInTheDocument();
    expect(
      screen.getByText(
        /An owner or admin at Cloudline Partners manages the team and payout details, and can make you an admin/
      )
    ).toBeInTheDocument();
    expect(hrefOf('See the team')).toBe('/expert/settings?tab=team');
  });

  it('shows no set-up list and no tiles, but still offers Start consulting', () => {
    render(<AgencyDashboard view={MEMBER} />);
    expect(screen.queryByRole('region', { name: /ready/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Payout details' })).not.toBeInTheDocument();
    expect(hrefOf('Start consulting')).toBe('/expert/apply');
  });

  it('hides Start consulting for a member whose own application is in review', () => {
    render(<AgencyDashboard view={{ ...MEMBER, ownApplication: 'in_review' }} />);
    expect(screen.queryByRole('link', { name: 'Start consulting' })).not.toBeInTheDocument();
  });

  it.each([
    ['manager', MANAGER],
    ['member', MEMBER],
  ])('offers a %s with a draft application a way to continue it', (_label, base) => {
    render(<AgencyDashboard view={{ ...base, ownApplication: 'draft' }} />);
    expect(hrefOf('Continue your application')).toBe('/expert/apply');
    expect(screen.queryByRole('link', { name: 'Start consulting' })).not.toBeInTheDocument();
  });

  it.each([
    ['manager', MANAGER],
    ['member', MEMBER],
  ])('shows a %s with a rejected application no prompt', (_label, base) => {
    render(<AgencyDashboard view={{ ...base, ownApplication: 'rejected' }} />);
    expect(screen.queryByRole('link', { name: 'Start consulting' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Continue your application' })
    ).not.toBeInTheDocument();
  });
});

describe('AgencyDashboardSlot (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads the view for the viewer and agency, and renders the dashboard', async () => {
    mockLoadAgencyDashboard.mockResolvedValue(MANAGER);
    render(await AgencyDashboardSlot({ user: USER, agencyId: 'agency-1' }));
    expect(mockLoadAgencyDashboard).toHaveBeenCalledWith(USER, 'agency-1');
    expect(screen.getByRole('heading', { name: 'Welcome back, Elena' })).toBeInTheDocument();
  });

  it('logs and renders an error card with a retry link when the load fails', async () => {
    mockLoadAgencyDashboard.mockRejectedValue(new Error('db unreachable'));
    render(await AgencyDashboardSlot({ user: USER, agencyId: 'agency-1' }));

    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t load your agency');
    expect(hrefOf('Try again')).toBe('/dashboard');
    expect(log.error).toHaveBeenCalledWith(
      'Agency dashboard load failed',
      expect.objectContaining({ userId: 'user-1', agencyId: 'agency-1', error: 'db unreachable' })
    );
  });

  it('logs a non-Error rejection by its string form', async () => {
    mockLoadAgencyDashboard.mockRejectedValue('boom');
    render(await AgencyDashboardSlot({ user: USER, agencyId: 'agency-1' }));
    expect(log.error).toHaveBeenCalledWith(
      'Agency dashboard load failed',
      expect.objectContaining({ error: 'boom', stack: undefined })
    );
  });
});

describe('AgencyDashboardSkeleton', () => {
  it('is marked busy and mirrors the manager layout', () => {
    const { container } = render(<AgencyDashboardSkeleton />);
    expect(container.firstElementChild).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(5);
  });
});
