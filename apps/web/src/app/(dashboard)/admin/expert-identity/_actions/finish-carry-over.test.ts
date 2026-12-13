import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockGetForStaff, mockFindUser, mockFinish, mockPreview, mockLog } = vi.hoisted(
  () => ({
    mockRequire: vi.fn(),
    mockGetForStaff: vi.fn(),
    mockFindUser: vi.fn(),
    mockFinish: vi.fn(),
    mockPreview: vi.fn(),
    mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  })
);

vi.mock('@balo/db', () => ({
  expertIdentityRepository: { getForStaff: (...a: unknown[]) => mockGetForStaff(...a) },
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
  expertAgencyLinkRepository: { previewLink: (...a: unknown[]) => mockPreview(...a) },
}));
vi.mock('./_shared/require-expert-identity-manager', () => ({
  requireExpertIdentityManager: () => mockRequire(),
}));
vi.mock('./_shared/finish-agency-link', () => ({
  finishAgencyLink: (...a: unknown[]) => mockFinish(...a),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { AGENCY_ID, OWNER_ID, PROFILE_ID, makeSnapshot } from '../_lib/expert-identity-fixtures';
import { NOT_CARRIED_NOTE } from '../_lib/expert-identity-view';
import { finishCarryOverAction } from './finish-carry-over';

const STAFF = { id: 'staff-1', platformRole: 'super_admin' };
const DEPARTED = new Date('2026-12-02T00:00:00.000Z');

/** An approved profile with no agency, no departure marker and a live owner: "unfinished". */
const unfinished = (
  lastReattach: unknown = {
    at: new Date(),
    fromUserId: 'old',
    fromEmail: 'o@x.io',
    departedAt: DEPARTED,
    toUserId: OWNER_ID,
    departureAgencyId: AGENCY_ID,
  }
) =>
  makeSnapshot({
    profile: { agencyDepartedAt: null },
    owner: { status: 'active', email: 'maya@gmail.com' },
    lastReattach: lastReattach as never,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
  mockGetForStaff.mockResolvedValue(unfinished());
  mockFindUser.mockResolvedValue({
    id: OWNER_ID,
    email: 'maya@gmail.com',
    emailVerified: true,
    firstName: 'Maya',
    lastName: 'C',
  });
  mockFinish.mockResolvedValue({ ok: true, landing: { kind: 'solo' } });
  mockPreview.mockResolvedValue({ kind: 'solo', reason: 'personal' });
});

describe('finishCarryOverAction', () => {
  it('denies before parsing or any repository call', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await finishCarryOverAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
      code: 'denied',
    });
    expect(mockGetForStaff).not.toHaveBeenCalled();
    expect(mockFinish).not.toHaveBeenCalled();
  });

  it('rejects invalid input', async () => {
    expect(await finishCarryOverAction({ expertProfileId: 'x' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(
      await finishCarryOverAction({ expertProfileId: PROFILE_ID, extra: 1 } as never)
    ).toMatchObject({
      success: false,
    });
  });

  it('finishes for any capability holder, reading the owner and departure from the data', async () => {
    const result = await finishCarryOverAction({ expertProfileId: PROFILE_ID });

    expect(mockFinish).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      actorUserId: 'staff-1',
      departedAt: DEPARTED,
      owner: {
        userId: OWNER_ID,
        email: 'maya@gmail.com',
        emailVerified: true,
        firstName: 'Maya',
        lastName: 'C',
      },
    });
    expect(result).toEqual({ success: true, landing: { kind: 'solo' } });
  });

  it('passes a null departure date when the carry-over row lacks one', async () => {
    mockGetForStaff.mockResolvedValue(
      unfinished({
        at: new Date(),
        fromUserId: 'old',
        fromEmail: 'o@x.io',
        departedAt: null,
        toUserId: OWNER_ID,
        departureAgencyId: AGENCY_ID,
      })
    );

    await finishCarryOverAction({ expertProfileId: PROFILE_ID });

    expect(mockFinish).toHaveBeenCalledWith(expect.objectContaining({ departedAt: null }));
  });

  it.each([
    ['no carry-over row at all', null],
    [
      'a carry-over to another account',
      {
        at: new Date(),
        fromUserId: 'old',
        fromEmail: 'o@x.io',
        departedAt: DEPARTED,
        toUserId: 'someone-else',
        departureAgencyId: AGENCY_ID,
      },
    ],
    [
      'a carry-over row that names no target',
      {
        at: new Date(),
        fromUserId: 'old',
        fromEmail: 'o@x.io',
        departedAt: DEPARTED,
        toUserId: null,
        departureAgencyId: null,
      },
    ],
  ])('refuses %s without touching step 2', async (_label, lastReattach) => {
    mockGetForStaff.mockResolvedValue(unfinished(lastReattach));

    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toEqual({
      success: false,
      error: NOT_CARRIED_NOTE,
      code: 'refused',
    });
    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockFinish).not.toHaveBeenCalled();
  });

  it.each([
    ['an existing membership', { kind: 'existing_membership', agency: { id: AGENCY_ID } }],
    ['a domain join', { kind: 'join', agency: { id: AGENCY_ID } }],
  ])(
    'refuses with the same-agency copy when %s would rejoin the departed agency',
    async (_l, preview) => {
      mockPreview.mockResolvedValue(preview);

      const result = await finishCarryOverAction({ expertProfileId: PROFILE_ID });

      expect(result).toMatchObject({ success: false, code: 'refused', stop: 'same_agency' });
      expect(result).toMatchObject({
        error: expect.stringContaining('This address is on CloudPeak’s domain'),
      });
      expect(mockPreview).toHaveBeenCalledWith({
        userId: OWNER_ID,
        email: 'maya@gmail.com',
        emailVerified: true,
      });
      expect(mockFinish).not.toHaveBeenCalled();
    }
  );

  it('finishes when step 2 would land in a different agency', async () => {
    mockPreview.mockResolvedValue({ kind: 'join', agency: { id: 'another-agency' } });

    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toMatchObject({
      success: true,
    });
    expect(mockFinish).toHaveBeenCalled();
  });

  it.each([
    ['a dormant profile', makeSnapshot()],
    [
      'a profile that has an agency',
      makeSnapshot({
        profile: { agencyId: 'agency-1', agencyDepartedAt: null },
        owner: { status: 'active' },
      }),
    ],
    ['a profile that does not exist', undefined],
  ])('returns stale for %s, without step 2', async (_label, snapshot) => {
    mockGetForStaff.mockResolvedValue(snapshot);

    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toEqual({
      success: false,
      error: 'This profile changed while you were here. Check it again before trying.',
      code: 'stale',
    });
    expect(mockFinish).not.toHaveBeenCalled();
  });

  it('returns stale when the owner account is gone', async () => {
    mockFindUser.mockResolvedValue(undefined);
    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toMatchObject({
      code: 'stale',
    });
  });

  it('returns the save-failed copy when step 2 fails again', async () => {
    mockFinish.mockResolvedValue({ ok: false });

    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
  });

  it('logs a throw and returns the save-failed copy', async () => {
    mockGetForStaff.mockRejectedValue(new Error('db down'));

    expect(await finishCarryOverAction({ expertProfileId: PROFILE_ID })).toMatchObject({
      success: false,
    });
    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to finish a carry-over',
      expect.objectContaining({ error: 'db down' })
    );
  });
});
