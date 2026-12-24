import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const {
  mockRequire,
  mockLoadCheck,
  mockCanRaise,
  mockHasCap,
  mockLive,
  mockPrepare,
  mockProvision,
  mockTrack,
  mockFanout,
  mockPublish,
  mockPublishNow,
} = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockLoadCheck: vi.fn(),
  mockCanRaise: vi.fn(),
  mockHasCap: vi.fn(),
  mockLive: vi.fn(),
  mockPrepare: vi.fn(),
  mockProvision: vi.fn(),
  mockTrack: vi.fn(),
  mockFanout: vi.fn(),
  mockPublish: vi.fn(),
  mockPublishNow: vi.fn(),
}));

vi.mock('./_shared/require-client-provisioner', () => ({
  CLIENT_PROVISIONER_DENIED: 'You do not have permission to do this.',
  requireClientProvisioner: () => mockRequire(),
}));
vi.mock('@/lib/client-setup/load-domain-check', () => ({
  loadClientSetupDomainCheck: (...a: unknown[]) => mockLoadCheck(...a),
}));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  canRaiseRequestForCompany: (...a: unknown[]) => mockCanRaise(...a),
}));
vi.mock('@/lib/authz/platform', () => ({
  PLATFORM_CAPABILITIES: { ASSIGN_ANY_REQUEST_OWNER: 'assign_any_request_owner' },
  hasPlatformCapability: (...a: unknown[]) => mockHasCap(...a),
}));
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (...a: unknown[]) => mockLive(...a),
}));
vi.mock('@/lib/project-request/submit-request-core', () => ({
  SUBMIT_GENERIC_ERROR: 'Something went wrong sending your request. Please try again.',
  prepareProjectRequestSubmission: (...a: unknown[]) => mockPrepare(...a),
}));
const { mockQueueMatch } = vi.hoisted(() => ({ mockQueueMatch: vi.fn() }));
vi.mock('@/lib/project-request/request-starter-match', () => ({
  queueRequestStarterMatch: (...a: unknown[]) => mockQueueMatch(...a),
}));
const { mockFlagRisky } = vi.hoisted(() => ({ mockFlagRisky: vi.fn() }));
vi.mock('@/lib/project-request/flag-risky-project-request', () => ({
  flagRiskyProjectRequest: (...a: unknown[]) => mockFlagRisky(...a),
}));
vi.mock('@balo/db', () => ({
  clientProvisioningRepository: {
    provisionClientRequest: (...a: unknown[]) => mockProvision(...a),
  },
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  CLIENT_SETUP_SERVER_EVENTS: {
    COMPLETED: 'client_setup_completed',
    BLOCKED_EXISTING_COMPANY: 'client_setup_blocked_existing_company',
  },
  COMPANY_SERVER_EVENTS: { COUNTRY_SET: 'company_country_set' },
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/_shared/assign-owner-fanout', () => ({
  runAssignOwnerFanout: (...a: unknown[]) => mockFanout(...a),
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
  publishNotificationEventNow: (...a: unknown[]) => mockPublishNow(...a),
}));

import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';
import { submitRaisedProjectRequestAction } from './submit-raised-request';

const STAFF = { id: 'staff-1', companyId: 'staff-co' };
const OWNER_ID = '77777777-7777-4777-8777-777777777777';

const SETUP = {
  companyName: 'Acme',
  contactFirstName: 'Dana',
  contactLastName: 'Lee',
  contactJobTitle: 'COO' as string | null,
  contactEmail: 'dana@acme.com',
  baloOwnerUserId: null as string | null,
  countryCode: 'AU' as string | null,
};
const REQUEST = {
  sendTo: 'match' as const,
  title: 'CRM rollout',
  description: '<p>Need help</p>',
};

const CREATED = {
  outcome: 'created',
  companyId: 'co-new',
  projectRequestId: 'req-1',
  inviteId: 'inv-1',
  inviteRole: 'owner',
  inviteCreated: true,
  ownerAssignAuditId: null,
  countrySet: true,
};

const run = (
  setup = SETUP,
  request: Record<string, unknown> = REQUEST,
  sharedDocumentKeys?: readonly string[]
) =>
  submitRaisedProjectRequestAction({
    setup,
    request: request as unknown as Parameters<
      typeof submitRaisedProjectRequestAction
    >[0]['request'],
    ...(sharedDocumentKeys === undefined ? {} : { sharedDocumentKeys }),
  });

