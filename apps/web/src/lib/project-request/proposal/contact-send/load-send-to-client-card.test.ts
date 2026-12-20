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
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: { findPendingOwnerInvite: (...a: unknown[]) => mockPending(...a) },
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockProposal(...a),
    findExpertOrgName: (...a: unknown[]) => mockOrg(...a),
  },
  proposalShareLinksRepository: { findLiveContactLink: (...a: unknown[]) => mockContactLink(...a) },
  usersRepository: { findById: (...a: unknown[]) => mockOwner(...a) },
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

const ACTOR = { id: 'staff-1' } as unknown as SessionUser;
const RELATIONSHIP = {
  id: 'rel-1',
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
      expertName: 'Priya Shah',
      expertOrgName: 'CloudPeak',
      totalLine: 'A$78,000 · Fixed price',
      contact: { firstName: 'Dana', lastName: 'Reyes', email: 'dana@northwind.test' },
      owner: { name: 'Sam Lee', firstName: 'Sam' },
      viewerIsOwner: false,
      companyName: 'Northwind',
      companyDomains: ['northwind.test'],
      repliesFiled: false,
      canSend: true,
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
});
