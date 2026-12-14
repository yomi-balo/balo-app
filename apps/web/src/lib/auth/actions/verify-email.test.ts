import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log as mockLog } from '@/lib/logging';

// ── Mocks ───────────────────────────────────────────────────────

// BAL-489 — the guest-conversion call is scheduled with `after()`, not awaited
// inline. Capture callbacks rather than running them, so the action
// can be asserted NOT to have called the helper synchronously; tests run the captured
// callback(s) explicitly. `@/lib/analytics/server` is mocked wholesale below (its own
// `after()`-based flush never runs), so this array only ever holds our own scheduling.
let capturedAfter: Array<() => unknown> = [];
vi.mock('next/server', () => ({
  after: (cb: () => unknown) => {
    capturedAfter.push(cb);
  },
}));

/** Run every callback captured via `after()` so far, awaiting each in turn. */
async function runCapturedAfterCallbacks(): Promise<void> {
  const callbacks = capturedAfter;
  capturedAfter = [];
  for (const cb of callbacks) {
    await cb();
  }
}

const mockAuthenticateWithEmailVerification = vi.fn();
vi.mock('@/lib/auth/config', () => ({
  getWorkOS: () => ({
    userManagement: {
      authenticateWithEmailVerification: (...args: unknown[]) =>
        mockAuthenticateWithEmailVerification(...args),
    },
  }),
  clientId: 'test-client-id',
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

const mockCreateWithWorkspace = vi.fn();
const mockCreateClaimed = vi.fn();
const mockFindByWorkosId = vi.fn();
const mockFindByEmail = vi.fn();
const mockRelinkWorkosId = vi.fn();
const mockFindWithCompany = vi.fn();
const mockTouch = vi.fn();
// BAL-362: the real `resolveLinkedUser` runs against this mocked repository — so the
// mock must expose findByEmail + relinkWorkosId (the resolver's re-link seam).
vi.mock('@balo/db', () => ({
  usersRepository: {
    createWithWorkspace: (...args: unknown[]) => mockCreateWithWorkspace(...args),
    createWithClaimedOwnerInvite: (...args: unknown[]) => mockCreateClaimed(...args),
    findByWorkosId: (...args: unknown[]) => mockFindByWorkosId(...args),
    findByEmail: (...args: unknown[]) => mockFindByEmail(...args),
    relinkWorkosId: (...args: unknown[]) => mockRelinkWorkosId(...args),
    findWithCompany: (...args: unknown[]) => mockFindWithCompany(...args),
    touch: (...args: unknown[]) => mockTouch(...args),
  },
}));

// BAL-362: this mocked server seam carries the auth_relink / auth_conflict events.
const mockTrackServerAndFlush = vi.fn();
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...args: unknown[]) => mockTrackServerAndFlush(...args),
  AUTH_SERVER_EVENTS: { AUTH_RELINK: 'auth_relink', AUTH_CONFLICT: 'auth_conflict' },
}));

// BAL-345: the domain auto-join match engine, wired post-commit in the isNewUser
// branch. Mocked so we can assert the exact emailVerified value the OTP seam
// passes (hardcoded true) and that a throw never breaks auth.
const mockRunDomainJoinAndEmit = vi.fn<(...a: unknown[]) => Promise<void>>(() => Promise.resolve());
vi.mock('@/lib/domain-join/run-domain-join', () => ({
  runDomainJoinAndEmit: (...args: unknown[]) => mockRunDomainJoinAndEmit(...args),
}));

// BAL-489 — the guest→member linkage helper. Mocked so this suite never loads the real
// repository (the `@balo/db` factory mock above has no `meetingGuestsRepository`, and a
// missing export would be swallowed by the helper's own catch — a silent false green).
const mockRunGuestConversionAndEmit = vi.fn<(...a: unknown[]) => Promise<void>>(() =>
  Promise.resolve()
);
vi.mock('@/lib/guest-conversion/run-guest-conversion', () => ({
  runGuestConversionAndEmit: (...a: unknown[]) => mockRunGuestConversionAndEmit(...a),
}));

