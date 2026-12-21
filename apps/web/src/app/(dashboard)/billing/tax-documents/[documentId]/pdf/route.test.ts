import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetCurrentUser,
  mockHasCapability,
  mockFindById,
  mockRecordKey,
  mockLoadConfig,
  mockGetFromR2,
  mockPutToR2,
  mockRender,
  mockLog,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockHasCapability: vi.fn(),
  mockFindById: vi.fn(),
  mockRecordKey: vi.fn(),
  mockLoadConfig: vi.fn(),
  mockGetFromR2: vi.fn(),
  mockPutToR2: vi.fn(),
  mockRender: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  taxDocumentsRepository: { findById: mockFindById, recordPdfStorageKey: mockRecordKey },
  billingConfigRepository: { loadConfig: mockLoadConfig },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: () => mockGetCurrentUser() }));
vi.mock('@/lib/authz', () => ({
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
  hasCapability: (...args: unknown[]) => mockHasCapability(...args),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/storage/tax-document-pdf', () => ({
  taxDocumentPdfKey: (id: string, number: string) => `tax-documents/${id}/${number}.pdf`,
  getTaxDocumentPdfFromR2: (...args: unknown[]) => mockGetFromR2(...args),
  putTaxDocumentPdfToR2: (...args: unknown[]) => mockPutToR2(...args),
}));
vi.mock('@/lib/storage/proposal-pdf', () => ({
  isPreconditionFailedError: (error: unknown) =>
    (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode ===
    412,
}));
vi.mock('@/lib/tax/pdf/tax-document-pdf-document', () => ({
  renderTaxDocumentPdfToBuffer: (...args: unknown[]) => mockRender(...args),
}));

import { GET } from './route';

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const ORIGINAL_ID = '22222222-2222-4222-8222-222222222222';
const USER = { id: 'user-1' };

const SELLER = {
  displayName: 'Balo AU',
  legalName: 'Balo Pty Ltd',
  taxNumber: '51 824 753 556',
  address: null,
};
const BUYER = { legalName: 'Northwind Pty Ltd', taxNumber: null };

const INVOICE = {
  id: DOC_ID,
  billingEntityId: 'entity-au',
  kind: 'tax_invoice',
  number: 'AU-INV-000001',
  companyId: 'company-1',
  originalTaxDocumentId: null,
  amountExTaxMinor: 200_000,
  taxMinor: 20_000,
  totalMinor: 220_000,
  currency: 'AUD',
  taxLabel: 'GST',
  taxRateBps: 1000,
  description: 'Balo credit',
  issuedAt: new Date('2026-12-01T01:00:00.000Z'),
  sellerSnapshot: SELLER,
  buyerSnapshot: BUYER,
};

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

function callGet(documentId = DOC_ID): Promise<Response> {
  return GET(new Request('http://localhost/pdf'), {
    params: Promise.resolve({ documentId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(USER);
  mockHasCapability.mockResolvedValue(true);
  mockFindById.mockResolvedValue(INVOICE);
  mockLoadConfig.mockResolvedValue({ entities: [{ id: 'entity-au', code: 'AU' }] });
  mockGetFromR2.mockResolvedValue(null);
  mockPutToR2.mockResolvedValue(undefined);
  mockRecordKey.mockResolvedValue(true);
  mockRender.mockResolvedValue(Buffer.from(PDF_BYTES));
});

describe('GET /billing/tax-documents/[documentId]/pdf', () => {
  it('404s a non-uuid id without reading anything', async () => {
    const response = await callGet('not-a-uuid');
    expect(response.status).toBe(404);
    expect(mockGetCurrentUser).not.toHaveBeenCalled();
  });

  it('401s an unauthenticated caller', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect((await callGet()).status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('404s a missing document', async () => {
    mockFindById.mockResolvedValue(undefined);
    expect((await callGet()).status).toBe(404);
  });

  it("404s a caller who cannot manage the document's company billing, checking that company", async () => {
    mockHasCapability.mockResolvedValue(false);

    const response = await callGet();

    expect(response.status).toBe(404);
    expect(mockHasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      companyId: 'company-1',
    });
    expect(mockGetFromR2).not.toHaveBeenCalled();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('redirects a pending document to the billing history', async () => {
    mockFindById.mockResolvedValue({ ...INVOICE, number: null, issuedAt: null });

    const response = await callGet();

    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/settings/billing#billing-history');
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('serves an R2 hit without rendering', async () => {
    mockGetFromR2.mockResolvedValue(PDF_BYTES);

    const response = await callGet();

    expect(response.status).toBe(200);
    expect(mockRender).not.toHaveBeenCalled();
    expect(mockPutToR2).not.toHaveBeenCalled();
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="Balo-AU-INV-000001.pdf"'
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF_BYTES);
  });

  it('renders on a miss, caches the bytes and records the key', async () => {
    const response = await callGet();

    expect(response.status).toBe(200);
    expect(mockRender).toHaveBeenCalledTimes(1);
    const key = `tax-documents/${DOC_ID}/AU-INV-000001.pdf`;
    expect(mockPutToR2).toHaveBeenCalledWith(key, expect.any(Buffer));
    expect(mockRecordKey).toHaveBeenCalledWith(DOC_ID, key);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF_BYTES);
  });

  it('renders a note with the original invoice number', async () => {
    mockFindById.mockImplementation((id: string) =>
      Promise.resolve(
        id === ORIGINAL_ID
          ? { ...INVOICE, id: ORIGINAL_ID }
          : {
              ...INVOICE,
              kind: 'adjustment_note',
              number: 'AU-ADJ-000001',
              originalTaxDocumentId: ORIGINAL_ID,
            }
      )
    );

    const response = await callGet();

    expect(response.status).toBe(200);
    const [{ view }] = mockRender.mock.calls[0] as [
      { view: { originalNumber: string | null; sign: number } },
    ];
    expect(view.originalNumber).toBe('AU-INV-000001');
    expect(view.sign).toBe(-1);
  });

  it('treats a refused conditional write as cached and still records the key', async () => {
    mockPutToR2.mockRejectedValue({ $metadata: { httpStatusCode: 412 } });

    const response = await callGet();

    expect(response.status).toBe(200);
    expect(mockRecordKey).toHaveBeenCalledTimes(1);
    expect(mockLog.warn).not.toHaveBeenCalled();
  });

  it('still serves the document when the R2 write fails, logging a warning', async () => {
    mockPutToR2.mockRejectedValue(new Error('r2 down'));

    const response = await callGet();

    expect(response.status).toBe(200);
    expect(mockRecordKey).not.toHaveBeenCalled();
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Tax document PDF cache write failed',
      expect.objectContaining({ documentId: DOC_ID, error: 'r2 down' })
    );
  });

  it('renders when the R2 read fails, logging a warning', async () => {
    mockGetFromR2.mockRejectedValue(new Error('r2 read down'));

    const response = await callGet();

    expect(response.status).toBe(200);
    expect(mockRender).toHaveBeenCalledTimes(1);
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Tax document PDF cache read failed; rendering instead',
      expect.objectContaining({ documentId: DOC_ID })
    );
  });

  it('500s and logs when the render fails, without caching', async () => {
    mockRender.mockRejectedValue(new Error('render blew up'));

    const response = await callGet();

    expect(response.status).toBe(500);
    expect(mockLog.error).toHaveBeenCalledWith(
      'Tax document PDF render failed',
      expect.objectContaining({ documentId: DOC_ID, error: 'render blew up' })
    );
    expect(mockPutToR2).not.toHaveBeenCalled();
  });

  it("500s when the document's billing company is unknown", async () => {
    mockLoadConfig.mockResolvedValue({ entities: [] });

    const response = await callGet();

    expect(response.status).toBe(500);
    expect(mockLog.error).toHaveBeenCalled();
  });
});