const DOC_FIXTURES = [
  { r2Key: 'project-documents/u/call', fileName: 'call.vtt', contentType: 'text/vtt' as const },
  { r2Key: 'project-documents/u/notes', fileName: 'notes.txt', contentType: 'text/plain' as const },
  {
    r2Key: 'project-documents/u/rfp',
    fileName: 'rfp.pdf',
    contentType: 'application/pdf' as const,
  },
];
const DOC_KEYS = DOC_FIXTURES.map((doc) => doc.r2Key);
const DOCS = DOC_FIXTURES.map((doc, i) => ({ ...doc, sizeBytes: 100 + i }));
const REQUEST_WITH_DOCS = { ...REQUEST, documents: DOCS };

function provisionedDocumentKeys(): string[] {
  const [{ request }] = mockProvision.mock.calls[0] as [
    { request: { documents: { r2Key: string }[] } },
  ];
  return request.documents.map((d) => d.r2Key);
}

function preparedDocumentKeys(): string[] {
  const [, input] = mockPrepare.mock.calls[0] as [unknown, { documents: { r2Key: string }[] }];
  return input.documents.map((d) => d.r2Key);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: STAFF });
  mockLoadCheck.mockResolvedValue({ state: 'new', domain: 'acme.com' });
  mockCanRaise.mockResolvedValue(true);
  mockHasCap.mockReturnValue(true);
  mockLive.mockResolvedValue(true);
  mockPrepare.mockResolvedValue({ ok: true, safeHtml: '<p>Need help</p>' });
  mockProvision.mockResolvedValue(CREATED);
});

