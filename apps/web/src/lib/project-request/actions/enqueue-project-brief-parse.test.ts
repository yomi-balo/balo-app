import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockCreate = vi.fn();
const mockCountCreatedSince = vi.fn();
const mockMarkFailed = vi.fn();
vi.mock('@balo/db', () => ({
  projectBriefParsesRepository: {
    create: (...args: unknown[]) => mockCreate(...args),
    countCreatedSince: (...args: unknown[]) => mockCountCreatedSince(...args),
    markFailed: (...args: unknown[]) => mockMarkFailed(...args),
  },
}));

const mockPostBaloApiJson = vi.fn();
vi.mock('@/lib/api/balo-api-client', () => ({
  postBaloApiJson: (...args: unknown[]) => mockPostBaloApiJson(...args),
}));

const mockTrackServerAndFlush = vi.fn();
vi.mock('@/lib/analytics/server', () => ({
  PROJECT_SERVER_EVENTS: { BRIEF_PARSE_COMPLETED: 'project_brief_parse_completed' },
  trackServerAndFlush: (...args: unknown[]) => mockTrackServerAndFlush(...args),
}));

import { log } from '@/lib/logging';
import { enqueueProjectBriefParse } from './enqueue-project-brief-parse';

const COMPANY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CASE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

beforeEach(() => {
  vi.clearAllMocks();
  mockCountCreatedSince.mockResolvedValue(0);
});

