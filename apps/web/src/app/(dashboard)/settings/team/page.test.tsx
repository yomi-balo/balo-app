import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const {
  mockGetCurrentUser,
  mockHasCapability,
  mockFindById,
  mockListDomains,
  mockFindLatest,
  mockListPending,
  mockListResolved,
  mockFindNames,
  mockRedirect,
  mockNotFound,
  mockLogError,
  mockResolveViewer,
  mockLoadMembers,
  mockLoadInvites,
  mockLoadUpcoming,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockHasCapability: vi.fn(),
  mockFindById: vi.fn(),
  mockListDomains: vi.fn(),
  mockFindLatest: vi.fn(),
  mockListPending: vi.fn(),
  mockListResolved: vi.fn(),
  mockFindNames: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  mockLogError: vi.fn(),
  mockResolveViewer: vi.fn(),
  mockLoadMembers: vi.fn(),
  mockLoadInvites: vi.fn(),
  mockLoadUpcoming: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mockRedirect, notFound: mockNotFound }));
vi.mock('@/lib/logging', () => ({ log: { error: mockLogError } }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/authz', () => ({
  hasCapability: mockHasCapability,
  CAPABILITIES: {
    PARTICIPATE: 'participate',
    MANAGE_MEMBERS: 'manage_members',
    MANAGE_ORG: 'manage_org',
  },
}));
vi.mock('@/lib/team-members/load-team-members', () => ({
  resolveTeamViewer: mockResolveViewer,
  loadTeamMembers: mockLoadMembers,
}));
vi.mock('@/lib/team-members/load-team-invites', () => ({
  loadTeamInvites: mockLoadInvites,
}));
vi.mock('@/lib/team-members/upcoming-bookings', () => ({
  loadUpcomingBookingCounts: mockLoadUpcoming,
}));
vi.mock('@balo/db', () => ({
  companiesRepository: { findById: mockFindById },
  partyDomainsRepository: { listForPartySettings: mockListDomains },
  auditEventsRepository: { findLatestByEntityAndAction: mockFindLatest },
  partyJoinRequestsRepository: {
    listPendingByParty: mockListPending,
    listResolvedByParty: mockListResolved,
  },
  usersRepository: { findNamesByIds: mockFindNames },
}));
vi.mock('./_components/members-access-client', () => ({
  MembersAccessClient: ({ dto }: { dto: Record<string, unknown> }) => {
    const admin = dto.admin as {
      mode: string;
      domains: unknown[] | null;
      lastChangedByName: string | null;
    } | null;
    return (
      <div data-testid="shell">
        {admin === null
          ? `${dto.companyName}|member`
          : `${dto.companyName}|${admin.mode}|${admin.domains?.length ?? 'error'}|${admin.lastChangedByName}`}
      </div>
    );
  },
}));

import MembersAccessPage from './page';

const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const MANAGER_VIEWER = { userId: 'admin-1', capabilities: ['manage_members'] };
const MEMBER_VIEWER = { userId: 'member-1', capabilities: [] };

function company(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: COMPANY_ID,
    name: 'Northwind',
    isPersonal: false,
    domainJoinMode: 'auto',
    ...over,
  };
}

function propsOf(ui: unknown): { dto: Record<string, unknown> } {
  return (ui as { props: { dto: Record<string, unknown> } }).props;
}

function asManager(): void {
  mockGetCurrentUser.mockResolvedValue({ id: 'admin-1', companyId: COMPANY_ID });
  mockHasCapability.mockResolvedValue(true);
  mockResolveViewer.mockResolvedValue(MANAGER_VIEWER);
  mockLoadMembers.mockResolvedValue([]);
  mockListPending.mockResolvedValue([]);
  mockListResolved.mockResolvedValue([]);
  mockLoadInvites.mockResolvedValue(null);
  mockLoadUpcoming.mockResolvedValue(null);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRedirect.mockImplementation(() => {
    throw new Error('REDIRECT');
  });
  mockNotFound.mockImplementation(() => {
    throw new Error('NOT_FOUND');
  });
});

