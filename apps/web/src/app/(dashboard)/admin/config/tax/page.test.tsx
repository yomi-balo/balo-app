import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

const {
  mockGetCurrentUser,
  mockRedirect,
  mockNotFound,
  mockHasPlatformCapability,
  mockLoadConfig,
  mockListRecentChanges,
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
  mockLoadConfig: vi.fn(),
  mockListRecentChanges: vi.fn(),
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
vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@balo/db', () => ({
  billingConfigRepository: {
    loadConfig: (...a: unknown[]) => mockLoadConfig(...a),
    listRecentChanges: (...a: unknown[]) => mockListRecentChanges(...a),
  },
}));
vi.mock('@/lib/logging', () => ({
  log: { error: (...a: unknown[]) => mockLogError(...a), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/components/layout/breadcrumb-context', () => ({
  EntityCrumb: ({ label }: { label: string }) => <span data-testid="crumb">{label}</span>,
}));

const workspaceProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./_components/tax-billing-workspace', () => ({
  TaxBillingWorkspace: (props: unknown) => {
    workspaceProps.last = props;
    return <div data-testid="workspace" />;
  },
}));

import { PLATFORM_CAPABILITIES, platformRoleHasCapability } from '@balo/shared/authz';
import AdminTaxBillingPage from './page';

const ADMIN = { id: 'admin-1', platformRole: 'admin' };
const SUPER_ADMIN = { id: 'super-1', platformRole: 'super_admin' };

const SNAPSHOT = {
  entities: [
    {
      id: 'e-au',
      code: 'AU',
      displayName: 'Balo AU',
      legalName: 'Balo Pty',
      taxNumber: '12',
      address: 'Sydney',
      countryCode: 'AU',
      invoiceCurrency: 'AUD',
      status: 'active',
      activatedAt: new Date('2026-01-01T00:00:00Z'),
      activatedByUserId: null,
    },
  ],
  routing: [],
  rules: [],
};

const CHANGE = {
  id: 'c1',
  action: 'billing_config.entity_activated',
  createdAt: new Date('2026-12-15T05:00:00.000Z'),
  metadata: { before: {}, after: {}, reason: 'Registered', billingEntityCode: 'AU' },
  actorFirstName: 'Sam',
  actorLastName: 'Staff',
};

const renderPage = async (): Promise<void> => {
  render(await AdminTaxBillingPage());
};

beforeEach(() => {
  vi.clearAllMocks();
  workspaceProps.last = null;
  mockGetCurrentUser.mockResolvedValue(SUPER_ADMIN);
  mockHasPlatformCapability.mockImplementation(
    (user: { platformRole: 'user' | 'admin' | 'super_admin' }, capability: string) =>
      platformRoleHasCapability(user.platformRole, capability as never)
  );
  mockLoadConfig.mockResolvedValue(SNAPSHOT);
  mockListRecentChanges.mockResolvedValue([CHANGE]);
});

describe('AdminTaxBillingPage', () => {
  it('redirects a signed-out visitor to login', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('404s without VIEW_PLATFORM_ADMIN, before any repository read', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u', platformRole: 'user' });
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      expect.anything(),
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
    );
    expect(mockLoadConfig).not.toHaveBeenCalled();
  });

  it('shows an admin the page read-only (canManage false)', async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    await renderPage();
    expect(workspaceProps.last).toMatchObject({ canManage: false });
  });

  it('gives a super_admin canManage and projects config and changes to DTOs', async () => {
    await renderPage();

    expect(screen.getByTestId('crumb')).toHaveTextContent('Tax and billing');
    expect(mockListRecentChanges).toHaveBeenCalledWith(20);
    const props = workspaceProps.last as {
      canManage: boolean;
      config: { entities: Record<string, unknown>[] };
      changes: Record<string, unknown>[];
    };
    expect(props.canManage).toBe(true);
    expect(props.config.entities[0]).not.toHaveProperty('activatedAt');
    expect(props.config.entities[0]).toMatchObject({ code: 'AU', activationBlockers: [] });
    expect(props.changes).toEqual([
      {
        id: 'c1',
        what: 'Switched on Balo AU',
        who: 'Sam Staff',
        whenIso: '2026-12-15T05:00:00.000Z',
        reason: 'Registered',
      },
    ]);
  });

  it('logs and hands the workspace `config: null` when the config read fails, still loading changes', async () => {
    mockLoadConfig.mockRejectedValue(new Error('db down'));
    await renderPage();

    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load billing config for staff',
      expect.objectContaining({ error: 'db down' })
    );
    expect(workspaceProps.last).toMatchObject({ config: null });
    expect((workspaceProps.last as { changes: unknown[] }).changes).toHaveLength(1);
  });

  it('logs and hands the workspace `changes: null` when the changes read fails', async () => {
    mockListRecentChanges.mockRejectedValue('plain failure');
    await renderPage();

    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load recent billing config changes for staff',
      expect.objectContaining({ error: 'plain failure' })
    );
    expect(workspaceProps.last).toMatchObject({ changes: null });
    expect((workspaceProps.last as { config: unknown }).config).not.toBeNull();
  });
});