const mockFindClaimable = vi.fn<(...a: unknown[]) => Promise<unknown>>(() => Promise.resolve(null));
vi.mock('@/lib/party-invites/claimable-contact-invite', () => ({
  findClaimableContactInvite: (...a: unknown[]) => mockFindClaimable(...a),
}));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  runInviteAcceptedEffects: vi.fn(() => Promise.resolve()),
}));

import { verifyEmailAction } from './verify-email';
import type { VerifyEmailInput } from './verify-email';
import { ACCOUNT_EXISTS_MESSAGE } from '@/lib/auth/resolve-identity';

// ── Helpers ─────────────────────────────────────────────────────

function validInput(): VerifyEmailInput {
  return { pendingAuthToken: 'pat_test_token', code: '123456' };
}

function mockWorkOSUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'workos-user-1',
    email: 'jane@example.com',
    firstName: null,
    lastName: null,
    emailVerified: true,
    ...overrides,
  };
}

function mockAuthResponse(overrides: Record<string, unknown> = {}) {
  return {
    accessToken: 'at_test',
    refreshToken: 'rt_test',
    user: mockWorkOSUser(),
    ...overrides,
  };
}

function mockDbResult() {
  return {
    user: {
      id: 'user-1',
      email: 'jane@example.com',
      firstName: null,
      lastName: null,
      activeMode: 'client',
    },
    company: { id: 'co-1', name: 'My Workspace' },
    membership: { role: 'owner' },
  };
}

function mockFindWithCompanyResult() {
  return {
    id: 'user-1',
    email: 'jane@example.com',
    firstName: null,
    lastName: null,
    activeMode: 'client',
    companyMemberships: [
      {
        role: 'owner',
        company: { id: 'co-1', name: 'My Workspace' },
      },
    ],
  };
}

// Shared by every "does NOT run for an existing user (race path)" case below — the
// domain-join and guest-linkage wiring describes, plus the race-condition test itself,
// all exercise the SAME race shape.
function setupExistingUserRace() {
  mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
  mockFindByWorkosId.mockResolvedValue({
    id: 'user-1',
    email: 'jane@example.com',
    firstName: null,
    lastName: null,
    activeMode: 'client',
  });
  mockFindWithCompany.mockResolvedValue(mockFindWithCompanyResult());
  mockSave.mockResolvedValue(undefined);
}

function setupHappyPath() {
  mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
  mockFindByWorkosId.mockResolvedValue(null); // User doesn't exist yet
  mockCreateWithWorkspace.mockResolvedValue(mockDbResult());
  mockFindWithCompany.mockResolvedValue(mockFindWithCompanyResult());
  mockSave.mockResolvedValue(undefined);
}

// ── Tests ───────────────────────────────────────────────────────

