import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockHasPlatformCapability,
  mockListCandidates,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockHasPlatformCapability: vi.fn(),
  mockListCandidates: vi.fn(),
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
  homeFeaturedExpertsRepository: { listCandidates: () => mockListCandidates() },
}));

const workspaceProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./_components/featured-experts-workspace', () => ({
  FeaturedExpertsWorkspace: (props: unknown) => {
    workspaceProps.last = props;
    return <div data-testid="workspace" />;
  },
}));

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import AdminFeaturedExpertsPage from './page';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    expertProfileId: 'p-1',
    username: 'dana-lee',
    firstName: 'Dana',
    lastName: 'Lee',
    headline: 'Agentforce architect',
    countryCode: 'AU',
    featuredOnHomeAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  workspaceProps.last = null;
  mockGetCurrentUser.mockResolvedValue(ADMIN);
  mockListCandidates.mockResolvedValue([row()]);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
});

describe('AdminFeaturedExpertsPage', () => {
  it('sends a signed-out visitor to login before reading anything', async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(AdminFeaturedExpertsPage()).rejects.toThrow('NEXT_REDIRECT');

    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockListCandidates).not.toHaveBeenCalled();
  });

  it('404s anyone who cannot open the admin area, before reading anything', async () => {
    mockHasPlatformCapability.mockReturnValue(false);

    await expect(AdminFeaturedExpertsPage()).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockListCandidates).not.toHaveBeenCalled();
  });

  it('gates reachability on VIEW_PLATFORM_ADMIN', async () => {
    render(await AdminFeaturedExpertsPage());

    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      ADMIN,
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
    expect(screen.getByTestId('workspace')).toBeInTheDocument();
  });

  it('projects repository rows into browser DTOs, with a featured flag, never dates or ids of staff', async () => {
    mockListCandidates.mockResolvedValue([
      row(),
      row({
        expertProfileId: 'p-2',
        username: 'sam-ng',
        firstName: 'Sam',
        lastName: null,
        headline: null,
        countryCode: null,
        featuredOnHomeAt: new Date('2026-12-01T00:00:00Z'),
      }),
    ]);

    render(await AdminFeaturedExpertsPage());

    expect(workspaceProps.last).toEqual({
      canManage: true,
      candidates: [
        {
          expertProfileId: 'p-1',
          username: 'dana-lee',
          name: 'Dana Lee',
          headline: 'Agentforce architect',
          countryCode: 'AU',
          featured: false,
        },
        {
          expertProfileId: 'p-2',
          username: 'sam-ng',
          name: 'Sam',
          headline: null,
          countryCode: null,
          featured: true,
        },
      ],
    });
  });

  it('falls back to the username when the expert has no name on file', async () => {
    mockListCandidates.mockResolvedValue([row({ firstName: null, lastName: null })]);

    render(await AdminFeaturedExpertsPage());

    expect((workspaceProps.last as { candidates: { name: string }[] }).candidates[0]?.name).toBe(
      'dana-lee'
    );
  });

  it('lets the page open but disables the controls for staff without MANAGE_HOME_FEATURED_EXPERTS', async () => {
    mockHasPlatformCapability.mockImplementation(
      (_user: unknown, capability: string) => capability === 'view_platform_admin'
    );

    render(await AdminFeaturedExpertsPage());

    expect((workspaceProps.last as { canManage: boolean }).canManage).toBe(false);
  });

  it('lets a failed read reach the segment error boundary rather than swallowing it', async () => {
    mockListCandidates.mockRejectedValue(new Error('db down'));

    await expect(AdminFeaturedExpertsPage()).rejects.toThrow('db down');
  });
});
