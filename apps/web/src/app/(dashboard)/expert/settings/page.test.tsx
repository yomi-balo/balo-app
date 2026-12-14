import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';

vi.mock('server-only', () => ({}));

const mockGetChecklistStatus = vi.fn();
vi.mock('@/lib/actions/expert-checklist', () => ({
  getChecklistStatus: () => mockGetChecklistStatus(),
}));

const mockGetSession = vi.fn();
vi.mock('@/lib/auth/session', () => ({ getSession: () => mockGetSession() }));

const mockRedirect = vi.fn((url: string): never => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
vi.mock('next/navigation', () => ({ redirect: (url: string) => mockRedirect(url) }));

const mockResolveViewerAgencyId = vi.fn();
vi.mock('@/lib/agency/viewer-agency', () => ({
  resolveViewerAgencyId: (...a: unknown[]) => mockResolveViewerAgencyId(...a),
}));

const mockResolveAgencySide = vi.fn();
vi.mock('@/lib/workspaces/agency-side', () => ({
  resolveAgencySide: (...a: unknown[]) => mockResolveAgencySide(...a),
}));

const mockLogWarn = vi.fn();
vi.mock('@/lib/logging', () => ({ log: { warn: (...a: unknown[]) => mockLogWarn(...a) } }));

const mockFindProfile = vi.fn();
const mockGetLanguages = vi.fn();
const mockGetIndustries = vi.fn();
const mockGetCerts = vi.fn();
const mockFindUser = vi.fn();
vi.mock('@balo/db', () => ({
  expertsRepository: { findProfileForSettings: (...a: unknown[]) => mockFindProfile(...a) },
  referenceDataRepository: {
    getLanguages: () => mockGetLanguages(),
    getIndustries: () => mockGetIndustries(),
    getCertificationsByVertical: (...a: unknown[]) => mockGetCerts(...a),
  },
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
}));

const mockResolvePayoutsTab = vi.fn();
vi.mock('./_lib/resolve-payouts-tab', () => ({
  resolvePayoutsTab: (...a: unknown[]) => mockResolvePayoutsTab(...a),
}));

const mockResolveAgencyTeamTab = vi.fn();
vi.mock('./_lib/resolve-agency-team-tab', () => ({
  resolveAgencyTeamTab: (...a: unknown[]) => mockResolveAgencyTeamTab(...a),
}));

// The chrome's two children, stubbed to expose exactly what the page hands them.
const tabsProps = vi.fn();
vi.mock('./_components/settings-tabs', () => ({
  SettingsTabs: (props: Record<string, unknown>) => {
    tabsProps(props);
    return <div data-testid="settings-tabs" />;
  },
}));
const bannerProps = vi.fn();
vi.mock('./_components/setup-banner', () => ({
  SetupBanner: (props: Record<string, unknown>) => {
    bannerProps(props);
    return <div data-testid="setup-banner" />;
  },
}));

import ExpertSettingsPage from './page';

const STATUS: ChecklistStatus = {
  items: {
    profile: true,
    phone: true,
    rate: true,
    calendar: true,
    availability: true,
    payouts: false,
  },
  completedCount: 5,
  allComplete: false,
  rateCents: 313,
  availableForWork: true,
  calendarNeedsReconnect: false,
  calendarState: 'not_connected',
  searchable: false,
  bookable: false,
  username: 'dana',
  liveCelebrationSeen: false,
  liveStatus: null,
  payoutsWaitingOn: null,
};

const EXPERT_USER = { id: 'user-1', expertProfileId: 'ep-1', verticalId: 'v-1' };

async function renderPage(params: { tab?: string; setup?: string } = {}): Promise<void> {
  render(await ExpertSettingsPage({ searchParams: Promise.resolve(params) }));
}

function lastProps(mock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = mock.mock.calls.at(-1);
  if (!call) throw new Error('component was not rendered');
  return call[0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetChecklistStatus.mockResolvedValue(STATUS);
  mockGetSession.mockResolvedValue({ user: EXPERT_USER });
  mockResolvePayoutsTab.mockResolvedValue({
    viewer: { kind: 'solo', agencyRole: null },
    initialPayoutDetails: null,
  });
  mockFindProfile.mockResolvedValue({ agencyId: null });
  mockResolveViewerAgencyId.mockResolvedValue(null);
  mockResolveAgencySide.mockResolvedValue(false);
  mockGetLanguages.mockResolvedValue([
    { id: 'l1', name: 'English', code: 'en', flagEmoji: null, extra: 'dropped' },
  ]);
  mockGetIndustries.mockResolvedValue([{ id: 'i1', name: 'Retail', extra: 'dropped' }]);
  mockGetCerts.mockResolvedValue([]);
  mockFindUser.mockResolvedValue({ phone: '+61400000000', phoneVerifiedAt: null });
  mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: false, agencyTeam: null });
});

