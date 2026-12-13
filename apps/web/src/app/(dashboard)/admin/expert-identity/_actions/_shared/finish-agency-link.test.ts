import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockLink, mockPublish, mockLanding, mockEmit, mockRevalidate, mockLog } = vi.hoisted(
  () => ({
    mockLink: vi.fn(),
    mockPublish: vi.fn(),
    mockLanding: vi.fn(),
    mockEmit: vi.fn(),
    mockRevalidate: vi.fn(),
    mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  })
);

vi.mock('@balo/db', () => ({
  expertIdentityRepository: { landingFromLinkResult: (...a: unknown[]) => mockLanding(...a) },
}));
vi.mock('@/lib/expert-agency/link-expert-agency', () => ({
  runLinkExpertAgency: (...a: unknown[]) => mockLink(...a),
  publishAgencyResolutionNotifications: (...a: unknown[]) => mockPublish(...a),
}));
vi.mock('@/lib/analytics/expert-identity', () => ({
  emitExpertProfileReattached: (...a: unknown[]) => mockEmit(...a),
}));
vi.mock('./after-expert-identity-change', () => ({
  revalidateExpertIdentity: (...a: unknown[]) => mockRevalidate(...a),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { finishAgencyLink, type FinishAgencyLinkInput } from './finish-agency-link';

const DEPARTED = new Date('2026-12-02T00:00:00.000Z');
const input = (overrides: Partial<FinishAgencyLinkInput> = {}): FinishAgencyLinkInput => ({
  expertProfileId: 'profile-1',
  actorUserId: 'staff-1',
  departedAt: DEPARTED,
  owner: {
    userId: 'owner-1',
    email: 'maya@gmail.com',
    emailVerified: true,
    firstName: 'Maya',
    lastName: 'Chen',
  },
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPublish.mockResolvedValue(undefined);
  mockLanding.mockResolvedValue({
    landing: { kind: 'join', agencyName: 'Acme', existingMembership: false },
    kind: 'joined',
  });
});

describe('finishAgencyLink', () => {
  it.each([
    [
      'join',
      'joined',
      { kind: 'join', agencyName: 'Acme', existingMembership: false },
      { kind: 'join', agencyName: 'Acme' },
    ],
    [
      'provision',
      'provisioned',
      { kind: 'provision', agencyName: 'Acme', domain: 'acme.com' },
      { kind: 'provision', agencyName: 'Acme' },
    ],
  ])('words a %s through the shared mapping and tracks %s', async (outcome, kind, landing, dto) => {
    mockLink.mockResolvedValue({ outcome, agencyId: 'agency-1', fresh: true });
    mockLanding.mockResolvedValue({ landing, kind });

    const result = await finishAgencyLink(input());

    expect(result).toEqual({ ok: true, landing: dto });
    expect(mockLanding).toHaveBeenCalledWith(
      { outcome, agencyId: 'agency-1', fresh: true },
      { email: 'maya@gmail.com', emailVerified: true }
    );
    expect(mockEmit).toHaveBeenCalledWith({
      departedAt: DEPARTED,
      agencyKind: kind,
      actorUserId: 'staff-1',
    });
    expect(mockRevalidate).toHaveBeenCalledWith('profile-1');
  });

  it('shows solo copy and tracks solo when the mapping reads an existing one-person agency as solo', async () => {
    mockLink.mockResolvedValue({ outcome: 'join', agencyId: 'agency-1', fresh: false });
    mockLanding.mockResolvedValue({ landing: { kind: 'solo', why: 'existing' }, kind: 'solo' });

    expect(await finishAgencyLink(input())).toEqual({ ok: true, landing: { kind: 'solo' } });
    expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ agencyKind: 'solo' }));
  });

  it('maps a solo outcome to the solo kind', async () => {
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency-1', fresh: true });
    mockLanding.mockResolvedValue({ landing: { kind: 'solo', why: 'personal' }, kind: 'solo' });

    expect(await finishAgencyLink(input())).toEqual({ ok: true, landing: { kind: 'solo' } });
    expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ agencyKind: 'solo' }));
  });

  it('publishes the agency notifications with the owner id and links with the DB-sourced owner', async () => {
    const result = { outcome: 'join', agencyId: 'agency-1', fresh: true, membershipId: 'm-1' };
    mockLink.mockResolvedValue(result);

    await finishAgencyLink(input());

    expect(mockLink).toHaveBeenCalledWith({
      userId: 'owner-1',
      email: 'maya@gmail.com',
      emailVerified: true,
      firstName: 'Maya',
      lastName: 'Chen',
      expertProfileId: 'profile-1',
    });
    expect(mockPublish).toHaveBeenCalledWith(result, 'owner-1');
  });

  it('emits nothing for already_linked but still words the landing', async () => {
    mockLink.mockResolvedValue({ outcome: 'already_linked', agencyId: 'agency-1', fresh: false });
    mockLanding.mockResolvedValue({ landing: { kind: 'solo', why: 'existing' }, kind: 'solo' });

    expect(await finishAgencyLink(input())).toEqual({ ok: true, landing: { kind: 'solo' } });
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it('skips analytics, with a warning, when the departure date is unknown', async () => {
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency-1', fresh: true });
    mockLanding.mockResolvedValue({ landing: { kind: 'solo', why: 'personal' }, kind: 'solo' });

    const result = await finishAgencyLink(input({ departedAt: null }));

    expect(result.ok).toBe(true);
    expect(mockEmit).not.toHaveBeenCalled();
    expect(mockLog.warn).toHaveBeenCalled();
  });

  it('logs a throw and returns ok:false', async () => {
    mockLink.mockRejectedValue(new Error('db down'));

    expect(await finishAgencyLink(input())).toEqual({ ok: false });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Expert agency step failed after a staff carry-over',
      expect.objectContaining({ expertProfileId: 'profile-1', error: 'db down' })
    );
    expect(mockEmit).not.toHaveBeenCalled();
  });
});