describe('verifyEmailAction — claimed owner invite', () => {
  const CLAIMABLE = {
    invite: { id: 'invite-1', partyId: 'co-9' },
    companyName: 'Northwind',
    joinMode: 'off',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    capturedAfter = [];
    mockSessionObj = { save: mockSave };
    mockFindByEmail.mockResolvedValue(null);
    mockFindByWorkosId.mockResolvedValue(null);
    mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
    mockSave.mockResolvedValue(undefined);
    mockTouch.mockResolvedValue(undefined);
    mockFindClaimable.mockResolvedValue(CLAIMABLE);
    mockCreateClaimed.mockResolvedValue({
      outcome: 'claimed',
      user: { ...mockDbResult().user, onboardingCompleted: true },
      companyId: 'co-9',
      membership: { role: 'owner' },
      auditEventId: 'audit-1',
      invite: CLAIMABLE.invite,
    });
    mockFindWithCompany.mockResolvedValue({
      ...mockFindWithCompanyResult(),
      companyMemberships: [{ role: 'owner', company: { id: 'co-9', name: 'Northwind' } }],
    });
  });

  it('claims the invite instead of creating a personal workspace', async () => {
    const result = await verifyEmailAction(validInput());

    expect(mockCreateClaimed).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'jane@example.com', emailVerified: true }),
      'invite-1',
      expect.any(Date)
    );
    expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      data: { needsOnboarding: false, redirectTo: '/dashboard' },
    });
  });

  it('names the company the claimed account now owns', async () => {
    const result = await verifyEmailAction(validInput());

    expect(result).toMatchObject({ success: true, data: { companyName: 'Northwind' } });
  });

  it('sends a claimed account to the workspace even when a return path was carried', async () => {
    const result = await verifyEmailAction({ ...validInput(), returnTo: '/expert/apply' });

    expect(result).toMatchObject({ success: true, data: { redirectTo: '/dashboard' } });
  });

  it('seals an onboarded session in the claimed company', async () => {
    await verifyEmailAction(validInput());

    expect(mockSessionObj.user).toMatchObject({
      onboardingCompleted: true,
      companyId: 'co-9',
      companyName: 'Northwind',
      companyRole: 'owner',
    });
  });

  it('skips the domain join but still sends the welcome and schedules guest conversion', async () => {
    await verifyEmailAction(validInput());

    expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
    expect(capturedAfter).toHaveLength(1);
  });

  it('falls back to a personal workspace when the invite is no longer claimable', async () => {
    mockCreateClaimed.mockResolvedValue({ outcome: 'unclaimable' });
    mockCreateWithWorkspace.mockResolvedValue(mockDbResult());
    mockFindWithCompany.mockResolvedValue(mockFindWithCompanyResult());

    const result = await verifyEmailAction(validInput());

    expect(mockCreateWithWorkspace).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      success: true,
      data: { needsOnboarding: true, redirectTo: '/onboarding' },
    });
    expect(mockSessionObj.user).toMatchObject({ onboardingCompleted: false });
    expect(result).toMatchObject({ success: true });
    expect(result.success && result.data).not.toHaveProperty('companyName');
  });
});

