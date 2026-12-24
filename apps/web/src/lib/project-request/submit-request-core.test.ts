import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockVertical, mockTags, mockProducts, mockEligibility, mockPublish, mockSanitize } =
  vi.hoisted(() => ({
    mockVertical: vi.fn(),
    mockTags: vi.fn(),
    mockProducts: vi.fn(),
    mockEligibility: vi.fn(),
    mockPublish: vi.fn(),
    mockSanitize: vi.fn(),
  }));
vi.mock('@balo/db', () => ({
  referenceDataRepository: {
    getSalesforceVertical: (...a: unknown[]) => mockVertical(...a),
    getProjectTagsByVertical: (...a: unknown[]) => mockTags(...a),
    getProductsByVertical: (...a: unknown[]) => mockProducts(...a),
  },
  expertsRepository: { findNewWorkEligibility: (...a: unknown[]) => mockEligibility(...a) },
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));
const { mockHead } = vi.hoisted(() => ({ mockHead: vi.fn() }));
vi.mock('@/lib/storage/project-document', () => ({
  headProjectDocument: (...a: unknown[]) => mockHead(...a),
}));
vi.mock('@/lib/sanitize/project-html', () => ({
  sanitizeProjectHtml: (...a: unknown[]) => mockSanitize(...a),
}));

import { log } from '@/lib/logging';
import type { ProjectRequestInput } from './actions/schemas';
import {
  authorizeDirectEligibility,
  documentsNoLongerAvailableError,
  prepareProjectRequestSubmission,
  publishProjectRequestSubmitted,
  SUBMIT_GENERIC_ERROR,
} from './submit-request-core';

const COMPANY_ID = '44444444-4444-4444-8444-444444444444';
const USER_ID = '55555555-5555-4555-8555-555555555555';
const OWNER = { userId: USER_ID, companyId: COMPANY_ID };
const TAG = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';

function input(overrides: Record<string, unknown> = {}): ProjectRequestInput {
  return {
    sendTo: 'match',
    title: 'CRM rollout',
    description: '<p>Hello</p>',
    tagIds: [],
    productIds: [],
    documents: [],
    source: 'manual',
    budgetMinCents: null,
    budgetMaxCents: null,
    timeline: null,
    briefFacts: null,
    ...overrides,
  } as ProjectRequestInput;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSanitize.mockImplementation((html: string) => html);
  mockVertical.mockResolvedValue({ id: 'v-1' });
  mockTags.mockResolvedValue([{ tags: [{ id: TAG }] }]);
  mockProducts.mockResolvedValue([{ products: [{ id: PRODUCT }] }]);
  mockPublish.mockResolvedValue(undefined);
  mockHead.mockResolvedValue('present');
});

describe('prepareProjectRequestSubmission', () => {
  it('returns the sanitised brief when everything checks out', async () => {
    expect(
      await prepareProjectRequestSubmission(OWNER, input({ tagIds: [TAG], productIds: [PRODUCT] }))
    ).toEqual({ ok: true, safeHtml: '<p>Hello</p>' });
  });

  it('rejects a brief that sanitises to empty', async () => {
    mockSanitize.mockReturnValue('<p> </p>');
    expect(await prepareProjectRequestSubmission(OWNER, input())).toEqual({
      ok: false,
      error: 'Add a few words about what you need.',
    });
    expect(mockVertical).not.toHaveBeenCalled();
  });

  it('rejects a document outside the session scope', async () => {
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({
        documents: [
          {
            r2Key: 'project-documents/other-co/other-user/x.pdf',
            fileName: 'x.pdf',
            contentType: 'application/pdf',
            sizeBytes: 10,
          },
        ],
      })
    );
    expect(result).toEqual({
      ok: false,
      error: "One or more attached files can't be used. Remove and re-attach them.",
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Project request rejected — document key outside session scope',
      expect.objectContaining({ foreignDocumentCount: 1 })
    );
  });

  it('accepts a document under the session prefix', async () => {
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({
        documents: [
          {
            r2Key: `project-documents/${COMPANY_ID}/${USER_ID}/66666666-6666-4666-8666-666666666666`,
            fileName: 'x.pdf',
            contentType: 'application/pdf',
            sizeBytes: 10,
          },
        ],
      })
    );
    expect(result.ok).toBe(true);
  });

  it('rejects unknown taxonomy ids', async () => {
    expect(
      await prepareProjectRequestSubmission(
        OWNER,
        input({ tagIds: ['33333333-3333-4333-8333-333333333333'] })
      )
    ).toEqual({ ok: false, error: 'Some of your selections are no longer available.' });
  });
});

const KEY_A = `project-documents/${COMPANY_ID}/${USER_ID}/66666666-6666-4666-8666-666666666666`;
const KEY_B = `project-documents/${COMPANY_ID}/${USER_ID}/77777777-7777-4777-8777-777777777777`;
function doc(r2Key: string, fileName: string): Record<string, unknown> {
  return { r2Key, fileName, contentType: 'application/pdf', sizeBytes: 10 };
}

