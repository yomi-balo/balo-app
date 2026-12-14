import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  findClaimable: vi.fn(),
  createClaimed: vi.fn(),
  createWithWorkspace: vi.fn(),
  findByWorkosId: vi.fn(),
  findByEmail: vi.fn(),
  update: vi.fn(),
  findWithCompany: vi.fn(),
  runEffects: vi.fn(),
  publish: vi.fn(),
  domainJoin: vi.fn(),
  guestConversion: vi.fn(),
}));
const afterCallbacks: Array<() => unknown> = [];

vi.mock('next/server', () => ({
  after: (cb: () => unknown) => {
    afterCallbacks.push(cb);
  },
}));
vi.mock('@balo/db', () => ({
  usersRepository: {
    createWithClaimedOwnerInvite: mocks.createClaimed,
    createWithWorkspace: mocks.createWithWorkspace,
    findByWorkosId: mocks.findByWorkosId,
    findByEmail: mocks.findByEmail,
    update: mocks.update,
    findWithCompany: mocks.findWithCompany,
  },
}));
vi.mock('@/lib/party-invites/claimable-contact-invite', () => ({
  findClaimableContactInvite: mocks.findClaimable,
}));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  runInviteAcceptedEffects: mocks.runEffects,
}));
vi.mock('@/lib/notifications/publish', () => ({ publishNotificationEvent: mocks.publish }));
vi.mock('@/lib/domain-join/run-domain-join', () => ({ runDomainJoinAndEmit: mocks.domainJoin }));
vi.mock('@/lib/guest-conversion/run-guest-conversion', () => ({
  runGuestConversionAndEmit: mocks.guestConversion,
}));

import {
  createAccountForIdentity,
  resolveExistingAccount,
  resolveOrCreateAccount,
  runNewAccountEffects,
  type AccountIdentity,
  type ResolvedAccount,
} from './create-account';

const IDENTITY: AccountIdentity = {
  workosId: 'workos-1',
  email: 'dana@gmail.com',
  firstName: 'Dana',
  lastName: null,
  avatarUrl: null,
  emailVerified: true,
};
const CLAIMABLE = {
  invite: { id: 'invite-1', partyId: 'co-9' },
  companyName: 'Northwind',
  joinMode: 'off',
};
const WORKSPACE_RESULT = {
  user: { id: 'user-1', email: 'dana@gmail.com' },
  company: { id: 'co-1', name: "Dana's Workspace" },
  membership: { role: 'owner' },
};

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  mocks.findClaimable.mockResolvedValue(null);
  mocks.createWithWorkspace.mockResolvedValue(WORKSPACE_RESULT);
  mocks.publish.mockResolvedValue(undefined);
  mocks.domainJoin.mockResolvedValue(undefined);
  mocks.guestConversion.mockResolvedValue(undefined);
  mocks.runEffects.mockResolvedValue(undefined);
});

