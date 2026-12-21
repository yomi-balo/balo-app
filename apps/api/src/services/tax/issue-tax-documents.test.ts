import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockFindDoc,
  mockIssue,
  mockLoadConfig,
  mockFindCompany,
  mockFindBilling,
  mockTrackServer,
  mockQueueAdd,
  mockLogError,
  mockLogInfo,
} = vi.hoisted(() => ({
  mockFindDoc: vi.fn(),
  mockIssue: vi.fn(),
  mockLoadConfig: vi.fn(),
  mockFindCompany: vi.fn(),
  mockFindBilling: vi.fn(),
  mockTrackServer: vi.fn(),
  mockQueueAdd: vi.fn(),
  mockLogError: vi.fn(),
  mockLogInfo: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  taxDocumentsRepository: { findById: mockFindDoc, issue: mockIssue },
  billingConfigRepository: { loadConfig: mockLoadConfig },
  companiesRepository: { findById: mockFindCompany },
  companyBillingRepository: { findByCompanyId: mockFindBilling },
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  TAX_SERVER_EVENTS: { TAX_DOCUMENT_ISSUED: 'tax_document_issued' },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ info: mockLogInfo, warn: vi.fn(), error: mockLogError }),
}));
vi.mock('../../lib/queue.js', () => ({
  buildJobId: (...parts: string[]) => parts.join('--'),
  getQueue: () => ({ add: mockQueueAdd }),
}));

import { enqueueTaxDocumentIssue, issueTaxDocument } from './issue-tax-documents.js';

const DOC_ID = 'doc-1';
const pendingInvoice = {
  id: DOC_ID,
  kind: 'tax_invoice',
  companyId: 'co-1',
  billingEntityId: 'ent-1',
  originalTaxDocumentId: null,
  issuedAt: null,
};
const entity = {
  id: 'ent-1',
  code: 'AU',
  displayName: 'Balo Australia',
  legalName: 'Balo Technologies Pty Ltd',
  taxNumber: '12 345 678 901',
  address: '1 George St, Sydney NSW 2000',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFindDoc.mockResolvedValue(pendingInvoice);
  mockLoadConfig.mockResolvedValue({ entities: [entity] });
  mockFindCompany.mockResolvedValue({ id: 'co-1', name: 'Northwind' });
  mockFindBilling.mockResolvedValue({ legalName: 'Northwind Industrial Pty Ltd', taxId: '98 765' });
  mockIssue.mockResolvedValue({
    ...pendingInvoice,
    number: 'AU-INV-000001',
    issuedAt: new Date('2026-12-21T00:00:00Z'),
  });
});

