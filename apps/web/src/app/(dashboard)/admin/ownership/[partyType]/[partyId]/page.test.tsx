import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockHasPlatformCapability,
  mockGetPartyForStaff,
  mockLoadTeamMembers,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockHasPlatformCapability: vi.fn(),
  mockGetPartyForStaff: vi.fn(),
  mockLoadTeamMembers: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/authz/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/authz/platform')>();
  return {
    ...actual,
    hasPlatformCapability: (...args: Parameters<typeof actual.hasPlatformCapability>): boolean =>
      mockHasPlatformCapability(...args),
  };
});
vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@balo/db', () => ({
  partyDomainsStaffRepository: {
    getPartyForStaff: (...a: unknown[]) => mockGetPartyForStaff(...a),
  },
}));
vi.mock('@/lib/team-members/load-team-members', () => ({
  loadTeamMembers: (...a: unknown[]) => mockLoadTeamMembers(...a),
}));
vi.mock('@/components/layout/breadcrumb-context', () => ({
  EntityCrumb: ({ label }: { label: string }) => <span data-testid="crumb">{label}</span>,
}));

const workspaceProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('../../_components/staff-ownership-workspace', () => ({
  StaffOwnershipWorkspace: (props: unknown) => {
    workspaceProps.last = props;
    return <div data-testid="workspace" />;
  },
}));

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import AdminPartyOwnershipPage from './page';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const SUPER_ADMIN = { id: 'super-1', platformRole: 'super_admin' };
const PARTY = {
  partyType: 'company',
  partyId: PARTY_ID,
  name: 'Acme',
  isPersonal: false,
  memberCount: 2,
};
const VIEW = {
  userId: 'u1',
  name: 'Dana Lee',
  email: 'dana@acme.com',
  avatarUrl: 'https://example.com/a.png',
  role: 'owner',
  origin: { kind: 'founded', at: new Date('2026-01-01T00:00:00.000Z') },
  expert: null,
};

const renderPage = async (partyType = 'company', partyId = PARTY_ID): Promise<void> => {
  const ui = await AdminPartyOwnershipPage({ params: Promise.resolve({ partyType, partyId }) });
  render(ui);
};

beforeEach(() => {
  vi.clearAllMocks();
  workspaceProps.last = null;
  mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
  mockGetPartyForStaff.mockResolvedValue(PARTY);
  mockLoadTeamMembers.mockResolvedValue([VIEW]);
});

describe('AdminPartyOwnershipPage', () => {
  it('redirects a signed-out visitor to login', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('404s without VIEW_PLATFORM_ADMIN, before any read', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u', platformRole: 'user' });
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      expect.anything(),
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
    expect(mockGetPartyForStaff).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown party type', 'team', PARTY_ID],
    ['a non-uuid id', 'company', 'not-a-uuid'],
  ])('404s for %s without a read', async (_label, type, id) => {
    await expect(renderPage(type, id)).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockGetPartyForStaff).not.toHaveBeenCalled();
  });

  it('404s for a party that does not exist', async () => {
    mockGetPartyForStaff.mockResolvedValue(undefined);
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockLoadTeamMembers).not.toHaveBeenCalled();
  });

  it('projects members to the display DTO and lets a super_admin transfer', async () => {
    await renderPage();

    expect(screen.getByTestId('crumb')).toHaveTextContent('Acme ownership');
    expect(workspaceProps.last).toEqual({
      party: PARTY,
      members: [
        {
          userId: 'u1',
          name: 'Dana Lee',
          email: 'dana@acme.com',
          role: 'owner',
          consults: true,
          applying: false,
        },
      ],
      canTransfer: true,
      permissionName: 'Transfer party ownership',
    });
  });

  it('renders view-only for a staff admin, who holds VIEW_PLATFORM_ADMIN but not the transfer token', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    await renderPage();
    expect(workspaceProps.last).toMatchObject({
      canTransfer: false,
      permissionName: 'Transfer party ownership',
    });
  });

  it('hands the workspace `members: null` when the members read fails', async () => {
    mockLoadTeamMembers.mockResolvedValue(null);
    await renderPage();
    expect(workspaceProps.last).toMatchObject({ members: null });
  });
});
