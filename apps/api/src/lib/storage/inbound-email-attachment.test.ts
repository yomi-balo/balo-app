import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }));

vi.mock('./r2.js', () => ({ r2Client: { send: mockSend }, R2_BUCKET: 'test-bucket' }));

import {
  INBOUND_EMAIL_ATTACHMENT_PREFIX,
  inboundAttachmentKey,
  inboundAttachmentKeyLeaf,
  putInboundAttachment,
  sanitizeInboundContentType,
} from './inbound-email-attachment.js';

beforeEach(() => {
  vi.clearAllMocks();
  mockSend.mockResolvedValue({});
});

describe('inboundAttachmentKey', () => {
  it('builds inbound-email/{replyId}/{attachmentId}', () => {
    expect(inboundAttachmentKey('reply-1', 'att-1')).toBe('inbound-email/reply-1/att-1');
  });
});

describe('inboundAttachmentKeyLeaf', () => {
  it('returns only the attachment id', () => {
    expect(inboundAttachmentKeyLeaf('inbound-email/reply-1/att-1')).toBe('att-1');
  });
});

describe('sanitizeInboundContentType', () => {
  it.each([
    ['application/pdf', 'application/pdf'],
    ['Application/PDF', 'application/pdf'],
    ['text/plain; charset=utf-8', 'text/plain'],
    ['  image/png  ;name=x.png', 'image/png'],
    ['application/vnd.ms-excel', 'application/vnd.ms-excel'],
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    ['image/svg+xml', 'image/svg+xml'],
  ])('keeps a well-formed type: %s', (declared, expected) => {
    expect(sanitizeInboundContentType(declared)).toBe(expected);
  });

  it.each([
    [''],
    ['pdf'],
    ['text/'],
    ['/plain'],
    ['text/html\r\nX-Evil: 1'],
    ['text/plain, text/html'],
    ['text/ plain'],
    ['text/pl<ain'],
    ['a/b/c'],
    [';charset=utf-8'],
  ])('falls back to octet-stream for %j', (declared) => {
    expect(sanitizeInboundContentType(declared)).toBe('application/octet-stream');
  });

  it('reads at most 100 characters of the declaration', () => {
    expect(sanitizeInboundContentType(`${'a'.repeat(200)}/plain`)).toBe('application/octet-stream');
    expect(sanitizeInboundContentType(`text/${'a'.repeat(200)}`)).toHaveLength(100);
  });
});

describe('putInboundAttachment', () => {
  it('writes the bytes under the key with the content type and length', async () => {
    const bytes = new Uint8Array([1, 2, 3]);

    await putInboundAttachment(`${INBOUND_EMAIL_ATTACHMENT_PREFIX}r/a`, bytes, 'application/pdf');

    expect(mockSend).toHaveBeenCalledTimes(1);
    const [command] = mockSend.mock.calls[0] as [{ input: Record<string, unknown> }];
    expect(command.input).toMatchObject({
      Bucket: 'test-bucket',
      Key: 'inbound-email/r/a',
      Body: bytes,
      ContentType: 'application/pdf',
      ContentLength: 3,
    });
  });

  it('writes only a sanitised content type', async () => {
    await putInboundAttachment(
      `${INBOUND_EMAIL_ATTACHMENT_PREFIX}r/a`,
      new Uint8Array(1),
      'Text/HTML; charset=utf-8'
    );

    const [command] = mockSend.mock.calls[0] as [{ input: Record<string, unknown> }];
    expect(command.input.ContentType).toBe('text/html');
  });

  it('refuses a key outside the inbound-email space without calling R2', async () => {
    await expect(
      putInboundAttachment('project-documents/x', new Uint8Array(1), 'text/plain')
    ).rejects.toThrow('outside the inbound-email space');
    expect(mockSend).not.toHaveBeenCalled();
  });
});
