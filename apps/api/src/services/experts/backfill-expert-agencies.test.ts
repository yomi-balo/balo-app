import { describe, it, expect, beforeEach, vi } from 'vitest';

const {
  mockList,
  mockListHalfDone,
  mockResolve,
  mockLink,
  mockAdopt,
  mockStamp,
  mockAgencyCandidate,
  mockLegacyCandidate,
  mockPublish,
  mockLogError,
} = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockListHalfDone: vi.fn(),
  mockResolve: vi.fn(),
  mockLink: vi.fn(),
  mockAdopt: vi.fn(),
  mockStamp: vi.fn(),
  mockAgencyCandidate: vi.fn(),
  mockLegacyCandidate: vi.fn(),
  mockPublish: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@balo/db', async (importOriginal) => {
  // The tie rule is the real one: the dry run's prediction must match what adopt does.
  const { pickPayoutDetailsWinner } = await importOriginal<typeof import('@balo/db')>();
  return {
    pickPayoutDetailsWinner,
    expertAgencyLinkRepository: {
      listProfilesMissingAgency: mockList,
      listLinkedProfilesWithUnadoptedPayouts: mockListHalfDone,
      resolve: mockResolve,
      link: mockLink,
    },
    payoutsRepository: {
      adoptLegacyProfileDetails: mockAdopt,
      findAgencyTieCandidate: mockAgencyCandidate,
      findLegacyTieCandidate: mockLegacyCandidate,
    },
    expertPayoutRecordsRepository: { stampPayeeFromProfile: mockStamp },
  };
});
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mockLogError }),
}));
vi.mock('../../notifications/index.js', () => ({
  notificationEvents: { publish: mockPublish },
}));
vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockPublish },
}));

import type { PayoutDetailsTieCandidate } from '@balo/db';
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

function halfDone(n: number): Record<string, unknown> {
  return {
    expertProfileId: `linked_${n}`,
    applicationStatus: 'approved',
    userId: `linked_user_${n}`,
    agencyId: `agency_${n}`,
    hasUnadoptedPayoutDetails: true,
    hasUnstampedPayoutRecords: false,
  };
}

const OLD = new Date('2025-01-01T00:00:00Z');
const NEW = new Date('2026-06-01T00:00:00Z');

function tieCandidate(overrides: Partial<PayoutDetailsTieCandidate>): PayoutDetailsTieCandidate {
  return {
    id: 'details_x',
    expertProfileId: 'profile_x',
    isOwnerRow: false,
    verifiedAt: null,
    beneficiaryRegisteredAt: null,
    createdAt: OLD,
    ...overrides,
  };
}

const ACME = { id: 'agency_acme', name: 'Acme', memberCount: 3 };

