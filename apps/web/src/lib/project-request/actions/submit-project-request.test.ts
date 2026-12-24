import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { z } from 'zod';
import { log } from '@/lib/logging';
import type { projectRequestInputSchema } from './schemas';

type RawInput = z.input<typeof projectRequestInputSchema>;

// ── Constants ────────────────────────────────────────────────────

const EXPERT_PROFILE_ID = 'a0000000-0000-4000-8000-000000000001';
const TAG_ID = 'b0000000-0000-4000-8000-000000000002';
const PRODUCT_ID = 'c0000000-0000-4000-8000-000000000003';
// 36-char uuid-shaped segments to satisfy isSessionOwnedProjectDocumentKey's shape check.
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const COMPANY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CREATED_ID = 'request-1';
const CASE_ID = 'd0000000-0000-4000-8000-000000000007';
const OTHER_COMPANY_ID = 'd0000000-0000-4000-8000-000000000008';
const OTHER_EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000009';
const OWNED_DOCUMENT_KEY = `project-documents/${COMPANY_ID}/${USER_ID}/cccccccc-cccc-4ccc-8ccc-cccccccccccc`;
const FOREIGN_DOCUMENT_KEY =
  'project-documents/dddddddd-dddd-4ddd-8ddd-dddddddddddd/' +
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/ffffffff-ffff-4fff-8fff-ffffffffffff';

// ── Mocks ────────────────────────────────────────────────────────

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

const mockCreateProjectRequest = vi.fn();
const mockGetVertical = vi.fn();
const mockGetTags = vi.fn();
const mockGetProducts = vi.fn();
const mockFindNewWorkEligibility = vi.fn();
vi.mock('@balo/db', () => ({
  expertsRepository: {
    findNewWorkEligibility: (...args: unknown[]) => mockFindNewWorkEligibility(...args),
  },
  projectRequestsRepository: {
    createProjectRequest: (...args: unknown[]) => mockCreateProjectRequest(...args),
  },
  referenceDataRepository: {
    getSalesforceVertical: (...args: unknown[]) => mockGetVertical(...args),
    getProjectTagsByVertical: (...args: unknown[]) => mockGetTags(...args),
    getProductsByVertical: (...args: unknown[]) => mockGetProducts(...args),
  },
}));

