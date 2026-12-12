import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockHoldsDelivery = vi.fn();
vi.mock('@/lib/project-request/relationship-delivery', () => ({
  holdsRelationshipDelivery: (...args: unknown[]) => mockHoldsDelivery(...args),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

import type { SessionUser } from '@/lib/auth/session';
import { ONLY_EXPERT, resolveProposalAuthorAccess } from './proposal-author-access';

const USER = { id: 'user-expert' } as SessionUser;
const RELATIONSHIP = { id: 'rel', expertProfileId: 'expert-profile-1' };

describe('resolveProposalAuthorAccess', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes the access through untouched when the viewer holds delivery', async () => {
    const access = { ok: true, ctx: { lens: 'expert' }, relationship: RELATIONSHIP };
    mockResolveAccess.mockResolvedValue(access);
    mockHoldsDelivery.mockResolvedValue(true);
    expect(await resolveProposalAuthorAccess(USER, 'req', 'rel')).toBe(access);
    expect(mockResolveAccess).toHaveBeenCalledWith(USER, 'req', 'rel');
    expect(mockHoldsDelivery).toHaveBeenCalledWith(USER, RELATIONSHIP);
  });

  it('refuses a viewer who does not hold delivery with the expert-only copy', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: true,
      ctx: { lens: 'client' },
      relationship: RELATIONSHIP,
    });
    mockHoldsDelivery.mockResolvedValue(false);
    expect(await resolveProposalAuthorAccess(USER, 'req', 'rel')).toEqual({
      ok: false,
      error: ONLY_EXPERT,
    });
  });

  it('refuses an invited expert lens that does not hold delivery on the relationship', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: true,
      ctx: { lens: 'expert', isInvitedExpert: true },
      relationship: RELATIONSHIP,
    });
    mockHoldsDelivery.mockResolvedValue(false);
    expect(await resolveProposalAuthorAccess(USER, 'req', 'rel')).toEqual({
      ok: false,
      error: ONLY_EXPERT,
    });
  });

  it('returns the access denial unchanged', async () => {
    const denied = { ok: false, error: 'No access.' };
    mockResolveAccess.mockResolvedValue(denied);
    expect(await resolveProposalAuthorAccess(USER, 'req', 'rel')).toBe(denied);
    expect(mockHoldsDelivery).not.toHaveBeenCalled();
  });
});