describe('verifyEmailAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedAfter = [];
    mockSessionObj = { save: mockSave };
    // BAL-362: default the email fallback to a miss so the create path is
    // unaffected. Re-link / conflict tests override per-case.
    mockFindByEmail.mockResolvedValue(null);
    mockTouch.mockResolvedValue(undefined);
  });

  describe('input validation', () => {
    it('returns error for missing pendingAuthToken', async () => {
      const result = await verifyEmailAction({ pendingAuthToken: '', code: '123456' });
      expect(result).toEqual({
        success: false,
        error: 'Missing verification token',
      });
      expect(mockAuthenticateWithEmailVerification).not.toHaveBeenCalled();
    });

    it.each([
      { description: 'shorter than 6 digits', code: '12345' },
      { description: 'non-numeric characters', code: '12345a' },
      { description: 'longer than 6 digits', code: '1234567' },
    ])('returns error for code $description', async ({ code }) => {
      const result = await verifyEmailAction({ pendingAuthToken: 'pat_test', code });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toContain('6 digits');
      }
    });

    it('accepts valid 6-digit numeric code', async () => {
      setupHappyPath();
      const result = await verifyEmailAction(validInput());
      expect(result.success).toBe(true);
    });
  });

  describe('WorkOS email verification', () => {
    it('calls authenticateWithEmailVerification with correct params', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockAuthenticateWithEmailVerification).toHaveBeenCalledWith({
        clientId: 'test-client-id',
        pendingAuthenticationToken: 'pat_test_token',
        code: '123456',
      });
    });

    it('returns mapped error when verification fails with known code', async () => {
      mockAuthenticateWithEmailVerification.mockRejectedValue(
        Object.assign(new Error('Invalid code'), { code: 'email_verification_failed' })
      );
      const result = await verifyEmailAction(validInput());
      expect(result).toEqual({
        success: false,
        error: 'Invalid or expired verification code. Please try again.',
      });
    });

    it('returns mapped error when verification fails with expired code', async () => {
      mockAuthenticateWithEmailVerification.mockRejectedValue(
        Object.assign(new Error('Code expired'), { code: 'email_verification_code_expired' })
      );
      const result = await verifyEmailAction(validInput());
      expect(result).toEqual({
        success: false,
        error: 'Your verification code has expired. Please request a new one.',
      });
    });

    it('returns default error for unknown errors', async () => {
      mockAuthenticateWithEmailVerification.mockRejectedValue(new Error('network failure'));
      const result = await verifyEmailAction(validInput());
      expect(result).toEqual({
        success: false,
        error: 'Something went wrong. Please try again.',
      });
    });
  });

  describe('user creation', () => {
    it('checks if user exists before creating', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockFindByWorkosId).toHaveBeenCalledWith('workos-user-1');
    });

    it('creates user + workspace when user does not exist', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).toHaveBeenCalledWith({
        workosId: 'workos-user-1',
        email: 'jane@example.com',
        firstName: null,
        lastName: null,
        avatarUrl: null,
        emailVerified: true,
        activeMode: 'client',
        acceptedUserTermsVersion: '2025-07-23',
      });
    });

    it('skips creation when user already exists (race condition)', async () => {
      setupExistingUserRace();

      const result = await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it('passes firstName and lastName as null when WorkOS user has no name', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ firstName: null, lastName: null })
      );
    });

    it('passes firstName and lastName from WorkOS user when available', async () => {
      mockAuthenticateWithEmailVerification.mockResolvedValue(
        mockAuthResponse({ user: mockWorkOSUser({ firstName: 'Jane', lastName: 'Doe' }) })
      );
      mockFindByWorkosId.mockResolvedValue(null);
      mockCreateWithWorkspace.mockResolvedValue({
        user: { ...mockDbResult().user, firstName: 'Jane', lastName: 'Doe' },
        company: mockDbResult().company,
        membership: mockDbResult().membership,
      });
      mockFindWithCompany.mockResolvedValue({
        ...mockFindWithCompanyResult(),
        firstName: 'Jane',
        lastName: 'Doe',
      });
      mockSave.mockResolvedValue(undefined);

      await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ firstName: 'Jane', lastName: 'Doe' })
      );
    });

    it('sets emailVerified to true', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ emailVerified: true })
      );
    });

    it('sets activeMode to client', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockCreateWithWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ activeMode: 'client' })
      );
    });
  });

  describe('session setup', () => {
    it('sets session.user with all required fields on success', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockSessionObj.user).toEqual({
        id: 'user-1',
        email: 'jane@example.com',
        firstName: null,
        lastName: null,
        activeMode: 'client',
        onboardingCompleted: false,
        platformRole: 'user',
        // BAL-350: OTP verification is hardcoded to the 'email' auth-method signal.
        authMethod: 'email',
        companyId: 'co-1',
        companyName: 'My Workspace',
        companyRole: 'owner',
        avatarUrl: null,
      });
    });

    it('sets accessToken and refreshToken from auth response', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockSessionObj.accessToken).toBe('at_test');
      expect(mockSessionObj.refreshToken).toBe('rt_test');
    });

    it('stamps last_active_at once the session is saved', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockTouch).toHaveBeenCalledWith('user-1');
    });

    it('a failed stamp is logged and the verification still succeeds', async () => {
      setupHappyPath();
      mockTouch.mockRejectedValue(new Error('db down'));
      const result = await verifyEmailAction(validInput());
      await Promise.resolve();
      await Promise.resolve();
      expect(result).toMatchObject({ success: true });
      expect(vi.mocked(mockLog.warn)).toHaveBeenCalledWith(
        'Failed to update last active timestamp',
        expect.objectContaining({ userId: 'user-1', error: 'db down' })
      );
    });

    it('calls session.save()', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockSave).toHaveBeenCalledOnce();
    });
  });

  describe('success response', () => {
    it('carries an allowed return path through onboarding', async () => {
      setupHappyPath();
      const result = await verifyEmailAction({ ...validInput(), returnTo: '/expert/apply' });
      expect(result).toMatchObject({
        success: true,
        data: { redirectTo: '/onboarding?returnTo=%2Fexpert%2Fapply' },
      });
    });

    it('drops a return path onboarding may not carry', async () => {
      setupHappyPath();
      const result = await verifyEmailAction({ ...validInput(), returnTo: 'https://evil.test/' });
      expect(result).toMatchObject({ success: true, data: { redirectTo: '/onboarding' } });
    });

    it('returns { success: true, data: { needsOnboarding: true, ... } }', async () => {
      setupHappyPath();
      const result = await verifyEmailAction(validInput());
      expect(result).toEqual({
        success: true,
        data: {
          needsOnboarding: true,
          redirectTo: '/onboarding',
          userId: 'user-1',
          email: 'jane@example.com',
          activeMode: 'client',
          platformRole: 'user',
        },
      });
    });
  });

  describe('error when company not found', () => {
    it('returns error when findWithCompany returns no memberships', async () => {
      mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
      mockFindByWorkosId.mockResolvedValue(null);
      mockCreateWithWorkspace.mockResolvedValue(mockDbResult());
      mockFindWithCompany.mockResolvedValue({ companyMemberships: [] });

      const result = await verifyEmailAction(validInput());
      expect(result).toEqual({
        success: false,
        error: 'Account setup incomplete. Please try signing in.',
      });
    });
  });

  // BAL-345 — domain auto-join seam wiring.
  describe('domain auto-join wiring (BAL-345)', () => {
    it('runs the match engine with emailVerified: true (OTP proves verification)', async () => {
      setupHappyPath();
      await verifyEmailAction(validInput());
      expect(mockRunDomainJoinAndEmit).toHaveBeenCalledWith({
        userId: 'user-1',
        email: 'jane@example.com',
        emailVerified: true,
      });
    });

    it('does NOT run the match engine when the user already exists (race path)', async () => {
      setupExistingUserRace();

      await verifyEmailAction(validInput());
      expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
    });

    it('a throw from the match engine is swallowed — auth still succeeds', async () => {
      setupHappyPath();
      mockRunDomainJoinAndEmit.mockRejectedValueOnce(new Error('engine boom'));

      const result = await verifyEmailAction(validInput());
      expect(result.success).toBe(true);
    });
  });

  // BAL-489 — guest→member linkage seam wiring.
  describe('guest → member linkage wiring (BAL-489)', () => {
    it('is not called synchronously; schedules exactly one callback that calls the helper once with the same facts as domain-join', async () => {
      setupHappyPath();
      const result = await verifyEmailAction(validInput());

      expect(result.success).toBe(true);
      expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();
      expect(capturedAfter).toHaveLength(1);

      await runCapturedAfterCallbacks();

      expect(mockRunGuestConversionAndEmit).toHaveBeenCalledTimes(1);
      expect(mockRunGuestConversionAndEmit).toHaveBeenCalledWith({
        userId: 'user-1',
        email: 'jane@example.com',
        emailVerified: true,
      });
    });

    it('does NOT schedule linkage for an existing user (race path)', async () => {
      setupExistingUserRace();

      await verifyEmailAction(validInput());
      await runCapturedAfterCallbacks();
      expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();
    });

    it('a linkage rejection inside the scheduled callback is swallowed — logged without the email', async () => {
      setupHappyPath();
      mockRunGuestConversionAndEmit.mockRejectedValueOnce(new Error('linkage boom'));

      const result = await verifyEmailAction(validInput());
      expect(result.success).toBe(true);

      await expect(runCapturedAfterCallbacks()).resolves.toBeUndefined();

      const warnCall = vi
        .mocked(mockLog.warn)
        .mock.calls.find(
          ([, data]) => (data as Record<string, unknown> | undefined)?.userId === 'user-1'
        );
      expect(warnCall).toBeDefined();
      const serialized = JSON.stringify(warnCall);
      expect(serialized).toContain('user-1');
      expect(serialized).not.toContain('jane@example.com');
    });

    it('independence (R10): a domain-join rejection does not stop the linkage from being scheduled, and the action still succeeds', async () => {
      setupHappyPath();
      mockRunDomainJoinAndEmit.mockRejectedValueOnce(new Error('domain-join boom'));

      const result = await verifyEmailAction(validInput());
      expect(result.success).toBe(true);
      expect(capturedAfter).toHaveLength(1);

      await runCapturedAfterCallbacks();
      expect(mockRunGuestConversionAndEmit).toHaveBeenCalledTimes(1);
    });
  });

  // BAL-362 — identity re-link + conflict via the shared resolveLinkedUser seam.
  // The OTP identity is ALWAYS verified (built with emailVerified: true), so the
  // only reachable conflict is an unverified EXISTING row.
  describe('identity re-link + conflict (BAL-362)', () => {
    it('re-links a workosId miss onto a live verified-email user (method: otp)', async () => {
      mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
      mockFindByWorkosId.mockResolvedValue(null);
      mockFindByEmail.mockResolvedValue({
        id: 'user-1',
        workosId: 'W1',
        email: 'jane@example.com',
        emailVerified: true, // live verified email → safe to re-link
      });
      mockRelinkWorkosId.mockResolvedValue({
        id: 'user-1',
        email: 'jane@example.com',
        firstName: null,
        lastName: null,
        activeMode: 'client',
      });
      mockFindWithCompany.mockResolvedValue(mockFindWithCompanyResult());
      mockSave.mockResolvedValue(undefined);

      const result = await verifyEmailAction(validInput());

      expect(result.success).toBe(true);
      // OTP proves verification, so the incoming emailVerified is hardcoded true.
      expect(mockRelinkWorkosId).toHaveBeenCalledWith('user-1', 'workos-user-1', {
        actorUserId: 'user-1',
        oldWorkosId: 'W1',
        email: 'jane@example.com',
        emailVerified: true,
      });
      expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
      // A re-linked user is NOT new — no welcome email / domain-join / guest linkage.
      expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
      expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_relink', {
        distinct_id: 'user-1',
        method: 'otp',
      });
    });

    it('refuses to re-link onto an unverified existing row — account_exists (method: otp)', async () => {
      mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
      mockFindByWorkosId.mockResolvedValue(null);
      mockFindByEmail.mockResolvedValue({
        id: 'user-9',
        workosId: 'W1',
        email: 'jane@example.com',
        emailVerified: false, // existing row unverified → resolver precheck refuses
      });

      const result = await verifyEmailAction(validInput());

      expect(result).toEqual({
        success: false,
        error: ACCOUNT_EXISTS_MESSAGE,
        code: 'account_exists',
      });
      expect(mockRelinkWorkosId).not.toHaveBeenCalled();
      expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_conflict', {
        distinct_id: 'user-9',
        method: 'otp',
      });
    });

    it('creates a brand-new user when there is no live email match (unchanged)', async () => {
      setupHappyPath(); // findByWorkosId null, findByEmail null → create path

      const result = await verifyEmailAction(validInput());

      expect(result.success).toBe(true);
      expect(mockCreateWithWorkspace).toHaveBeenCalled();
      expect(mockRelinkWorkosId).not.toHaveBeenCalled();
      // not_applicable capture + no relink → no server analytics on the create path.
      expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    });

    it('resolves an existing workosId hit without consulting the email fallback', async () => {
      mockAuthenticateWithEmailVerification.mockResolvedValue(mockAuthResponse());
      mockFindByWorkosId.mockResolvedValue({
        id: 'user-1',
        email: 'jane@example.com',
        firstName: null,
        lastName: null,
        activeMode: 'client',
      });
      mockFindWithCompany.mockResolvedValue(mockFindWithCompanyResult());
      mockSave.mockResolvedValue(undefined);

      const result = await verifyEmailAction(validInput());

      expect(result.success).toBe(true);
      expect(mockFindByEmail).not.toHaveBeenCalled();
      expect(mockRelinkWorkosId).not.toHaveBeenCalled();
      expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    });
  });
});
