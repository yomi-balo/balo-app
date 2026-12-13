import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PartyDomainForSettings } from '@balo/db';
import type { AwaitingWorkItemView, TeamMemberView } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  getSummaryById: vi.fn(),
  getExpertStanding: vi.fn(),
  listForPartySettings: vi.fn(),
  listByParty: vi.fn(),
  loadAgencyWork: vi.fn(),
  hasCapability: vi.fn(),
  loadAgencyTeamMembers: vi.fn(),
  loadTeamInvites: vi.fn(),
  resolveTeamViewer: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getSummaryById: mocks.getSummaryById,
    getExpertStanding: mocks.getExpertStanding,
  },
  partyDomainsRepository: {
    listForPartySettings: mocks.listForPartySettings,
    listByParty: mocks.listByParty,
  },
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...args: unknown[]) => mocks.hasCapability(...args),
  CAPABILITIES: { PARTICIPATE: 'participate', MANAGE_MEMBERS: 'manage_members' },
}));
vi.mock('@/lib/team-members/load-team-members', () => ({
  loadAgencyTeamMembers: (...args: unknown[]) => mocks.loadAgencyTeamMembers(...args),
  resolveTeamViewer: (...args: unknown[]) => mocks.resolveTeamViewer(...args),
}));
vi.mock('@/lib/team-members/agency-work', () => ({
  loadAgencyWork: (...args: unknown[]) => mocks.loadAgencyWork(...args),
}));
vi.mock('@/lib/team-members/load-team-invites', () => ({
  loadTeamInvites: (...args: unknown[]) => mocks.loadTeamInvites(...args),
}));
vi.mock('@/lib/logging', () => ({
  log: {
    error: (...args: unknown[]) => mocks.logError(...args),
    warn: (...args: unknown[]) => mocks.logWarn(...args),
  },
}));

import { resolveAgencyTeamTab } from './resolve-agency-team-tab';

const USER = { id: 'expert-1' };
const AGENCY_ID = '33333333-3333-4333-8333-333333333333';

const DOMAIN: PartyDomainForSettings = {
  id: 'a1',
  domain: 'latticeconsulting.com',
  createdAt: new Date('2020-01-01T00:00:00Z'),
  attribution: { kind: 'signup', name: 'Sam Okafor' },
};

function member(userId: string): TeamMemberView {
  return {
    userId,
    name: userId,
    email: `${userId}@latticeconsulting.com`,
    avatarUrl: null,
    role: 'expert',
    origin: { kind: 'joined', at: new Date('2026-07-03T12:00:00Z') },
    expert: null,
  };
}

function team(members: TeamMemberView[], clientRates: Record<string, number> = {}) {
  return { members, clientRates };
}

const AWAITING: AwaitingWorkItemView = {
  id: 'eng-1',
  kind: 'case',
  title: 'Sales Cloud audit',
  clientName: 'Northwind',
  href: '/cases/eng-1',
  fromName: 'Sam Lee',
  clientRatePerMinuteMinor: null,
};
const OWN_WORK = {
  id: 'eng-2',
  kind: 'project',
  title: 'Rollout',
  clientName: 'Acme',
  href: '/engagements/eng-2',
};
const WORK_FOR_MANAGER = {
  activeCounts: { a: 1, b: 2 },
  liveWork: { a: [OWN_WORK], b: [OWN_WORK] },
  awaitingExpert: [AWAITING],
};

const INVITES = { domains: ['latticeconsulting.com'], waiting: [] };
const MANAGER = { userId: USER.id, capabilities: ['manage_members'] };
const PLAIN = { userId: USER.id, capabilities: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasCapability.mockResolvedValue(true);
  mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
  mocks.getExpertStanding.mockResolvedValue({ liveMemberCount: 2, consultingMemberCount: 2 });
  mocks.listForPartySettings.mockResolvedValue([DOMAIN]);
  mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a'), member('b')], { a: 1250 }));
  mocks.resolveTeamViewer.mockResolvedValue(MANAGER);
  mocks.loadTeamInvites.mockResolvedValue(INVITES);
  mocks.listByParty.mockResolvedValue([{ domain: 'latticeconsulting.com' }]);
  mocks.loadAgencyWork.mockResolvedValue({ ...WORK_FOR_MANAGER, awaitingExpert: [] });
});