describe('MembersAccessPage gating', () => {
  it('redirects to /login when there is no user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(MembersAccessPage()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('gates on PARTICIPATE (every live member), and notFound() for a non-member', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', companyId: COMPANY_ID });
    mockHasCapability.mockResolvedValue(false);
    await expect(MembersAccessPage()).rejects.toThrow('NOT_FOUND');
    expect(mockHasCapability).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }),
      'participate',
      { companyId: COMPANY_ID }
    );
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('notFound() for a personal workspace (only a promoted organization reaches this surface)', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', companyId: COMPANY_ID });
    mockHasCapability.mockResolvedValue(true);
    mockFindById.mockResolvedValue(company({ name: 'Personal', isPersonal: true }));
    await expect(MembersAccessPage()).rejects.toThrow('NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalled();
    expect(mockLoadMembers).not.toHaveBeenCalled();
  });

  it('notFound() when the company row is missing', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', companyId: COMPANY_ID });
    mockHasCapability.mockResolvedValue(true);
    mockFindById.mockResolvedValue(undefined);
    await expect(MembersAccessPage()).rejects.toThrow('NOT_FOUND');
  });
});

describe('MembersAccessPage as a plain member', () => {
  beforeEach(() => {
    mockGetCurrentUser.mockResolvedValue({ id: 'member-1', companyId: COMPANY_ID });
    mockHasCapability.mockResolvedValue(true);
    mockFindById.mockResolvedValue(company());
    mockResolveViewer.mockResolvedValue(MEMBER_VIEWER);
    mockLoadMembers.mockResolvedValue([{ userId: 'member-1' }]);
  });

  it('hands the client admin: null and never reads domains, audit, pending or resolved', async () => {
    const ui = await MembersAccessPage();
    render(ui);

    expect(screen.getByTestId('shell')).toHaveTextContent('Northwind|member');
    expect(propsOf(ui).dto.admin).toBeNull();
    expect(mockListDomains).not.toHaveBeenCalled();
    expect(mockFindLatest).not.toHaveBeenCalled();
    expect(mockListPending).not.toHaveBeenCalled();
    expect(mockListResolved).not.toHaveBeenCalled();
    expect(mockFindNames).not.toHaveBeenCalled();
  });

  it('builds the team DTO without a primary domain or join mode for a non-manager', async () => {
    const ui = await MembersAccessPage();

    expect(propsOf(ui).dto.team).toEqual({
      party: 'company',
      partyId: COMPANY_ID,
      partyName: 'Northwind',
      primaryDomain: null,
      joinMode: null,
      members: [{ userId: 'member-1' }],
      viewer: MEMBER_VIEWER,
      invites: null,
      upcomingConsultations: null,
    });
    expect(mockLoadMembers).toHaveBeenCalledWith('company', COMPANY_ID);
    expect(mockLoadInvites).not.toHaveBeenCalled();
    expect(mockLoadUpcoming).not.toHaveBeenCalled();
  });
});

