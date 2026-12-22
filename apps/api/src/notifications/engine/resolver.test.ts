import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockFindById,
  mockFindUserIdByProfileId,
  mockCompanyFindById,
  mockCompanyFindNameById,
  mockCompanySummaries,
  mockFindIdsByPlatformRoles,
  mockFindUserIdsByProfileIds,
  mockListByRequest,
  mockListAdminUserIds,
  mockListBillingUserIds,
  mockListUserIdsWithCapability,
  mockGetAgencySummaryById,
  mockGetExpertStanding,
  mockFindDisplayProfileById,
  mockFindEngagementById,
  mockFindNamesByIds,
  mockFindTimezoneContext,
  mockFindCaseByEngagementId,
  mockGetMemberRole,
  mockGetPartyForStaff,
  mockFindExpertReachFacts,
  mockFindLiveMessageBody,
  mockLogWarn,
} = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockFindUserIdByProfileId: vi.fn(),
  mockCompanyFindById: vi.fn(),
  mockCompanyFindNameById: vi.fn(),
  mockCompanySummaries: vi.fn(),
  mockFindIdsByPlatformRoles: vi.fn(),
  mockFindUserIdsByProfileIds: vi.fn(),
  mockListByRequest: vi.fn(),
  mockListAdminUserIds: vi.fn(),
  mockListBillingUserIds: vi.fn(),
  mockListUserIdsWithCapability: vi.fn(),
  mockGetAgencySummaryById: vi.fn(),
  mockGetExpertStanding: vi.fn(),
  mockFindDisplayProfileById: vi.fn(),
  mockFindEngagementById: vi.fn(),
  mockFindNamesByIds: vi.fn(),
  mockFindTimezoneContext: vi.fn(),
  mockFindCaseByEngagementId: vi.fn(),
  mockGetMemberRole: vi.fn(),
  mockGetPartyForStaff: vi.fn(),
  mockFindExpertReachFacts: vi.fn(),
  mockFindLiveMessageBody: vi.fn(),
  mockLogWarn: vi.fn(),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: mockLogWarn,
    error: vi.fn(),
  })),
}));

vi.mock('@balo/db', () => ({
  usersRepository: {
    findById: mockFindById,
    findIdsByPlatformRoles: mockFindIdsByPlatformRoles,
    findNamesByIds: mockFindNamesByIds,
    findTimezoneContext: mockFindTimezoneContext,
  },
  caseEngagementsRepository: { findByEngagementId: mockFindCaseByEngagementId },
  expertsRepository: {
    findUserIdByProfileId: mockFindUserIdByProfileId,
    findUserIdsByProfileIds: mockFindUserIdsByProfileIds,
    findDisplayProfileById: mockFindDisplayProfileById,
  },
  companiesRepository: {
    findById: mockCompanyFindById,
    findNameById: mockCompanyFindNameById,
    findSummariesByIds: mockCompanySummaries,
  },
  proposalsRepository: { listByRequest: mockListByRequest },
  partyMembershipsRepository: {
    listAdminUserIds: mockListAdminUserIds,
    listBillingUserIds: mockListBillingUserIds,
    listUserIdsWithCapability: mockListUserIdsWithCapability,
    getMemberRole: mockGetMemberRole,
  },
  agenciesRepository: {
    getSummaryById: mockGetAgencySummaryById,
    getExpertStanding: mockGetExpertStanding,
  },
  engagementsRepository: { findById: mockFindEngagementById },
  partyDomainsStaffRepository: { getPartyForStaff: mockGetPartyForStaff },
  caseMissedCallsRepository: { findExpertReachFacts: mockFindExpertReachFacts },
  conversationsRepository: { findLiveMessageBody: mockFindLiveMessageBody },
}));

import { resolveContext } from './resolver.js';

