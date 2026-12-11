import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type { SessionUser } from '@/lib/auth/session';

const { mockGetCurrentUser, mockRedirect, mockNotFound } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  // BAL-548 — `AdminSectionNav` (rendered inside this layout now) reads the pathname.
  usePathname: () => '/admin',
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
// BAL-693 — the chip hint. Mocked because the real module reads the DB; the gate under test here
// is the layout's own `VIEW_PLATFORM_ADMIN` check.
const { mockMayRaise } = vi.hoisted(() => ({ mockMayRaise: vi.fn() }));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  sessionMayRaiseRequests: mockMayRaise,
}));
// ⚠ Do NOT mock `@/lib/authz/platform` — it is pure and synchronous, and mocking it would make
// the gate assertion vacuous. Let the real predicate run over the seeded `platformRole`.

import AdminLayout from './layout';

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-1',
    email: 'staff@example.com',
    firstName: 'Staff',
    lastName: 'Member',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-1',
    companyName: 'Balo',
    companyRole: 'member',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockMayRaise.mockReturnValue(true);
  mockRedirect.mockImplementation(() => {
    throw new Error('REDIRECT');
  });
  mockNotFound.mockImplementation(() => {
    throw new Error('NOT_FOUND');
  });
});

describe('AdminLayout (BAL-534)', () => {
  it('redirects to /login when there is no user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(AdminLayout({ children: <div /> })).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it('notFound()s for a non-staff platformRole', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'user' }));
    await expect(AdminLayout({ children: <div /> })).rejects.toThrow('NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });

  it('renders children for platformRole "admin"', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    const ui = await AdminLayout({ children: <div data-testid="child">Child</div> });
    render(ui);
    expect(screen.getByText('Child')).toBeInTheDocument();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it('BAL-548: renders the AdminSectionNav chip sub-nav above the children', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    const ui = await AdminLayout({ children: <div data-testid="child">Child</div> });
    render(ui);
    expect(screen.getByRole('navigation', { name: 'Balo admin sections' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/admin');
    expect(screen.getByRole('link', { name: 'Config & catalogue' })).toHaveAttribute(
      'href',
      '/admin/catalogue'
    );
  });

  it('BAL-693: shows the Requests chip to a viewer who may raise requests', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    render(await AdminLayout({ children: <div /> }));
    expect(screen.getByRole('link', { name: 'Requests' })).toHaveAttribute(
      'href',
      '/admin/requests'
    );
  });

  it('BAL-693: hides the Requests chip without the capability, keeping the other chips', async () => {
    mockMayRaise.mockReturnValue(false);
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    render(await AdminLayout({ children: <div /> }));
    expect(screen.queryByRole('link', { name: 'Requests' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('renders children for platformRole "super_admin"', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'super_admin' }));
    const ui = await AdminLayout({ children: <div data-testid="child">Child</div> });
    render(ui);
    expect(screen.getByText('Child')).toBeInTheDocument();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockNotFound).not.toHaveBeenCalled();
  });
});
