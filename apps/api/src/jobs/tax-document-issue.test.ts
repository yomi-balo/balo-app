import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListPending, mockIssueTaxDocument, mockLogError, mockLogWarn, mockQueueAdd } =
  vi.hoisted(() => ({
    mockListPending: vi.fn(),
    mockIssueTaxDocument: vi.fn(),
    mockLogError: vi.fn(),
    mockLogWarn: vi.fn(),
    mockQueueAdd: vi.fn(),
  }));

vi.mock('@balo/db', () => ({ taxDocumentsRepository: { listPending: mockListPending } }));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: mockLogWarn, error: mockLogError }),
}));
vi.mock('bullmq', () => ({ Worker: class MockWorker {} }));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: () => ({}) }));
vi.mock('../lib/queue.js', () => ({ getQueue: () => ({ add: mockQueueAdd }) }));
vi.mock('../services/tax/issue-tax-documents.js', () => ({
  TAX_DOCUMENT_ISSUE_QUEUE: 'tax-document-issue',
  issueTaxDocument: mockIssueTaxDocument,
}));

import {
  registerTaxDocumentIssueSweepCron,
  runTaxDocumentIssue,
  runTaxDocumentIssueSweep,
  startTaxDocumentIssueWorker,
} from './tax-document-issue.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('runTaxDocumentIssue', () => {
  it('returns the outcome without warning for an issued document', async () => {
    mockIssueTaxDocument.mockResolvedValue({ outcome: 'issued', billingEntityCode: 'AU' });
    expect(await runTaxDocumentIssue('d1')).toBe('issued');
    expect(mockLogWarn).not.toHaveBeenCalled();
  });

  it('warns (not errors) on a blocked document: the sweep owns the error signal', async () => {
    mockIssueTaxDocument.mockResolvedValue({
      outcome: 'blocked_seller_details',
      billingEntityCode: 'AU',
    });
    expect(await runTaxDocumentIssue('d1')).toBe('blocked_seller_details');
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'd1', billingEntity: 'AU' }),
      expect.any(String)
    );
    expect(mockLogError).not.toHaveBeenCalled();
  });
});

describe('runTaxDocumentIssueSweep', () => {
  it('issues each pending document in order and counts the outcomes', async () => {
    mockListPending.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const order: string[] = [];
    mockIssueTaxDocument.mockImplementation(async (id: string) => {
      order.push(id);
      return { outcome: id === 'c' ? 'waiting_on_original' : 'issued', billingEntityCode: 'AU' };
    });

    const result = await runTaxDocumentIssueSweep();

    expect(order).toEqual(['a', 'b', 'c']);
    expect(result).toEqual({ pending: 3, issued: 2, blocked: 0, failed: 0 });
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('logs ONE error per sweep naming the blocked entities (fail-closed signal)', async () => {
    mockListPending.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    mockIssueTaxDocument.mockResolvedValue({
      outcome: 'blocked_seller_details',
      billingEntityCode: 'AU',
    });

    const result = await runTaxDocumentIssueSweep();

    expect(result).toEqual({ pending: 3, issued: 0, blocked: 3, failed: 0 });
    expect(mockLogError).toHaveBeenCalledTimes(1);
    expect(mockLogError).toHaveBeenCalledWith(
      { blocked: 3, billingEntities: ['AU'] },
      expect.stringContaining('legal name or tax number')
    );
  });

  it('isolates a failing document so the rest of the batch still issues', async () => {
    mockListPending.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    mockIssueTaxDocument
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({ outcome: 'issued', billingEntityCode: 'AU' });

    const result = await runTaxDocumentIssueSweep();

    expect(result).toEqual({ pending: 2, issued: 1, blocked: 0, failed: 1 });
    expect(mockLogError).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'a', error: 'db down' }),
      'Tax document issuance failed'
    );
  });

  it('warns when the batch fills so a backlog is never silent', async () => {
    mockListPending.mockResolvedValue(Array.from({ length: 100 }, (_, i) => ({ id: `d${i}` })));
    mockIssueTaxDocument.mockResolvedValue({ outcome: 'already_issued', billingEntityCode: null });
    await runTaxDocumentIssueSweep();
    expect(mockLogWarn).toHaveBeenCalledWith({ limit: 100 }, expect.stringContaining('more'));
  });

  it('returns zeros for an empty queue', async () => {
    mockListPending.mockResolvedValue([]);
    expect(await runTaxDocumentIssueSweep()).toEqual({
      pending: 0,
      issued: 0,
      blocked: 0,
      failed: 0,
    });
  });
});

describe('worker wiring', () => {
  it('starts the issue worker and the sweep worker', () => {
    expect(startTaxDocumentIssueWorker()).toHaveLength(2);
  });

  it('registers the ten-minute repeatable sweep', async () => {
    await registerTaxDocumentIssueSweepCron();
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'sweep',
      {},
      expect.objectContaining({ repeat: { pattern: '*/10 * * * *' } })
    );
  });
});