describe('createAccountForIdentity', () => {
  it('creates a personal workspace when no owner invite waits', async () => {
    const result = await createAccountForIdentity(IDENTITY);

    expect(mocks.createWithWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        workosId: 'workos-1',
        emailVerified: true,
        activeMode: 'client',
        acceptedUserTermsVersion: expect.any(String),
      })
    );
    expect(mocks.createClaimed).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      companyId: 'co-1',
      companyName: "Dana's Workspace",
      companyRole: 'owner',
      claimed: null,
    });
  });

  describe('with a claimable owner invite', () => {
    beforeEach(() => {
      mocks.findClaimable.mockResolvedValue(CLAIMABLE);
      mocks.createClaimed.mockResolvedValue({
        outcome: 'claimed',
        user: { id: 'user-2', email: 'dana@gmail.com' },
        companyId: 'co-9',
        membership: { role: 'owner' },
        auditEventId: 'audit-1',
        invite: CLAIMABLE.invite,
      });
    });

    it('claims the invite and never creates a workspace', async () => {
      const result = await createAccountForIdentity(IDENTITY, { timezone: 'Australia/Sydney' });

      expect(mocks.createClaimed).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'dana@gmail.com',
          emailVerified: true,
          timezone: 'Australia/Sydney',
        }),
        'invite-1',
        expect.any(Date)
      );
      expect(mocks.createWithWorkspace).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        companyId: 'co-9',
        companyName: 'Northwind',
        companyRole: 'owner',
        claimed: CLAIMABLE,
      });
    });

    it('looks only for the preferred company invite when the sign-in names one', async () => {
      await createAccountForIdentity(IDENTITY, { preferredCompanyId: 'co-b' });

      expect(mocks.findClaimable).toHaveBeenCalledWith('dana@gmail.com', expect.any(Date), {
        companyId: 'co-b',
      });
    });

    it('looks across every company when the sign-in names none', async () => {
      await createAccountForIdentity(IDENTITY);

      expect(mocks.findClaimable).toHaveBeenCalledWith('dana@gmail.com', expect.any(Date), {
        companyId: undefined,
      });
    });

    it('runs the accepted effects on the account-creation path with the audit id', async () => {
      await createAccountForIdentity(IDENTITY);

      expect(mocks.runEffects).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-2',
          auditEventId: 'audit-1',
          companyName: 'Northwind',
          path: 'account_creation',
          hadPendingRequest: false,
        })
      );
    });

    it('leaves the time zone null when none was sent', async () => {
      await createAccountForIdentity(IDENTITY);

      expect(mocks.createClaimed).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: null }),
        'invite-1',
        expect.any(Date)
      );
    });

    it('leaves the time zone null when the sent one is not valid', async () => {
      await createAccountForIdentity(IDENTITY, { timezone: 'Not/AZone' });

      expect(mocks.createClaimed).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: null }),
        'invite-1',
        expect.any(Date)
      );
    });

    it('falls back to a personal workspace, with a warning, when the invite is unclaimable', async () => {
      mocks.createClaimed.mockResolvedValue({ outcome: 'unclaimable' });

      const result = await createAccountForIdentity(IDENTITY);

      expect(mocks.createWithWorkspace).toHaveBeenCalledTimes(1);
      expect(mocks.runEffects).not.toHaveBeenCalled();
      expect(result.claimed).toBeNull();
      expect(log.warn).toHaveBeenCalledWith(
        'Owner invite could not be claimed at account creation; creating a workspace',
        { inviteId: 'invite-1' }
      );
    });
  });

  it('never looks for an invite when the address is unverified', async () => {
    await createAccountForIdentity({ ...IDENTITY, emailVerified: false });

    expect(mocks.findClaimable).not.toHaveBeenCalled();
    expect(mocks.createWithWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false })
    );
  });
});

describe('resolveOrCreateAccount', () => {
  const WORKOS_USER = {
    id: 'workos-1',
    email: 'dana@gmail.com',
    firstName: 'Dana',
    lastName: null,
    profilePictureUrl: 'https://img.example/dana.png',
    emailVerified: true,
  };

  it('creates an account when no live user matches', async () => {
    mocks.findByWorkosId.mockResolvedValue(null);
    mocks.findByEmail.mockResolvedValue(null);

    const result = await resolveOrCreateAccount(WORKOS_USER);

    expect(mocks.createWithWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ avatarUrl: 'https://img.example/dana.png' })
    );
    expect(result).toMatchObject({ isNewUser: true, didRelink: false, claimed: null });
  });

  it('passes the preferred company through to account creation', async () => {
    mocks.findByWorkosId.mockResolvedValue(null);
    mocks.findByEmail.mockResolvedValue(null);
    mocks.findClaimable.mockResolvedValue(null);

    await resolveOrCreateAccount(WORKOS_USER, { preferredCompanyId: 'co-b' });

    expect(mocks.findClaimable).toHaveBeenCalledWith('dana@gmail.com', expect.any(Date), {
      companyId: 'co-b',
    });
  });

  it('returns an existing user with their first company and syncs the OAuth avatar', async () => {
    mocks.findByWorkosId.mockResolvedValue({ id: 'user-1', avatarUrl: null, emailVerified: false });
    mocks.update.mockResolvedValue({ id: 'user-1', email: 'dana@gmail.com' });
    mocks.findWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'admin', company: { id: 'co-2', name: 'Acme' } }],
    });

    const result = await resolveOrCreateAccount(WORKOS_USER);

    expect(mocks.update).toHaveBeenCalledWith('user-1', {
      avatarUrl: 'https://img.example/dana.png',
      emailVerified: true,
    });
    expect(result).toMatchObject({
      isNewUser: false,
      didRelink: false,
      companyId: 'co-2',
      companyName: 'Acme',
      companyRole: 'admin',
      claimed: null,
    });
    expect(mocks.createWithWorkspace).not.toHaveBeenCalled();
  });

  it('keeps an uploaded avatar (a storage key, not a URL)', async () => {
    mocks.findByWorkosId.mockResolvedValue({
      id: 'user-1',
      avatarUrl: 'avatars/user-1.png',
      emailVerified: true,
    });
    mocks.update.mockResolvedValue({ id: 'user-1' });
    mocks.findWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'owner', company: { id: 'co-2', name: 'Acme' } }],
    });

    await resolveOrCreateAccount(WORKOS_USER);

    expect(mocks.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ avatarUrl: 'avatars/user-1.png' })
    );
  });

  it('throws when a returning user has no company membership', async () => {
    mocks.findByWorkosId.mockResolvedValue({ id: 'user-1', avatarUrl: null, emailVerified: true });
    mocks.update.mockResolvedValue({ id: 'user-1' });
    mocks.findWithCompany.mockResolvedValue({ companyMemberships: [] });

    await expect(resolveOrCreateAccount(WORKOS_USER)).rejects.toThrow(
      'User has no company membership'
    );
  });
});