describe('enqueueProjectBriefParse', () => {
  it('rejects when the hourly cap is exceeded, for a documents source — no row written', async () => {
    mockCountCreatedSince.mockResolvedValue(12);

    const result = await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: { source: 'requester', sourceDocuments: [], sourceText: 'x', followUp: null },
      logContext: {},
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/last hour/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects when the hourly cap is exceeded, for a case source — the budget is shared', async () => {
    mockCountCreatedSince.mockResolvedValue(12);

    const result = await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: { source: 'case', sourceEngagementId: CASE_ID },
      logContext: { caseId: CASE_ID },
    });

    expect(result.success).toBe(false);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('creates a requester-source row with the documents, text and follow-up', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-1' });
    mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });

    await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: {
        source: 'requester',
        sourceDocuments: [
          { r2Key: 'k', fileName: 'f.pdf', contentType: 'application/pdf', sizeBytes: 10 },
        ],
        sourceText: 'We need Service Cloud',
        followUp: { parentParseId: 'parse-0', answer: 'Spreadsheets' },
      },
      logContext: { documentCount: 1 },
    });

    expect(mockCreate).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      requestedByUserId: USER_ID,
      source: 'requester',
      sourceDocuments: [
        { r2Key: 'k', fileName: 'f.pdf', contentType: 'application/pdf', sizeBytes: 10 },
      ],
      sourceText: 'We need Service Cloud',
      followUp: { parentParseId: 'parse-0', answer: 'Spreadsheets' },
    });
  });

  it('creates a case-source row with the discriminant and the engagement id', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-2' });
    mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });

    await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: { source: 'case', sourceEngagementId: CASE_ID },
      logContext: { caseId: CASE_ID },
    });

    expect(mockCreate).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      requestedByUserId: USER_ID,
      source: 'case',
      sourceEngagementId: CASE_ID,
    });
  });

  it('marks the row failed and returns the generic error when the hop fails', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-3' });
    mockPostBaloApiJson.mockResolvedValue({ ok: false, status: 503, code: 'enqueue_failed' });

    const result = await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: { source: 'case', sourceEngagementId: CASE_ID },
      logContext: { caseId: CASE_ID },
    });

    expect(result.success).toBe(false);
    expect(mockMarkFailed).toHaveBeenCalledWith({
      parseId: 'parse-3',
      failureReason: 'enqueue_failed',
    });
    expect(log.error).toHaveBeenCalled();
  });

  describe('the completion event (BAL-708)', () => {
    const CREATED = new Date('2026-12-01T10:00:00.000Z');
    const failedRow = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      id: 'parse-5',
      companyId: COMPANY_ID,
      requestedByUserId: USER_ID,
      sourceEngagementId: null,
      sourceDocuments: [],
      sourceText: null,
      result: null,
      failureReason: 'enqueue_failed',
      modelId: null,
      promptVersion: null,
      inputTokens: null,
      outputTokens: null,
      createdAt: CREATED,
      completedAt: new Date(CREATED.getTime() + 300),
      ...overrides,
    });

    it('fires one event from the row markFailed returned — documents arm', async () => {
      mockCreate.mockResolvedValue({ id: 'parse-5' });
      mockPostBaloApiJson.mockResolvedValue({ ok: false, status: 503, code: 'enqueue_failed' });
      mockMarkFailed.mockResolvedValue(
        failedRow({ sourceDocuments: [{ r2Key: 'k' }, { r2Key: 'k2' }] })
      );

      await enqueueProjectBriefParse({
        companyId: COMPANY_ID,
        userId: USER_ID,
        source: { source: 'requester', sourceDocuments: [], sourceText: null, followUp: null },
        logContext: {},
      });

      expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('project_brief_parse_completed', {
        status: 'failed',
        failure_reason: 'enqueue_failed',
        source: 'documents',
        document_count: 2,
        text_document_count: 0,
        text_length: 0,
        tag_count: 0,
        product_count: 0,
        model_id: null,
        prompt_version: null,
        input_tokens: null,
        output_tokens: null,
        latency_ms: 300,
        suspected_injection: false,
        injection_signals: [],
        company_id: COMPANY_ID,
        distinct_id: USER_ID,
      });
    });

    it('reports source "case" on the case arm', async () => {
      mockCreate.mockResolvedValue({ id: 'parse-5' });
      mockPostBaloApiJson.mockResolvedValue({ ok: false, status: 503, code: 'enqueue_failed' });
      mockMarkFailed.mockResolvedValue(failedRow({ sourceEngagementId: CASE_ID }));

      await enqueueProjectBriefParse({
        companyId: COMPANY_ID,
        userId: USER_ID,
        source: { source: 'case', sourceEngagementId: CASE_ID },
        logContext: {},
      });

      expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
        'project_brief_parse_completed',
        expect.objectContaining({ source: 'case', document_count: 0 })
      );
    });

    it('fires nothing when markFailed lost the compare-and-set', async () => {
      mockCreate.mockResolvedValue({ id: 'parse-5' });
      mockPostBaloApiJson.mockResolvedValue({ ok: false, status: 503, code: 'enqueue_failed' });
      mockMarkFailed.mockResolvedValue(undefined);

      const result = await enqueueProjectBriefParse({
        companyId: COMPANY_ID,
        userId: USER_ID,
        source: { source: 'case', sourceEngagementId: CASE_ID },
        logContext: {},
      });

      expect(result.success).toBe(false);
      expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    });

    it('fires nothing on success', async () => {
      mockCreate.mockResolvedValue({ id: 'parse-5' });
      mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });

      await enqueueProjectBriefParse({
        companyId: COMPANY_ID,
        userId: USER_ID,
        source: { source: 'case', sourceEngagementId: CASE_ID },
        logContext: {},
      });

      expect(mockMarkFailed).not.toHaveBeenCalled();
      expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    });
  });

  it('happy path returns the parseId and folds logContext into the success log', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-4' });
    mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });

    const result = await enqueueProjectBriefParse({
      companyId: COMPANY_ID,
      userId: USER_ID,
      source: { source: 'case', sourceEngagementId: CASE_ID },
      logContext: { caseId: CASE_ID },
    });

    expect(result).toEqual({ success: true, parseId: 'parse-4' });
    expect(log.info).toHaveBeenCalledWith(
      'Project brief parse started',
      expect.objectContaining({ parseId: 'parse-4', caseId: CASE_ID })
    );
  });
});
