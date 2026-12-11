import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks ───────────────────────────────────────────────────────

vi.mock('server-only', () => ({}));

// `deriveWorkspacesForUser` is wrapped in React's `cache()`, which requires a request scope
// to run. In unit tests there is no such scope, so make `cache` a pass-through wrapper —
// same precedent as `apps/web/src/lib/actions/expert-checklist.test.ts`.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});

const mockFindForSessionSync = vi.fn();
const mockFindWithCompany = vi.fn();
const mockFindSummariesByIds = vi.fn();
const mockListCapabilityEligibleCompanies = vi.fn();
const mockFindActiveForActor = vi.fn();
const mockListLiveAgencyIds = vi.fn();
const mockGetMemberRole = vi.fn();
const mockGetExpertStanding = vi.fn();
const mockFindProfileById = vi.fn();

vi.mock('@balo/db', () => ({
  usersRepository: {
    findForSessionSync: (...args: unknown[]) => mockFindForSessionSync(...args),
    findWithCompany: (...args: unknown[]) => mockFindWithCompany(...args),
  },
  companiesRepository: {
    findSummariesByIds: (...args: unknown[]) => mockFindSummariesByIds(...args),
  },
  partyMembershipsRepository: {
    listCapabilityEligibleCompanies: (...args: unknown[]) =>
      mockListCapabilityEligibleCompanies(...args),
    listLiveAgencyIds: (...args: unknown[]) => mockListLiveAgencyIds(...args),
    getMemberRole: (...args: unknown[]) => mockGetMemberRole(...args),
  },
  agenciesRepository: {
    getExpertStanding: (...args: unknown[]) => mockGetExpertStanding(...args),
  },
  representationsRepository: {
    findActiveForActor: (...args: unknown[]) => mockFindActiveForActor(...args),
  },
  expertsRepository: {
    findProfileById: (...args: unknown[]) => mockFindProfileById(...args),
  },
}));

import { deriveWorkspacesForUser } from './derive-workspaces';

// ── Helpers ─────────────────────────────────────────────────────

const USER_ID = 'user-1';
const PERSONAL_ID = 'company-personal';

function sessionSyncUser(overrides: Record<string, unknown> = {}) {
  return {
    status: 'active',
    activeMode: 'client',
    platformRole: 'user',
    onboardingCompleted: true,
    deletedAt: null,
    expertProfileId: null,
    activeCompanyId: null,
    expertApprovedAt: null,
    ...overrides,
  };
}

