import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { TeamMemberView, TeamViewer } from '@/lib/team-members/types';

const mocks = vi.hoisted(() => ({
  changeMemberRole: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  capture: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('@/lib/actions/team-members/change-member-role', () => ({
  changeMemberRole: (...a: unknown[]) => mocks.changeMemberRole(...a),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => mocks.toastSuccess(...a),
    error: (...a: unknown[]) => mocks.toastError(...a),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mocks.capture(...a) }));

import { useMemberRoles } from './use-member-roles';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const OWNER: TeamViewer = { userId: 'owner-1', capabilities: ['manage_members', 'manage_org'] };
const ADMIN: TeamViewer = { userId: 'admin-1', capabilities: ['manage_members'] };

function member(role: string): TeamMemberView {
  return {
    userId: 'u-1',
    name: 'Sam Okafor',
    email: 'sam@x.example',
    avatarUrl: null,
    role,
    origin: { kind: 'joined', at: new Date('2026-07-03T00:00:00Z') },
    expert: null,
  };
}

function setup(viewer: TeamViewer) {
  return renderHook(() => useMemberRoles({ party: 'company', partyId: PARTY_ID, viewer }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useMemberRoles', () => {
  it('applies the role optimistically, then toasts with Undo when the viewer can reverse it', async () => {
    let resolve: (v: unknown) => void = () => {};
    mocks.changeMemberRole.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = setup(OWNER);
    const sam = member('admin');

    act(() => result.current.change(sam, 'member'));

    expect(result.current.roleOf(sam)).toBe('member');
    expect(result.current.isBusy('u-1')).toBe(true);
    expect(mocks.changeMemberRole).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: PARTY_ID,
      userId: 'u-1',
      toRole: 'member',
    });

    await act(async () => resolve({ success: true, changed: true }));

    expect(result.current.isBusy('u-1')).toBe(false);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Sam Okafor is now a member',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) })
    );
  });

  it('Undo reverses the change through the same action', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const { result } = setup(OWNER);
    const sam = member('admin');

    await act(async () => result.current.change(sam, 'member'));
    const [, options] = mocks.toastSuccess.mock.calls[0] ?? [];
    await act(async () => options.action.onClick());

    await waitFor(() => expect(mocks.changeMemberRole).toHaveBeenCalledTimes(2));
    expect(mocks.changeMemberRole).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: 'u-1', toRole: 'admin' })
    );
    expect(result.current.roleOf(sam)).toBe('admin');
  });

  it('offers no Undo when the viewer could not make the reverse change', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const { result } = setup(ADMIN);

    await act(async () => result.current.change(member('member'), 'admin'));

    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sam Okafor is now an admin', {
      action: undefined,
    });
  });

  it('words the toast with "a member" when a member who does not consult returns to the base role', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const { result } = renderHook(() =>
      useMemberRoles({ party: 'agency', partyId: PARTY_ID, viewer: OWNER })
    );
    const dana: TeamMemberView = { ...member('admin'), expert: { kind: 'not_consulting' } };

    await act(async () => result.current.change(dana, 'expert'));

    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Sam Okafor is now a member',
      expect.anything()
    );
  });

  it('offers no Undo when nothing changed', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: false });
    const { result } = setup(OWNER);

    await act(async () => result.current.change(member('admin'), 'member'));

    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sam Okafor is now a member', {
      action: undefined,
    });
  });

  it('rolls back and shows the server’s message on a refusal', async () => {
    mocks.changeMemberRole.mockResolvedValue({
      success: false,
      error: 'Their access just changed. Refresh to see the latest.',
    });
    const { result } = setup(ADMIN);
    const sam = member('member');

    await act(async () => result.current.change(sam, 'admin'));

    expect(result.current.roleOf(sam)).toBe('member');
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Their access just changed. Refresh to see the latest.'
    );
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh after a successful change', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const { result } = setup(OWNER);

    await act(async () => result.current.change(member('admin'), 'member'));

    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('rolls back, reports to Sentry and toasts when the action throws', async () => {
    const boom = new Error('network');
    mocks.changeMemberRole.mockRejectedValue(boom);
    const { result } = setup(ADMIN);
    const sam = member('member');

    await act(async () => result.current.change(sam, 'admin'));

    expect(result.current.roleOf(sam)).toBe('member');
    expect(mocks.capture).toHaveBeenCalledWith(boom);
    expect(mocks.toastError).toHaveBeenCalledWith('Could not change this role. Please try again.');
    expect(result.current.isBusy('u-1')).toBe(false);
  });

  it('ignores a pick that matches the displayed role', () => {
    const { result } = setup(ADMIN);
    act(() => result.current.change(member('member'), 'member'));
    expect(mocks.changeMemberRole).not.toHaveBeenCalled();
  });

  it('drops the override once the change settles, so a later return to the original role shows the server role', async () => {
    mocks.changeMemberRole.mockResolvedValue({ success: true, changed: true });
    const { result } = setup(ADMIN);

    await act(async () => result.current.change(member('member'), 'admin'));

    // The refreshed list carried the promoted role, then someone else demoted them again:
    // the server row is back at the original role and the row must show it, not a stale 'admin'.
    expect(result.current.roleOf(member('admin'))).toBe('admin');
    expect(result.current.roleOf(member('member'))).toBe('member');
    expect(result.current.roleOf(member('expert'))).toBe('expert');
  });

  it('still applies the override while the change is in flight', async () => {
    let resolve: (v: unknown) => void = () => {};
    mocks.changeMemberRole.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = setup(ADMIN);

    act(() => result.current.change(member('member'), 'admin'));
    expect(result.current.roleOf(member('member'))).toBe('admin');
    expect(result.current.roleOf(member('expert'))).toBe('expert');

    await act(async () => resolve({ success: true, changed: true }));
    expect(result.current.roleOf(member('member'))).toBe('member');
  });
});