describe('runExpertAgencyBackfill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([profile(1), profile(2)]);
    mockListHalfDone.mockResolvedValue([]);
    mockStamp.mockResolvedValue(0);
    mockAgencyCandidate.mockResolvedValue(undefined);
    mockLegacyCandidate.mockResolvedValue(undefined);
  });

  it('lists the submitted, under_review and approved profiles missing an agency', async () => {
    await runExpertAgencyBackfill({ apply: false });
    expect(mockList).toHaveBeenCalledWith(BACKFILL_STATUSES);
    expect([...BACKFILL_STATUSES]).toEqual(['submitted', 'under_review', 'approved']);
    expect(mockListHalfDone).toHaveBeenCalledTimes(1);
  });

  it('a dry run reports the predicted link per profile and calls no writer', async () => {
    mockList.mockResolvedValue([profile(1), { ...profile(2), email: 'p2@globex.test' }]);
    mockResolve
      .mockResolvedValueOnce({ kind: 'solo' })
      .mockResolvedValueOnce({ kind: 'provision', name: 'Globex' });

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toEqual([
      {
        pass: 'link',
        expertProfileId: 'profile_1',
        userId: 'user_1',
        applicationStatus: 'approved',
        mode: 'dry_run',
        resolution: 'solo',
        agencyKey: 'solo:profile_1',
        agencyName: null,
        domain: null,
        role: 'owner',
        provisionedBy: null,
        hasLegacyPayoutDetails: false,
        payoutDetails: 'none',
        payoutDetailsAgainst: null,
      },
      {
        pass: 'link',
        expertProfileId: 'profile_2',
        userId: 'user_2',
        applicationStatus: 'approved',
        mode: 'dry_run',
        resolution: 'provision',
        agencyKey: 'domain:globex.test',
        agencyName: 'Globex',
        domain: 'globex.test',
        role: 'owner',
        provisionedBy: 'profile_2',
        hasLegacyPayoutDetails: false,
        payoutDetails: 'none',
        payoutDetailsAgainst: null,
      },
    ]);
    expect(mockResolve).toHaveBeenCalledWith('p1@acme.test', true);
    expect(mockLegacyCandidate).toHaveBeenCalledWith('profile_1', null);
    expect(mockLink).not.toHaveBeenCalled();
    expect(mockAdopt).not.toHaveBeenCalled();
    expect(mockStamp).not.toHaveBeenCalled();
  });

  it('a dry run reports a later profile on a domain provisioned earlier in the run as joining it', async () => {
    mockResolve.mockResolvedValue({ kind: 'provision', name: 'Acme' });

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toMatchObject([
      { resolution: 'provision', agencyKey: 'domain:acme.test', role: 'owner' },
      {
        expertProfileId: 'profile_2',
        resolution: 'join',
        agencyKey: 'domain:acme.test',
        agencyName: 'Acme',
        domain: 'acme.test',
        role: 'member',
        provisionedBy: 'profile_1',
      },
    ]);
    expect(mockAgencyCandidate).not.toHaveBeenCalled();
  });

  it("a dry run predicts the provisioner's details win as the owner's, superseding a newer verified joiner's", async () => {
    mockResolve.mockResolvedValue({ kind: 'provision', name: 'Acme' });
    mockLegacyCandidate.mockImplementation(async (expertProfileId: string) =>
      expertProfileId === 'profile_1'
        ? tieCandidate({ id: 'details_1', expertProfileId })
        : tieCandidate({ id: 'details_2', expertProfileId, verifiedAt: NEW })
    );

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toMatchObject([
      { hasLegacyPayoutDetails: true, payoutDetails: 'adopted', payoutDetailsAgainst: null },
      {
        hasLegacyPayoutDetails: true,
        payoutDetails: 'superseded',
        payoutDetailsAgainst: 'profile profile_1',
      },
    ]);
  });

  it("a dry run predicts a verified joiner's details replacing an existing agency's unverified member row", async () => {
    mockResolve.mockResolvedValue({ kind: 'join', agency: ACME });
    mockAgencyCandidate.mockResolvedValue(
      tieCandidate({ id: 'details_acme', expertProfileId: 'profile_old', createdAt: NEW })
    );
    mockLegacyCandidate.mockImplementation(async (expertProfileId: string) =>
      expertProfileId === 'profile_1'
        ? tieCandidate({ id: 'details_1', expertProfileId, verifiedAt: OLD })
        : tieCandidate({ id: 'details_2', expertProfileId })
    );

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toMatchObject([
      {
        resolution: 'join',
        agencyKey: 'agency_acme',
        agencyName: 'Acme',
        role: 'member',
        provisionedBy: null,
        payoutDetails: 'replaced',
        payoutDetailsAgainst: 'existing details details_acme',
      },
      {
        resolution: 'join',
        payoutDetails: 'superseded',
        payoutDetailsAgainst: 'profile profile_1',
      },
    ]);
    expect(mockAgencyCandidate).toHaveBeenCalledTimes(1);
    expect(mockAgencyCandidate).toHaveBeenCalledWith('agency_acme');
    expect(mockLegacyCandidate).toHaveBeenCalledWith('profile_1', 'agency_acme');
  });

  it('a dry run predicts an agency-path row is never replaced', async () => {
    mockList.mockResolvedValue([profile(1)]);
    mockResolve.mockResolvedValue({ kind: 'join', agency: ACME });
    mockAgencyCandidate.mockResolvedValue(
      tieCandidate({ id: 'details_acme', expertProfileId: null })
    );
    mockLegacyCandidate.mockResolvedValue(
      tieCandidate({ id: 'details_1', expertProfileId: 'profile_1', verifiedAt: NEW })
    );

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toMatchObject([
      { payoutDetails: 'superseded', payoutDetailsAgainst: 'existing details details_acme' },
    ]);
  });

  it('a dry run reports half-done linked profiles first, read against their own agency', async () => {
    mockList.mockResolvedValue([]);
    mockListHalfDone.mockResolvedValue([halfDone(1)]);
    mockLegacyCandidate.mockResolvedValue(
      tieCandidate({ id: 'details_l1', expertProfileId: 'linked_1', isOwnerRow: true })
    );

    const rows = await runExpertAgencyBackfill({ apply: false });

    expect(rows).toEqual([
      {
        pass: 'finish',
        expertProfileId: 'linked_1',
        userId: 'linked_user_1',
        applicationStatus: 'approved',
        mode: 'dry_run',
        resolution: 'already_linked',
        agencyKey: 'agency_1',
        agencyName: null,
        domain: null,
        role: null,
        provisionedBy: null,
        hasLegacyPayoutDetails: true,
        payoutDetails: 'adopted',
        payoutDetailsAgainst: null,
      },
    ]);
    expect(mockLegacyCandidate).toHaveBeenCalledWith('linked_1', 'agency_1');
    expect(mockAgencyCandidate).toHaveBeenCalledWith('agency_1');
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockAdopt).not.toHaveBeenCalled();
  });

  it('apply finishes half-done linked profiles (adopt and stamp, no link) before linking the rest', async () => {
    mockList.mockResolvedValue([profile(1)]);
    mockListHalfDone.mockResolvedValue([halfDone(1)]);
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency_9', fresh: true });
    mockAdopt.mockResolvedValueOnce('replaced').mockResolvedValueOnce('none');
    mockStamp.mockResolvedValueOnce(2).mockResolvedValueOnce(0);

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(rows).toEqual([
      {
        pass: 'finish',
        expertProfileId: 'linked_1',
        userId: 'linked_user_1',
        applicationStatus: 'approved',
        mode: 'applied',
        outcome: 'already_linked',
        agencyId: 'agency_1',
        payoutDetails: 'replaced',
        payoutRecordsStamped: 2,
      },
      expect.objectContaining({ pass: 'link', expertProfileId: 'profile_1', outcome: 'solo' }),
    ]);
    expect(mockLink).toHaveBeenCalledTimes(1);
    expect(mockAdopt).toHaveBeenNthCalledWith(1, 'linked_1');
    expect(mockStamp).toHaveBeenNthCalledWith(1, 'linked_1');
    expect(mockAgencyCandidate).not.toHaveBeenCalled();
    expect(mockLegacyCandidate).not.toHaveBeenCalled();
  });

  it("reports a half-done profile's failure and continues", async () => {
    mockList.mockResolvedValue([]);
    mockListHalfDone.mockResolvedValue([halfDone(1), halfDone(2)]);
    mockAdopt.mockRejectedValueOnce(new Error('still broken')).mockResolvedValueOnce('adopted');

    const rows = await runExpertAgencyBackfill({ apply: true });

    expect(rows).toMatchObject([
      { pass: 'finish', expertProfileId: 'linked_1', mode: 'failed', error: 'still broken' },
      { pass: 'finish', expertProfileId: 'linked_2', mode: 'applied', payoutDetails: 'adopted' },
    ]);
    expect(mockLogError).toHaveBeenCalledTimes(1);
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
        pass: 'link',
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

    expect(rows[0]).toMatchObject({
      pass: 'link',
      expertProfileId: 'profile_1',
      mode: 'failed',
      error: 'boom',
    });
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

  it('returns no rows when every profile already has an agency and none is half done', async () => {
    mockList.mockResolvedValue([]);
    await expect(runExpertAgencyBackfill({ apply: true })).resolves.toEqual([]);
  });
});