describe('MembersAccessPage as a manager', () => {
  it('renders the shell with the admin DTO and the last-changed-by name', async () => {
    asManager();
    mockFindById.mockResolvedValue(company({ domainJoinMode: 'request' }));
    mockListDomains.mockResolvedValue([{ id: 'd1', domain: 'northwind.com' }]);
    mockFindLatest.mockResolvedValue({
      actorUserId: 'u9',
      createdAt: new Date('2020-07-03T00:00:00Z'),
    });
    mockFindNames.mockResolvedValue([{ id: 'u9', firstName: 'Jordan', lastName: 'Ellis' }]);

    const ui = await MembersAccessPage();
    render(ui);

    expect(screen.getByTestId('shell')).toHaveTextContent('Northwind|request|1|Jordan Ellis');
    expect(mockFindNames).toHaveBeenCalledWith(['u9']);
  });

  it('puts the first domain and the join mode on the team DTO', async () => {
    asManager();
    mockFindById.mockResolvedValue(company({ domainJoinMode: 'request' }));
    mockListDomains.mockResolvedValue([
      { id: 'd1', domain: 'northwind.com' },
      { id: 'd2', domain: 'northwind.io' },
    ]);
    mockFindLatest.mockResolvedValue(undefined);

    const ui = await MembersAccessPage();

    const team = propsOf(ui).dto.team as { primaryDomain: string | null; joinMode: string | null };
    expect(team.primaryDomain).toBe('northwind.com');
    expect(team.joinMode).toBe('request');
  });

  it('loads the invite controls for a manager and puts them on the team DTO', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockResolvedValue(undefined);
    const invites = { domains: ['northwind.com'], waiting: [] };
    mockLoadInvites.mockResolvedValue(invites);

    const ui = await MembersAccessPage();

    expect(mockLoadInvites).toHaveBeenCalledWith('company', COMPANY_ID, true);
    expect((propsOf(ui).dto.team as { invites: unknown }).invites).toBe(invites);
  });

  it("puts each person's upcoming-consultation count on the team DTO for a manager", async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockResolvedValue(undefined);
    mockLoadMembers.mockResolvedValue([{ userId: 'u-2' }]);
    mockLoadUpcoming.mockResolvedValue({ 'u-2': 2 });

    const ui = await MembersAccessPage();

    expect(mockLoadUpcoming).toHaveBeenCalledWith(COMPANY_ID);
    expect(
      (propsOf(ui).dto.team as { upcomingConsultations: unknown }).upcomingConsultations
    ).toEqual({ 'u-2': 2 });
  });

  it('drops booker ids that are not on the live member list before the client sees them', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockResolvedValue(undefined);
    mockLoadMembers.mockResolvedValue([{ userId: 'u-2' }]);
    mockLoadUpcoming.mockResolvedValue({ 'u-2': 2, 'staff-9': 1, 'former-3': 4 });

    const ui = await MembersAccessPage();

    expect(
      (propsOf(ui).dto.team as { upcomingConsultations: unknown }).upcomingConsultations
    ).toEqual({ 'u-2': 2 });
  });

  it('keeps a failed count read as null', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockResolvedValue(undefined);
    mockLoadUpcoming.mockResolvedValue(null);

    const ui = await MembersAccessPage();

    expect(
      (propsOf(ui).dto.team as { upcomingConsultations: unknown }).upcomingConsultations
    ).toBeNull();
  });

  it('hands the client the projected domains only, with no staff identity', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    const projected = [{ id: 'd1', domain: 'northwind.com', attribution: { kind: 'balo' } }];
    mockListDomains.mockResolvedValue(projected);
    mockFindLatest.mockResolvedValue(undefined);

    const ui = await MembersAccessPage();

    expect(mockListDomains).toHaveBeenCalledWith('company', COMPANY_ID);
    const admin = propsOf(ui).dto.admin as { domains: unknown };
    expect(admin.domains).toBe(projected);
    expect(JSON.stringify(admin.domains)).not.toMatch(/firstName|lastName|createdBy/);
  });

  it('degrades a failed domains read to domains: null and logs it, without failing the page', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockRejectedValue(new Error('db down'));
    mockFindLatest.mockResolvedValue(undefined);

    const ui = await MembersAccessPage();
    render(ui);

    expect(screen.getByTestId('shell')).toHaveTextContent('Northwind|auto|error|null');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load company domains for members & access',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'db down' })
    );
    expect((propsOf(ui).dto.team as { primaryDomain: string | null }).primaryDomain).toBeNull();
  });

  it('leaves lastChangedByName null when the mode was never changed, or the changer has no name', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockResolvedValue(undefined);

    render(await MembersAccessPage());
    expect(screen.getByTestId('shell')).toHaveTextContent('Northwind|auto|0|null');
    expect(mockFindNames).not.toHaveBeenCalled();

    mockFindLatest.mockResolvedValue({ actorUserId: 'u9', createdAt: new Date('2020-07-03') });
    mockFindNames.mockResolvedValue([{ id: 'u9', firstName: null, lastName: null }]);
    const ui = await MembersAccessPage();
    expect(
      (propsOf(ui).dto.admin as { lastChangedByName: string | null }).lastChangedByName
    ).toBeNull();
  });

  it('logs and rethrows when a manager read fails', async () => {
    asManager();
    mockFindById.mockResolvedValue(company());
    mockListDomains.mockResolvedValue([]);
    mockFindLatest.mockRejectedValue(new Error('audit down'));

    await expect(MembersAccessPage()).rejects.toThrow('audit down');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load members & access',
      expect.objectContaining({ userId: 'admin-1', companyId: COMPANY_ID })
    );
  });
});
