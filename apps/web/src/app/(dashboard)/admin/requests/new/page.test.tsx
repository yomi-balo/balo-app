import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type { SessionUser } from '@/lib/auth/session';

const {
  mockGetCurrentUser,
  mockCanRaise,
  mockHasCapability,
  mockHoldsLive,
  mockListStaff,
  mockRedirect,
  mockNotFound,
  mockLogError,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockCanRaise: vi.fn(),
  mockHasCapability: vi.fn(),
  mockHoldsLive: vi.fn(),
  mockListStaff: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  mockLogError: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  canRaiseRequestForCompany: mockCanRaise,
}));
vi.mock('@/lib/authz/platform', () => ({
  hasPlatformCapability: mockHasCapability,
  PLATFORM_CAPABILITIES: { ASSIGN_ANY_REQUEST_OWNER: 'assign_any_request_owner' },
}));
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: mockHoldsLive,
}));
vi.mock('@balo/db', () => ({ usersRepository: { listPlatformStaff: mockListStaff } }));
vi.mock('@/lib/logging', () => ({ log: { error: mockLogError, warn: vi.fn(), info: vi.fn() } }));
vi.mock('../_actions/check-client-domain', () => ({ checkClientSetupDomainAction: vi.fn() }));
vi.mock('@/components/balo/project-request/panel', () => ({ ProjectRequestPanel: () => null }));

import AdminNewRequestPage from './page';

const USER = { id: 'staff-1' } as SessionUser;

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(USER);
  mockCanRaise.mockResolvedValue(true);
  mockHasCapability.mockReturnValue(true);
  mockHoldsLive.mockResolvedValue(true);
  mockListStaff.mockResolvedValue([
    { id: 'staff-1', firstName: 'Ada', lastName: 'Lovelace' },
    { id: 'staff-2', firstName: null, lastName: null },
  ]);
});

describe('AdminNewRequestPage (BAL-693)', () => {
  it('redirects a signed-out viewer to /login', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(AdminNewRequestPage()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('404s for a viewer who may not raise requests, loading nothing', async () => {
    mockCanRaise.mockResolvedValue(false);
    await expect(AdminNewRequestPage()).rejects.toThrow('NOT_FOUND');
    expect(mockCanRaise).toHaveBeenCalledWith(USER, null);
    expect(mockListStaff).not.toHaveBeenCalled();
  });

  it('loads the staff roster for an owner-assigner and offers it as owners', async () => {
    render(await AdminNewRequestPage());
    expect(mockHoldsLive).toHaveBeenCalledWith('staff-1', 'assign_any_request_owner');
    expect(screen.getByRole('option', { name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Balo staff' })).toBeInTheDocument();
    expect(screen.getByLabelText('Balo owner')).toBeEnabled();
  });

  it.each([
    ['the session lacks the owner capability', false, true],
    ['the live read no longer grants it', true, false],
  ])('locks the owner field and skips the roster when %s', async (_n, session, live) => {
    mockHasCapability.mockReturnValue(session);
    mockHoldsLive.mockResolvedValue(live);
    render(await AdminNewRequestPage());
    expect(mockListStaff).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Balo owner')).toBeDisabled();
  });

  it('logs and rethrows when the roster fails so the error boundary renders', async () => {
    mockListStaff.mockRejectedValue(new Error('db down'));
    await expect(AdminNewRequestPage()).rejects.toThrow('db down');
    expect(mockLogError).toHaveBeenCalledWith(
      'Client setup staff roster failed',
      expect.objectContaining({ userId: 'staff-1', error: 'db down' })
    );
  });
});