describe('ExpertSettingsPage — chrome', () => {
  it('puts the setup banner above the tabs, fed by the checklist the page already fetched', async () => {
    await renderPage({ tab: 'schedule' });

    const banner = screen.getByTestId('setup-banner');
    const tabs = screen.getByTestId('settings-tabs');
    expect(banner.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.parentElement).toHaveClass('flex', 'flex-col', 'gap-7');

    expect(mockGetChecklistStatus).toHaveBeenCalledTimes(1);
    expect(lastProps(bannerProps)).toEqual({
      status: STATUS,
      activeTab: 'schedule',
      setupStep: null,
    });
    expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'schedule', initialRateCents: 313 });
  });

  it("hands the tabs the checklist's bookable flag for the profile preview", async () => {
    mockGetChecklistStatus.mockResolvedValue({ ...STATUS, bookable: true });
    await renderPage({ tab: 'profile' });

    expect(lastProps(tabsProps)).toMatchObject({ bookable: true });
  });

  it('renders the tabs without a banner when the checklist cannot be read', async () => {
    mockGetChecklistStatus.mockRejectedValue(new Error('db down'));
    await renderPage({ tab: 'rate' });

    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    expect(lastProps(tabsProps)).toMatchObject({
      defaultTab: 'rate',
      initialRateCents: null,
      bookable: false,
    });
    expect(mockLogWarn).toHaveBeenCalledWith('Failed to fetch checklist status for settings', {
      error: 'db down',
    });
  });
});

describe('ExpertSettingsPage — tab + setup params', () => {
  it.each([
    [{}, 'profile'],
    [{ tab: 'bogus' }, 'profile'],
    [{ tab: 'payouts' }, 'payouts'],
    [{ tab: 'workHistory' }, 'workHistory'],
  ])('resolves %o to the %s tab for both the banner and the tabs', async (params, expected) => {
    await renderPage(params);
    expect(lastProps(bannerProps).activeTab).toBe(expected);
    expect(lastProps(tabsProps).defaultTab).toBe(expected);
  });

  it.each(['team', 'domains'])(
    'coerces ?tab=%s back to Profile when the Team tab is hidden',
    async (tab) => {
      await renderPage({ tab });
      expect(lastProps(bannerProps).activeTab).toBe('profile');
      expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'profile', showTeamTab: false });
    }
  );

  it('coerces ?tab=team back to Profile for a solo agency with no domain', async () => {
    mockResolveViewerAgencyId.mockResolvedValue('a1');
    mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: false, agencyTeam: null });
    await renderPage({ tab: 'team' });

    expect(lastProps(bannerProps).activeTab).toBe('profile');
    expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'profile', showTeamTab: false });
  });

  it.each(['team', 'domains'])('renders the Team tab for ?tab=%s when it is shown', async (tab) => {
    const agencyTeam = { partyName: 'Lattice', domains: [] };
    mockResolveViewerAgencyId.mockResolvedValue('a1');
    mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: true, agencyTeam });
    await renderPage({ tab });

    expect(mockResolveAgencyTeamTab).toHaveBeenCalledWith(EXPERT_USER, 'a1');
    expect(lastProps(bannerProps).activeTab).toBe('team');
    expect(lastProps(tabsProps)).toMatchObject({
      defaultTab: 'team',
      showTeamTab: true,
      agencyTeam,
    });
  });

  it('passes a valid setup step to both the banner and the tabs, and drops an unknown one', async () => {
    await renderPage({ tab: 'schedule', setup: 'calendar' });
    expect(lastProps(bannerProps).setupStep).toBe('calendar');
    expect(lastProps(tabsProps).setupStep).toBe('calendar');

    await renderPage({ tab: 'payouts', setup: 'nonsense' });
    expect(lastProps(bannerProps).setupStep).toBeNull();
    expect(lastProps(tabsProps).setupStep).toBeNull();
  });
});