function membershipRow(overrides: Record<string, unknown> = {}) {
  return {
    role: 'owner',
    company: {
      id: PERSONAL_ID,
      name: "Dana's Workspace",
      isPersonal: true,
      // A real row carries far more — this simulates the hydration danger the
      // wrapper must project away from.
      billingEmail: 'billing@secret.test',
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFindForSessionSync.mockResolvedValue(sessionSyncUser());
  mockFindWithCompany.mockResolvedValue({ companyMemberships: [membershipRow()] });
  mockListCapabilityEligibleCompanies.mockResolvedValue([
    { id: PERSONAL_ID, name: "Dana's Workspace", logoUrl: null },
  ]);
  mockFindActiveForActor.mockResolvedValue([]);
  mockFindSummariesByIds.mockResolvedValue([]);
  mockListLiveAgencyIds.mockResolvedValue([]);
  mockGetMemberRole.mockResolvedValue(undefined);
  mockFindProfileById.mockResolvedValue({ id: 'expert-1', agencyId: null });
  mockGetExpertStanding.mockResolvedValue({ liveMemberCount: 3, consultingMemberCount: 2 });
});

// ── Tests ───────────────────────────────────────────────────────

describe('deriveWorkspacesForUser', () => {
  it('issues all five primary reads', async () => {
    await deriveWorkspacesForUser(USER_ID);
    expect(mockFindForSessionSync).toHaveBeenCalledWith(USER_ID);
    expect(mockListCapabilityEligibleCompanies).toHaveBeenCalledWith(USER_ID, 'participate');
    expect(mockFindWithCompany).toHaveBeenCalledWith(USER_ID);
    expect(mockFindActiveForActor).toHaveBeenCalledWith(USER_ID, expect.any(Date));
    expect(mockListLiveAgencyIds).toHaveBeenCalledWith(USER_ID);
  });

  it('read 5 (findSummariesByIds) is skipped when representations add no new ids', async () => {
    mockFindActiveForActor.mockResolvedValue([]);
    await deriveWorkspacesForUser(USER_ID);
    expect(mockFindSummariesByIds).not.toHaveBeenCalled();
  });

  it('read 5 is skipped when the represented company is already covered by a membership', async () => {
    mockFindActiveForActor.mockResolvedValue([
      {
        scope: 'org',
        capabilities: ['participate'],
        onBehalfOfCompanyId: PERSONAL_ID, // same id as the membership row
      },
    ]);
    await deriveWorkspacesForUser(USER_ID);
    expect(mockFindSummariesByIds).not.toHaveBeenCalled();
  });

  it('read 5 IS called for a represented company NOT covered by any membership, and it is hydrated', async () => {
    const REP_ID = 'company-represented';
    mockFindActiveForActor.mockResolvedValue([
      { scope: 'org', capabilities: ['participate'], onBehalfOfCompanyId: REP_ID },
    ]);
    mockFindSummariesByIds.mockResolvedValue([
      { id: REP_ID, name: 'Represented Co', isPersonal: false },
    ]);

    const result = await deriveWorkspacesForUser(USER_ID);

    expect(mockFindSummariesByIds).toHaveBeenCalledWith([REP_ID]);
    const repWorkspace = result?.workspaces.find(
      (w) => w.type === 'company' && w.companyId === REP_ID
    );
    expect(repWorkspace).toMatchObject({
      companyId: REP_ID,
      via: 'representation',
      name: 'Represented Co',
    });
  });

  it('drops a representation row lacking scope="org" or PARTICIPATE', async () => {
    mockFindActiveForActor.mockResolvedValue([
      { scope: 'request', capabilities: ['participate'], onBehalfOfCompanyId: 'rep-a' },
      { scope: 'org', capabilities: ['manage_requests'], onBehalfOfCompanyId: 'rep-b' },
    ]);
    const result = await deriveWorkspacesForUser(USER_ID);
    expect(mockFindSummariesByIds).not.toHaveBeenCalled();
    const companyIds = (result?.workspaces ?? [])
      .filter((w) => w.type === 'company')
      .map((w) => (w.type === 'company' ? w.companyId : null));
    expect(companyIds).not.toContain('rep-a');
    expect(companyIds).not.toContain('rep-b');
  });

  it('findActiveForActor receives a server-derived Date, not a caller-supplied one', async () => {
    const before = Date.now();
    await deriveWorkspacesForUser(USER_ID);
    const after = Date.now();
    const [, now] = mockFindActiveForActor.mock.calls[0] as [string, Date];
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
  });

  it('explicit projection: no billingEmail reaches the derived output', async () => {
    const result = await deriveWorkspacesForUser(USER_ID);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('billingEmail');
    expect(serialized).not.toContain('billing@secret.test');
  });

  it('an approved expert profile (row AND approvedAt) holds the full expert workspace', async () => {
    mockFindForSessionSync.mockResolvedValue(
      sessionSyncUser({ expertProfileId: 'expert-1', expertApprovedAt: new Date('2025-01-01') })
    );
    const result = await deriveWorkspacesForUser(USER_ID);
    expect(result?.workspaces.find((w) => w.type === 'expert')).toMatchObject({
      agencySide: false,
    });
  });

  it('a profile that is not yet approved, with no agency, holds no expert workspace', async () => {
    mockFindForSessionSync.mockResolvedValue(
      sessionSyncUser({ expertProfileId: 'expert-1', expertApprovedAt: null })
    );
    const result = await deriveWorkspacesForUser(USER_ID);
    expect(result?.workspaces.some((w) => w.type === 'expert')).toBe(false);
    expect(mockGetExpertStanding).not.toHaveBeenCalled();
  });

  describe('BAL-699 — the agency side of the expert workspace', () => {
    const AGENCY_ID = 'agency-1';
    const expertWorkspaceOf = (
      result: Awaited<ReturnType<typeof deriveWorkspacesForUser>>
    ): unknown => result?.workspaces.find((w) => w.type === 'expert');

    it('a member with no expert profile and a live agency membership holds the agency side', async () => {
      mockListLiveAgencyIds.mockResolvedValue([AGENCY_ID]);

      const result = await deriveWorkspacesForUser(USER_ID);

      expect(expertWorkspaceOf(result)).toMatchObject({ key: 'expert', agencySide: true });
      expect(mockGetMemberRole).not.toHaveBeenCalled();
      expect(mockGetExpertStanding).not.toHaveBeenCalled();
    });

    it('no profile and no membership holds nothing', async () => {
      const result = await deriveWorkspacesForUser(USER_ID);
      expect(expertWorkspaceOf(result)).toBeUndefined();
    });

    it('an approved expert is not asked about agencies for the decision', async () => {
      mockFindForSessionSync.mockResolvedValue(
        sessionSyncUser({ expertProfileId: 'expert-1', expertApprovedAt: new Date('2025-01-01') })
      );
      mockListLiveAgencyIds.mockResolvedValue([AGENCY_ID]);

      const result = await deriveWorkspacesForUser(USER_ID);

      expect(expertWorkspaceOf(result)).toMatchObject({ agencySide: false });
      expect(mockGetExpertStanding).not.toHaveBeenCalled();
    });

    describe('an application in review', () => {
      beforeEach(() => {
        mockFindForSessionSync.mockResolvedValue(
          sessionSyncUser({ expertProfileId: 'expert-1', expertApprovedAt: null })
        );
        mockListLiveAgencyIds.mockResolvedValue([AGENCY_ID, 'agency-2']);
      });

      it('an owner or admin of a non-solo agency holds the agency side', async () => {
        mockGetMemberRole.mockResolvedValue('owner');

        const result = await deriveWorkspacesForUser(USER_ID);

        expect(expertWorkspaceOf(result)).toMatchObject({ key: 'expert', agencySide: true });
        // With no linked agency on the profile, the OLDEST membership is the one consulted.
        expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, USER_ID);
        expect(mockGetExpertStanding).toHaveBeenCalledWith(AGENCY_ID);
      });

      it("consults the agency the viewer's profile links, as every other agency read does", async () => {
        mockFindProfileById.mockResolvedValue({ id: 'expert-1', agencyId: 'agency-2' });
        mockGetMemberRole.mockResolvedValue('admin');

        const result = await deriveWorkspacesForUser(USER_ID);

        expect(mockFindProfileById).toHaveBeenCalledWith('expert-1');
        expect(mockGetMemberRole).toHaveBeenCalledWith('agency', 'agency-2', USER_ID);
        expect(mockGetExpertStanding).toHaveBeenCalledWith('agency-2');
        expect(expertWorkspaceOf(result)).toMatchObject({ agencySide: true });
      });

      it('a pending solo applicant (agency of one, consulting) stays out', async () => {
        mockGetMemberRole.mockResolvedValue('owner');
        mockGetExpertStanding.mockResolvedValue({ liveMemberCount: 1, consultingMemberCount: 1 });

        const result = await deriveWorkspacesForUser(USER_ID);

        expect(expertWorkspaceOf(result)).toBeUndefined();
      });

      it('a pending base member of an agency stays out, without reading the agency standing', async () => {
        mockGetMemberRole.mockResolvedValue('expert');

        const result = await deriveWorkspacesForUser(USER_ID);

        expect(expertWorkspaceOf(result)).toBeUndefined();
        expect(mockGetExpertStanding).not.toHaveBeenCalled();
      });

      it('a profile with no agency membership stays out', async () => {
        mockListLiveAgencyIds.mockResolvedValue([]);

        const result = await deriveWorkspacesForUser(USER_ID);

        expect(expertWorkspaceOf(result)).toBeUndefined();
        expect(mockGetMemberRole).not.toHaveBeenCalled();
      });
    });

    it('a vanished user row holds nothing even with a stale membership', async () => {
      mockFindForSessionSync.mockResolvedValue(null);
      mockListLiveAgencyIds.mockResolvedValue([AGENCY_ID]);

      const result = await deriveWorkspacesForUser(USER_ID);

      expect(expertWorkspaceOf(result)).toBeUndefined();
    });

    it('a failed agency read propagates instead of failing open', async () => {
      mockListLiveAgencyIds.mockRejectedValue(new Error('db down'));
      await expect(deriveWorkspacesForUser(USER_ID)).rejects.toThrow('db down');
    });
  });

  it('returns null when findForSessionSync resolves null (user vanished) and there is no membership', async () => {
    mockFindForSessionSync.mockResolvedValue(null);
    mockFindWithCompany.mockResolvedValue(undefined);
    mockListCapabilityEligibleCompanies.mockResolvedValue([]);
    const result = await deriveWorkspacesForUser(USER_ID);
    expect(result).toBeNull();
  });

  it('passes the stored activeMode/activeCompanyId through to the derivation', async () => {
    mockFindForSessionSync.mockResolvedValue(
      sessionSyncUser({ activeMode: 'client', activeCompanyId: PERSONAL_ID })
    );
    const result = await deriveWorkspacesForUser(USER_ID);
    expect(result?.activeWorkspace).toMatchObject({ companyId: PERSONAL_ID });
  });
});
