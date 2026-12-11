import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockList, mockResolve, mockLink, mockAdopt, mockStamp, mockPublish, mockLogError } =
  vi.hoisted(() => ({
    mockList: vi.fn(),
    mockResolve: vi.fn(),
    mockLink: vi.fn(),
    mockAdopt: vi.fn(),
    mockStamp: vi.fn(),
    mockPublish: vi.fn(),
    mockLogError: vi.fn(),
  }));

vi.mock('@balo/db', () => ({
  expertAgencyLinkRepository: {
    listProfilesMissingAgency: mockList,
    resolve: mockResolve,
    link: mockLink,
  },
  payoutsRepository: { adoptLegacyProfileDetails: mockAdopt },
  expertPayoutRecordsRepository: { stampPayeeFromProfile: mockStamp },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mockLogError }),
}));
vi.mock('../../notifications/index.js', () => ({
  notificationEvents: { publish: mockPublish },
}));
vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockPublish },
}));

import { BACKFILL_STATUSES, runExpertAgencyBackfill } from './backfill-expert-agencies.js';

function profile(n: number): Record<string, unknown> {
  return {
    expertProfileId: `profile_${n}`,
    applicationStatus: 'approved',
    userId: `user_${n}`,
    email: `p${n}@acme.test`,
    emailVerified: true,
    firstName: 'Pat',
    lastName: `Lee${n}`,
  };
}

describe('runExpertAgencyBackfill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([profile(1), profile(2)]);
    mockStamp.mockResolvedValue(0);
  });

  it('lists the submitted, under_review and approved profiles missing an agency', async () => {
    await runExpertAgencyBackfill({ apply: false });
    expect(mockList).toHaveBeenCalledWith(BACKFILL_STATUSES);
    expect([...BACKFILL_STATUSES]).toEqual(['submitted', 'under_review', 'approved']);
  });

  it('a dry run reports the resolution per profile and calls no writer', async () => {
    mockResolve
      .mockResolvedValueOnce({ kind: 'solo' })
      .mockResolvedValueOnce({ kind: 'provision', name: 'Acme' });

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toEqual([
      {
        expertProfileId: 'profile_1',
        userId: 'user_1',
        applicationStatus: 'approved',
        mode: 'dry_run',
        resolution: 'solo',
      },
      {
        expertProfileId: 'profile_2',
        userId: 'user_2',
        applicationStatus: 'approved',
        mode: 'dry_run',
        resolution: 'provision',
      },
    ]);
    expect(mockResolve).toHaveBeenCalledWith('p1@acme.test', true);
    expect(mockLink).not.toHaveBeenCalled();
    expect(mockAdopt).not.toHaveBeenCalled();
    expect(mockStamp).not.toHaveBeenCalled();
  });

  it('apply links each profile, then adopts its legacy payout details', async () => {
    mockLink
      .mockResolvedValueOnce({ outcome: 'solo', agencyId: 'agency_1', fresh: true })
      .mockResolvedValueOnce({ outcome: 'join', agencyId: 'agency_2', fresh: true });
    mockAdopt.mockResolvedValueOnce('adopted').mockResolvedValueOnce('none');
    mockStamp.mockResolvedValueOnce(3).mockResolvedValueOnce(0);

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(mockLink).toHaveBeenNthCalledWith(1, {
      userId: 'user_1',
      email: 'p1@acme.test',
      emailVerified: true,
      firstName: 'Pat',
      lastName: 'Lee1',
      expertProfileId: 'profile_1',
    });
    expect(mockAdopt).toHaveBeenNthCalledWith(1, 'profile_1');
    expect(mockAdopt).toHaveBeenNthCalledWith(2, 'profile_2');
    expect(mockStamp).toHaveBeenNthCalledWith(1, 'profile_1');
    expect(mockStamp).toHaveBeenNthCalledWith(2, 'profile_2');
    expect(rows).toMatchObject([
      {
        mode: 'applied',
        outcome: 'solo',
        agencyId: 'agency_1',
        payoutDetails: 'adopted',
        payoutRecordsStamped: 3,
      },
      {
        mode: 'applied',
        outcome: 'join',
        agencyId: 'agency_2',
        payoutDetails: 'none',
        payoutRecordsStamped: 0,
      },
    ]);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('never publishes a notification, on a dry run or on apply', async () => {
    mockResolve.mockResolvedValue({ kind: 'solo' });
    mockLink.mockResolvedValue({ outcome: 'join', agencyId: 'agency_1', fresh: true });
    mockAdopt.mockResolvedValue('none');

    await runExpertAgencyBackfill({ apply: false });
    await runExpertAgencyBackfill({ apply: true });

    expect(mockPublish).not.toHaveBeenCalled();
  });

  it("reports one profile's failure and continues with the rest", async () => {
    mockLink
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ outcome: 'solo', agencyId: 'agency_2', fresh: true });
    mockAdopt.mockResolvedValue('none');

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(rows[0]).toMatchObject({ expertProfileId: 'profile_1', mode: 'failed', error: 'boom' });
    expect(rows[1]).toMatchObject({ expertProfileId: 'profile_2', mode: 'applied' });
    expect(mockAdopt).toHaveBeenCalledTimes(1);
    expect(mockStamp).toHaveBeenCalledTimes(1);
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });

  it('reports a failure thrown by the adopt step too', async () => {
    mockList.mockResolvedValue([profile(1)]);
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency_1', fresh: true });
    mockAdopt.mockRejectedValue('adopt failed');

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(rows).toMatchObject([{ mode: 'failed', error: 'adopt failed' }]);
    expect(mockStamp).not.toHaveBeenCalled();
  });

  it('reports a failure thrown by the stamp step too', async () => {
    mockList.mockResolvedValue([profile(1)]);
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency_1', fresh: true });
    mockAdopt.mockResolvedValue('none');
    mockStamp.mockRejectedValue(new Error('stamp failed'));

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(rows).toMatchObject([{ mode: 'failed', error: 'stamp failed' }]);
  });

  it('returns no rows when every profile already has an agency', async () => {
    mockList.mockResolvedValue([]);
    await expect(runExpertAgencyBackfill({ apply: true })).resolves.toEqual([]);
  });
});