const mockHeadProjectDocument = vi.fn();
vi.mock('@/lib/storage/project-document', () => ({
  headProjectDocument: (...args: unknown[]) => mockHeadProjectDocument(...args),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

const mockAuthorizeClientCaseMutation = vi.fn();
vi.mock('@/app/(dashboard)/cases/[engagementId]/_lib/authorize-client-case-mutation', () => ({
  authorizeClientCaseMutation: (...args: unknown[]) => mockAuthorizeClientCaseMutation(...args),
}));

// The sanitiser is exercised in its own unit test; here we mock it so we can
// assert the action wires it in (and exercise the empty-after-sanitise branch).
const mockSanitize = vi.fn();
vi.mock('@/lib/sanitize/project-html', () => ({
  sanitizeProjectHtml: (...args: unknown[]) => mockSanitize(...args),
}));

let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

const mockFlagRisky = vi.fn();
vi.mock('@/lib/project-request/flag-risky-project-request', () => ({
  flagRiskyProjectRequest: (...args: unknown[]) => mockFlagRisky(...args),
}));

const mockRunAfter = vi.fn();
vi.mock('@/lib/after-response', () => ({
  runAfterResponse: (...args: unknown[]) => mockRunAfter(...args),
}));

const mockInternalFetch = vi.fn();
vi.mock('@/lib/api/internal-api', () => ({
  internalApiFetch: (...args: unknown[]) => mockInternalFetch(...args),
}));

vi.mock('@/lib/authz/platform', () => ({
  PLATFORM_CAPABILITIES: { VIEW_PLATFORM_ADMIN: 'view_platform_admin' },
  hasPlatformCapability: (user: { platformRole?: string }) => user.platformRole === 'admin',
}));

import { submitProjectRequestAction } from './submit-project-request';

// ── Helpers ──────────────────────────────────────────────────────

function directInput(overrides: Partial<RawInput> = {}): RawInput {
  return {
    sendTo: 'direct',
    expertProfileId: EXPERT_PROFILE_ID,
    title: 'Lead routing rebuild',
    description: '<p>Rebuild lead routing in Flow.</p>',
    ...overrides,
  } as RawInput;
}

function matchInput(overrides: Partial<RawInput> = {}): RawInput {
  return {
    sendTo: 'match',
    title: 'Lead routing rebuild',
    description: '<p>Rebuild lead routing in Flow.</p>',
    ...overrides,
  } as RawInput;
}

function createdRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: CREATED_ID,
    companyId: COMPANY_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    createdByUserId: USER_ID,
    sendTo: 'direct',
    status: 'requested',
    source: 'manual',
    title: 'Lead routing rebuild',
    description: '<p>Rebuild lead routing in Flow.</p>',
    ...overrides,
  };
}

function caseGateOk(overrides: Record<string, unknown> = {}): unknown {
  return {
    ok: true,
    companyId: COMPANY_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    caseRow: { title: 'Salesforce integration cleanup' },
    ...overrides,
  };
}

// ── Tests ────────────────────────────────────────────────────────

describe('submitProjectRequestAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = {
      user: {
        id: USER_ID,
        onboardingCompleted: true,
        companyId: COMPANY_ID,
        email: 'test@example.com',
      },
    };
    mockPublish.mockResolvedValue(undefined);
    mockRunAfter.mockImplementation((_label: string, work: () => Promise<void>) => work());
    mockInternalFetch.mockResolvedValue({ enqueued: true });
    mockSanitize.mockImplementation((html: string) => html);
    mockGetVertical.mockResolvedValue({ id: 'vert-sf', slug: 'salesforce' });
    mockGetTags.mockResolvedValue([
      {
        group: { id: 'grp', name: 'Foundational', slug: 'foundational', sortOrder: 0 },
        tags: [{ id: TAG_ID, name: 'New Implementation', slug: 'new', sortOrder: 0 }],
      },
    ]);
    mockGetProducts.mockResolvedValue([
      {
        category: { id: 'cat', name: 'AI', slug: 'ai', sortOrder: 0 },
        products: [{ id: PRODUCT_ID, name: 'Agentforce', slug: 'agentforce', sortOrder: 0 }],
      },
    ]);
    mockCreateProjectRequest.mockResolvedValue(createdRow());
    mockFindNewWorkEligibility.mockResolvedValue({ eligible: true });
    mockHeadProjectDocument.mockResolvedValue('present');
  });

  describe('authentication', () => {
    it('throws when session has no user', async () => {
      mockSessionObj = {};
      await expect(submitProjectRequestAction(directInput())).rejects.toThrow('Unauthorized');
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });

    it('throws when session user has no id', async () => {
      mockSessionObj = { user: {} };
      await expect(submitProjectRequestAction(directInput())).rejects.toThrow('Unauthorized');
    });
  });

  describe('direct routing', () => {
    it('returns success with the created project request id', async () => {
      const result = await submitProjectRequestAction(directInput());
      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
    });

    it('derives company/creator from the session and persists the expert profile id', async () => {
      // Simulate a client attempting to spoof ownership via extra fields. The
      // discriminated union rejects unknown keys at the type level, so cast
      // through `unknown` — the point is that the runtime action ignores them.
      const spoofed = {
        ...directInput(),
        companyId: 'spoofed-company',
        createdByUserId: 'spoofed-user',
      } as unknown as RawInput;
      await submitProjectRequestAction(spoofed);
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({
            companyId: COMPANY_ID,
            createdByUserId: USER_ID,
            sendTo: 'direct',
            expertProfileId: EXPERT_PROFILE_ID,
            status: 'requested',
            source: 'manual',
          }),
        })
      );
    });

    it('persists validated tags, products, and documents', async () => {
      await submitProjectRequestAction(
        directInput({
          tagIds: [TAG_ID],
          productIds: [PRODUCT_ID],
          documents: [
            {
              r2Key: OWNED_DOCUMENT_KEY,
              fileName: 'brief.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1024,
            },
          ],
        })
      );
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          tagIds: [TAG_ID],
          productIds: [PRODUCT_ID],
          documents: [expect.objectContaining({ r2Key: OWNED_DOCUMENT_KEY, sizeBytes: 1024 })],
        })
      );
    });

    it('publishes project.request_submitted with the enriched payload', async () => {
      await submitProjectRequestAction(directInput({ tagIds: [TAG_ID], productIds: [PRODUCT_ID] }));
      expect(mockPublish).toHaveBeenCalledWith('project.request_submitted', {
        correlationId: CREATED_ID,
        projectRequestId: CREATED_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        companyId: COMPANY_ID,
        title: 'Lead routing rebuild',
        sendTo: 'direct',
        tagIds: [TAG_ID],
        productIds: [PRODUCT_ID],
        documentCount: 0,
      });
    });
  });

  describe('risk flagging (BAL-710)', () => {
    it('flags a risky brief after the row is created and still succeeds', async () => {
      const risky = '<p>Mail dana@example.com, see https://bit.ly/x, pay by bank transfer.</p>';
      const order: string[] = [];
      mockCreateProjectRequest.mockImplementation(() => {
        order.push('create');
        return Promise.resolve(createdRow());
      });
      mockFlagRisky.mockImplementation(() => {
        order.push('flag');
        return Promise.resolve();
      });

      const result = await submitProjectRequestAction(matchInput({ description: risky }));

      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
      expect(mockFlagRisky).toHaveBeenCalledTimes(1);
      expect(mockFlagRisky).toHaveBeenCalledWith({
        projectRequestId: CREATED_ID,
        title: 'Lead routing rebuild',
        safeHtml: risky,
        sendTo: 'match',
        userId: USER_ID,
      });
      expect(order).toEqual(['create', 'flag']);
    });

    it('passes the sanitised html, not the raw input', async () => {
      mockSanitize.mockReturnValue('<p>sanitised</p>');

      await submitProjectRequestAction(directInput());

      expect(mockFlagRisky).toHaveBeenCalledWith(
        expect.objectContaining({ safeHtml: '<p>sanitised</p>', sendTo: 'direct' })
      );
    });

    it('does not flag when the request is refused before it is created', async () => {
      mockFindNewWorkEligibility.mockResolvedValue({ eligible: false, reason: 'paused' });

      await submitProjectRequestAction(directInput());

      expect(mockFlagRisky).not.toHaveBeenCalled();
    });
  });

  describe('budget + timeline', () => {
    it('threads supplied budget/timeline into the request (AUD-fixed)', async () => {
      await submitProjectRequestAction(
        directInput({ budgetMinCents: 4500000, budgetMaxCents: 7000000, timeline: 'End of Q3' })
      );
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({
            budgetMinCents: 4500000,
            budgetMaxCents: 7000000,
            budgetCurrency: 'aud',
            timeline: 'End of Q3',
          }),
        })
      );
    });

    it('passes null budget/timeline through with AUD currency when omitted', async () => {
      await submitProjectRequestAction(directInput());
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({
            budgetMinCents: null,
            budgetMaxCents: null,
            budgetCurrency: 'aud',
            timeline: null,
          }),
        })
      );
    });

    it('logs budget/timeline presence booleans (never the amounts)', async () => {
      await submitProjectRequestAction(directInput({ budgetMinCents: 4500000 }));
      expect(log.info).toHaveBeenCalledWith(
        'Project request submitted',
        expect.objectContaining({ hasBudget: true, hasTimeline: false })
      );
    });
  });

  describe('direct eligibility', () => {
    it('checks eligibility for the requested expert and proceeds when eligible', async () => {
      const result = await submitProjectRequestAction(directInput());
      expect(mockFindNewWorkEligibility).toHaveBeenCalledWith(EXPERT_PROFILE_ID);
      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
    });

    it.each(['not_found', 'owner_not_live', 'not_approved', 'not_searchable', 'not_available'])(
      'rejects a direct request when the expert is ineligible (%s)',
      async (reason) => {
        mockFindNewWorkEligibility.mockResolvedValue({ eligible: false, reason });

        const result = await submitProjectRequestAction(directInput());

        expect(result).toEqual({
          success: false,
          error:
            "This expert isn't taking on new work right now. Choose Get matched instead and we'll find someone with similar experience.",
          code: 'expert_unavailable',
        });
        expect(mockCreateProjectRequest).not.toHaveBeenCalled();
        expect(mockPublish).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
          'Project request rejected — expert not taking on new work',
          { userId: USER_ID, expertProfileId: EXPERT_PROFILE_ID, reason }
        );
      }
    );

    it('never consults eligibility for a match request', async () => {
      mockCreateProjectRequest.mockResolvedValue(
        createdRow({ sendTo: 'match', expertProfileId: null })
      );
      await submitProjectRequestAction(matchInput());
      expect(mockFindNewWorkEligibility).not.toHaveBeenCalled();
    });
  });

  describe('match routing', () => {
    it('persists a null expertProfileId for match mode', async () => {
      mockCreateProjectRequest.mockResolvedValue(
        createdRow({ sendTo: 'match', expertProfileId: null })
      );
      await submitProjectRequestAction(matchInput());
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ sendTo: 'match', expertProfileId: null }),
        })
      );
    });

    it('publishes project.match_requested (no expertProfileId)', async () => {
      mockCreateProjectRequest.mockResolvedValue(
        createdRow({ sendTo: 'match', expertProfileId: null })
      );
      await submitProjectRequestAction(matchInput({ tagIds: [TAG_ID] }));
      expect(mockPublish).toHaveBeenCalledWith('project.match_requested', {
        correlationId: CREATED_ID,
        projectRequestId: CREATED_ID,
        companyId: COMPANY_ID,
        title: 'Lead routing rebuild',
        tagIds: [TAG_ID],
        productIds: [],
        documentCount: 0,
      });
      // Must NOT publish the direct event.
      expect(mockPublish).not.toHaveBeenCalledWith('project.request_submitted', expect.anything());
    });
  });

  describe('case conversion (BAL-589)', () => {
    it('rejects when the case gate denies access (e.g. an expert-lens actor)', async () => {
      mockAuthorizeClientCaseMutation.mockResolvedValue({
        ok: false,
        error: "You don't have permission to convert this case.",
      });

      const result = await submitProjectRequestAction(
        directInput({ sourceCaseId: CASE_ID } as Partial<RawInput>)
      );

      expect(result).toEqual({
        success: false,
        error: "You don't have permission to convert this case.",
      });
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
    });

    it('rejects a case belonging to another company', async () => {
      mockAuthorizeClientCaseMutation.mockResolvedValue(
        caseGateOk({ companyId: OTHER_COMPANY_ID })
      );

      const result = await submitProjectRequestAction(
        directInput({ sourceCaseId: CASE_ID } as Partial<RawInput>)
      );

      expect(result).toEqual({
        success: false,
        error: 'Switch to the workspace this case belongs to.',
      });
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });

    it("rejects a direct request to an expert other than the case's own", async () => {
      mockAuthorizeClientCaseMutation.mockResolvedValue(
        caseGateOk({ expertProfileId: OTHER_EXPERT_PROFILE_ID })
      );

      const result = await submitProjectRequestAction(
        directInput({ sourceCaseId: CASE_ID } as Partial<RawInput>)
      );

      expect(result).toEqual({ success: false, error: "This case isn't with that expert." });
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });

    it('allows a match request bound to a case — the match payload carries no sourceCase', async () => {
      mockAuthorizeClientCaseMutation.mockResolvedValue(caseGateOk());
      mockCreateProjectRequest.mockResolvedValue(
        createdRow({ sendTo: 'match', expertProfileId: null })
      );

      const result = await submitProjectRequestAction(
        matchInput({ sourceCaseId: CASE_ID } as Partial<RawInput>)
      );

      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
      expect(mockPublish).toHaveBeenCalledWith('project.match_requested', {
        correlationId: CREATED_ID,
        projectRequestId: CREATED_ID,
        companyId: COMPANY_ID,
        title: 'Lead routing rebuild',
        tagIds: [],
        productIds: [],
        documentCount: 0,
      });
    });

    it('the direct payload carries sourceCase, and the repository receives sourceCaseId', async () => {
      mockAuthorizeClientCaseMutation.mockResolvedValue(caseGateOk());

      const result = await submitProjectRequestAction(
        directInput({ sourceCaseId: CASE_ID } as Partial<RawInput>)
      );

      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ sourceCaseId: CASE_ID }),
        })
      );
      expect(mockPublish).toHaveBeenCalledWith(
        'project.request_submitted',
        expect.objectContaining({
          sourceCase: { id: CASE_ID, title: 'Salesforce integration cleanup' },
        })
      );
    });

    it('passes a null sourceCaseId through to the repository when absent', async () => {
      await submitProjectRequestAction(directInput());

      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ sourceCaseId: null }),
        })
      );
      expect(mockAuthorizeClientCaseMutation).not.toHaveBeenCalled();
    });
  });

  describe('sanitisation', () => {
    it('sanitises the description before persisting and stores the safe HTML', async () => {
      mockSanitize.mockReturnValue('<p>safe</p>');
      await submitProjectRequestAction(
        directInput({ description: '<p>safe</p><script>x</script>' })
      );
      expect(mockSanitize).toHaveBeenCalledWith('<p>safe</p><script>x</script>');
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ description: '<p>safe</p>' }),
        })
      );
    });

    it('rejects a description that sanitises to empty', async () => {
      mockSanitize.mockReturnValue('   ');
      const result = await submitProjectRequestAction(
        directInput({ description: '<script>alert(1)</script>' })
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe('Add a few words about what you need.');
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });
  });

  describe('document key ownership', () => {
    it('rejects a document r2Key scoped to a different session', async () => {
      const result = await submitProjectRequestAction(
        directInput({
          documents: [
            {
              r2Key: FOREIGN_DOCUMENT_KEY,
              fileName: 'brief.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1024,
            },
          ],
        })
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "One or more attached files can't be used. Remove and re-attach them."
      );
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Project request rejected — document key outside session scope',
        expect.objectContaining({ documentCount: 1, foreignDocumentCount: 1 })
      );
      // Never logs the key's content.
      expect(log.warn).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ r2Key: expect.anything() })
      );
    });

    it('accepts a document r2Key scoped to the session', async () => {
      const result = await submitProjectRequestAction(
        directInput({
          documents: [
            {
              r2Key: OWNED_DOCUMENT_KEY,
              fileName: 'brief.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1024,
            },
          ],
        })
      );
      expect(result.success).toBe(true);
      expect(mockCreateProjectRequest).toHaveBeenCalled();
    });

    it('refuses a document the retention sweep removed, naming it, and creates nothing', async () => {
      mockHeadProjectDocument.mockResolvedValue('missing');
      const result = await submitProjectRequestAction(
        directInput({
          documents: [
            {
              r2Key: OWNED_DOCUMENT_KEY,
              fileName: 'brief.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1024,
            },
          ],
        })
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe(
        'One of your files (brief.pdf) is no longer available — remove it and attach it again.'
      );
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });
  });

  describe('taxonomy validation', () => {
    it('rejects unknown tag ids', async () => {
      const unknown = 'd0000000-0000-4000-8000-000000000099';
      const result = await submitProjectRequestAction(directInput({ tagIds: [unknown] }));
      expect(result.success).toBe(false);
      expect(result.error).toBe('Some of your selections are no longer available.');
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Project request rejected — unknown taxonomy ids',
        expect.objectContaining({ unknownTagIds: [unknown] })
      );
    });

    it('rejects unknown product ids', async () => {
      const unknown = 'e0000000-0000-4000-8000-000000000098';
      const result = await submitProjectRequestAction(directInput({ productIds: [unknown] }));
      expect(result.success).toBe(false);
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });
  });

  describe('logging + fire-and-forget', () => {
    it('logs the business event with routing + counts', async () => {
      await submitProjectRequestAction(directInput({ tagIds: [TAG_ID] }));
      expect(log.info).toHaveBeenCalledWith(
        'Project request submitted',
        expect.objectContaining({
          projectRequestId: CREATED_ID,
          sendTo: 'direct',
          tagCount: 1,
          productCount: 0,
          documentCount: 0,
        })
      );
    });

    it('still succeeds when publishNotificationEvent rejects', async () => {
      mockPublish.mockRejectedValue(new Error('publish failed'));
      const result = await submitProjectRequestAction(directInput());
      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
    });
  });

  describe('starter matching (BAL-726)', () => {
    it('enqueues the match for the created request after publishing', async () => {
      await submitProjectRequestAction(directInput());
      expect(mockInternalFetch).toHaveBeenCalledWith(
        '/request-starters/match',
        { method: 'POST', body: JSON.stringify({ projectRequestId: CREATED_ID }) },
        'request-starter-match'
      );
      expect(mockPublish.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(
        mockRunAfter.mock.invocationCallOrder[0] ?? 0
      );
    });

    it('skips the match when the submitter is Balo staff', async () => {
      mockSessionObj = {
        user: { ...(mockSessionObj.user as object), platformRole: 'admin' },
      };
      const result = await submitProjectRequestAction(directInput());
      expect(result.success).toBe(true);
      expect(mockInternalFetch).not.toHaveBeenCalled();
    });

    it('still succeeds, with the notification published, when the enqueue rejects', async () => {
      mockInternalFetch.mockRejectedValue(new Error('api down'));
      const result = await submitProjectRequestAction(directInput());
      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
      expect(mockPublish).toHaveBeenCalledWith('project.request_submitted', expect.anything());
    });

    it('still succeeds when scheduling the deferred work throws', async () => {
      mockRunAfter.mockImplementation(() => {
        throw new Error('no request scope');
      });
      const result = await submitProjectRequestAction(directInput());
      expect(result).toEqual({ success: true, projectRequestId: CREATED_ID });
      expect(mockPublish).toHaveBeenCalledWith('project.request_submitted', expect.anything());
    });
  });

  describe('validation', () => {
    it('returns a generic error when the input is invalid', async () => {
      const result = await submitProjectRequestAction(directInput({ title: 'no' }));
      expect(result.success).toBe(false);
      expect(result.error).toBe('Something went wrong sending your request. Please try again.');
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });
  });

  describe('brief facts', () => {
    it('persists valid facts on the request', async () => {
      const briefFacts = { user_count: { value: 'under_10', basis: 'confirmed' } } as const;
      await submitProjectRequestAction(directInput({ briefFacts, source: 'ai' }));
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({ request: expect.objectContaining({ briefFacts }) })
      );
    });

    it('persists null when none are sent', async () => {
      await submitProjectRequestAction(directInput());
      expect(mockCreateProjectRequest).toHaveBeenCalledWith(
        expect.objectContaining({ request: expect.objectContaining({ briefFacts: null }) })
      );
    });

    it('returns the generic error and writes nothing for an unknown fact value', async () => {
      const result = await submitProjectRequestAction(
        directInput({
          source: 'ai',
          briefFacts: { user_count: { value: 'lots', basis: 'confirmed' } } as unknown as null,
        })
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe('Something went wrong sending your request. Please try again.');
      expect(mockCreateProjectRequest).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('returns a generic error and logs when the repository throws', async () => {
      mockCreateProjectRequest.mockRejectedValue(new Error('DB connection failed'));
      const result = await submitProjectRequestAction(directInput());
      expect(result).toEqual({
        success: false,
        error: 'Something went wrong sending your request. Please try again.',
      });
      expect(log.error).toHaveBeenCalledWith(
        'Project request submission failed',
        expect.objectContaining({ error: 'DB connection failed' })
      );
    });
  });
});