describe('resolveAgencyTeamTab', () => {
  it('returns no tab (no reads) when there is no agency', async () => {
    const result = await resolveAgencyTeamTab(USER, null);
    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expect(mocks.listForPartySettings).not.toHaveBeenCalled();
  });

  it('gates on PARTICIPATE and returns no tab (no reads) for a non-member', async () => {
    mocks.hasCapability.mockResolvedValue(false);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.hasCapability).toHaveBeenCalledWith(USER, 'participate', { agencyId: AGENCY_ID });
    expect(mocks.listForPartySettings).not.toHaveBeenCalled();
    expect(mocks.loadAgencyTeamMembers).not.toHaveBeenCalled();
  });

  it('builds the full payload for a manager, including domains and the primary domain', async () => {
    mocks.loadAgencyWork.mockResolvedValue(WORK_FOR_MANAGER);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(mocks.loadAgencyTeamMembers).toHaveBeenCalledWith(AGENCY_ID);
    expect(mocks.resolveTeamViewer).toHaveBeenCalledWith(USER, { agencyId: AGENCY_ID });
    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toEqual({
      party: 'agency',
      partyId: AGENCY_ID,
      partyName: 'Lattice',
      primaryDomain: 'latticeconsulting.com',
      joinMode: null,
      members: [member('a'), member('b')],
      soloAgency: false,
      viewer: MANAGER,
      invites: INVITES,
      domains: [DOMAIN],
      activeCounts: { a: 1, b: 2 },
      liveWork: { a: [OWN_WORK], b: [OWN_WORK] },
      loginRetiringUserIds: ['a', 'b'],
      awaitingExpert: [AWAITING],
      clientRates: { a: 1250 },
    });
    expect(mocks.loadAgencyWork).toHaveBeenCalledWith(AGENCY_ID, {
      userId: USER.id,
      manages: true,
    });
    expect(mocks.listByParty).toHaveBeenCalledWith('agency', AGENCY_ID);
    expect(mocks.loadTeamInvites).toHaveBeenCalledWith('agency', AGENCY_ID, true);
  });

  describe('the solo verdict', () => {
    it('is solo for an agency of one whose member consults', async () => {
      mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
      mocks.getExpertStanding.mockResolvedValue({ liveMemberCount: 1, consultingMemberCount: 1 });

      const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

      expect(mocks.getExpertStanding).toHaveBeenCalledWith(AGENCY_ID);
      expect(result.agencyTeam?.soloAgency).toBe(true);
    });

    it('is not solo for a lone owner with an unlinked draft: no profile linked to the agency', async () => {
      mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
      mocks.getExpertStanding.mockResolvedValue({ liveMemberCount: 1, consultingMemberCount: 0 });

      const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

      expect(result.showTeamTab).toBe(true);
      expect(result.agencyTeam?.soloAgency).toBe(false);
    });

    it('hides the tab when the standing read fails, logging it, so a solo consultant never gets the agency view', async () => {
      mocks.getExpertStanding.mockRejectedValue(new Error('db down'));

      const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

      expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
      expect(mocks.logError).toHaveBeenCalledWith(
        'Failed to load agency expert standing for the Team tab',
        expect.objectContaining({ agencyId: AGENCY_ID, error: 'db down' })
      );
    });
  });

  it('never sends client rates to a non-manager', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.agencyTeam).not.toBeNull();
    expect(result.agencyTeam).not.toHaveProperty('clientRates');
  });

  it('marks the client rates failed for a manager when the members read fails', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(null);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.agencyTeam?.clientRates).toBeNull();
  });

  it('withholds domains from a non-manager and never reads them', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({
      primaryDomain: null,
      domains: undefined,
      viewer: PLAIN,
    });
    expect(mocks.listForPartySettings).not.toHaveBeenCalled();
    expect(mocks.loadTeamInvites).not.toHaveBeenCalled();
    expect(result.agencyTeam?.invites).toBeNull();
  });

  it('degrades a rejected invite read to no invite controls and logs it', async () => {
    mocks.loadTeamInvites.mockRejectedValue(new Error('db down'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam?.invites).toBeNull();
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency invites for the Team tab',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'db down' })
    );
  });

  it('resolves the viewer before reading anything else', async () => {
    const order: string[] = [];
    mocks.resolveTeamViewer.mockImplementation(async () => {
      order.push('viewer');
      return MANAGER;
    });
    mocks.listForPartySettings.mockImplementation(async () => {
      order.push('domains');
      return [DOMAIN];
    });
    mocks.loadAgencyTeamMembers.mockImplementation(async () => {
      order.push('members');
      return [member('a'), member('b')];
    });
    await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(order[0]).toBe('viewer');
  });

  it('shows the tab for a solo agency that has a domain (manager)', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.showTeamTab).toBe(true);
  });

  it('shows the tab for a multi-member agency with no domain', async () => {
    mocks.listForPartySettings.mockResolvedValue([]);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({ primaryDomain: null, domains: [] });
  });

  it('hides the tab for a solo agency with no domain (ADR-1034), without a warning', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
    mocks.listForPartySettings.mockResolvedValue([]);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it('hides the tab for a solo non-manager (no domain evidence is readable)', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.showTeamTab).toBe(false);
    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it('hides the tab and warns when a manager’s domains fail and members are not enough', async () => {
    mocks.listForPartySettings.mockRejectedValue(new Error('db exploded'));
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency domains for the Team tab',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'db exploded' })
    );
    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.stringContaining('Hiding the Team tab'),
      expect.objectContaining({ agencyId: AGENCY_ID })
    );
  });

  it('keeps the tab with a domains error card when members alone are enough', async () => {
    mocks.listForPartySettings.mockRejectedValue(new Error('db exploded'));
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({ primaryDomain: null, domains: null });
  });

  it('hides the tab and warns when a non-manager’s members fail to load', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);
    mocks.loadAgencyTeamMembers.mockResolvedValue(null);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
  });

  it('shows the tab with the Members error card for a manager whose domains has a domain', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(null);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({ members: null, domains: [DOMAIN] });
  });

  it('hides the tab and warns for a manager when members fail and there is no domain', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(null);
    mocks.listForPartySettings.mockResolvedValue([]);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result).toEqual({ showTeamTab: false, agencyTeam: null });
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
  });

  it('CONTAINS a rejected members load (does not throw to the page)', async () => {
    mocks.loadAgencyTeamMembers.mockRejectedValue(new Error('boom'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({ members: null });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency team members',
      expect.objectContaining({ error: 'boom' })
    );
  });

  it('falls back to a sensible partyName label when the summary read fails', async () => {
    mocks.getSummaryById.mockRejectedValue(new Error('summary down'));
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.agencyTeam).toMatchObject({ partyName: 'Your agency' });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency summary for the Team tab',
      expect.objectContaining({ error: 'summary down' })
    );
  });

  it('falls back to a name label when the agency has no summary row', async () => {
    mocks.getSummaryById.mockResolvedValue(null);
    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(result.agencyTeam).toMatchObject({ partyName: 'Your agency' });
  });

  it('degrades to a read-only viewer when the capability read fails, never reading domains', async () => {
    mocks.resolveTeamViewer.mockRejectedValue(new Error('authz down'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.agencyTeam).toMatchObject({
      viewer: { userId: USER.id, capabilities: [] },
      domains: undefined,
      primaryDomain: null,
    });
    expect(mocks.listForPartySettings).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to resolve the Team tab viewer',
      expect.objectContaining({ error: 'authz down' })
    );
  });

  it('logs a non-Error rejection by its string form', async () => {
    mocks.listForPartySettings.mockRejectedValue('weird');
    await resolveAgencyTeamTab(USER, AGENCY_ID);
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency domains for the Team tab',
      expect.objectContaining({ error: 'weird', stack: undefined })
    );
  });
});