describe('prepareProjectRequestSubmission — swept documents (BAL-709)', () => {
  it('refuses a swept file with copy naming it, and never reaches taxonomy', async () => {
    mockHead.mockResolvedValue('missing');
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({ documents: [doc(KEY_A, 'rfp.pdf')] })
    );
    expect(result).toEqual({ ok: false, error: documentsNoLongerAvailableError(['rfp.pdf']) });
    expect(result.ok === false && result.error).toContain('rfp.pdf');
    expect(mockVertical).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Project request rejected — document no longer in storage',
      {
        userId: USER_ID,
        documentCount: 1,
        missingDocumentCount: 1,
      }
    );
  });

  it('uses the plural copy naming only the missing files, in input order', async () => {
    mockHead.mockResolvedValue('missing');
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({ documents: [doc(KEY_A, 'a.pdf'), doc(KEY_B, 'b.pdf')] })
    );
    expect(result).toEqual({
      ok: false,
      error:
        'Some of your files (a.pdf, b.pdf) are no longer available — remove them and attach them again.',
    });
  });

  it('names only the files that are actually missing', async () => {
    mockHead.mockImplementation(async (key: string) => (key === KEY_B ? 'missing' : 'present'));
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({ documents: [doc(KEY_A, 'a.pdf'), doc(KEY_B, 'b.pdf')] })
    );
    expect(result).toEqual({ ok: false, error: documentsNoLongerAvailableError(['b.pdf']) });
  });

  it('returns the generic error and logs no key when the check itself fails', async () => {
    mockHead.mockRejectedValue(
      Object.assign(new Error(`boom ${KEY_A}`), {
        name: 'InternalError',
        $metadata: { httpStatusCode: 500 },
      })
    );
    const result = await prepareProjectRequestSubmission(
      OWNER,
      input({ documents: [doc(KEY_A, 'a.pdf')] })
    );
    expect(result).toEqual({ ok: false, error: SUBMIT_GENERIC_ERROR });
    expect(log.error).toHaveBeenCalledWith('Project request document check failed', {
      userId: USER_ID,
      documentCount: 1,
      errorName: 'InternalError',
      httpStatus: 500,
    });
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain('project-documents/');
  });

  it('never HEADs a foreign key — the scope refusal wins', async () => {
    await prepareProjectRequestSubmission(
      OWNER,
      input({ documents: [doc('project-documents/other-co/other-user/x.pdf', 'x.pdf')] })
    );
    expect(mockHead).not.toHaveBeenCalled();
  });

  it('makes no HEAD call when there are no documents', async () => {
    await prepareProjectRequestSubmission(OWNER, input());
    expect(mockHead).not.toHaveBeenCalled();
  });
});

describe('documentsNoLongerAvailableError', () => {
  it('is singular for one name and plural for several', () => {
    expect(documentsNoLongerAvailableError(['a.pdf'])).toBe(
      'One of your files (a.pdf) is no longer available — remove it and attach it again.'
    );
    expect(documentsNoLongerAvailableError(['a.pdf', 'b.pdf'])).toContain('Some of your files');
  });
});

describe('authorizeDirectEligibility', () => {
  it('is a no-op for match', async () => {
    expect(await authorizeDirectEligibility('match', null, 'u')).toEqual({ ok: true });
    expect(mockEligibility).not.toHaveBeenCalled();
  });

  it('refuses a direct request to an ineligible expert', async () => {
    mockEligibility.mockResolvedValue({ eligible: false, reason: 'paused' });
    expect(await authorizeDirectEligibility('direct', 'exp-1', 'u')).toMatchObject({
      ok: false,
      code: 'expert_unavailable',
    });
  });

  it('allows an eligible expert', async () => {
    mockEligibility.mockResolvedValue({ eligible: true });
    expect(await authorizeDirectEligibility('direct', 'exp-1', 'u')).toEqual({ ok: true });
  });
});

describe('publishProjectRequestSubmitted', () => {
  const base = {
    created: { id: 'req-1', title: 'CRM rollout' },
    companyId: 'co-1',
    tagIds: [],
    productIds: [],
    documentCount: 0,
    sourceCase: null,
  };

  it('publishes request_submitted for a direct request', () => {
    publishProjectRequestSubmitted({ ...base, sendTo: 'direct', expertProfileId: 'exp-1' });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.request_submitted',
      expect.objectContaining({ expertProfileId: 'exp-1', sendTo: 'direct' })
    );
  });

  it('attaches the source case to a direct publish', () => {
    publishProjectRequestSubmitted({
      ...base,
      sendTo: 'direct',
      expertProfileId: 'exp-1',
      sourceCase: { id: 'case-1', title: 'Case' },
    });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.request_submitted',
      expect.objectContaining({ sourceCase: { id: 'case-1', title: 'Case' } })
    );
  });

  it('publishes match_requested for a match request', () => {
    publishProjectRequestSubmitted({ ...base, sendTo: 'match', expertProfileId: null });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.match_requested',
      expect.objectContaining({ projectRequestId: 'req-1' })
    );
  });
});