describe('resolveExistingAccount', () => {
  const WORKOS_USER = {
    id: 'workos-1',
    email: 'dana@gmail.com',
    firstName: 'Dana',
    lastName: null,
    profilePictureUrl: null,
    emailVerified: true,
  };

  it('returns null, creating nothing, when no account is linked', async () => {
    mocks.findByWorkosId.mockResolvedValue(null);
    mocks.findByEmail.mockResolvedValue(null);

    expect(await resolveExistingAccount(WORKOS_USER)).toBeNull();
    expect(mocks.createWithWorkspace).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('returns the linked account with its first company, not flagged as new', async () => {
    mocks.findByWorkosId.mockResolvedValue({ id: 'user-1', avatarUrl: null, emailVerified: true });
    mocks.update.mockResolvedValue({ id: 'user-1', email: 'dana@gmail.com' });
    mocks.findWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'member', company: { id: 'co-2', name: 'Acme' } }],
    });

    expect(await resolveExistingAccount(WORKOS_USER)).toMatchObject({
      isNewUser: false,
      didRelink: false,
      companyId: 'co-2',
      companyRole: 'member',
      claimed: null,
    });
  });
});

describe('runNewAccountEffects', () => {
  function account(claimed: ResolvedAccount['claimed']): ResolvedAccount {
    return {
      user: { id: 'user-1', email: 'dana@gmail.com' } as ResolvedAccount['user'],
      companyId: 'co-1',
      companyName: 'Dana',
      companyRole: 'owner',
      claimed,
      isNewUser: true,
      didRelink: false,
    };
  }

  it('sends the welcome, joins by domain and schedules guest conversion for an ordinary account', async () => {
    await runNewAccountEffects(account(null), true);

    expect(mocks.publish).toHaveBeenCalledWith(
      'user.welcome',
      expect.objectContaining({ userId: 'user-1', role: 'client' })
    );
    const identity = { userId: 'user-1', email: 'dana@gmail.com', emailVerified: true };
    expect(mocks.domainJoin).toHaveBeenCalledWith(identity);
    expect(mocks.guestConversion).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]?.();
    expect(mocks.guestConversion).toHaveBeenCalledWith(identity);
  });

  it('skips the domain join for an account that claimed its company', async () => {
    await runNewAccountEffects(account(CLAIMABLE as unknown as ResolvedAccount['claimed']), true);

    expect(mocks.domainJoin).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(afterCallbacks).toHaveLength(1);
  });

  it('passes the provider verified flag through to both helpers', async () => {
    await runNewAccountEffects(account(null), false);
    await afterCallbacks[0]?.();

    expect(mocks.domainJoin).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false })
    );
    expect(mocks.guestConversion).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false })
    );
  });

  it('swallows a domain-join rejection and a guest-conversion rejection', async () => {
    mocks.domainJoin.mockRejectedValue(new Error('engine boom'));
    mocks.guestConversion.mockRejectedValue(new Error('linkage boom'));

    await expect(runNewAccountEffects(account(null), true)).resolves.toBeUndefined();
    await expect(afterCallbacks[0]?.()).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(
      'Guest conversion rejected after sign-in (auth unaffected)',
      { userId: 'user-1', error: 'linkage boom' }
    );
  });

  it('swallows a welcome-publish rejection', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    await expect(runNewAccountEffects(account(null), true)).resolves.toBeUndefined();
  });
});