describe('resolveAgencyTeamTab — agency work', () => {
  it('gives a non-manager their own live work and every active count, but no awaiting band', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);
    mocks.loadAgencyWork.mockResolvedValue({
      activeCounts: { a: 1, b: 2 },
      liveWork: { [USER.id]: [OWN_WORK] },
      awaitingExpert: undefined,
    });

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(mocks.loadAgencyWork).toHaveBeenCalledWith(AGENCY_ID, {
      userId: USER.id,
      manages: false,
    });
    expect(result.agencyTeam).toMatchObject({
      activeCounts: { a: 1, b: 2 },
      liveWork: { [USER.id]: [OWN_WORK] },
    });
    expect(result.agencyTeam?.awaitingExpert).toBeUndefined();
  });

  it('reads the live domains for a non-manager too, without putting them on the payload', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(mocks.listByParty).toHaveBeenCalledWith('agency', AGENCY_ID);
    expect(result.agencyTeam?.domains).toBeUndefined();
    expect(result.agencyTeam?.loginRetiringUserIds).toEqual(['a', 'b']);
  });

  it('lists only members whose email is on a live agency domain as login-retiring', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(
      team([member('a'), { ...member('b'), email: 'b@gmail.com' }])
    );

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.agencyTeam?.loginRetiringUserIds).toEqual(['a']);
  });

  it('carries login-retiring as unknown (null) and logs when the domain read fails', async () => {
    mocks.listByParty.mockRejectedValue(new Error('domains down'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam?.loginRetiringUserIds).toBeNull();
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency domains for the departure confirm',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'domains down' })
    );
  });

  it('shows the tab for a lone manager with no domain while work awaits an expert', async () => {
    mocks.loadAgencyWork.mockResolvedValue(WORK_FOR_MANAGER);
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
    mocks.listForPartySettings.mockResolvedValue([]);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam?.awaitingExpert).toEqual([AWAITING]);
  });

  it('still hides a lone manager with no domain when nothing awaits an expert', async () => {
    mocks.loadAgencyTeamMembers.mockResolvedValue(team([member('a')]));
    mocks.listForPartySettings.mockResolvedValue([]);

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(false);
  });

  it('contains a rejected work load: null fields, the band marked failed for a manager, and a log', async () => {
    mocks.loadAgencyWork.mockRejectedValue(new Error('work down'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.showTeamTab).toBe(true);
    expect(result.agencyTeam).toMatchObject({
      activeCounts: null,
      liveWork: null,
      awaitingExpert: null,
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency work for the Team tab',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'work down' })
    );
  });

  it('leaves the band absent for a non-manager when the work load rejects', async () => {
    mocks.resolveTeamViewer.mockResolvedValue(PLAIN);
    mocks.loadAgencyWork.mockRejectedValue(new Error('work down'));

    const result = await resolveAgencyTeamTab(USER, AGENCY_ID);

    expect(result.agencyTeam?.awaitingExpert).toBeUndefined();
  });
});
