import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockActorHoldsLive = vi.fn<(userId: string, capability: string) => Promise<boolean>>(
  async () => true
);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: string) =>
    mockActorHoldsLive(userId, capability),
}));

const mockFindStored = vi.fn();
vi.mock('@balo/db', () => ({
  inboundEmailRepliesRepository: {
    findStoredAttachmentForRequest: (...a: unknown[]) => mockFindStored(...a),
  },
}));

const mockRequireOnboardedUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireOnboardedUser(),
}));

const mockPresign = vi.fn();
vi.mock('@/lib/storage/inbound-email-attachment', () => ({
  createPresignedInboundAttachmentDownload: (...a: unknown[]) => mockPresign(...a),
}));

import { getEmailReplyAttachmentDownloadAction } from './get-email-reply-attachment-download';
import { log } from '@/lib/logging';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const ATTACHMENT_ID = 'b0000000-0000-4000-8000-000000000002';
const STAFF = { id: 'admin-1', platformRole: 'admin' };
const INPUT = { requestId: REQUEST_ID, attachmentId: ATTACHMENT_ID };

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireOnboardedUser.mockResolvedValue(STAFF);
  mockActorHoldsLive.mockResolvedValue(true);
  mockFindStored.mockResolvedValue({
    r2Key: 'inbound-email/reply-1/att-1',
    fileName: 'scope.pdf',
  });
  mockPresign.mockResolvedValue('https://r2.test/signed');
});

describe('getEmailReplyAttachmentDownloadAction', () => {
  it('returns a presigned URL for a stored attachment of the request', async () => {
    const result = await getEmailReplyAttachmentDownloadAction(INPUT);

    expect(result).toEqual({ ok: true, url: 'https://r2.test/signed' });
    expect(mockFindStored).toHaveBeenCalledWith(ATTACHMENT_ID, REQUEST_ID);
    expect(mockPresign).toHaveBeenCalledWith('inbound-email/reply-1/att-1', 'scope.pdf');
  });

  it('never returns the object key', async () => {
    const result = await getEmailReplyAttachmentDownloadAction(INPUT);

    expect(JSON.stringify(result)).not.toContain('inbound-email/');
  });

  it('is forbidden for an unauthenticated caller, before any read', async () => {
    mockRequireOnboardedUser.mockRejectedValue(new Error('Unauthorized'));

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockFindStored).not.toHaveBeenCalled();
  });

  it('is forbidden for a viewer without the capability, before any read', async () => {
    mockRequireOnboardedUser.mockResolvedValue({ id: 'u-2', platformRole: 'user' });

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
    expect(mockFindStored).not.toHaveBeenCalled();
    expect(mockPresign).not.toHaveBeenCalled();
  });

  it('is forbidden when the LIVE row has revoked the capability though the cookie still grants', async () => {
    mockActorHoldsLive.mockResolvedValueOnce(false);

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockActorHoldsLive).toHaveBeenCalledWith(STAFF.id, 'view_request_email_replies');
    expect(mockFindStored).not.toHaveBeenCalled();
  });

  it('answers forbidden, not a parse error, for an unauthorised caller with a malformed input', async () => {
    mockRequireOnboardedUser.mockResolvedValue({ id: 'u-2', platformRole: 'user' });

    expect(
      await getEmailReplyAttachmentDownloadAction({ requestId: 'nope', attachmentId: 'nope' })
    ).toEqual({ ok: false, error: 'forbidden' });
  });

  it('answers not_found for malformed ids', async () => {
    expect(
      await getEmailReplyAttachmentDownloadAction({
        requestId: 'nope',
        attachmentId: ATTACHMENT_ID,
      })
    ).toEqual({ ok: false, error: 'not_found' });
    expect(mockFindStored).not.toHaveBeenCalled();
  });

  it('answers not_found for an attachment filed on another request (or missing, or unsettled)', async () => {
    mockFindStored.mockResolvedValue(undefined);

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(mockPresign).not.toHaveBeenCalled();
  });

  it('answers failed and logs when the presign throws, without logging the key', async () => {
    mockPresign.mockRejectedValue(new Error('r2 down'));

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain('inbound-email/');
  });

  it('answers failed and logs when the lookup throws', async () => {
    mockFindStored.mockRejectedValue(new Error('db down'));

    expect(await getEmailReplyAttachmentDownloadAction(INPUT)).toEqual({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
