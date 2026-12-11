import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type { SessionUser } from '@/lib/auth/session';

const { mockGetCurrentUser, mockCanRaise, mockRedirect, mockNotFound } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockCanRaise: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
  mockNotFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mockRedirect, notFound: mockNotFound }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  canRaiseRequestForCompany: mockCanRaise,
}));

import AdminRequestsPage from './page';

const USER = { id: 'staff-1' } as SessionUser;

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(USER);
  mockCanRaise.mockResolvedValue(true);
});

describe('AdminRequestsPage (BAL-693)', () => {
  it('redirects a signed-out viewer to /login', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(AdminRequestsPage()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockCanRaise).not.toHaveBeenCalled();
  });

  it('404s for a viewer who may not raise requests, asking the gate for a company-less raise', async () => {
    mockCanRaise.mockResolvedValue(false);
    await expect(AdminRequestsPage()).rejects.toThrow('NOT_FOUND');
    expect(mockCanRaise).toHaveBeenCalledWith(USER, null);
  });

  it('renders the one action card with a solid primary link to the setup form', async () => {
    render(await AdminRequestsPage());
    expect(screen.getByRole('heading', { level: 1, name: 'Requests' })).toBeInTheDocument();
    expect(screen.getByText('New request')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: "For a client who isn't on Balo yet" })
    ).toBeInTheDocument();
    expect(screen.getByText(/They hear nothing until you send a proposal/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Set up a client' });
    expect(link).toHaveAttribute('href', '/admin/requests/new');
    expect(link.className).toContain('bg-primary');
  });
});
