import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const {
  mockPending,
  mockProposal,
  mockOwner,
  mockContactLink,
  mockOrg,
  mockClientDoc,
  mockMay,
  mockAlerts,
  mockEligibility,
  mockAwaits,
  mockListChanges,
  mockRequester,
} = vi.hoisted(() => ({
  mockPending: vi.fn(),
  mockProposal: vi.fn(),
  mockOwner: vi.fn(),
  mockContactLink: vi.fn(),
  mockOrg: vi.fn(),
  mockClientDoc: vi.fn(),
  mockMay: vi.fn(),
  mockAlerts: vi.fn(),
  mockEligibility: vi.fn(),
  mockAwaits: vi.fn(),
  mockListChanges: vi.fn(),
  mockRequester: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: { findPendingOwnerInvite: (...a: unknown[]) => mockPending(...a) },
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockProposal(...a),
    findExpertOrgName: (...a: unknown[]) => mockOrg(...a),
  },
  proposalShareLinksRepository: { findLiveContactLink: (...a: unknown[]) => mockContactLink(...a) },
  usersRepository: { findById: (...a: unknown[]) => mockOwner(...a) },
  proposalChangeRequestsRepository: { listByProposal: (...a: unknown[]) => mockListChanges(...a) },
}));
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...a: unknown[]) => mockAwaits(...a),
}));
vi.mock('@/lib/project-request/change-request-requester', () => ({
  resolveChangeRequester: (...a: unknown[]) => mockRequester(...a),
}));
vi.mock('./load-client-doc', () => ({
  loadClientReviewDoc: (...a: unknown[]) => mockClientDoc(...a),
}));
vi.mock('@/lib/authz/send-proposal-to-client', () => ({
  sessionMaySendProposals: (...a: unknown[]) => mockMay(...a),
  userMayReceiveContactAlerts: (...a: unknown[]) => mockAlerts(...a),
}));
vi.mock('@/lib/party-invites/eligibility', () => ({
  loadInviteEligibility: (...a: unknown[]) => mockEligibility(...a),
}));

import type { ProjectRequestWithRelations } from '@balo/db';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import type { SessionUser } from '@/lib/auth/session';
import { loadSendToClientCard } from './load-send-to-client-card';

const ACTOR = { id: 'staff-1', firstName: ' Luke ' } as unknown as SessionUser;
const RELATIONSHIP = {
  id: 'rel-1',
  expertProfile: { user: { firstName: ' Priya ' } },
} as unknown as ProjectRequestWithRelations['relationships'][number];

function makeRequest(overrides: Record<string, unknown> = {}): ProjectRequestWithRelations {
  return {
    id: 'req-1',
    title: 'CRM rebuild',
    companyId: 'co-1',
    company: { name: 'Northwind' },
    baloOwnerUserId: 'owner-1',
    ...overrides,
  } as unknown as ProjectRequestWithRelations;
}

function makeAdminDoc(overrides: Record<string, unknown> = {}): ProposalReviewDoc {
  return {
    status: 'submitted',
    version: 2,
    pricingMethod: 'fixed',
    currency: 'AUD',
    priceCents: 6_240_000,
    expert: { name: 'Priya Shah' },
    adminPricing: { clientPriceCents: 7_800_000 },
    ...overrides,
  } as unknown as ProposalReviewDoc;
}

const CLIENT_DOC = {
  pricingMethod: 'fixed',
  currency: 'AUD',
  priceCents: 7_800_000,
  timeframeWeeks: 6,
  milestones: [],
  installments: [],
} as unknown as ProposalReviewDoc;

const LINK = {
  createdAt: new Date('2026-12-10T01:00:00.000Z'),
  expiresAt: new Date('2027-01-09T01:00:00.000Z'),
  recipientEmail: 'dana@northwind.test',
  pdfAttached: true,
  accessCount: 0,
  lastAccessedAt: null,
};

function load(
  overrides: { request?: ProjectRequestWithRelations; adminDoc?: ProposalReviewDoc } = {}
) {
  return loadSendToClientCard({
    request: overrides.request ?? makeRequest(),
    relationship: RELATIONSHIP,
    adminDoc: overrides.adminDoc ?? makeAdminDoc(),
    actor: ACTOR,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPending.mockResolvedValue({
    inviteId: 'inv-1',
    email: 'dana@northwind.test',
    firstName: 'Dana',
    lastName: 'Reyes',
  });
  mockProposal.mockResolvedValue({ id: 'p-1', status: 'submitted' });
  mockOwner.mockResolvedValue({ firstName: 'Sam', lastName: 'Lee', email: 'sam@balo.expert' });
  mockContactLink.mockResolvedValue(undefined);
  mockOrg.mockResolvedValue('CloudPeak');
  mockClientDoc.mockResolvedValue(CLIENT_DOC);
  mockMay.mockReturnValue(true);
  mockAwaits.mockResolvedValue(true);
  mockAlerts.mockResolvedValue(true);
  mockEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.test'],
    joinMode: 'auto',
  });
});

