import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const { mockGetCurrentUser, mockDeriveWorkspacesForUser, mockRedirect } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockDeriveWorkspacesForUser: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error('REDIRECT');
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mockRedirect }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/workspaces/derive-workspaces', () => ({
  deriveWorkspacesForUser: mockDeriveWorkspacesForUser,
}));

import ExpertLayout from './layout';

const COMPANY = { type: 'company', key: 'company:c1' };
const EXPERT = { type: 'expert', key: 'expert', agencySide: false };
const AGENCY_SIDE = { type: 'expert', key: 'expert', agencySide: true };

async function renderLayout(): Promise<void> {
  const ui = await ExpertLayout({ children: <div data-testid="child">Expert page</div> });
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRedirect.mockImplementation(() => {
    throw new Error('REDIRECT');
  });
});

describe('ExpertLayout', () => {
  it('lets an approved expert in expert mode through', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'expert', expertProfileId: 'p1' });
    mockDeriveWorkspacesForUser.mockResolvedValue({ workspaces: [COMPANY, EXPERT] });

    await renderLayout();

    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(mockDeriveWorkspacesForUser).toHaveBeenCalledWith('u1');
  });

  it('lets an agency member with no expert profile through (the agency side)', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'expert' });
    mockDeriveWorkspacesForUser.mockResolvedValue({ workspaces: [COMPANY, AGENCY_SIDE] });

    await renderLayout();

    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('redirects a user with no membership, no profile and no expert workspace', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'expert' });
    mockDeriveWorkspacesForUser.mockResolvedValue({ workspaces: [COMPANY] });

    await expect(renderLayout()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/dashboard');
  });

  it('redirects when the derivation is null', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'expert' });
    mockDeriveWorkspacesForUser.mockResolvedValue(null);

    await expect(renderLayout()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/dashboard');
  });

  it('redirects a user in client mode without deriving anything', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'client', expertProfileId: 'p1' });

    await expect(renderLayout()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/dashboard');
    expect(mockDeriveWorkspacesForUser).not.toHaveBeenCalled();
  });

  it('redirects when there is no user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(renderLayout()).rejects.toThrow('REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/dashboard');
    expect(mockDeriveWorkspacesForUser).not.toHaveBeenCalled();
  });

  it('fails closed when the derivation throws', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'u1', activeMode: 'expert' });
    mockDeriveWorkspacesForUser.mockRejectedValue(new Error('db down'));

    await expect(renderLayout()).rejects.toThrow('db down');
  });
});
