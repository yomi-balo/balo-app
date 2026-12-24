import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockHasPlatformCapability,
  mockLoad,
  mockLogError,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockHasPlatformCapability: vi.fn(),
  mockLoad: vi.fn(),
  mockLogError: vi.fn(),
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
vi.mock('next/navigation', () => ({ redirect: mockRedirect, notFound: mockNotFound }));
vi.mock('./_lib/load-starters-admin', () => ({ loadStartersAdmin: () => mockLoad() }));
vi.mock('@/lib/logging', () => ({
  log: { error: (...a: unknown[]) => mockLogError(...a), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/components/layout/breadcrumb-context', () => ({
  EntityCrumb: ({ label }: { label: string }) => <span data-testid="crumb">{label}</span>,
}));

const workspaceProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./_components/starters-workspace', () => ({
  StartersWorkspace: (props: unknown) => {
    workspaceProps.last = props;
    return <div data-testid="workspace" />;
  },
}));

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import AdminStartersPage from './page';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const VIEW = { shownNow: [], suggestions: [], live: [], away: [], mergeTargets: [] };

const renderPage = async (): Promise<void> => {
  render(await AdminStartersPage());
};

beforeEach(() => {
  vi.clearAllMocks();
  workspaceProps.last = null;
  mockGetCurrentUser.mockResolvedValue(ADMIN);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
  mockLoad.mockResolvedValue(VIEW);
});

describe('AdminStartersPage', () => {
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
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('renders the crumb and hands the workspace the view, canManage and the Sydney day', async () => {
    await renderPage();
    expect(screen.getByTestId('crumb')).toHaveTextContent('Starter suggestions');
    expect(workspaceProps.last).toMatchObject({
      view: VIEW,
      canManage: true,
      todayInPinZone: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      ADMIN,
      PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS
    );
  });

  it('is read-only for a viewer without MANAGE_REQUEST_STARTERS', async () => {
    mockHasPlatformCapability.mockImplementation(
      (_user: unknown, capability: string) =>
        capability === PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
    await renderPage();
    expect(workspaceProps.last).toMatchObject({ canManage: false });
  });

  it.each([
    ['an Error', new Error('db down'), 'db down'],
    ['a non-Error', 'plain failure', 'plain failure'],
  ])(
    'logs and hands the workspace view null when the load throws %s',
    async (_n, thrown, message) => {
      mockLoad.mockRejectedValue(thrown);
      await renderPage();
      expect(mockLogError).toHaveBeenCalledWith(
        'Failed to load starter suggestions for staff',
        expect.objectContaining({ error: message })
      );
      expect(workspaceProps.last).toMatchObject({ view: null });
    }
  );
});