describe('loadSendToClientCard', () => {
  it('returns null when the admin doc is not submitted, without reading anything', async () => {
    expect(await load({ adminDoc: makeAdminDoc({ status: 'accepted' }) })).toBeNull();
    expect(mockPending).not.toHaveBeenCalled();
  });

  it('returns null when nobody is pending as the company owner', async () => {
    mockPending.mockResolvedValue(undefined);
    expect(await load()).toBeNull();
  });

  it('returns null when the current proposal is no longer submitted', async () => {
    mockProposal.mockResolvedValue({ id: 'p-1', status: 'withdrawn' });
    expect(await load()).toBeNull();
  });

  it('returns null when the relationship has no current proposal', async () => {
    mockProposal.mockResolvedValue(undefined);
    expect(await load()).toBeNull();
  });

  it('builds the pre-send view from the client price', async () => {
    expect(await load()).toEqual({
      requestId: 'req-1',
      relationshipId: 'rel-1',
      proposalTitle: 'CRM rebuild',
      proposalVersion: 2,
      proposalId: 'p-1',
      expertName: 'Priya Shah',
      expertFirstName: 'Priya',
      expertOrgName: 'CloudPeak',
      totalLine: 'A$78,000 · Fixed price',
      contact: { firstName: 'Dana', lastName: 'Reyes', email: 'dana@northwind.test' },
      owner: { name: 'Sam Lee', firstName: 'Sam' },
      viewerIsOwner: false,
      companyName: 'Northwind',
      companyDomains: ['northwind.test'],
      repliesFiled: false,
      viewerFirstName: 'Luke',
      canSend: true,
      canRevise: true,
      changesRequested: null,
      sent: null,
      previewSummary: {
        total: 'A$78,000, fixed price',
        timeline: 'About 6 weeks',
        payment: 'Due in full',
      },
    });
    expect(mockClientDoc).toHaveBeenCalledWith(
      { id: 'p-1', status: 'submitted' },
      RELATIONSHIP,
      'Northwind',
      'co-1'
    );
  });

  it('never puts the expert quote in the view', async () => {
    const text = JSON.stringify(await load());
    expect(text).not.toContain('62,400');
    expect(text).not.toContain('6240000');
  });

  it('marks a time and materials total as an estimate', async () => {
    const view = await load({ adminDoc: makeAdminDoc({ pricingMethod: 'tm' }) });
    expect(view?.totalLine).toBe('A$78,000 est. · Time & materials');
  });

  it('falls back to the client doc price when the admin doc has no pricing block', async () => {
    const view = await load({ adminDoc: makeAdminDoc({ adminPricing: undefined }) });
    expect(view?.totalLine).toBe('A$78,000 · Fixed price');
  });

  it('has no owner when none is assigned, and does not look one up', async () => {
    const view = await load({ request: makeRequest({ baloOwnerUserId: null }) });
    expect(view?.owner).toBeNull();
    expect(mockOwner).not.toHaveBeenCalled();
  });

  it('has no owner when the assigned user is gone', async () => {
    mockOwner.mockResolvedValue(undefined);
    expect((await load())?.owner).toBeNull();
  });

  it('has no owner when the assignee is no longer live staff', async () => {
    mockAlerts.mockResolvedValue(false);
    const view = await load();
    expect(view?.owner).toBeNull();
    expect(mockAlerts).toHaveBeenCalledWith('owner-1');
  });

  it("flags the viewer as the owner only when they are the request's Balo owner", async () => {
    expect((await load())?.viewerIsOwner).toBe(false);
    const owned = await load({ request: makeRequest({ baloOwnerUserId: ACTOR.id }) });
    expect(owned?.viewerIsOwner).toBe(true);
    const unowned = await load({ request: makeRequest({ baloOwnerUserId: null }) });
    expect(unowned?.viewerIsOwner).toBe(false);
  });

  it("lists the company's live domains, and none when it cannot honour an own-domain invite", async () => {
    mockEligibility.mockResolvedValue({ eligible: false });
    expect((await load())?.companyDomains).toEqual([]);
    expect(mockEligibility).toHaveBeenCalledWith('company', 'co-1');
  });

  it('reports the sent state with no open yet', async () => {
    mockContactLink.mockResolvedValue(LINK);
    expect((await load())?.sent).toEqual({
      sentAtIso: '2026-12-10T01:00:00.000Z',
      recipientEmail: 'dana@northwind.test',
      pdfAttached: true,
      expiresAtIso: '2027-01-09T01:00:00.000Z',
      openedAtIso: null,
    });
  });

  it('reports the open time once the contact has opened it on Balo', async () => {
    mockContactLink.mockResolvedValue({
      ...LINK,
      accessCount: 2,
      lastAccessedAt: new Date('2026-12-11T03:00:00.000Z'),
    });
    expect((await load())?.sent?.openedAtIso).toBe('2026-12-11T03:00:00.000Z');
  });

  it('treats a link without a recorded PDF choice as no attachment', async () => {
    mockContactLink.mockResolvedValue({ ...LINK, pdfAttached: null });
    expect((await load())?.sent?.pdfAttached).toBe(false);
  });

  it('says replies are filed once the receiving domain is configured', async () => {
    vi.stubEnv('INBOUND_EMAIL_DOMAIN', 'reply.getbalo.com');
    try {
      expect((await load())?.repliesFiled).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('passes the session render hint through', async () => {
    mockMay.mockReturnValue(false);
    expect((await load())?.canSend).toBe(false);
    expect(mockMay).toHaveBeenCalledWith(ACTOR);
  });

  it('names the contact with empty strings when the invite has no name', async () => {
    mockPending.mockResolvedValue({
      inviteId: 'i',
      email: 'x@y.test',
      firstName: null,
      lastName: null,
    });
    expect((await load())?.contact).toEqual({ firstName: '', lastName: '', email: 'x@y.test' });
  });

  describe('Ask to revise (BAL-720)', () => {
    it('allows revising only when the session may send AND nobody has joined', async () => {
      expect((await load())?.canRevise).toBe(true);
      expect(mockAwaits).toHaveBeenCalledWith('co-1');

      mockAwaits.mockResolvedValue(false);
      expect((await load())?.canRevise).toBe(false);

      mockAwaits.mockResolvedValue(true);
      mockMay.mockReturnValue(false);
      expect((await load())?.canRevise).toBe(false);
    });

    it("falls back to the first word of the expert's display name", async () => {
      const bare = { id: 'rel-1', expertProfile: { user: { firstName: null } } };
      const view = await loadSendToClientCard({
        request: makeRequest(),
        relationship: bare as never,
        adminDoc: makeAdminDoc(),
        actor: ACTOR,
      });
      expect(view?.expertFirstName).toBe('Priya');
    });

    describe('while the expert revises', () => {
      beforeEach(() => {
        mockProposal.mockResolvedValue({ id: 'p-1', status: 'changes_requested', version: 2 });
        mockListChanges.mockResolvedValue([
          {
            requestedByUserId: 'staff-1',
            section: 'pricing',
            createdAt: new Date('2026-12-11T00:05:00.000Z'),
          },
          {
            requestedByUserId: 'staff-9',
            section: 'terms',
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ]);
        mockRequester.mockResolvedValue({
          firstName: 'Luke',
          raisedByBalo: true,
          label: 'Luke @ Balo',
        });
      });

      it('fills changesRequested from the newest change request', async () => {
        const view = await load({ adminDoc: makeAdminDoc({ status: 'changes_requested' }) });
        expect(view?.changesRequested).toEqual({
          requesterName: 'Luke',
          requestedByViewer: true,
          section: 'pricing',
          askedAtIso: '2026-12-11T00:05:00.000Z',
          nextVersion: 3,
        });
        expect(mockListChanges).toHaveBeenCalledWith('p-1');
        expect(mockRequester).toHaveBeenCalledWith({
          requestedByUserId: 'staff-1',
          companyId: 'co-1',
          companyName: 'Northwind',
        });
      });

      it('names Balo when the requester has no first name and an unknown section reads general', async () => {
        mockRequester.mockResolvedValue({ firstName: '', raisedByBalo: true, label: 'Balo' });
        mockListChanges.mockResolvedValue([
          {
            requestedByUserId: 'staff-9',
            section: 'mystery',
            createdAt: new Date('2026-12-11T00:05:00.000Z'),
          },
        ]);
        const view = await load({ adminDoc: makeAdminDoc({ status: 'changes_requested' }) });
        expect(view?.changesRequested).toMatchObject({
          requesterName: 'Balo',
          requestedByViewer: false,
          section: 'general',
        });
      });

      it('returns null when no change request survives to explain the state', async () => {
        mockListChanges.mockResolvedValue([]);
        expect(await load({ adminDoc: makeAdminDoc({ status: 'changes_requested' }) })).toBeNull();
      });

      it('does not read change requests for a submitted proposal', async () => {
        mockProposal.mockResolvedValue({ id: 'p-1', status: 'submitted' });
        await load();
        expect(mockListChanges).not.toHaveBeenCalled();
      });
    });
  });
});
