import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }));

vi.mock('@/lib/storage/r2', () => ({
  r2Client: { send: mockSend },
  R2_BUCKET: 'test-bucket',
}));

vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  PutObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
}));

import {
  TAX_DOCUMENT_PDF_PREFIX,
  getTaxDocumentPdfFromR2,
  putTaxDocumentPdfToR2,
  taxDocumentPdfKey,
} from './tax-document-pdf';

const DOC_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('taxDocumentPdfKey', () => {
  it('is a deterministic key under the tax-documents prefix, carrying the number', () => {
    const key = taxDocumentPdfKey(DOC_ID, 'AU-INV-000001');
    expect(key).toBe(`tax-documents/${DOC_ID}/AU-INV-000001.pdf`);
    expect(key.startsWith(TAX_DOCUMENT_PDF_PREFIX)).toBe(true);
  });
});

describe('getTaxDocumentPdfFromR2', () => {
  it('returns the bytes on a cache hit', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    mockSend.mockResolvedValue({ Body: { transformToByteArray: () => Promise.resolve(bytes) } });

    const result = await getTaxDocumentPdfFromR2(taxDocumentPdfKey(DOC_ID, 'AU-INV-000001'));

    expect(result).toEqual(bytes);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0]?.[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: `tax-documents/${DOC_ID}/AU-INV-000001.pdf`,
    });
  });

  it('returns null on a NoSuchKey miss', async () => {
    mockSend.mockRejectedValue(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
    expect(await getTaxDocumentPdfFromR2(taxDocumentPdfKey(DOC_ID, 'AU-INV-000001'))).toBeNull();
  });

  it('returns null when the response has no body', async () => {
    mockSend.mockResolvedValue({});
    expect(await getTaxDocumentPdfFromR2(taxDocumentPdfKey(DOC_ID, 'AU-INV-000001'))).toBeNull();
  });

  it('treats a key outside the tax-document space as a miss without calling R2', async () => {
    expect(await getTaxDocumentPdfFromR2('proposals/x/client-v3.pdf')).toBeNull();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('rethrows anything that is not a miss', async () => {
    mockSend.mockRejectedValue(new Error('network down'));
    await expect(
      getTaxDocumentPdfFromR2(taxDocumentPdfKey(DOC_ID, 'AU-INV-000001'))
    ).rejects.toThrow('network down');
  });
});

describe('putTaxDocumentPdfToR2', () => {
  it('always writes conditionally, as a PDF', async () => {
    mockSend.mockResolvedValue({});
    const body = new Uint8Array([1, 2, 3]);

    await putTaxDocumentPdfToR2(taxDocumentPdfKey(DOC_ID, 'AU-INV-000001'), body);

    expect(mockSend.mock.calls[0]?.[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: `tax-documents/${DOC_ID}/AU-INV-000001.pdf`,
      Body: body,
      ContentType: 'application/pdf',
      IfNoneMatch: '*',
    });
  });

  it('refuses a key outside the tax-document space', async () => {
    await expect(
      putTaxDocumentPdfToR2('proposals/x/accepted.pdf', new Uint8Array())
    ).rejects.toThrow('Refusing to write key outside tax document PDF space');
    expect(mockSend).not.toHaveBeenCalled();
  });
});
