import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks ───────────────────────────────────────────────────────
// The resolution and link transactions are pinned by `expert-agency-link.integration.test.ts`;
// this suite pins that `runLinkExpertAgency` delegates to the repository and that the
// post-commit notifications are gated on the outcome.

const { mockLink } = vi.hoisted(() => ({ mockLink: vi.fn() }));

vi.mock('@balo/db', () => ({
  expertAgencyLinkRepository: { link: mockLink },
}));

const mockPublish = vi.fn<(...a: unknown[]) => Promise<void>>(() => Promise.resolve());
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

import {
  runLinkExpertAgency,
  publishAgencyResolutionNotifications,
  type LinkResult,
} from './link-expert-agency';

const USER_ID = 'user-1';

beforeEach(() => {
  vi.clearAllMocks();
});

// ── runLinkExpertAgency ─────────────────────────────────────────

describe('runLinkExpertAgency', () => {
  const input = {
    userId: USER_ID,
    email: 'newhire@acme.io',
    emailVerified: true,
    firstName: 'Jane',
    lastName: 'Doe',
    expertProfileId: 'profile-1',
  };

  it('delegates to the repository with the input untouched', async () => {
    mockLink.mockResolvedValue({ outcome: 'solo', agencyId: 'agency-solo', fresh: true });

    await runLinkExpertAgency(input);

    expect(mockLink).toHaveBeenCalledWith(input);
  });

  it.each<LinkResult>([
    { outcome: 'already_linked', agencyId: 'agency-9', fresh: false },
    { outcome: 'join', agencyId: 'agency-1', fresh: true, membershipId: 'mem-1' },
    { outcome: 'provision', agencyId: 'agency-new', fresh: true },
    { outcome: 'solo', agencyId: 'agency-solo', fresh: true },
  ])('returns the repository result for a $outcome link', async (result) => {
    mockLink.mockResolvedValue(result);

    await expect(runLinkExpertAgency(input)).resolves.toEqual(result);
  });

  it('surfaces a repository failure to the caller', async () => {
    mockLink.mockRejectedValue(new Error('capture conflict'));

    await expect(runLinkExpertAgency(input)).rejects.toThrow('capture conflict');
  });
});

// ── publishAgencyResolutionNotifications ─────────────────────────

describe('publishAgencyResolutionNotifications', () => {
  it('publishes party.member_joined_via_domain for a fresh JOIN', async () => {
    const result: LinkResult = {
      outcome: 'join',
      agencyId: 'agency-1',
      fresh: true,
      membershipId: 'mem-1',
    };
    await publishAgencyResolutionNotifications(result, USER_ID);
    expect(mockPublish).toHaveBeenCalledWith('party.member_joined_via_domain', {
      correlationId: 'mem-1',
      partyType: 'agency',
      partyId: 'agency-1',
      userId: USER_ID,
    });
  });

  it('publishes agency.provisioned for a PROVISION', async () => {
    const result: LinkResult = { outcome: 'provision', agencyId: 'agency-new', fresh: true };
    await publishAgencyResolutionNotifications(result, USER_ID);
    expect(mockPublish).toHaveBeenCalledWith('agency.provisioned', {
      correlationId: 'agency-new',
      agencyId: 'agency-new',
      ownerUserId: USER_ID,
    });
  });

  it('publishes NOTHING for SOLO (never says "agency")', async () => {
    const result: LinkResult = { outcome: 'solo', agencyId: 'agency-solo', fresh: true };
    await publishAgencyResolutionNotifications(result, USER_ID);
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('publishes NOTHING for an already_linked no-op', async () => {
    const result: LinkResult = { outcome: 'already_linked', agencyId: 'agency-9', fresh: false };
    await publishAgencyResolutionNotifications(result, USER_ID);
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('swallows a publish failure (a notification hiccup never fails the committed write)', async () => {
    mockPublish.mockRejectedValueOnce(new Error('publish down'));
    const result: LinkResult = { outcome: 'provision', agencyId: 'agency-new', fresh: true };
    await expect(publishAgencyResolutionNotifications(result, USER_ID)).resolves.toBeUndefined();
  });
});
