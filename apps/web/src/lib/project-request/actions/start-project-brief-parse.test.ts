import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

const mockCreate = vi.fn();
const mockCountCreatedSince = vi.fn();
const mockMarkFailed = vi.fn();
const mockFindForOwner = vi.fn();
vi.mock('@balo/db', () => ({
  projectBriefParsesRepository: {
    findForOwner: (...args: unknown[]) => mockFindForOwner(...args),
    create: (...args: unknown[]) => mockCreate(...args),
    countCreatedSince: (...args: unknown[]) => mockCountCreatedSince(...args),
    markFailed: (...args: unknown[]) => mockMarkFailed(...args),
  },
}));

const mockPostBaloApiJson = vi.fn();
vi.mock('@/lib/api/balo-api-client', () => ({
  postBaloApiJson: (...args: unknown[]) => mockPostBaloApiJson(...args),
}));

let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { startProjectBriefParseAction } from './start-project-brief-parse';

const COMPANY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999';
const DOC_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VALID_KEY = `project-documents/${COMPANY_ID}/${USER_ID}/${DOC_ID}`;

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    r2Key: VALID_KEY,
    fileName: 'rfp.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1024,
    ...overrides,
  };
}

describe('startProjectBriefParseAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = { user: { id: USER_ID, onboardingCompleted: true, companyId: COMPANY_ID } };
    mockCountCreatedSince.mockResolvedValue(0);
  });

  it('rejects a foreign-company document key — no row written, no hop made', async () => {
    const foreignKey = `project-documents/${OTHER_COMPANY}/${USER_ID}/${DOC_ID}`;
    const result = await startProjectBriefParseAction({ documents: [doc({ r2Key: foreignKey })] });

    expect(result).toEqual({ success: false, error: 'Invalid upload key.' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockPostBaloApiJson).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Project brief parse rejected — document key outside session scope',
      expect.objectContaining({ userId: USER_ID, companyId: COMPANY_ID })
    );
    // The key itself must never be logged.
    const warnCall = vi.mocked(log.warn).mock.calls[0];
    expect(JSON.stringify(warnCall)).not.toContain(foreignKey);
  });

  it('rejects when total bytes exceed the cap', async () => {
    const result = await startProjectBriefParseAction({
      documents: [doc({ sizeBytes: 11 * 1024 * 1024 })],
    });
    expect(result.success).toBe(false);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects when the hourly cap is exceeded', async () => {
    mockCountCreatedSince.mockResolvedValue(12);
    const result = await startProjectBriefParseAction({ documents: [doc()] });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/last hour/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('marks the row failed and returns the generic error when the hop fails', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-1' });
    mockPostBaloApiJson.mockResolvedValue({ ok: false, status: 503, code: 'enqueue_failed' });

    const result = await startProjectBriefParseAction({ documents: [doc()] });

    expect(result.success).toBe(false);
    expect(mockMarkFailed).toHaveBeenCalledWith({
      parseId: 'parse-1',
      failureReason: 'enqueue_failed',
    });
  });

  it('happy path returns the parseId', async () => {
    mockCreate.mockResolvedValue({ id: 'parse-1' });
    mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });

    const result = await startProjectBriefParseAction({ documents: [doc()] });

    expect(result).toEqual({ success: true, parseId: 'parse-1' });
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: COMPANY_ID, requestedByUserId: USER_ID })
    );
  });

  it.each([
    ['no documents and no text', { documents: [] }],
    ['whitespace-only text', { documents: [], text: '  \n ' }],
    ['nothing at all', {}],
  ])('refuses %s — no row written', async (_label, input) => {
    const result = await startProjectBriefParseAction(input);

    expect(result).toEqual({
      success: false,
      error: 'Tell us what you need, or add a file, to draft a brief.',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['text over the cap', { text: 'a'.repeat(4001) }],
    ['a malformed follow-up', { text: 'A CRM', followUp: { parentParseId: 'nope', answer: '' } }],
    ['a non-boolean askFollowUp', { text: 'A CRM', askFollowUp: 'no' }],
  ])('refuses %s without saying nothing was added', async (_label, input) => {
    const result = await startProjectBriefParseAction(input);

    expect(result).toEqual({
      success: false,
      error: "That didn't go through — check what you added and try again.",
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  describe('askFollowUp (BAL-724)', () => {
    beforeEach(() => {
      mockCreate.mockResolvedValue({ id: 'parse-1' });
      mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });
    });

    it('false writes an empty answer with no parent, so the draft cannot ask', async () => {
      await startProjectBriefParseAction({ documents: [doc()], askFollowUp: false });

      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ followUp: { parentParseId: null, answer: '' } })
      );
      expect(mockFindForOwner).not.toHaveBeenCalled();
    });

    it('defaults to true, a first draft', async () => {
      await startProjectBriefParseAction({ documents: [doc()] });

      expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ followUp: null }));
    });
  });

  describe('typed text (BAL-724)', () => {
    beforeEach(() => {
      mockCreate.mockResolvedValue({ id: 'parse-1' });
      mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });
    });

    it('accepts text with no documents, trimmed, and never logs it', async () => {
      const result = await startProjectBriefParseAction({
        documents: [],
        text: '  We need Service Cloud  ',
      });

      expect(result).toEqual({ success: true, parseId: 'parse-1' });
      expect(mockCreate).toHaveBeenCalledWith({
        companyId: COMPANY_ID,
        requestedByUserId: USER_ID,
        source: 'requester',
        sourceDocuments: [],
        sourceText: 'We need Service Cloud',
        followUp: null,
      });
      expect(log.info).toHaveBeenCalledWith(
        'Project brief parse started',
        expect.objectContaining({ documentCount: 0, textLength: 21, isFollowUp: false })
      );
      expect(JSON.stringify(vi.mocked(log.info).mock.calls)).not.toContain('Service Cloud');
    });

    it('writes text and documents into one row', async () => {
      await startProjectBriefParseAction({ documents: [doc()], text: 'See the attached RFP' });

      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceDocuments: [doc()],
          sourceText: 'See the attached RFP',
        })
      );
    });

    it('stores a null source text for documents alone', async () => {
      await startProjectBriefParseAction({ documents: [doc()], text: '   ' });

      expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ sourceText: null }));
    });
  });

  describe('the follow-up answer (BAL-724)', () => {
    const PARENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const REJECTED = {
      success: false,
      error: 'Something went wrong — try drafting your brief again.',
    };
    const followUpInput = (answer: string): Record<string, unknown> => ({
      text: 'We need help with sales',
      followUp: { parentParseId: PARENT_ID, answer },
    });

    beforeEach(() => {
      mockCreate.mockResolvedValue({ id: 'parse-2' });
      mockPostBaloApiJson.mockResolvedValue({ ok: true, data: { enqueued: true } });
      mockFindForOwner.mockResolvedValue({
        id: PARENT_ID,
        failureReason: 'needs_detail',
        followUpAnswer: null,
      });
    });

    it.each([
      ['a trimmed answer', '  Spreadsheets  ', 'Spreadsheets'],
      ['an empty answer', '', ''],
    ])('links the second draft to its owned parent with %s', async (_label, answer, stored) => {
      const result = await startProjectBriefParseAction(followUpInput(answer));

      expect(result).toEqual({ success: true, parseId: 'parse-2' });
      expect(mockFindForOwner).toHaveBeenCalledWith({
        parseId: PARENT_ID,
        companyId: COMPANY_ID,
        requestedByUserId: USER_ID,
      });
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ followUp: { parentParseId: PARENT_ID, answer: stored } })
      );
      expect(log.info).toHaveBeenCalledWith(
        'Project brief parse started',
        expect.objectContaining({ isFollowUp: true })
      );
    });

    it.each([
      ["is not the requester's (not found for this owner)", undefined],
      ['asked no question', { failureReason: 'no_project_content', followUpAnswer: null }],
      ['succeeded', { failureReason: null, followUpAnswer: null }],
      [
        'is itself a second draft whose parent link was cleared',
        { failureReason: 'needs_detail', followUpAnswer: '' },
      ],
    ])('refuses a parent that %s', async (_label, parent) => {
      mockFindForOwner.mockResolvedValue(parent);

      const result = await startProjectBriefParseAction(followUpInput('Spreadsheets'));

      expect(result).toEqual(REJECTED);
      expect(mockCreate).not.toHaveBeenCalled();
      expect(mockPostBaloApiJson).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith('Project brief follow-up rejected', {
        userId: USER_ID,
        companyId: COMPANY_ID,
      });
    });

    it('refuses an answer over the cap before reading the parent', async () => {
      const result = await startProjectBriefParseAction(followUpInput('a'.repeat(1001)));

      expect(result.success).toBe(false);
      expect(mockFindForOwner).not.toHaveBeenCalled();
      expect(mockCreate).not.toHaveBeenCalled();
    });
  });
});