describe('issueTaxDocument', () => {
  it('issues with the seller and buyer snapshots, tracks and logs', async () => {
    const result = await issueTaxDocument(DOC_ID);

    expect(result).toEqual({ outcome: 'issued', billingEntityCode: 'AU' });
    expect(mockIssue).toHaveBeenCalledWith({
      documentId: DOC_ID,
      seller: {
        displayName: 'Balo Australia',
        legalName: 'Balo Technologies Pty Ltd',
        taxNumber: '12 345 678 901',
        address: '1 George St, Sydney NSW 2000',
      },
      buyer: { legalName: 'Northwind Industrial Pty Ltd', taxNumber: '98 765' },
      issuedAt: expect.any(Date),
    });
    expect(mockTrackServer).toHaveBeenCalledWith('tax_document_issued', {
      kind: 'tax_invoice',
      billing_entity: 'AU',
      company_id: 'co-1',
      distinct_id: 'co-1',
    });
    expect(mockLogInfo).toHaveBeenCalled();
  });

  it('falls back to the company name and a null tax number when no billing details are held', async () => {
    mockFindBilling.mockResolvedValue(undefined);
    await issueTaxDocument(DOC_ID);
    expect(mockIssue).toHaveBeenCalledWith(
      expect.objectContaining({ buyer: { legalName: 'Northwind', taxNumber: null } })
    );
  });

  it('stores a null seller address when the entity has none', async () => {
    mockLoadConfig.mockResolvedValue({ entities: [{ ...entity, address: '  ' }] });
    await issueTaxDocument(DOC_ID);
    expect(mockIssue).toHaveBeenCalledWith(
      expect.objectContaining({ seller: expect.objectContaining({ address: null }) })
    );
  });

  it.each([
    ['legal name', { legalName: null }],
    ['legal name (blank)', { legalName: '   ' }],
    ['tax number', { taxNumber: null }],
  ])('fails closed with no write when the seller %s is missing', async (_label, patch) => {
    mockLoadConfig.mockResolvedValue({ entities: [{ ...entity, ...patch }] });

    const result = await issueTaxDocument(DOC_ID);

    expect(result).toEqual({ outcome: 'blocked_seller_details', billingEntityCode: 'AU' });
    expect(mockIssue).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('returns not_found for an unknown document', async () => {
    mockFindDoc.mockResolvedValue(undefined);
    expect(await issueTaxDocument(DOC_ID)).toEqual({
      outcome: 'not_found',
      billingEntityCode: null,
    });
    expect(mockIssue).not.toHaveBeenCalled();
  });

  it('returns already_issued for an issued document without touching the entity', async () => {
    mockFindDoc.mockResolvedValue({ ...pendingInvoice, issuedAt: new Date() });
    expect(await issueTaxDocument(DOC_ID)).toEqual({
      outcome: 'already_issued',
      billingEntityCode: null,
    });
    expect(mockLoadConfig).not.toHaveBeenCalled();
  });

  it('makes a note wait while its original invoice is still pending', async () => {
    mockFindDoc.mockImplementation(async (id: string) =>
      id === DOC_ID
        ? { ...pendingInvoice, kind: 'adjustment_note', originalTaxDocumentId: 'orig-1' }
        : { id: 'orig-1', issuedAt: null }
    );
    expect(await issueTaxDocument(DOC_ID)).toEqual({
      outcome: 'waiting_on_original',
      billingEntityCode: null,
    });
    expect(mockIssue).not.toHaveBeenCalled();
  });

  it('issues a note once its original is issued', async () => {
    mockFindDoc.mockImplementation(async (id: string) =>
      id === DOC_ID
        ? { ...pendingInvoice, kind: 'adjustment_note', originalTaxDocumentId: 'orig-1' }
        : { id: 'orig-1', issuedAt: new Date() }
    );
    mockIssue.mockResolvedValue({
      ...pendingInvoice,
      kind: 'adjustment_note',
      number: 'AU-ADJ-000001',
      issuedAt: new Date(),
    });
    expect((await issueTaxDocument(DOC_ID)).outcome).toBe('issued');
    expect(mockTrackServer).toHaveBeenCalledWith(
      'tax_document_issued',
      expect.objectContaining({ kind: 'adjustment_note' })
    );
  });

  it('reports already_issued when another issuer won the race', async () => {
    mockIssue.mockResolvedValue(null);
    mockFindDoc
      .mockResolvedValueOnce(pendingInvoice)
      .mockResolvedValueOnce({ ...pendingInvoice, issuedAt: new Date() });
    expect((await issueTaxDocument(DOC_ID)).outcome).toBe('already_issued');
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('reports waiting_on_original when the repository declined a still-pending document', async () => {
    mockIssue.mockResolvedValue(null);
    expect((await issueTaxDocument(DOC_ID)).outcome).toBe('waiting_on_original');
  });

  it('throws when the billing entity is missing (infrastructure fault, retried)', async () => {
    mockLoadConfig.mockResolvedValue({ entities: [] });
    await expect(issueTaxDocument(DOC_ID)).rejects.toThrow(/billing entity ent-1 missing/);
  });

  it('throws when the buyer has no usable name', async () => {
    mockFindBilling.mockResolvedValue(undefined);
    mockFindCompany.mockResolvedValue(undefined);
    await expect(issueTaxDocument(DOC_ID)).rejects.toThrow(/no legal name/);
  });
});

describe('enqueueTaxDocumentIssue', () => {
  it('adds a retried one-off job keyed by the document', async () => {
    await enqueueTaxDocumentIssue(DOC_ID);
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'issue',
      { documentId: DOC_ID },
      expect.objectContaining({ jobId: 'tax-document-issue--doc-1', attempts: 5 })
    );
  });

  it('never throws: an enqueue failure is logged for the sweep to recover', async () => {
    mockQueueAdd.mockRejectedValue(new Error('redis down'));
    await expect(enqueueTaxDocumentIssue(DOC_ID)).resolves.toBeUndefined();
    expect(mockLogError).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: DOC_ID, error: 'redis down' }),
      expect.stringContaining('sweep will retry')
    );
  });
});
