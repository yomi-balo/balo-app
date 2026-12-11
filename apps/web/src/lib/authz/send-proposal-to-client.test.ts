import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockLive } = vi.hoisted(() => ({ mockLive: vi.fn() }));

const { mockCanRaise } = vi.hoisted(() => ({ mockCanRaise: vi.fn() }));
vi.mock('./raise-request-for-company', () => ({
  canRaiseRequestForCompany: (...a: unknown[]) => mockCanRaise(...a),
}));

vi.mock('./live-platform-capability', () => ({
  actorHoldsPlatformCapability: (...a: unknown[]) => mockLive(...a),
}));

import type { SessionUser } from '@/lib/auth/session';
import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import {
  canChangeContactEmail,
  canSendProposalToClient,
  sessionMaySendProposals,
  userMayReceiveContactAlerts,
} from './send-proposal-to-client';

const STAFF = { id: 'staff-1', platformRole: 'admin' } as unknown as SessionUser;
const PLAIN = { id: 'user-1', platformRole: 'user' } as unknown as SessionUser;
const IMPERSONATED = { ...STAFF, isImpersonating: true } as unknown as SessionUser;

beforeEach(() => {
  vi.clearAllMocks();
  mockLive.mockResolvedValue(true);
});

describe('canSendProposalToClient', () => {
  it('refuses a session that does not hold the capability, without a live read', async () => {
    expect(await canSendProposalToClient(PLAIN)).toBe(false);
    expect(mockLive).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before the capability is consulted', async () => {
    expect(await canSendProposalToClient(IMPERSONATED)).toBe(false);
    expect(mockLive).not.toHaveBeenCalled();
  });

  it('refuses when the live read says the capability was revoked', async () => {
    mockLive.mockResolvedValue(false);
    expect(await canSendProposalToClient(STAFF)).toBe(false);
    expect(mockLive).toHaveBeenCalledWith('staff-1', PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT);
  });

  it('allows a holder whose live read agrees', async () => {
    expect(await canSendProposalToClient(STAFF)).toBe(true);
  });
});

describe('sessionMaySendProposals', () => {
  it('is true for a holder', () => {
    expect(sessionMaySendProposals(STAFF)).toBe(true);
  });

  it('is false for a non-holder', () => {
    expect(sessionMaySendProposals(PLAIN)).toBe(false);
  });

  it('is false when impersonating', () => {
    expect(sessionMaySendProposals(IMPERSONATED)).toBe(false);
  });
});

describe('canChangeContactEmail', () => {
  it('defers to the raise-request gate for the company', async () => {
    mockCanRaise.mockResolvedValue(true);
    expect(await canChangeContactEmail(STAFF, 'company-1')).toBe(true);
    expect(mockCanRaise).toHaveBeenCalledWith(STAFF, 'company-1');
  });

  it('refuses when the raise-request gate refuses (no capability, or the company has members)', async () => {
    mockCanRaise.mockResolvedValue(false);
    expect(await canChangeContactEmail(STAFF, 'company-1')).toBe(false);
  });
});

describe('userMayReceiveContactAlerts', () => {
  it('is the live capability read for the user', async () => {
    expect(await userMayReceiveContactAlerts('owner-1')).toBe(true);
    expect(mockLive).toHaveBeenCalledWith('owner-1', PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT);
  });

  it('is false when the user is no longer live staff', async () => {
    mockLive.mockResolvedValue(false);
    expect(await userMayReceiveContactAlerts('owner-1')).toBe(false);
  });
});