describe('ExpertSettingsPage — settings data', () => {
  it('maps the loaded rows into the tabs’ props', async () => {
    const verifiedAt = new Date('2026-01-02T03:04:05.000Z');
    const payoutDetails = {
      countryCode: 'AU',
      currency: 'AUD',
      transferMethod: 'LOCAL',
      entityType: 'PERSONAL',
      tradingName: null,
      formValues: { bsb: '000000' },
      verifiedAt: verifiedAt.toISOString(),
      beneficiaryStatus: 'verified',
    };
    mockResolvePayoutsTab.mockResolvedValue({
      viewer: { kind: 'manager', agencyName: 'Lattice', agencyRole: 'admin', locked: null },
      initialPayoutDetails: payoutDetails,
    });
    mockFindUser.mockResolvedValue({ phone: '+61400000000', phoneVerifiedAt: verifiedAt });
    await renderPage();

    expect(mockGetCerts).toHaveBeenCalledWith('v-1');
    expect(lastProps(tabsProps)).toMatchObject({
      initialPayoutDetails: payoutDetails,
      payoutsViewer: { kind: 'manager', agencyName: 'Lattice', agencyRole: 'admin', locked: null },
      profileData: { agencyId: null },
      referenceData: {
        languages: [{ id: 'l1', name: 'English', code: 'en', flagEmoji: null }],
        industries: [{ id: 'i1', name: 'Retail' }],
      },
      certCategories: [],
      initialPhone: '+61400000000',
      phoneVerifiedAt: verifiedAt.toISOString(),
    });
  });

  it('resolves the payouts tab for the viewer’s agency and hands the tabs its viewer', async () => {
    mockResolveViewerAgencyId.mockResolvedValue('agency-1');
    await renderPage();

    expect(mockResolveViewerAgencyId).toHaveBeenCalledWith(EXPERT_USER);
    expect(mockResolvePayoutsTab).toHaveBeenCalledWith(EXPERT_USER, 'agency-1');
    expect(mockResolveAgencyTeamTab).toHaveBeenCalledWith(EXPERT_USER, 'agency-1');
  });

  it('passes no payout details for an agency member who does not manage billing', async () => {
    mockResolveViewerAgencyId.mockResolvedValue('agency-1');
    mockResolvePayoutsTab.mockResolvedValue({
      viewer: {
        kind: 'member',
        agencyName: 'Lattice',
        ownerName: 'Sam Okafor',
        soleManager: false,
        agencyHasDetails: true,
        hasApprovedExpert: true,
        consults: true,
      },
      initialPayoutDetails: null,
    });
    await renderPage();

    expect(lastProps(tabsProps)).toMatchObject({
      initialPayoutDetails: null,
      payoutsViewer: { kind: 'member', agencyName: 'Lattice' },
    });
  });

  it('skips the certification read for an expert with no vertical', async () => {
    mockGetSession.mockResolvedValue({ user: { ...EXPERT_USER, verticalId: null } });
    await renderPage();
    expect(mockGetCerts).not.toHaveBeenCalled();
  });

  it('falls back to empty data when a settings read fails', async () => {
    mockFindProfile.mockRejectedValue(new Error('timeout'));
    await renderPage({ tab: 'rate' });

    expect(mockLogWarn).toHaveBeenCalledWith('Failed to fetch settings data', {
      error: 'timeout',
    });
    expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'rate', profileData: null });
    expect(screen.getByTestId('setup-banner')).toBeInTheDocument();
  });
});

