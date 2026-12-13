import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockHasPlatformCapability,
  mockGetForStaff,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockHasPlatformCapability: vi.fn(),
  mockGetForStaff: vi.fn(),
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
  expertIdentityRepository: { getForStaff: (...a: unknown[]) => mockGetForStaff(...a) },
}));
vi.mock('@/components/layout/breadcrumb-context', () => ({
  EntityCrumb: ({ label }: { label: string }) => <span data-testid="crumb">{label}</span>,
}));

const workspaceProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('../_components/staff-expert-identity-workspace', () => ({
  StaffExpertIdentityWorkspace: (props: unknown) => {
    workspaceProps.last = props;
    return <div data-testid="workspace" />;
  },
}));

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import { PROFILE_ID, makeSnapshot } from '../_lib/expert-identity-fixtures';
import AdminExpertIdentityPage from './page';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const SUPER_ADMIN = { id: 'super-1', platformRole: 'super_admin' };

const renderPage = async (id = PROFILE_ID): Promise<void> => {
  const ui = await AdminExpertIdentityPage({ params: Promise.resolve({ expertProfileId: id }) });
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
  mockGetForStaff.mockResolvedValue(makeSnapshot());
});

describe('AdminExpertIdentityPage', () => {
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
    expect(mockGetForStaff).not.toHaveBeenCalled();
  });

  it('404s for a non-uuid id without a read', async () => {
    await expect(renderPage('not-a-uuid')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockGetForStaff).not.toHaveBeenCalled();
  });

  it('404s for a profile that does not exist', async () => {
    mockGetForStaff.mockResolvedValue(undefined);
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('projects the snapshot to the page DTO and lets a super_admin act', async () => {
    await renderPage();

    expect(screen.getByTestId('crumb')).toHaveTextContent('Maya Chen’s profile');
    expect(workspaceProps.last).toMatchObject({
      dto: {
        expertProfileId: PROFILE_ID,
        state: 'dormant',
        name: 'Maya Chen',
        putBack: 'available',
      },
      canAct: true,
      permissionName: 'Manage expert identity',
    });
  });

  it('renders view-only for a staff admin, who can see the page but does not hold the token', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    await renderPage();
    expect(workspaceProps.last).toMatchObject({
      canAct: false,
      permissionName: 'Manage expert identity',
    });
  });
});
