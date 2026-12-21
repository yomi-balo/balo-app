import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const CONVERSATION_ID = 'd0000000-0000-4000-8000-000000000004';
const READ_AT = new Date('2026-06-10T10:00:00Z');

vi.mock('server-only', () => ({}));

const mockMarkThreadRead = vi.fn();
vi.mock('@balo/db', () => ({
  conversationsRepository: {
    markThreadRead: (...args: unknown[]) => mockMarkThreadRead(...args),
  },
}));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockResolveAccess = vi.fn();
const mockHandedOverAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-handed-over-thread-access', () => ({
  readHandedOverThreadAccess: (...args: unknown[]) => mockHandedOverAccess(...args),
}));
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

import { markThreadReadAction } from './mark-thread-read';
import { log } from '@/lib/logging';

const USER = { id: 'user-client' };
const VALID_INPUT = { requestId: REQUEST_ID, relationshipId: REL_ID };

describe('markThreadReadAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue({ ok: true, conversationId: CONVERSATION_ID });
    mockMarkThreadRead.mockResolvedValue({ lastReadAt: READ_AT });
    mockHandedOverAccess.mockResolvedValue({ ok: false, error: 'No access.' });
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    const result = await markThreadReadAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
  });

  it('rejects invalid input', async () => {
    const result = await markThreadReadAction({ requestId: 'x', relationshipId: REL_ID });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
  });

  it('returns the access guard error on denial', async () => {
    mockResolveAccess.mockResolvedValue({ ok: false, error: 'No access.' });
    const result = await markThreadReadAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'No access.' });
    expect(mockMarkThreadRead).not.toHaveBeenCalled();
  });

  it('treats a handed-over thread as nothing to mark, without moving a watermark', async () => {
    mockResolveAccess.mockResolvedValue({ ok: false, error: 'No access.' });
    mockHandedOverAccess.mockResolvedValue({ ok: true, conversationId: CONVERSATION_ID });

    const result = await markThreadReadAction(VALID_INPUT);

    expect(result).toEqual({ success: true, lastReadAtIso: expect.any(String) });
    expect(mockHandedOverAccess).toHaveBeenCalledWith(USER, REQUEST_ID, REL_ID);
    expect(mockMarkThreadRead).not.toHaveBeenCalled();
  });

  it('upserts the watermark and returns the persisted instant', async () => {
    const result = await markThreadReadAction(VALID_INPUT);
    expect(result).toEqual({ success: true, lastReadAtIso: READ_AT.toISOString() });
    // BAL-616: the read watermark may advance on a closed request's records.
    expect(mockResolveAccess).toHaveBeenCalledWith(USER, REQUEST_ID, REL_ID, 'records');
    expect(mockMarkThreadRead).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      userId: USER.id,
      at: expect.any(Date),
    });
    // High-frequency action — no business-event log.
    expect(log.info).not.toHaveBeenCalled();
  });

  it('is a no-op success when a closed request has no conversation row to mark', async () => {
    mockResolveAccess.mockResolvedValue({ ok: true, conversationId: undefined });
    const result = await markThreadReadAction(VALID_INPUT);
    expect(result).toEqual({ success: true, lastReadAtIso: expect.any(String) });
    expect(mockMarkThreadRead).not.toHaveBeenCalled();
  });

  it('maps repo failures to a friendly error and logs', async () => {
    mockMarkThreadRead.mockRejectedValue(new Error('boom'));
    const result = await markThreadReadAction(VALID_INPUT);
    expect(result.success).toBe(false);
    expect(log.error).toHaveBeenCalledWith(
      'Failed to mark conversation thread read',
      expect.any(Object)
    );
  });
});