describe('ExpertSettingsPage — the agency side', () => {
  const MEMBER_USER = { id: 'user-2', expertProfileId: undefined, verticalId: null };
  const TEAM = { partyName: 'Cloudline', domains: [] };
  const MANAGER_LOCKED = {
    kind: 'manager',
    agencyName: 'Cloudline',
    agencyRole: 'owner',
    locked: { inReviewCount: 0 },
  };

  beforeEach(() => {
    mockGetSession.mockResolvedValue({ user: MEMBER_USER });
    mockResolveAgencySide.mockResolvedValue(true);
    mockResolveViewerAgencyId.mockResolvedValue('agency-9');
    mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: true, agencyTeam: TEAM });
    mockResolvePayoutsTab.mockResolvedValue({ viewer: MANAGER_LOCKED, initialPayoutDetails: null });
  });

  it('loads only the Team and Payouts data for the viewer’s agency', async () => {
    await renderPage();

    expect(mockResolveAgencyTeamTab).toHaveBeenCalledWith(MEMBER_USER, 'agency-9');
    expect(mockResolvePayoutsTab).toHaveBeenCalledWith(MEMBER_USER, 'agency-9');
    expect(mockFindProfile).not.toHaveBeenCalled();
    expect(mockGetLanguages).not.toHaveBeenCalled();
    expect(mockFindUser).not.toHaveBeenCalled();
    expect(lastProps(tabsProps)).toMatchObject({
      agencyOnly: true,
      showTeamTab: true,
      agencyTeam: TEAM,
      payoutsViewer: MANAGER_LOCKED,
      profileData: null,
      referenceData: null,
    });
  });

  it('asks the workspace derivation, by user id, whether the viewer is on the agency side', async () => {
    await renderPage();
    expect(mockResolveAgencySide).toHaveBeenCalledWith(MEMBER_USER.id);
  });

  it('limits an owner whose own application is in review (a profile id) to Team and Payouts', async () => {
    const inReview = { id: 'user-3', expertProfileId: 'ep-review', verticalId: 'v-1' };
    mockGetSession.mockResolvedValue({ user: inReview });

    await renderPage({ tab: 'rate' });

    expect(mockResolveAgencyTeamTab).toHaveBeenCalledWith(inReview, 'agency-9');
    expect(mockResolvePayoutsTab).toHaveBeenCalledWith(inReview, 'agency-9');
    expect(mockGetChecklistStatus).not.toHaveBeenCalled();
    expect(mockFindProfile).not.toHaveBeenCalled();
    expect(mockGetLanguages).not.toHaveBeenCalled();
    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    expect(lastProps(tabsProps)).toMatchObject({
      agencyOnly: true,
      defaultTab: 'team',
      profileData: null,
      referenceData: null,
    });
  });

  it('opens on Team, and skips the checklist and the setup banner', async () => {
    await renderPage();

    expect(mockGetChecklistStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'team', initialRateCents: null });
  });

  it.each(['rate', 'profile', 'schedule', 'expertise', 'bogus'])(
    'coerces ?tab=%s to Team',
    async (tab) => {
      await renderPage({ tab });
      expect(lastProps(tabsProps).defaultTab).toBe('team');
    }
  );

  it('opens Payouts when asked', async () => {
    await renderPage({ tab: 'payouts' });
    expect(lastProps(tabsProps).defaultTab).toBe('payouts');
  });

  it('opens Payouts when the Team tab has nothing to show', async () => {
    mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: false, agencyTeam: null });
    await renderPage({ tab: 'team' });
    expect(lastProps(tabsProps)).toMatchObject({ defaultTab: 'payouts', showTeamTab: false });
  });

  it('sends a member whose agency is gone to the dashboard', async () => {
    mockResolveViewerAgencyId.mockResolvedValue(null);
    mockResolveAgencyTeamTab.mockResolvedValue({ showTeamTab: false, agencyTeam: null });
    mockResolvePayoutsTab.mockResolvedValue({
      viewer: { kind: 'solo', agencyRole: null },
      initialPayoutDetails: null,
    });

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT:/dashboard');
    expect(mockRedirect).toHaveBeenCalledWith('/dashboard');
  });

  it('keeps them on the page, Payouts only, when the read fails rather than redirecting', async () => {
    mockResolveViewerAgencyId.mockRejectedValue(new Error('timeout'));
    await renderPage();

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockLogWarn).toHaveBeenCalledWith('Failed to fetch settings data', { error: 'timeout' });
    expect(lastProps(tabsProps)).toMatchObject({ agencyOnly: true, defaultTab: 'payouts' });
  });

  it('leaves a consultant on the consulting tabs, never agency-only', async () => {
    mockGetSession.mockResolvedValue({ user: EXPERT_USER });
    mockResolveAgencySide.mockResolvedValue(false);
    await renderPage({ tab: 'rate' });

    expect(lastProps(tabsProps)).toMatchObject({ agencyOnly: false, defaultTab: 'rate' });
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockGetChecklistStatus).toHaveBeenCalledTimes(1);
  });
});
