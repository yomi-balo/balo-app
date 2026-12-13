import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockGetSignedUrl } = vi.hoisted(() => ({ mockGetSignedUrl: vi.fn() }));

vi.mock('@/lib/storage/r2', () => ({
  r2Client: { send: vi.fn() },
  R2_BUCKET: 'test-bucket',
}));

vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
}));

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

import {
  createPresignedInboundAttachmentDownload,
  INBOUND_EMAIL_ATTACHMENT_PREFIX,
} from './inbound-email-attachment';

const KEY =
  'inbound-email/a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000002';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSignedUrl.mockResolvedValue('https://r2.test/signed');
});

describe('createPresignedInboundAttachmentDownload', () => {
  it('signs a GET for the key with an attachment disposition, an opaque content type and a 60 s TTL', async () => {
    const url = await createPresignedInboundAttachmentDownload(KEY, 'brief.pdf');

    expect(url).toBe('https://r2.test/signed');
    const [, command, options] = mockGetSignedUrl.mock.calls[0] as [
      unknown,
      { input: Record<string, unknown> },
      { expiresIn: number },
    ];
    expect(command.input).toEqual({
      Bucket: 'test-bucket',
      Key: KEY,
      ResponseContentDisposition: 'attachment; filename="brief.pdf"',
      ResponseContentType: 'application/octet-stream',
    });
    expect(options).toEqual({ expiresIn: 60 });
  });

  it('hardens a hostile stored file name in the disposition', async () => {
    await createPresignedInboundAttachmentDownload(KEY, 'a"b.pdf');

    const [, command] = mockGetSignedUrl.mock.calls[0] as [
      unknown,
      { input: { ResponseContentDisposition: string } },
    ];
    expect(command.input.ResponseContentDisposition).toBe('attachment; filename="a_b.pdf"');
  });

  it('refuses a key outside the inbound-email prefix without signing', async () => {
    await expect(
      createPresignedInboundAttachmentDownload('meeting-files/x/y/z', 'a.pdf')
    ).rejects.toThrow('outside the inbound-email space');
    expect(mockGetSignedUrl).not.toHaveBeenCalled();
  });

  it('exposes the prefix the api writes under', () => {
    expect(INBOUND_EMAIL_ATTACHMENT_PREFIX).toBe('inbound-email/');
  });
});