describe('resolveContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindExpertReachFacts.mockResolvedValue(undefined);
  });

  it('hydrates data.user when userId is present in payload', async () => {
    const mockUser = {
      id: 'user-123',
      email: 'test@example.com',
      firstName: 'John',
    };
    mockFindById.mockResolvedValue(mockUser);

    const context = await resolveContext('user.welcome', {
      correlationId: 'user-123',
      userId: 'user-123',
    });

    expect(mockFindById).toHaveBeenCalledWith('user-123');
    expect(context.data.user).toEqual(mockUser);
    expect(context.event).toBe('user.welcome');
    expect(context.payload).toEqual({
      correlationId: 'user-123',
      userId: 'user-123',
    });
  });

  it('returns empty data when userId is not present', async () => {
    const context = await resolveContext('some.event', {
      correlationId: 'abc',
    });

    expect(mockFindById).not.toHaveBeenCalled();
    expect(context.data).toEqual({});
  });

  it('sets data.user to undefined when user is not found', async () => {
    mockFindById.mockResolvedValue(undefined);

    const context = await resolveContext('user.welcome', {
      correlationId: 'user-missing',
      userId: 'user-missing',
    });

    expect(mockFindById).toHaveBeenCalledWith('user-missing');
    expect(context.data.user).toBeUndefined();
  });

  it('hydrates data.expert when expertProfileId is present in payload', async () => {
    const mockExpert = { user: { id: 'expert-user-99' } };
    mockFindUserIdByProfileId.mockResolvedValue(mockExpert);

    const context = await resolveContext('project.request_submitted', {
      correlationId: 'req-1',
      projectRequestId: 'req-1',
      expertProfileId: 'profile-1',
      companyId: 'company-1',
      title: 'Lead routing rebuild',
    });

    expect(mockFindUserIdByProfileId).toHaveBeenCalledWith('profile-1');
    expect(context.data.expert).toEqual(mockExpert);
    expect(context.event).toBe('project.request_submitted');
  });

  it('does not hydrate data.expert when expertProfileId is absent', async () => {
    await resolveContext('user.welcome', {
      correlationId: 'user-123',
      userId: 'user-123',
    });

    expect(mockFindUserIdByProfileId).not.toHaveBeenCalled();
  });

  it('sets data.expert to undefined when the expert profile is not found', async () => {
    mockFindUserIdByProfileId.mockResolvedValue(undefined);

    const context = await resolveContext('project.request_submitted', {
      correlationId: 'req-2',
      expertProfileId: 'missing-profile',
    });

    expect(mockFindUserIdByProfileId).toHaveBeenCalledWith('missing-profile');
    expect(context.data.expert).toBeUndefined();
  });

  it('hydrates data.company when companyId is present (e.g. project.match_requested)', async () => {
    const mockCompany = { id: 'company-1', name: 'Acme Inc' };
    mockCompanyFindNameById.mockResolvedValue(mockCompany);

    const context = await resolveContext('project.match_requested', {
      correlationId: 'req-3',
      projectRequestId: 'req-3',
      companyId: 'company-1',
      title: 'Lead routing rebuild',
    });

    expect(mockCompanyFindNameById).toHaveBeenCalledWith('company-1');
    expect(context.data.company).toEqual(mockCompany);
    // No expert hydration for match mode.
    expect(mockFindUserIdByProfileId).not.toHaveBeenCalled();
  });

  it('does not hydrate data.company when companyId is absent', async () => {
    await resolveContext('user.welcome', {
      correlationId: 'user-123',
      userId: 'user-123',
    });

    expect(mockCompanyFindNameById).not.toHaveBeenCalled();
  });

  // ── BAL-530 — data.company is a NARROW projection, never the whole row ──

  /**
   * A REALISTIC whole `companies` row (every column as of migration 0084), returned by the
   * `findById` mock ONLY. Its job is to make the key-set whitelist below MUTATION-PROVABLE:
   * revert the `data.company` hydration in `resolveContext` to `findById` and the whitelist
   * fails on SHAPE, enumerating every leaked column by name. The whitelist is asserted FIRST,
   * ahead of the mechanism assertions, so that it — not a `toHaveBeenCalled` check — is what
   * reports the revert. It also catches a mutation the mechanism assertions cannot: a
   * hand-spread widening such as `{ ...(await findNameById(id)), billingEmail }`.
   *
   * ⚠ `mockCompanyFindById` MUST stay wired into the `vi.mock('@balo/db')` factory above. Drop
   * it and the revert throws `TypeError: findById is not a function` instead of failing an
   * assertion — a mutation proof that dies on a TypeError proves nothing about the shape.
   *
   * Staleness here is harmless: if `companies` gains a column this fixture does not list, the
   * whitelist still fails on the revert (14 keys ≠ 2), so there is no maintenance trap.
   */
  const FULL_COMPANY_ROW = {
    id: 'company-1',
    name: 'Acme Inc',
    slug: 'acme-inc',
    logoUrl: 'https://cdn.example.com/acme.png',
    domain: 'acme.example.com',
    isPersonal: false,
    billingEmail: 'billing@acme.example.com',
    billingEmailSource: 'seeded',
    billingEmailSetByUserId: 'user-9',
    billingEmailSetAt: new Date('2026-08-01T00:00:00Z'),
    domainJoinMode: 'auto',
    membershipAuthority: 'balo',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-08-01T00:00:00Z'),
  };

  it('hydrates data.company from the NARROW projection — id + name only (BAL-530)', async () => {
    mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Acme Inc' });
    mockCompanyFindById.mockResolvedValue(FULL_COMPANY_ROW);

    const context = await resolveContext('project.match_requested', {
      correlationId: 'req-530',
      companyId: 'company-1',
    });

    // 1. OUTCOME — a POSITIVE whitelist on what is serialized into the per-channel BullMQ job
    //    (`dispatcher.ts:66` → `channelQueue.add`). Positive, not `not.toHaveProperty(...)`: a
    //    negative list goes vacuously green the moment `companies` gains a column nobody
    //    remembers to add to it. This fails on ANY widening, including columns not yet added.
    //    Asserted BEFORE the mechanism checks so a revert to `findById` is reported as a shape
    //    failure that names the leaked columns, not as a bare `toHaveBeenCalled` miss.
    expect(Object.keys(context.data.company as object).sort()).toEqual(['id', 'name']);

    // 2. MECHANISM — the narrow read is the one that ran.
    expect(mockCompanyFindNameById).toHaveBeenCalledWith('company-1');
    expect(mockCompanyFindById).not.toHaveBeenCalled();
  });

  // ── BAL-289 fan-out hydration for project.proposal_accepted ──
  describe('project.proposal_accepted fan-out hydration', () => {
    const acceptedPayload = {
      correlationId: 'prop-1',
      projectRequestId: 'req-1',
      relationshipId: 'rel-winner',
      expertProfileId: 'profile-winner',
      title: 'CPQ implementation',
    };

    it('hydrates adminUserIds and nonSelectedExpertUserIds (excluding the winner)', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);
      mockListByRequest.mockResolvedValue([
        // The accepted/winning proposal — excluded by relationship + profile.
        {
          status: 'submitted',
          relationshipId: 'rel-winner',
          expertProfileId: 'profile-winner',
        },
        // Two losing submitted proposals — included.
        { status: 'submitted', relationshipId: 'rel-a', expertProfileId: 'profile-a' },
        { status: 'submitted', relationshipId: 'rel-b', expertProfileId: 'profile-b' },
        // A non-submitted (e.g. draft) proposal — excluded by status.
        { status: 'draft', relationshipId: 'rel-c', expertProfileId: 'profile-c' },
      ]);
      mockFindUserIdsByProfileIds.mockResolvedValue(['user-a', 'user-b']);

      const context = await resolveContext('project.proposal_accepted', acceptedPayload);

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);

      expect(mockListByRequest).toHaveBeenCalledWith('req-1');
      // Only the two losing submitted proposals' profile ids reach the batch read.
      expect(mockFindUserIdsByProfileIds).toHaveBeenCalledWith(['profile-a', 'profile-b']);
      expect(context.data.nonSelectedExpertUserIds).toEqual(['user-a', 'user-b']);
    });

    it('sets nonSelectedExpertUserIds to [] (no batch read) when no siblings remain', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1']);
      mockListByRequest.mockResolvedValue([
        {
          status: 'submitted',
          relationshipId: 'rel-winner',
          expertProfileId: 'profile-winner',
        },
      ]);

      const context = await resolveContext('project.proposal_accepted', acceptedPayload);

      expect(context.data.nonSelectedExpertUserIds).toEqual([]);
      expect(mockFindUserIdsByProfileIds).not.toHaveBeenCalled();
    });

    it('hydrates adminUserIds but skips the sibling read when projectRequestId is absent', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);
      // Payload OMITS projectRequestId → the `typeof === 'string'` FALSE branch.
      const payloadWithoutRequestId = {
        correlationId: acceptedPayload.correlationId,
        relationshipId: acceptedPayload.relationshipId,
        expertProfileId: acceptedPayload.expertProfileId,
        title: acceptedPayload.title,
      };

      const context = await resolveContext('project.proposal_accepted', payloadWithoutRequestId);

      // Admins still hydrated...
      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
      // ...but the sibling fan-out is skipped entirely.
      expect(context.data.nonSelectedExpertUserIds).toBeUndefined();
      expect(mockListByRequest).not.toHaveBeenCalled();
    });

    it('still hydrates the winning expert via data.expert', async () => {
      const winner = { user: { id: 'winner-user' } };
      mockFindUserIdByProfileId.mockResolvedValue(winner);
      mockFindIdsByPlatformRoles.mockResolvedValue([]);
      mockListByRequest.mockResolvedValue([]);

      const context = await resolveContext('project.proposal_accepted', acceptedPayload);

      expect(mockFindUserIdByProfileId).toHaveBeenCalledWith('profile-winner');
      expect(context.data.expert).toEqual(winner);
    });
  });

  // ── BAL-345 party-admin fan-out hydration ──
  describe('BAL-345 domain auto-join hydration', () => {
    it.each(['party.member_joined_via_domain', 'party.join_request_created'] as const)(
      'hydrates data.partyAdminUserIds + data.user (the actor) for %s',
      async (event) => {
        const actor = { id: 'joiner-1', firstName: 'Jo', lastName: 'Iner' };
        mockFindById.mockResolvedValue(actor);
        mockListAdminUserIds.mockResolvedValue(['admin-1', 'admin-2']);

        const context = await resolveContext(event, {
          correlationId: 'corr-1',
          partyType: 'company',
          partyId: 'party-1',
          userId: 'joiner-1',
        });

        // data.user hydrated from payload.userId (the joiner/requester subject).
        expect(mockFindById).toHaveBeenCalledWith('joiner-1');
        expect(context.data.user).toEqual(actor);
        // partyAdminUserIds hydrated from listAdminUserIds(partyType, partyId).
        expect(mockListAdminUserIds).toHaveBeenCalledWith('company', 'party-1');
        expect(context.data.partyAdminUserIds).toEqual(['admin-1', 'admin-2']);
      }
    );

    it.each(['party.domain_added', 'party.domain_removed'] as const)(
      'hydrates data.partyAdminUserIds for %s without a payload.userId',
      async (event) => {
        mockListAdminUserIds.mockResolvedValue(['admin-1']);

        const context = await resolveContext(event, {
          correlationId: 'corr-1',
          partyType: 'agency',
          partyId: 'party-9',
          partyName: 'CloudPeak',
          domain: 'cloudpeak.io',
        });

        expect(mockListAdminUserIds).toHaveBeenCalledWith('agency', 'party-9');
        expect(context.data.partyAdminUserIds).toEqual(['admin-1']);
        expect(context.data.user).toBeUndefined();
      }
    );

    it('does NOT hydrate partyAdminUserIds for the self-facing approved/declined events', async () => {
      mockFindById.mockResolvedValue({ id: 'req-1', firstName: 'Re' });

      const context = await resolveContext('party.join_request_approved', {
        correlationId: 'corr-2',
        partyType: 'company',
        partyId: 'party-1',
        userId: 'req-1',
      });

      expect(mockListAdminUserIds).not.toHaveBeenCalled();
      expect(context.data.partyAdminUserIds).toBeUndefined();
      // The requester is still hydrated as data.user (recipient:'self').
      expect(context.data.user).toEqual({ id: 'req-1', firstName: 'Re' });
    });

    it('skips the admin fan-out when partyType is invalid', async () => {
      mockFindById.mockResolvedValue({ id: 'u-1' });
      const context = await resolveContext('party.member_joined_via_domain', {
        correlationId: 'corr-3',
        partyType: 'not-a-party',
        partyId: 'party-1',
        userId: 'u-1',
      });
      expect(mockListAdminUserIds).not.toHaveBeenCalled();
      expect(context.data.partyAdminUserIds).toBeUndefined();
    });
  });

  /**
   * ⚠⚠ THE LOAD-BEARING HALF OF THE ADMIN FAN-OUT. An `admin_users` rule in `rules.ts` does
   * NOTHING unless the event is also in `ADMIN_FANOUT_EVENTS` here — `data.adminUserIds` stays
   * undefined, the dispatcher resolves the fan-out to nobody, and the notification is dropped
   * SILENTLY with green CI. BAL-468's comment records the same trap.
   */
  describe('project.request_submitted admin fan-out hydration', () => {
    it('hydrates adminUserIds AND the expert (both audiences are addressable)', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);
      const expert = { user: { id: 'expert-user-1' } };
      mockFindUserIdByProfileId.mockResolvedValue(expert);

      const context = await resolveContext('project.request_submitted', {
        correlationId: '550e8400-e29b-41d4-a716-446655440010',
        projectRequestId: '550e8400-e29b-41d4-a716-446655440010',
        expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
        companyId: '550e8400-e29b-41d4-a716-446655440011',
        title: 'Marketing Cloud migration',
      });

      // Balo staff — resolved at DISPATCH time, so staff promoted later are included.
      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
      // The chosen expert still resolves for recipient:'expert'.
      expect(context.data.expert).toEqual(expert);
    });
  });

  // ── BAL-332 admin fan-out hydration for the milestone delivery events ──
  describe('milestone delivery events hydration', () => {
    it.each(['engagement.milestone_completed', 'engagement.milestone_reverted'] as const)(
      'hydrates adminUserIds for %s (no sibling proposal read)',
      async (event) => {
        mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

        const context = await resolveContext(event, {
          correlationId: `${'b'.repeat(8)}:123`,
          engagementId: '550e8400-e29b-41d4-a716-446655440001',
          milestoneId: '550e8400-e29b-41d4-a716-446655440002',
        });

        expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
        expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
        expect(mockListByRequest).not.toHaveBeenCalled();
      }
    );
  });

  describe('change order events hydration (BAL-622)', () => {
    it.each([
      'change_order.requested',
      'change_order.sent',
      'change_order.approved',
      'change_order.declined',
    ] as const)('hydrates adminUserIds for %s', async (event) => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

      const context = await resolveContext(event, {
        correlationId: '550e8400-e29b-41d4-a716-446655440005:x',
        engagementId: '550e8400-e29b-41d4-a716-446655440001',
        changeOrderId: '550e8400-e29b-41d4-a716-446655440005',
      });

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
    });

    it.each(['change_order.answered', 'change_order.withdrawn'] as const)(
      'does not fan out to admins for %s (client-only)',
      async (event) => {
        mockFindIdsByPlatformRoles.mockClear();

        const context = await resolveContext(event, {
          correlationId: '550e8400-e29b-41d4-a716-446655440005:x',
          engagementId: '550e8400-e29b-41d4-a716-446655440001',
          changeOrderId: '550e8400-e29b-41d4-a716-446655440005',
        });

        expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
        expect(context.data.adminUserIds).toBeUndefined();
      }
    );
  });

  // ── BAL-334 admin fan-out hydration for the completion events (NOT cancel) ──
  describe('completion lifecycle events hydration', () => {
    it.each(['engagement.completion_requested', 'engagement.completion_withdrawn'] as const)(
      'hydrates adminUserIds for %s (no sibling proposal read)',
      async (event) => {
        mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

        const context = await resolveContext(event, {
          correlationId: `550e8400-e29b-41d4-a716-446655440001:x:123`,
          engagementId: '550e8400-e29b-41d4-a716-446655440001',
        });

        expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
        expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
        expect(mockListByRequest).not.toHaveBeenCalled();
      }
    );

    it('does NOT fan out to admins for engagement.cancelled (recipient:expert via data.expert)', async () => {
      const expert = { user: { id: 'expert-user-1' } };
      mockFindUserIdByProfileId.mockResolvedValue(expert);

      const context = await resolveContext('engagement.cancelled', {
        correlationId: '550e8400-e29b-41d4-a716-446655440001:cancelled',
        engagementId: '550e8400-e29b-41d4-a716-446655440001',
        expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
      });

      // No admin fan-out (the admin is the actor)...
      expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
      expect(context.data.adminUserIds).toBeUndefined();
      // ...but the delivering expert IS hydrated for recipient:'expert'.
      expect(mockFindUserIdByProfileId).toHaveBeenCalledWith(
        '550e8400-e29b-41d4-a716-446655440004'
      );
      expect(context.data.expert).toEqual(expert);
    });
  });

  // ── BAL-631 delivering-agency admin fan-out ──
  describe('delivering agency admin hydration (BAL-631)', () => {
    const PROFILE_ID = '550e8400-e29b-41d4-a716-446655440004';
    const AGENCY_ID = 'agency-1';
    const payload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:cancelled',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      expertProfileId: PROFILE_ID,
    };

    beforeEach(() => {
      mockGetAgencySummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Cloudline Partners' });
      mockFindEngagementById.mockResolvedValue({
        id: payload.engagementId,
        expertProfileId: PROFILE_ID,
        deliveringAgencyId: AGENCY_ID,
      });
      mockFindDisplayProfileById.mockResolvedValue({ userId: 'expert-user', agencyId: AGENCY_ID });
    });

    it.each([
      'engagement.changes_requested',
      'engagement.milestone_estimate_exceeded',
      'engagement.cancelled',
    ])('lists the agency owner and admin for %s, plus the agency name', async (event) => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);

      const context = await resolveContext(event, payload);

      expect(mockFindEngagementById).toHaveBeenCalledWith(payload.engagementId);
      expect(mockFindDisplayProfileById).toHaveBeenCalledWith(PROFILE_ID);
      expect(mockListAdminUserIds).toHaveBeenCalledWith('agency', AGENCY_ID);
      expect(mockGetAgencySummaryById).toHaveBeenCalledWith(AGENCY_ID);
      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1', 'admin-2']);
      expect(context.data.deliveringAgencyName).toBe('Cloudline Partners');
    });

    it("notifies the engagement's pinned agency, not the profile's current agency", async () => {
      mockFindDisplayProfileById.mockResolvedValue({
        userId: 'expert-user',
        agencyId: 'agency-other',
      });
      mockListAdminUserIds.mockResolvedValue(['owner-1']);

      await resolveContext('engagement.cancelled', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('agency', AGENCY_ID);
      expect(mockListAdminUserIds).not.toHaveBeenCalledWith('agency', 'agency-other');
    });

    it('excludes the delivering expert when they are also an owner or admin', async () => {
      mockFindDisplayProfileById.mockResolvedValue({ userId: 'owner-1', agencyId: AGENCY_ID });
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);

      const context = await resolveContext('engagement.cancelled', payload);

      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['admin-2']);
    });

    it('excludes the actor', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);

      const context = await resolveContext('engagement.changes_requested', {
        ...payload,
        actorUserId: 'admin-2',
      });

      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1']);
    });

    it('gives an empty list for a solo agency (the expert is the only admin)', async () => {
      mockFindDisplayProfileById.mockResolvedValue({ userId: 'owner-1', agencyId: AGENCY_ID });
      mockListAdminUserIds.mockResolvedValue(['owner-1']);

      const context = await resolveContext('engagement.cancelled', payload);

      expect(context.data.deliveringAgencyAdminUserIds).toEqual([]);
    });

    it('gives an empty list, with no admin lookup, for a NULL pin even when the profile has an agency', async () => {
      mockFindEngagementById.mockResolvedValue({
        id: payload.engagementId,
        expertProfileId: PROFILE_ID,
        deliveringAgencyId: null,
      });

      const context = await resolveContext('engagement.cancelled', payload);

      expect(context.data.deliveringAgencyAdminUserIds).toEqual([]);
      expect(mockListAdminUserIds).not.toHaveBeenCalled();
    });

    it('gives an empty list when the engagement no longer exists', async () => {
      mockFindEngagementById.mockResolvedValue(undefined);

      const context = await resolveContext('engagement.cancelled', payload);

      expect(context.data.deliveringAgencyAdminUserIds).toEqual([]);
      expect(mockListAdminUserIds).not.toHaveBeenCalled();
    });

    it('skips hydration when the payload carries no engagementId', async () => {
      const { engagementId: _omit, ...withoutEngagement } = payload;

      const context = await resolveContext(
        'engagement.milestone_estimate_exceeded',
        withoutEngagement
      );

      expect(mockFindEngagementById).not.toHaveBeenCalled();
      expect(context.data.deliveringAgencyAdminUserIds).toBeUndefined();
    });

    it('does not call listAdminUserIds for unrelated events', async () => {
      const context = await resolveContext('project.request_submitted', payload);

      expect(mockListAdminUserIds).not.toHaveBeenCalled();
      expect(context.data.deliveringAgencyAdminUserIds).toBeUndefined();
    });
  });

  // ── BAL-687: the delivering expert's live membership of the pinned agency ──
  describe('departed delivering expert hydration (BAL-687)', () => {
    const PROFILE_ID = '550e8400-e29b-41d4-a716-446655440004';
    const ENGAGEMENT_ID = '550e8400-e29b-41d4-a716-446655440001';
    const AGENCY_ID = 'agency-1';
    const EXPERT_USER_ID = 'expert-user';
    const REFUSED_LOG = 'Delivering expert refused — no live membership of the delivering agency';
    const payload = {
      correlationId: `${ENGAGEMENT_ID}:accepted`,
      engagementId: ENGAGEMENT_ID,
      expertProfileId: PROFILE_ID,
    };

    beforeEach(() => {
      mockFindUserIdByProfileId.mockResolvedValue({ user: { id: EXPERT_USER_ID } });
      mockFindEngagementById.mockResolvedValue({
        id: ENGAGEMENT_ID,
        expertProfileId: PROFILE_ID,
        deliveringAgencyId: AGENCY_ID,
      });
      mockFindDisplayProfileById.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
      mockGetAgencySummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Cloudline Partners' });
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);
      mockGetMemberRole.mockResolvedValue('expert');
      mockFindNamesByIds.mockResolvedValue([]);
    });

    it('flags a departed expert and hydrates the owners and admins, minus the actor', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('engagement.accepted', {
        ...payload,
        actorUserId: 'admin-2',
      });

      expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, EXPERT_USER_ID);
      expect(context.data.deliveringExpertDeparted).toBe(true);
      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1']);
      expect(context.data.deliveringAgencyName).toBe('Cloudline Partners');
    });

    it('hydrates the departed expert’s name, and only when departed', async () => {
      mockFindNamesByIds.mockResolvedValue([
        { id: EXPERT_USER_ID, firstName: 'Sam', lastName: 'Lee' },
      ]);
      mockGetMemberRole.mockResolvedValue(undefined);

      const departed = await resolveContext('booking.confirmed', payload);
      expect(mockFindNamesByIds).toHaveBeenCalledWith([EXPERT_USER_ID]);
      expect(departed.data.deliveringExpertName).toBe('Sam Lee');

      mockFindNamesByIds.mockClear();
      mockGetMemberRole.mockResolvedValue('expert');
      const standing = await resolveContext('booking.confirmed', payload);
      expect(standing.data).not.toHaveProperty('deliveringExpertName');
      expect(mockFindNamesByIds).not.toHaveBeenCalled();
    });

    it('leaves the name unset when the departed user has no readable name', async () => {
      mockFindNamesByIds.mockResolvedValue([]);
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('booking.confirmed', payload);

      expect(context.data.deliveringExpertDeparted).toBe(true);
      expect(context.data).not.toHaveProperty('deliveringExpertName');
    });

    it('never logs the departed expert’s name', async () => {
      mockFindNamesByIds.mockResolvedValue([
        { id: EXPERT_USER_ID, firstName: 'Sam', lastName: 'Lee' },
      ]);
      mockGetMemberRole.mockResolvedValue(undefined);

      await resolveContext('booking.confirmed', payload);

      expect(JSON.stringify(mockLogWarn.mock.calls)).not.toContain('Sam');
    });

    it('hydrates the owner and the admin when nobody is the actor', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('booking.confirmed', payload);

      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1', 'admin-2']);
    });

    it('flags a departed expert on project.kickoff_approved once it carries the engagementId', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);
      const kickoff = {
        correlationId: 'request-1',
        projectRequestId: 'request-1',
        relationshipId: 'rel-1',
        expertProfileId: PROFILE_ID,
        recipientId: 'client-1',
      };

      const withEngagement = await resolveContext('project.kickoff_approved', {
        ...kickoff,
        engagementId: ENGAGEMENT_ID,
      });
      expect(withEngagement.data.deliveringExpertDeparted).toBe(true);
      expect(withEngagement.data.deliveringAgencyAdminUserIds).toEqual(['owner-1', 'admin-2']);

      const without = await resolveContext('project.kickoff_approved', kickoff);
      expect(without.data).not.toHaveProperty('deliveringExpertDeparted');
    });

    it('does not reroute engagement.expert_reassigned while the new expert is a live member', async () => {
      const context = await resolveContext('engagement.expert_reassigned', {
        correlationId: 'audit-1',
        engagementId: ENGAGEMENT_ID,
        expertProfileId: PROFILE_ID,
        recipientUserIds: ['client-1'],
      });

      expect(context.data.expert).toBeDefined();
      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
    });

    it('hydrates the new expert on proposal.expert_reassigned and never reroutes it', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('proposal.expert_reassigned', {
        correlationId: 'audit-1',
        projectRequestId: 'request-1',
        relationshipId: 'rel-1',
        expertProfileId: PROFILE_ID,
        recipientUserIds: ['client-1'],
      });

      expect(context.data.expert).toBeDefined();
      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
      expect(mockGetMemberRole).not.toHaveBeenCalled();
    });

    it('warns once, with exactly the refusal message and { userId, engagementId, surface }', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      await resolveContext('engagement.accepted', payload);

      expect(mockLogWarn).toHaveBeenCalledTimes(1);
      expect(mockLogWarn).toHaveBeenCalledWith(
        {
          userId: EXPERT_USER_ID,
          engagementId: ENGAGEMENT_ID,
          surface: 'notification:engagement.accepted',
        },
        REFUSED_LOG
      );
    });

    it('flags the expert but does not warn for an event with no expert rule', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('unknown.client_only_event', payload);

      expect(context.data.deliveringExpertDeparted).toBe(true);
      expect(mockLogWarn).not.toHaveBeenCalled();
    });

    it('warns once for a departed expert on a fan-out event too', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);

      const context = await resolveContext('engagement.cancelled', payload);

      expect(mockLogWarn).toHaveBeenCalledTimes(1);
      expect(context.data.deliveringExpertDeparted).toBe(true);
      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1', 'admin-2']);
    });

    it.each(['owner', 'admin', 'expert'])(
      'leaves a still-member expert (agency role %s) unflagged, with no admin reads on a non-fan-out event',
      async (role) => {
        mockGetMemberRole.mockResolvedValue(role);

        const context = await resolveContext('engagement.accepted', payload);

        expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
        expect(context.data.deliveringAgencyAdminUserIds).toBeUndefined();
        expect(mockListAdminUserIds).not.toHaveBeenCalled();
        expect(mockGetAgencySummaryById).not.toHaveBeenCalled();
        expect(mockLogWarn).not.toHaveBeenCalled();
      }
    );

    it('keeps the fan-out events hydrated for a still-member expert, without the flag', async () => {
      const context = await resolveContext('engagement.cancelled', payload);

      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
      expect(context.data.deliveringAgencyAdminUserIds).toEqual(['owner-1', 'admin-2']);
      expect(mockLogWarn).not.toHaveBeenCalled();
    });

    it('does not flag an engagement with a NULL pin, and makes no membership read', async () => {
      mockFindEngagementById.mockResolvedValue({
        id: ENGAGEMENT_ID,
        expertProfileId: PROFILE_ID,
        deliveringAgencyId: null,
      });

      const context = await resolveContext('engagement.accepted', payload);

      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
      expect(mockGetMemberRole).not.toHaveBeenCalled();
      expect(mockListAdminUserIds).not.toHaveBeenCalled();
    });

    it('makes no engagement or membership read without an engagementId', async () => {
      const { engagementId: _omit, ...withoutEngagement } = payload;

      const context = await resolveContext('booking.confirmed', withoutEngagement);

      expect(mockFindEngagementById).not.toHaveBeenCalled();
      expect(mockGetMemberRole).not.toHaveBeenCalled();
      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
    });

    it('makes no read for a non-fan-out event when no expert was hydrated', async () => {
      const { expertProfileId: _omit, ...withoutExpert } = payload;

      const context = await resolveContext('engagement.accepted', withoutExpert);

      expect(mockFindEngagementById).not.toHaveBeenCalled();
      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
    });

    it("does not flag a recipient who is not the engagement's delivering expert", async () => {
      mockFindDisplayProfileById.mockResolvedValue({ userId: 'someone-else', agencyId: AGENCY_ID });

      const context = await resolveContext('engagement.accepted', payload);

      expect(mockGetMemberRole).not.toHaveBeenCalled();
      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
    });

    it('does not flag when the engagement no longer exists', async () => {
      mockFindEngagementById.mockResolvedValue(undefined);

      const context = await resolveContext('engagement.accepted', payload);

      expect(context.data).not.toHaveProperty('deliveringExpertDeparted');
      expect(mockLogWarn).not.toHaveBeenCalled();
    });
  });

  // ── BAL-348 agency.provisioned hydration ──
  describe('agency billing hydration (BAL-688)', () => {
    const AGENCY_ID = '550e8400-e29b-41d4-a716-446655440021';
    const MEMBER_ID = 'member-user';
    const recordedPayload = {
      correlationId: 'session-1:payout_recorded',
      expertProfileId: 'profile-1',
      agencyId: AGENCY_ID,
      expertName: 'Dana Okoro',
    };
    const neededPayload = {
      correlationId: 'audit-1',
      agencyId: AGENCY_ID,
      expertProfileId: 'profile-1',
      memberUserId: MEMBER_ID,
    };

    beforeEach(() => {
      mockListUserIdsWithCapability.mockResolvedValue(['owner-1', MEMBER_ID, 'admin-2']);
      mockGetAgencySummaryById.mockResolvedValue({
        id: AGENCY_ID,
        name: 'CloudPeak',
        memberCount: 3,
      });
      mockGetExpertStanding.mockResolvedValue({
        liveMemberCount: 3,
        consultingMemberCount: 2,
        approvedCount: 1,
        inReviewCount: 0,
        firstApproved: { firstName: 'Dana', lastName: 'Okoro' },
      });
      mockFindById.mockResolvedValue({ id: MEMBER_ID, firstName: 'Dana', lastName: 'Okoro' });
    });

    it('payout.recorded lists the MANAGE_BILLING holders, KEEPING the delivering expert', async () => {
      const context = await resolveContext('payout.recorded', recordedPayload);

      expect(mockListUserIdsWithCapability).toHaveBeenCalledWith(
        'agency',
        AGENCY_ID,
        'manage_billing'
      );
      expect(context.data.agencyBillingUserIds).toEqual(['owner-1', MEMBER_ID, 'admin-2']);
      expect(context.data.payeeAgencyName).toBe('CloudPeak');
      expect(context.data.payeeAgencyIsSolo).toBe(false);
      expect(context.data.memberName).toBeUndefined();
    });

    it('agency.payout_details_needed excludes memberUserId and names the approved expert', async () => {
      const context = await resolveContext('agency.payout_details_needed', neededPayload);

      expect(context.data.agencyBillingUserIds).toEqual(['owner-1', 'admin-2']);
      expect(context.data.payeeAgencyName).toBe('CloudPeak');
      expect(context.data.memberName).toBe('Dana Okoro');
    });

    it('falls back to "A new expert" when the approved expert has no name', async () => {
      mockFindById.mockResolvedValue({ id: MEMBER_ID, firstName: null, lastName: null });
      const context = await resolveContext('agency.payout_details_needed', neededPayload);
      expect(context.data.memberName).toBe('A new expert');
    });

    it('marks an agency of one as solo, and resolves the new event to nobody', async () => {
      mockListUserIdsWithCapability.mockResolvedValue([MEMBER_ID]);
      mockGetAgencySummaryById.mockResolvedValue({
        id: AGENCY_ID,
        name: 'Dana Okoro',
        memberCount: 1,
      });
      mockGetExpertStanding.mockResolvedValue({
        liveMemberCount: 1,
        consultingMemberCount: 1,
        approvedCount: 1,
        inReviewCount: 0,
        firstApproved: { firstName: 'Dana', lastName: 'Okoro' },
      });

      const needed = await resolveContext('agency.payout_details_needed', neededPayload);
      expect(needed.data.agencyBillingUserIds).toEqual([]);

      const recorded = await resolveContext('payout.recorded', recordedPayload);
      expect(recorded.data.payeeAgencyIsSolo).toBe(true);
      expect(recorded.data.agencyBillingUserIds).toEqual([MEMBER_ID]);
    });

    it('does not mark a lone owner without an expert profile as solo', async () => {
      mockListUserIdsWithCapability.mockResolvedValue(['owner-1']);
      mockGetAgencySummaryById.mockResolvedValue({
        id: AGENCY_ID,
        name: 'Cloudline Partners',
        memberCount: 1,
      });
      mockGetExpertStanding.mockResolvedValue({
        liveMemberCount: 1,
        consultingMemberCount: 0,
        approvedCount: 0,
        inReviewCount: 0,
        firstApproved: null,
      });

      const recorded = await resolveContext('payout.recorded', recordedPayload);
      expect(mockGetExpertStanding).toHaveBeenCalledWith(AGENCY_ID);
      expect(recorded.data.payeeAgencyIsSolo).toBe(false);
    });

    it('leaves the agency name and solo flag unset when the agency cannot be read', async () => {
      mockGetAgencySummaryById.mockResolvedValue(undefined);
      const context = await resolveContext('payout.recorded', recordedPayload);
      expect(context.data.payeeAgencyName).toBeUndefined();
      expect(context.data.payeeAgencyIsSolo).toBeUndefined();
    });

    it.each([[null], [undefined]])(
      'hydrates nothing for payout.recorded with agencyId %s',
      async (agencyId) => {
        const context = await resolveContext('payout.recorded', { ...recordedPayload, agencyId });

        expect(mockListUserIdsWithCapability).not.toHaveBeenCalled();
        expect(context.data.agencyBillingUserIds).toBeUndefined();
      }
    );
  });

  describe('agency.provisioned hydration', () => {
    it('hydrates data.agency from the projected summary and does NOT hydrate data.user', async () => {
      const summary = { id: 'agency-1', name: 'CloudPeak Consulting', memberCount: 3 };
      mockGetAgencySummaryById.mockResolvedValue(summary);

      const context = await resolveContext('agency.provisioned', {
        correlationId: 'agency-1',
        agencyId: 'agency-1',
        ownerUserId: 'owner-1',
      });

      expect(mockGetAgencySummaryById).toHaveBeenCalledWith('agency-1');
      expect(context.data.agency).toEqual(summary);
      // The payload carries ownerUserId (NOT userId), so the shared user hydration
      // never fires — the owner's name is resolved later from recipientId by the adapter.
      expect(mockFindById).not.toHaveBeenCalled();
      expect(context.data.user).toBeUndefined();
    });

    it('sets data.agency to undefined when the agency row is missing (template falls back)', async () => {
      mockGetAgencySummaryById.mockResolvedValue(undefined);

      const context = await resolveContext('agency.provisioned', {
        correlationId: 'agency-missing',
        agencyId: 'agency-missing',
        ownerUserId: 'owner-1',
      });

      expect(mockGetAgencySummaryById).toHaveBeenCalledWith('agency-missing');
      expect(context.data.agency).toBeUndefined();
    });

    it('skips agency hydration when agencyId is absent', async () => {
      await resolveContext('agency.provisioned', {
        correlationId: 'agency-1',
        ownerUserId: 'owner-1',
      });
      expect(mockGetAgencySummaryById).not.toHaveBeenCalled();
    });
  });

  // ── BAL-720 proposal submit / resubmit: Balo owner alert, owner-first ──
  describe.each(['project.proposal_submitted', 'project.proposal_resubmitted'])(
    '%s Balo owner hydration',
    (event) => {
      const proposalPayload = {
        correlationId: 'prop-1',
        projectRequestId: 'req-1',
        relationshipId: 'rel-1',
        companyId: 'company-1',
        baloOwnerUserId: 'owner-1',
      };

      it('targets only the owner while nobody has joined, and flags the claim state', async () => {
        mockGetPartyForStaff.mockResolvedValue({
          name: 'Northwind',
          isPersonal: false,
          memberCount: 0,
        });
        mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'owner-1']);

        const context = await resolveContext(event, proposalPayload);

        expect(context.data.awaitingClientClaim).toBe(true);
        expect(context.data.adminUserIds).toEqual(['owner-1']);
      });

      it('names nobody once the company has members', async () => {
        mockGetPartyForStaff.mockResolvedValue({
          name: 'Northwind',
          isPersonal: false,
          memberCount: 3,
        });

        const context = await resolveContext(event, proposalPayload);

        expect(context.data.awaitingClientClaim).toBe(false);
        expect(context.data.adminUserIds).toBeUndefined();
        expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
      });
    }
  );

  // ── BAL-604 project.track_passed admin recipients ──
  describe('project.track_passed admin hydration', () => {
    const passedPayload = {
      correlationId: 'audit-1',
      projectRequestId: 'req-1',
      relationshipId: 'rel-1',
      recipientId: 'client-1',
    };

    it('targets only the Balo owner when they are still a platform admin', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'owner-1']);

      const context = await resolveContext('project.track_passed', {
        ...passedPayload,
        baloOwnerUserId: 'owner-1',
      });

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['owner-1']);
    });

    it('falls back to the full admin set when the owner has been demoted', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

      const context = await resolveContext('project.track_passed', {
        ...passedPayload,
        baloOwnerUserId: 'owner-1',
      });

      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
    });

    it('falls back to every platform admin when there is no owner', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

      const context = await resolveContext('project.track_passed', {
        ...passedPayload,
        baloOwnerUserId: null,
      });

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
    });

    describe('proposal.expert_reassigned', () => {
      const handoverPayload = {
        ...passedPayload,
        companyId: 'company-1',
        baloOwnerUserId: 'owner-1',
        revokedStaffLinks: [] as { recipientEmail: string }[],
      };

      beforeEach(() => {
        mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'owner-1']);
      });

      const company = (memberCount: number) => ({
        name: 'Northwind',
        isPersonal: false,
        memberCount,
      });

      it('names the owner when a staff-sent link was revoked, members or not', async () => {
        mockGetPartyForStaff.mockResolvedValue(company(3));

        const context = await resolveContext('proposal.expert_reassigned', {
          ...handoverPayload,
          revokedStaffLinks: [{ recipientEmail: 'dana@northwind.example' }],
        });

        expect(context.data.awaitingClientClaim).toBe(false);
        expect(context.data.adminUserIds).toEqual(['owner-1']);
      });

      it('names the owner when nobody has joined the company, with no link revoked', async () => {
        mockGetPartyForStaff.mockResolvedValue(company(0));

        const context = await resolveContext('proposal.expert_reassigned', handoverPayload);

        expect(mockGetPartyForStaff).toHaveBeenCalledWith('company', 'company-1');
        expect(context.data.awaitingClientClaim).toBe(true);
        expect(context.data.adminUserIds).toEqual(['owner-1']);
      });

      it('names nobody for a joined company with no revoked link', async () => {
        mockGetPartyForStaff.mockResolvedValue(company(3));

        const context = await resolveContext('proposal.expert_reassigned', handoverPayload);

        expect(context.data.adminUserIds).toBeUndefined();
        expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
      });
    });

    it('does not hydrate a stray user or expert from the payload', async () => {
      await resolveContext('project.track_passed', {
        ...passedPayload,
        baloOwnerUserId: 'owner-1',
      });

      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockFindUserIdByProfileId).not.toHaveBeenCalled();
    });

    it('leaves other events untouched', async () => {
      const context = await resolveContext('project.track_declined', {
        ...passedPayload,
        baloOwnerUserId: 'owner-1',
      });

      expect(context.data.adminUserIds).toBeUndefined();
      expect(mockFindIdsByPlatformRoles).not.toHaveBeenCalled();
    });
  });

  // ── BAL-323 admin fan-out hydration for billing.details_confirmed ──
  describe('billing.details_confirmed hydration', () => {
    it('hydrates adminUserIds for the admin in-app fan-out (no sibling read)', async () => {
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1', 'admin-2']);

      const context = await resolveContext('billing.details_confirmed', {
        correlationId: 'company-1',
        companyId: 'company-1',
        companyName: 'Acme',
        projectRequestId: 'req-1',
      });

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1', 'admin-2']);
      // This event never reads sibling proposals (that path is proposal_accepted-only).
      expect(mockListByRequest).not.toHaveBeenCalled();
    });
  });

  // BAL-412 (ADR-1044 §7, D8) — `session.missed_call` is DELIBERATELY excluded from
  // BILLING_FANOUT_EVENTS (see that set's docblock): the money side is already covered by
  // `session.settled`, and this event's two recipients are `self` (via `userId`) and `expert`
  // (via `expertProfileId`) — both generic hydrations, not the billing-admin fan-out.
  describe('session.missed_call hydration (BAL-412)', () => {
    it('hydrates data.user + data.expert, and NEVER data.billingUserIds despite carrying companyId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: 'Dana' });
      mockFindUserIdByProfileId.mockResolvedValue('expert-user-1');

      const context = await resolveContext('session.missed_call', {
        correlationId: 'session-1:missed_call',
        sessionId: 'session-1',
        meetingId: 'meeting-1',
        userId: 'user-1',
        companyId: 'company-1',
        expertProfileId: 'expert-profile-1',
        expertName: 'Jordan Ellis',
        scheduledOn: '16 July 2026',
        clientSideEverPresent: false,
      });

      expect(context.data.user).toEqual({ id: 'user-1', firstName: 'Dana' });
      expect(context.data.expert).toBe('expert-user-1');
      expect(context.data.billingUserIds).toBeUndefined();
      expect(mockListBillingUserIds).not.toHaveBeenCalled();
    });
  });

  describe('credit.saved_card.detached hydration (BAL-521 §3)', () => {
    it('hydrates data.billingUserIds from companyId (the BILLING_FANOUT_EVENTS entry)', async () => {
      mockListBillingUserIds.mockResolvedValue(['owner-1', 'admin-1']);
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });

      const context = await resolveContext('credit.saved_card.detached', {
        correlationId: 'saved-card-detached.wallet-1.evt_1',
        companyId: 'company-1',
        walletId: 'wallet-1',
        source: 'stripe_webhook',
        modeReconciled: false,
        previousLowBalanceMode: 'notify_only',
      });

      expect(mockListBillingUserIds).toHaveBeenCalledWith('company-1');
      expect(context.data.billingUserIds).toEqual(['owner-1', 'admin-1']);
    });

    it('hydrates data.detachedByName (bare) and data.detachedByLabel ("Name @ Company") from detachedByUserId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: 'Dana', lastName: 'Okoro' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('credit.saved_card.detached', {
        correlationId: 'saved-card-detached.wallet-1.audit-1',
        companyId: 'company-1',
        walletId: 'wallet-1',
        source: 'user_initiated',
        modeReconciled: true,
        previousLowBalanceMode: 'auto_topup',
        detachedByUserId: 'user-1',
      });

      expect(mockFindById).toHaveBeenCalledWith('user-1');
      expect(context.data.detachedByName).toBe('Dana Okoro');
      expect(context.data.detachedByLabel).toBe('Dana Okoro @ Northwind Industrial');
    });

    it('degrades to "A teammate" when the actor has no resolvable name', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: null, lastName: null });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('credit.saved_card.detached', {
        correlationId: 'saved-card-detached.wallet-1.audit-2',
        companyId: 'company-1',
        walletId: 'wallet-1',
        source: 'user_initiated',
        modeReconciled: false,
        previousLowBalanceMode: 'notify_only',
        detachedByUserId: 'user-1',
      });

      expect(context.data.detachedByName).toBe('A teammate');
      // BAL-521 (F5) — no org clause on the placeholder name: 'A teammate' already implies the
      // recipient's own company, so staying bare avoids reading as if an outsider acted.
      expect(context.data.detachedByLabel).toBe('A teammate');
    });

    it('the stripe_webhook door has no actor: neither detachedByName nor detachedByLabel is set', async () => {
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('credit.saved_card.detached', {
        correlationId: 'saved-card-detached.wallet-1.evt_2',
        companyId: 'company-1',
        walletId: 'wallet-1',
        source: 'stripe_webhook',
        modeReconciled: false,
        previousLowBalanceMode: 'notify_only',
      });

      expect(mockFindById).not.toHaveBeenCalled();
      expect(context.data.detachedByName).toBeUndefined();
      expect(context.data.detachedByLabel).toBeUndefined();
    });

    it('(D12) never hydrates data.user and never reads a userId key — the actor key is detachedByUserId, not userId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: 'Dana' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('credit.saved_card.detached', {
        correlationId: 'saved-card-detached.wallet-1.audit-3',
        companyId: 'company-1',
        walletId: 'wallet-1',
        source: 'user_initiated',
        modeReconciled: false,
        previousLowBalanceMode: 'notify_only',
        detachedByUserId: 'user-1',
      });

      // findById IS called (for detachedByName), but data.user (the generic self-recipient
      // hydration keyed on payload.userId) must stay undefined — this payload carries no
      // `userId` field at all.
      expect(context.data.user).toBeUndefined();
    });
  });

  describe('credit.receivable.cleared hydration (BAL-535)', () => {
    it('hydrates data.billingUserIds from companyId (the BILLING_FANOUT_EVENTS entry) — the silent-failure guard', async () => {
      // ⚠ The ONLY thing standing between this event and a silently unaddressed email is its
      // one-line entry in `BILLING_FANOUT_EVENTS`, whose own docblock says omission fails
      // SILENTLY (the rule resolves `company_billing_admins` from `data.billingUserIds`, so an
      // un-hydrated payload fans out to nobody and throws nothing). Deleting that line fails
      // HERE, by name.
      mockListBillingUserIds.mockResolvedValue(['owner-1', 'admin-1']);
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });

      const context = await resolveContext('credit.receivable.cleared', {
        correlationId: 'receivable_cleared:ledger-1',
        companyId: 'company-1',
        walletId: 'wallet-1',
        receivableCount: 2,
        clearedMinor: 5_000,
        balanceAfterMinor: 11_000,
        clearedBy: 'manual_purchase',
      });

      expect(mockListBillingUserIds).toHaveBeenCalledWith('company-1');
      expect(context.data.billingUserIds).toEqual(['owner-1', 'admin-1']);
    });
  });

  describe('billing.email_changed hydration (BAL-522)', () => {
    it('hydrates data.billingUserIds from companyId (the BILLING_FANOUT_EVENTS entry) — the silent-failure guard', async () => {
      mockListBillingUserIds.mockResolvedValue(['owner-1', 'admin-1']);
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });

      const context = await resolveContext('billing.email_changed', {
        correlationId: 'billing-email-changed.company-1.audit-1',
        companyId: 'company-1',
        newEmail: 'dana@northwind.test',
        changedByUserId: 'user-1',
      });

      expect(mockListBillingUserIds).toHaveBeenCalledWith('company-1');
      expect(context.data.billingUserIds).toEqual(['owner-1', 'admin-1']);
    });

    it('hydrates data.changedByName (bare) and data.changedByLabel ("Name @ Company") from changedByUserId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: 'Dana', lastName: 'Okoro' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('billing.email_changed', {
        correlationId: 'billing-email-changed.company-1.audit-2',
        companyId: 'company-1',
        newEmail: 'dana@northwind.test',
        changedByUserId: 'user-1',
      });

      expect(mockFindById).toHaveBeenCalledWith('user-1');
      expect(context.data.changedByName).toBe('Dana Okoro');
      expect(context.data.changedByLabel).toBe('Dana Okoro @ Northwind Industrial');
    });

    it('degrades to "A teammate" (no org clause) when the actor has no resolvable name', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: null, lastName: null });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('billing.email_changed', {
        correlationId: 'billing-email-changed.company-1.audit-3',
        companyId: 'company-1',
        newEmail: 'dana@northwind.test',
        changedByUserId: 'user-1',
      });

      expect(context.data.changedByName).toBe('A teammate');
      expect(context.data.changedByLabel).toBe('A teammate');
    });

    // (D12) — the payload's actor key is `changedByUserId`, NOT `userId`: the generic
    // `payload.userId → data.user` hydration must never fire for this event, or the actor would
    // be mailed twice (once via the fan-out, once as a `self` recipient).
    it('never hydrates data.user — the actor key is changedByUserId, not userId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', firstName: 'Dana' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue([]);

      const context = await resolveContext('billing.email_changed', {
        correlationId: 'billing-email-changed.company-1.audit-4',
        companyId: 'company-1',
        newEmail: 'dana@northwind.test',
        changedByUserId: 'user-1',
      });

      expect(context.data.user).toBeUndefined();
    });
  });

  describe('BAL-689 invite events hydration', () => {
    it('party.invite_accepted hydrates partyAdminUserIds and the joiner as data.user', async () => {
      const joiner = { id: 'joiner-1', firstName: 'Avery', lastName: 'Lin' };
      mockFindById.mockResolvedValue(joiner);
      mockListAdminUserIds.mockResolvedValue(['admin-1', 'admin-2']);

      const context = await resolveContext('party.invite_accepted', {
        correlationId: 'audit-1',
        partyType: 'company',
        partyId: 'party-1',
        partyName: 'Northwind Industrial',
        userId: 'joiner-1',
        inviterName: 'Dana Okoro',
      });

      expect(mockListAdminUserIds).toHaveBeenCalledWith('company', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['admin-1', 'admin-2']);
      expect(context.data.user).toEqual(joiner);
    });

    it('party.member_invited does not fan out to party admins', async () => {
      mockFindById.mockResolvedValue({ id: 'invitee-1', firstName: 'Avery' });

      const context = await resolveContext('party.member_invited', {
        correlationId: 'audit-2',
        inviteId: 'invite-1',
        partyType: 'company',
        partyId: 'party-1',
        partyName: 'Northwind Industrial',
        recipientEmail: 'avery@northwind.com',
        inviterName: 'Dana Okoro',
        expiresAt: '2030-01-01T00:00:00.000Z',
        userId: 'invitee-1',
      });

      expect(mockListAdminUserIds).not.toHaveBeenCalled();
      expect(context.data.partyAdminUserIds).toBeUndefined();
      expect(context.data.user).toEqual({ id: 'invitee-1', firstName: 'Avery' });
    });

    it('party.member_invited hydrates no user when the address has no account', async () => {
      const context = await resolveContext('party.member_invited', {
        correlationId: 'audit-3',
        inviteId: 'invite-2',
        partyType: 'agency',
        partyId: 'party-9',
        partyName: 'CloudPeak',
        recipientEmail: 'sam@cloudpeak.io',
        inviterName: 'Dana Okoro',
        expiresAt: '2030-01-01T00:00:00.000Z',
      });

      expect(mockFindById).not.toHaveBeenCalled();
      expect(context.data.user).toBeUndefined();
    });
  });

  describe('party.member_removed hydration (BAL-690)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind Industrial',
      userId: 'target-1',
      actorUserId: 'actor-1',
      removedName: 'Sam Lee',
      actorName: 'Dana Okoro',
    };

    it('fans out to the party admins excluding the actor, and hydrates the removed person', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'actor-1', 'admin-2']);
      mockFindById.mockResolvedValue({ id: 'target-1', firstName: 'Sam' });

      const context = await resolveContext('party.member_removed', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('company', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['owner-1', 'admin-2']);
      expect(context.data.user).toEqual({ id: 'target-1', firstName: 'Sam' });
    });

    it('keeps the other five party-admin events unfiltered even when the actor is an admin', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'actor-1']);
      mockFindById.mockResolvedValue({ id: 'target-1', firstName: 'Sam' });

      const context = await resolveContext('party.domain_added', payload);

      expect(context.data.partyAdminUserIds).toEqual(['owner-1', 'actor-1']);
    });
  });

  describe('party.ownership_transferred hydration (BAL-691)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind Industrial',
      userId: 'new-owner-1',
      previousOwnerUserId: 'old-owner-1',
      newOwnerName: 'Sam Lee',
      previousOwnerName: 'Dana Okoro',
      newOwnerWasAdmin: true,
    };

    it('fans out to the party admins excluding both the new and the previous owner', async () => {
      mockListAdminUserIds.mockResolvedValue(['new-owner-1', 'old-owner-1', 'admin-2', 'admin-3']);
      mockFindById.mockResolvedValue({ id: 'new-owner-1', firstName: 'Sam' });

      const context = await resolveContext('party.ownership_transferred', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('company', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['admin-2', 'admin-3']);
      expect(context.data.user).toEqual({ id: 'new-owner-1', firstName: 'Sam' });
    });

    it('returns an empty admin list when only the two owners are admins', async () => {
      mockListAdminUserIds.mockResolvedValue(['new-owner-1', 'old-owner-1']);
      mockFindById.mockResolvedValue({ id: 'new-owner-1' });

      const context = await resolveContext('party.ownership_transferred', payload);

      expect(context.data.partyAdminUserIds).toEqual([]);
    });
  });

  describe('party.owner_assigned hydration (BAL-703)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind Industrial',
      userId: 'new-owner-1',
      newOwnerName: 'Sam Lee',
      newOwnerWasAdmin: false,
    };

    it('fans out to the party admins excluding the new owner', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-2', 'new-owner-1', 'admin-3']);
      mockFindById.mockResolvedValue({ id: 'new-owner-1', firstName: 'Sam' });

      const context = await resolveContext('party.owner_assigned', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('company', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['owner-2', 'admin-3']);
      expect(context.data.user).toEqual({ id: 'new-owner-1', firstName: 'Sam' });
    });

    it('returns an empty admin list when the new owner is the only admin', async () => {
      mockListAdminUserIds.mockResolvedValue(['new-owner-1']);
      mockFindById.mockResolvedValue({ id: 'new-owner-1' });

      const context = await resolveContext('party.owner_assigned', payload);

      expect(context.data.partyAdminUserIds).toEqual([]);
    });
  });

  describe('party.member_restored hydration (BAL-692)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'agency',
      partyId: 'party-1',
      partyName: 'CloudPeak',
      userId: 'restored-1',
      memberName: 'Sam Lee',
    };

    it('fans out to the agency admins and hydrates the restored person', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);
      mockFindById.mockResolvedValue({ id: 'restored-1', firstName: 'Sam' });

      const context = await resolveContext('party.member_restored', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('agency', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['owner-1', 'admin-2']);
      expect(context.data.user).toEqual({ id: 'restored-1', firstName: 'Sam' });
    });
  });

  describe('party.member_left hydration (BAL-685)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'agency',
      partyId: 'party-1',
      partyName: 'CloudPeak',
      userId: 'leaver-1',
      leaverName: 'Sam Lee',
      liveWorkCount: 2,
    };

    it('hydrates the party admins from the payload party, without filtering anyone out', async () => {
      mockListAdminUserIds.mockResolvedValue(['owner-1', 'admin-2']);
      mockFindById.mockResolvedValue({ id: 'leaver-1', firstName: 'Sam' });

      const context = await resolveContext('party.member_left', payload);

      expect(mockListAdminUserIds).toHaveBeenCalledWith('agency', 'party-1');
      expect(context.data.partyAdminUserIds).toEqual(['owner-1', 'admin-2']);
    });
  });

  describe('party.member_role_changed hydration (BAL-684)', () => {
    const payload = {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind Industrial',
      userId: 'target-1',
      actorUserId: 'actor-1',
      change: 'made_admin',
    };

    it('hydrates the target as data.user and names the actor, label carrying the party', async () => {
      mockFindById.mockImplementation(async (id: string) =>
        id === 'actor-1'
          ? { id, firstName: 'Dana', lastName: 'Okoro' }
          : { id, firstName: 'Sam', lastName: 'Lee' }
      );

      const context = await resolveContext('party.member_role_changed', payload);

      expect(context.data.user).toEqual({ id: 'target-1', firstName: 'Sam', lastName: 'Lee' });
      expect(context.data.actorName).toBe('Dana Okoro');
      expect(context.data.actorLabel).toBe('Dana Okoro @ Northwind Industrial');
    });

    it('falls back to "A teammate" with no org clause for a nameless actor', async () => {
      mockFindById.mockResolvedValue({ id: 'x', firstName: null, lastName: null });

      const context = await resolveContext('party.member_role_changed', payload);

      expect(context.data.actorName).toBe('A teammate');
      expect(context.data.actorLabel).toBe('A teammate');
    });

    it('does not fan out to party admins', async () => {
      mockFindById.mockResolvedValue({ id: 'x', firstName: 'A' });

      const context = await resolveContext('party.member_role_changed', payload);

      expect(mockListAdminUserIds).not.toHaveBeenCalled();
      expect(context.data.partyAdminUserIds).toBeUndefined();
    });

    it('skips the actor lookup when the payload names no actor', async () => {
      mockFindById.mockResolvedValue({ id: 'x', firstName: 'A' });

      const context = await resolveContext('party.member_role_changed', {
        ...payload,
        actorUserId: undefined,
      });

      expect(context.data.actorLabel).toBeUndefined();
    });
  });

  describe('booking.funding_blocked hydration (BAL-478, fix round 2 B2)', () => {
    it('hydrates data.billingUserIds from companyId (the BILLING_FANOUT_EVENTS entry) — the silent-failure guard', async () => {
      // ⚠ The ONLY thing standing between this event and a silently unaddressed email is its
      // one-line entry in `BILLING_FANOUT_EVENTS`, whose own docblock says omission fails
      // SILENTLY (the rule resolves `company_billing_admins` from `data.billingUserIds`, so an
      // un-hydrated payload fans out to nobody and throws nothing). Deleting that line fails
      // HERE, by name.
      mockListBillingUserIds.mockResolvedValue(['owner-1', 'admin-1']);
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: 'Dana', lastName: 'Okoro' });

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(mockListBillingUserIds).toHaveBeenCalledWith('company-1');
      expect(context.data.billingUserIds).toEqual(['owner-1', 'admin-1']);
      expect(context.data.company).toEqual({ id: 'company-1', name: 'Northwind Industrial' });
    });

    it('hydrates data.requestedByName (bare) and data.requestedByLabel ("Name @ Company") from requestedByUserId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: 'Dana', lastName: 'Okoro' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue(['owner-1']);

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(mockFindById).toHaveBeenCalledWith('user-2');
      expect(context.data.requestedByName).toBe('Dana Okoro');
      expect(context.data.requestedByLabel).toBe('Dana Okoro @ Northwind Industrial');
    });

    it('degrades to "A teammate" (no org clause, F5) when the booker has no resolvable name', async () => {
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: null, lastName: null });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue(['owner-1']);

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(context.data.requestedByName).toBe('A teammate');
      expect(context.data.requestedByLabel).toBe('A teammate');
    });

    // The payload's actor key is `requestedByUserId`, NOT `userId`: the generic
    // `payload.userId → data.user` hydration must never fire, or the booker could be mailed
    // twice (once via the fan-out, once as a `self` recipient).
    it('never hydrates data.user — the actor key is requestedByUserId, not userId', async () => {
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: 'Dana' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue(['owner-1']);

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(context.data.user).toBeUndefined();
    });

    /**
     * B2 — THE bug this hydrator exists to fix. The booker (`user-2`) is ALSO one of the
     * company's billing admins (the common `no_wallet` case: a solo owner who hasn't set up
     * billing yet). Without the filter below, `user-2` would be mailed "Dana @ Northwind went
     * to book a consultation…" about themselves.
     */
    it('drops the booker from billingUserIds when the booker is themselves a billing admin', async () => {
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: 'Dana', lastName: 'Okoro' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue(['user-2']);

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(context.data.billingUserIds).toEqual([]);
    });

    /**
     * Positive control for the case above (mutation proof): a DIFFERENT billing admin is
     * untouched by the filter — the booker being present in the roster does not suppress the
     * fan-out to everyone else, only to themselves.
     */
    it('positive control: a billing admin who is NOT the booker is NOT dropped', async () => {
      mockFindById.mockResolvedValue({ id: 'user-2', firstName: 'Dana', lastName: 'Okoro' });
      mockCompanyFindNameById.mockResolvedValue({ id: 'company-1', name: 'Northwind Industrial' });
      mockListBillingUserIds.mockResolvedValue(['user-2', 'owner-1', 'admin-3']);

      const context = await resolveContext('booking.funding_blocked', {
        correlationId: 'booking-funding:company-1:user-2:481234',
        companyId: 'company-1',
        requestedByUserId: 'user-2',
        expertPartyLabel: 'CloudPeak',
      });

      expect(context.data.billingUserIds).toEqual(['owner-1', 'admin-3']);
    });
  });
  describe('Call now hydration (BAL-652)', () => {
    const ringPayload = {
      correlationId: 'ring-1',
      ringId: 'ring-1',
      engagementId: 'eng-1',
      callerUserId: 'caller-1',
      calleeUserId: 'callee-1',
      callerSide: 'client',
    };
    const caseRow = {
      title: 'Flow migration',
      companyId: 'company-1',
      expertProfileId: 'profile-1',
      baloFeeBps: 2500,
      description: '<p>private</p>',
    };

    it('hydrates strings only, in the house retrospective format, for a client caller', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([
        { id: 'caller-1', firstName: 'Jordan', lastName: 'Lee' },
      ]);
      mockCompanySummaries.mockResolvedValue([
        { id: 'company-1', name: 'Northwind Industrial', isPersonal: false },
      ]);
      mockFindTimezoneContext.mockResolvedValue({
        savedTimezone: 'Australia/Sydney',
        expert: { timezone: 'Australia/Melbourne' },
      });

      const context = await resolveContext('call.no_answer', ringPayload);

      expect(context.data).toEqual({
        adminUserIds: expect.any(Array),
        callCaseTitle: 'Flow migration',
        callerFirstName: 'Jordan',
        callerCompanyName: 'Northwind Industrial',
        callerPersonLabel: 'Jordan Lee @ Northwind Industrial',
        calleeTimeZone: 'Australia/Melbourne',
      });
      expect(mockFindTimezoneContext).toHaveBeenCalledWith('callee-1', 'profile-1');
    });

    it('fans an unanswered client ring out to the Balo admins', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);
      mockFindIdsByPlatformRoles.mockResolvedValue(['admin-1']);

      const context = await resolveContext('call.no_answer', ringPayload);

      expect(mockFindIdsByPlatformRoles).toHaveBeenCalledWith(['admin', 'super_admin']);
      expect(context.data.adminUserIds).toEqual(['admin-1']);
    });

    it('hydrates how the called expert can be reached for a client caller', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);
      mockFindExpertReachFacts.mockResolvedValue({
        expertFirstName: 'Sandy',
        expertLastName: 'Cho',
        agencyName: null,
        legacyBubbleId: null,
        lastActiveAt: null,
        phoneVerified: false,
        hasActiveCalendar: true,
        bookable: true,
      });

      const context = await resolveContext('call.no_answer', ringPayload);

      expect(mockFindExpertReachFacts).toHaveBeenCalledWith('eng-1');
      expect(context.data).toMatchObject({
        expertSignedIn: true,
        expertBookable: true,
        expertHasCalendar: true,
        expertPhoneVerified: false,
        calleeExpertLabel: 'Sandy Cho',
      });
    });

    it('reads no expert facts for an expert caller', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);

      await resolveContext('call.no_answer', { ...ringPayload, callerSide: 'expert' });

      expect(mockFindExpertReachFacts).not.toHaveBeenCalled();
    });

    it('reads no company and uses the saved zone for an expert caller', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([
        { id: 'caller-1', firstName: 'Sandy', lastName: null },
      ]);
      mockFindTimezoneContext.mockResolvedValue({ savedTimezone: 'Australia/Perth', expert: null });

      const context = await resolveContext('call.ringing', {
        ...ringPayload,
        callerSide: 'expert',
        reachedBy: 'sms',
      });

      expect(mockCompanySummaries).not.toHaveBeenCalled();
      expect(mockFindTimezoneContext).toHaveBeenCalledWith('callee-1', undefined);
      expect(context.data.callerFirstName).toBe('Sandy');
      expect(context.data.callerCompanyName).toBe('Your client');
      expect(context.data.calleeTimeZone).toBe('Australia/Perth');
    });

    it('a personal workspace is not named: the caller stands for it', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([
        { id: 'caller-1', firstName: 'Jordan', lastName: 'Lee' },
      ]);
      mockCompanySummaries.mockResolvedValue([
        { id: 'company-1', name: "Jordan's workspace", isPersonal: true },
      ]);
      mockFindTimezoneContext.mockResolvedValue(null);

      const context = await resolveContext('call.no_answer', ringPayload);

      expect(context.data.callerPersonLabel).toBe('Jordan Lee');
      expect(context.data.callerCompanyName).toBe('Jordan Lee');
    });

    it('a nameless client caller reads "A client", a nameless expert caller "Your expert"', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([]);
      mockCompanySummaries.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);

      const client = await resolveContext('call.no_answer', ringPayload);
      const expert = await resolveContext('call.no_answer', {
        ...ringPayload,
        callerSide: 'expert',
      });

      expect(client.data.callerFirstName).toBe('A client');
      expect(expert.data.callerFirstName).toBe('Your expert');
    });

    it('a named caller with no company resolves the bare name, never "@ Your client"', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([
        { id: 'caller-1', firstName: 'Jordan', lastName: 'Lee' },
      ]);
      mockCompanySummaries.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);

      const context = await resolveContext('call.no_answer', ringPayload);

      expect(context.data.callerPersonLabel).toBe('Jordan Lee');
      expect(context.data.callerCompanyName).toBe('Your client');
    });

    it('falls back when the case, the caller and the zones are all unreadable', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(undefined);
      mockFindNamesByIds.mockResolvedValue([]);
      mockFindTimezoneContext.mockResolvedValue(null);

      const context = await resolveContext('call.missed_email_due', ringPayload);

      expect(context.data).toEqual({
        callCaseTitle: 'your case',
        callerFirstName: 'A client',
        callerCompanyName: 'Your client',
        callerPersonLabel: 'Your client',
        calleeTimeZone: 'UTC',
      });
    });

    it('hydrates a call.ringing whatever way it reaches the callee, for the bell row', async () => {
      mockFindCaseByEngagementId.mockResolvedValue(caseRow);
      mockFindNamesByIds.mockResolvedValue([
        { id: 'caller-1', firstName: 'Jordan', lastName: 'Lee' },
      ]);
      mockFindTimezoneContext.mockResolvedValue(null);

      const app = await resolveContext('call.ringing', { ...ringPayload, reachedBy: 'app' });
      const absent = await resolveContext('call.ringing', ringPayload);

      expect(app.data).toMatchObject({
        callCaseTitle: 'Flow migration',
        callerFirstName: 'Jordan',
      });
      expect(absent.data).toMatchObject({ callCaseTitle: 'Flow migration' });
      expect(mockFindCaseByEngagementId).toHaveBeenCalledTimes(2);
    });

    it('hydrates nothing for a call event with no rule needing it, or a malformed payload', async () => {
      const declined = await resolveContext('call.declined', ringPayload);
      const malformed = await resolveContext('call.ringing', {
        correlationId: 'x',
        reachedBy: 'sms',
      });

      expect(declined.data).toEqual({});
      expect(malformed.data).toEqual({});
      expect(mockFindCaseByEngagementId).not.toHaveBeenCalled();
    });
  });
});