describe('submitRaisedProjectRequestAction', () => {
  it('denies before parsing or touching the repository', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'You do not have permission to do this.' });
    expect(await run()).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mockLoadCheck).not.toHaveBeenCalled();
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses invalid input', async () => {
    expect(await run({ ...SETUP, contactEmail: 'nope' })).toMatchObject({ success: false });
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses a named-expert request', async () => {
    const result = await run(SETUP, {
      ...REQUEST,
      sendTo: 'direct',
      expertProfileId: '88888888-8888-4888-8888-888888888888',
    });
    expect(result.success).toBe(false);
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses a case conversion', async () => {
    const result = await run(SETUP, {
      ...REQUEST,
      sourceCaseId: '99999999-9999-4999-8999-999999999999',
    });
    expect(result.success).toBe(false);
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses an on_balo domain, re-checked server-side', async () => {
    mockLoadCheck.mockResolvedValue({ state: 'on_balo', domain: 'acme.com' });
    const result = await run();
    expect(result).toEqual({
      success: false,
      error: "That email's domain is already on Balo. Go back and check it again.",
      recheck: true,
    });
    expect(mockProvision).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('refuses an invalid-email domain check', async () => {
    mockLoadCheck.mockResolvedValue(null);
    expect(await run()).toMatchObject({ success: false, recheck: true });
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses when the gate says the company can no longer be raised for', async () => {
    mockLoadCheck.mockResolvedValue({
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme',
      contact: null,
    });
    mockCanRaise.mockResolvedValue(false);
    expect(await run()).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mockCanRaise).toHaveBeenCalledWith(STAFF, 'co-1');
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('maps a company that gained members since the check to the has-people copy, not a permission error', async () => {
    mockLoadCheck.mockResolvedValue({
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme',
      contact: null,
    });
    // The capability alone still holds; only the company-specific gate refuses.
    mockCanRaise.mockImplementation((_user: unknown, companyId: string | null) =>
      Promise.resolve(companyId === null)
    );
    expect(await run()).toEqual({
      success: false,
      error: 'Acme has people on Balo now, so their team raises this request.',
    });
    expect(mockCanRaise).toHaveBeenCalledWith(STAFF, null);
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses naming an owner without the assign capability (session)', async () => {
    mockHasCap.mockReturnValue(false);
    const result = await run({ ...SETUP, baloOwnerUserId: OWNER_ID });
    expect(result.success).toBe(false);
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('refuses naming an owner when the live read revoked the capability', async () => {
    mockLive.mockResolvedValue(false);
    const result = await run({ ...SETUP, baloOwnerUserId: OWNER_ID });
    expect(result.success).toBe(false);
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('returns the prepare error without provisioning', async () => {
    mockPrepare.mockResolvedValue({ ok: false, error: 'Add a few words about what you need.' });
    expect(await run()).toEqual({
      success: false,
      error: 'Add a few words about what you need.',
    });
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it('prepares against the STAFF session scope and provisions a new company on a new domain', async () => {
    const result = await run();
    expect(result).toEqual({ success: true, projectRequestId: 'req-1' });
    expect(mockPrepare).toHaveBeenCalledWith(
      { userId: 'staff-1', companyId: 'staff-co' },
      expect.objectContaining({ sendTo: 'match' })
    );
    expect(mockProvision).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'staff-1',
        target: { kind: 'new', companyName: 'Acme', domain: 'acme.com', countryCode: 'AU' },
        contact: {
          email: 'dana@acme.com',
          firstName: 'Dana',
          lastName: 'Lee',
          jobTitle: 'COO',
        },
        baloOwnerUserId: null,
      })
    );
    expect(revalidatePath).toHaveBeenCalledWith('/projects');
  });

  it('never carries a company id, creator or expert from the client into the request row', async () => {
    await run();
    const [{ request }] = mockProvision.mock.calls[0] as [{ request: { request: object } }];
    expect(request.request).toMatchObject({ sendTo: 'match', expertProfileId: null });
    expect(request.request).not.toHaveProperty('companyId');
    expect(request.request).not.toHaveProperty('createdByUserId');
  });

  it('uses a null domain for a personal address', async () => {
    mockLoadCheck.mockResolvedValue({ state: 'personal', domain: 'gmail.com' });
    await run();
    expect(mockProvision).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: 'new', companyName: 'Acme', domain: null, countryCode: 'AU' },
      })
    );
    expect(mockTrack).toHaveBeenCalledWith(
      'client_setup_completed',
      expect.objectContaining({ domain_check: 'personal' })
    );
  });

  it('joins the existing unclaimed company', async () => {
    mockLoadCheck.mockResolvedValue({
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme Existing',
      countryCode: null,
      contact: null,
    });
    await run();
    expect(mockProvision).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: 'existing', companyId: 'co-1', countryCode: 'AU' },
      })
    );
    expect(mockTrack).toHaveBeenCalledWith(
      'client_setup_completed',
      expect.objectContaining({ domain_check: 'unclaimed_existing' })
    );
  });

  it.each([
    ['new', { state: 'new', domain: 'acme.com' }, 'new', false],
    ['personal', { state: 'personal', domain: 'gmail.com' }, 'personal', false],
  ])('tracks completion for a %s domain', async (_label, check, expected) => {
    mockLoadCheck.mockResolvedValue(check);
    await run({ ...SETUP, contactJobTitle: null });
    expect(mockTrack).toHaveBeenCalledWith('client_setup_completed', {
      domain_check: expected,
      has_job_title: false,
      project_request_id: 'req-1',
      documents_shared: 0,
      documents_private: 0,
      distinct_id: 'staff-1',
    });
  });

  describe('BAL-712 — company country', () => {
    const UNCLAIMED = {
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme Existing',
      contact: null,
    };

    it.each([
      ['new', { state: 'new', domain: 'acme.com' }],
      ['personal', { state: 'personal', domain: 'gmail.com' }],
    ])('refuses a %s company with no country and writes nothing', async (_label, check) => {
      mockLoadCheck.mockResolvedValue(check);
      expect(await run({ ...SETUP, countryCode: null })).toEqual({
        success: false,
        error: "Choose the company's country.",
      });
      expect(mockProvision).not.toHaveBeenCalled();
      expect(mockPrepare).not.toHaveBeenCalled();
    });

    it('refuses an off-list country as invalid input', async () => {
      expect(await run({ ...SETUP, countryCode: 'ZZ' })).toEqual({
        success: false,
        error: 'Check the details and try again.',
      });
      expect(mockProvision).not.toHaveBeenCalled();
    });

    it('refuses an unclaimed company with no country and none given', async () => {
      mockLoadCheck.mockResolvedValue({ ...UNCLAIMED, countryCode: null });
      expect(await run({ ...SETUP, countryCode: null })).toEqual({
        success: false,
        error: "Choose the company's country.",
      });
      expect(mockProvision).not.toHaveBeenCalled();
    });

    it('fills a null country on an unclaimed company with the staff-chosen one', async () => {
      mockLoadCheck.mockResolvedValue({ ...UNCLAIMED, countryCode: null });
      await run({ ...SETUP, countryCode: 'NZ' });
      expect(mockProvision).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { kind: 'existing', companyId: 'co-1', countryCode: 'NZ' },
        })
      );
    });

    it('needs no country when the unclaimed company already has one, and never sends one', async () => {
      mockLoadCheck.mockResolvedValue({ ...UNCLAIMED, countryCode: 'GB' });
      mockProvision.mockResolvedValue({ ...CREATED, companyId: 'co-1', countrySet: false });
      const result = await run({ ...SETUP, countryCode: null });
      expect(result).toEqual({ success: true, projectRequestId: 'req-1' });
      expect(mockProvision).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { kind: 'existing', companyId: 'co-1', countryCode: null },
        })
      );
      expect(mockTrack).not.toHaveBeenCalledWith('company_country_set', expect.anything());
    });

    it('does not overwrite: an already-set country ignores a country sent by the browser', async () => {
      mockLoadCheck.mockResolvedValue({ ...UNCLAIMED, countryCode: 'GB' });
      mockProvision.mockResolvedValue({ ...CREATED, companyId: 'co-1', countrySet: false });
      await run({ ...SETUP, countryCode: 'NZ' });
      expect(mockProvision).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { kind: 'existing', companyId: 'co-1', countryCode: null },
        })
      );
    });

    it('emits company_country_set with source staff_setup when the country was written', async () => {
      await run();
      expect(mockTrack).toHaveBeenCalledWith('company_country_set', {
        source: 'staff_setup',
        country_code: 'AU',
        company_id: 'co-new',
        distinct_id: 'staff-1',
      });
    });
  });

  it('logs the business event without the contact email or name', async () => {
    await run();
    const call = vi
      .mocked(log.info)
      .mock.calls.find((c) => c[0] === 'Client set up and request raised');
    expect(call?.[1]).toEqual({
      actorUserId: 'staff-1',
      companyId: 'co-new',
      projectRequestId: 'req-1',
      domainCheck: 'new',
      inviteRole: 'owner',
      companyProvisioned: true,
      countryCode: 'AU',
      documentsShared: 0,
      documentsPrivate: 0,
    });
  });

  describe('private brief files (BAL-721)', () => {
    it('persists no documents when sharedDocumentKeys is absent: every file is private', async () => {
      expect(await run(SETUP, REQUEST_WITH_DOCS)).toEqual({
        success: true,
        projectRequestId: 'req-1',
      });
      expect(provisionedDocumentKeys()).toEqual([]);
      expect(preparedDocumentKeys()).toEqual([]);
    });

    it('persists no documents when every file is private (an empty key list)', async () => {
      expect(await run(SETUP, REQUEST_WITH_DOCS, [])).toMatchObject({ success: true });
      expect(provisionedDocumentKeys()).toEqual([]);
    });

    it('persists only the shared documents, in document order, and prepares only those', async () => {
      await run(SETUP, REQUEST_WITH_DOCS, [DOC_KEYS[2]!, DOC_KEYS[0]!]);
      expect(provisionedDocumentKeys()).toEqual([DOC_KEYS[0], DOC_KEYS[2]]);
      expect(preparedDocumentKeys()).toEqual([DOC_KEYS[0], DOC_KEYS[2]]);
      const [{ request }] = mockProvision.mock.calls[0] as [{ request: { documents: object[] } }];
      expect(request.documents[0]).toEqual({
        r2Key: DOC_KEYS[0],
        fileName: 'call.vtt',
        contentType: 'text/vtt',
        sizeBytes: 100,
      });
    });

    it('ignores a shared key that is not among the documents', async () => {
      await run(SETUP, REQUEST_WITH_DOCS, ['project-documents/u/stale', DOC_KEYS[1]!]);
      expect(provisionedDocumentKeys()).toEqual([DOC_KEYS[1]]);
    });

    it('does not touch the other prepare input when it filters the documents', async () => {
      await run(SETUP, REQUEST_WITH_DOCS, [DOC_KEYS[0]!]);
      expect(mockPrepare).toHaveBeenCalledWith(
        { userId: 'staff-1', companyId: 'staff-co' },
        expect.objectContaining({ title: 'CRM rollout', sendTo: 'match' })
      );
    });

    it('refuses more shared keys than the document cap and an empty key', async () => {
      expect(await run(SETUP, REQUEST_WITH_DOCS, ['a', 'b', 'c', 'd', 'e'])).toMatchObject({
        success: false,
      });
      expect(await run(SETUP, REQUEST_WITH_DOCS, [''])).toMatchObject({ success: false });
      expect(mockProvision).not.toHaveBeenCalled();
    });

    it('logs and tracks the shared and private counts', async () => {
      await run(SETUP, REQUEST_WITH_DOCS, [DOC_KEYS[2]!]);
      const call = vi
        .mocked(log.info)
        .mock.calls.find((c) => c[0] === 'Client set up and request raised');
      expect(call?.[1]).toMatchObject({ documentsShared: 1, documentsPrivate: 2 });
      expect(mockTrack).toHaveBeenCalledWith(
        'client_setup_completed',
        expect.objectContaining({ documents_shared: 1, documents_private: 2 })
      );
    });
  });

  it('sends nothing to the client: no event publish and no fan-out without an owner', async () => {
    await run();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockPublishNow).not.toHaveBeenCalled();
    expect(mockFanout).not.toHaveBeenCalled();
  });

  it('always enqueues the starter match for the created request, whoever raised it (BAL-726)', async () => {
    await run();
    expect(mockQueueMatch).toHaveBeenCalledTimes(1);
    expect(mockQueueMatch).toHaveBeenCalledWith(CREATED.projectRequestId);
  });

  it('does not enqueue the starter match when nothing was provisioned (BAL-726)', async () => {
    mockProvision.mockRejectedValue(new Error('tx failed'));
    await run();
    expect(mockQueueMatch).not.toHaveBeenCalled();
  });

  it('never runs the client-submit risk check on a staff-raised request', async () => {
    mockPrepare.mockResolvedValue({
      ok: true,
      safeHtml: '<p>Pay by bank transfer, mail dana@example.com</p>',
    });
    expect(await run()).toMatchObject({ success: true });
    expect(mockFlagRisky).not.toHaveBeenCalled();
  });

  it('fans the owner notice out only when the owner is someone else', async () => {
    mockProvision.mockResolvedValue({ ...CREATED, ownerAssignAuditId: 'audit-1' });
    await run({ ...SETUP, baloOwnerUserId: OWNER_ID });
    expect(mockFanout).toHaveBeenCalledWith({
      correlationId: 'audit-1',
      projectRequestId: 'req-1',
      newOwnerUserId: OWNER_ID,
      assignedByUserId: 'staff-1',
      title: 'CRM rollout',
      clientCompanyName: 'Acme',
    });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockPublishNow).not.toHaveBeenCalled();
  });

  it('does not fan out when the staff member names themselves', async () => {
    mockRequire.mockResolvedValue({ ok: true, user: { ...STAFF, id: OWNER_ID } });
    mockProvision.mockResolvedValue({ ...CREATED, ownerAssignAuditId: 'audit-1' });
    await run({ ...SETUP, baloOwnerUserId: OWNER_ID });
    expect(mockFanout).not.toHaveBeenCalled();
  });

  it.each([
    ['domain_taken', 'acme.com was just set up on Balo. Go back and check the email again.', true],
    [
      'company_has_members',
      'Acme has people on Balo now, so their team raises this request.',
      false,
    ],
    ['company_not_found', "That company can't be found any more. Check the email again.", true],
    ['owner_not_staff', "That person can't own requests. Choose another Balo owner.", false],
  ])('maps the %s outcome to its copy and sends nothing', async (outcome, copy, recheck) => {
    mockProvision.mockResolvedValue({ outcome });
    expect(await run()).toEqual(
      recheck ? { success: false, error: copy, recheck: true } : { success: false, error: copy }
    );
    expect(log.warn).toHaveBeenCalledWith(
      'Client setup refused',
      expect.objectContaining({ outcome })
    );
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockFanout).not.toHaveBeenCalled();
    expect(mockQueueMatch).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('logs and returns the generic error when the transaction throws', async () => {
    mockProvision.mockRejectedValue(new Error('boom'));
    expect(await run()).toEqual({
      success: false,
      error: 'Something went wrong sending your request. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Raised project request failed',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'boom' })
    );
    expect(mockFanout).not.toHaveBeenCalled();
  });
});
