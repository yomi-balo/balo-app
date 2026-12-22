import { describe, it, expect, vi, beforeEach } from 'vitest';

const MEETING_ID = 'a0000000-0000-4000-8000-000000000001';
const USER_ID = 'b0000000-0000-4000-8000-000000000002';
const COMPANY_ID = 'c0000000-0000-4000-8000-000000000003';
const PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';
const ENGAGEMENT_ID = 'e0000000-0000-4000-8000-000000000005';
const NOW = new Date('2026-08-12T12:00:00Z');

vi.mock('server-only', () => ({}));

const m = {
  listFiles: vi.fn(),
  listRecordings: vi.fn(),
  listActionItems: vi.fn(),
  findTranscript: vi.fn(),
  findSession: vi.fn(),
  findCompany: vi.fn(),
  findProfile: vi.fn(),
  findCase: vi.fn(),
  findEngagement: vi.fn(),
  listSiblings: vi.fn(),
  findArtifact: vi.fn(),
  findUser: vi.fn(),
  findNames: vi.fn(),
  findAgency: vi.fn(),
  findRequest: vi.fn(),
  findRelationship: vi.fn(),
  findLiveReview: vi.fn(),
  presenceFacts: vi.fn(),
};

vi.mock('@balo/db', () => ({
  isTwoSidedParty: (party: unknown) => party === 'client' || party === 'expert',
  meetingFilesRepository: { listByMeeting: (...a: unknown[]) => m.listFiles(...a) },
  meetingRecordingsRepository: { listByMeeting: (...a: unknown[]) => m.listRecordings(...a) },
  meetingPresenceRepository: {
    factsByMeetingIds: (...a: unknown[]) => m.presenceFacts(...a),
  },
  actionItemsRepository: { listByMeeting: (...a: unknown[]) => m.listActionItems(...a) },
  transcriptsRepository: { findByMeetingId: (...a: unknown[]) => m.findTranscript(...a) },
  creditSessionsRepository: { findIdByMeetingId: (...a: unknown[]) => m.findSession(...a) },
  companiesRepository: { findNameById: (...a: unknown[]) => m.findCompany(...a) },
  expertsRepository: { findDisplayProfileById: (...a: unknown[]) => m.findProfile(...a) },
  reviewsRepository: { findLive: (...a: unknown[]) => m.findLiveReview(...a) },
  caseEngagementsRepository: { findByEngagementId: (...a: unknown[]) => m.findCase(...a) },
  engagementsRepository: { findById: (...a: unknown[]) => m.findEngagement(...a) },
  meetingContextsRepository: { listMeetingsForContext: (...a: unknown[]) => m.listSiblings(...a) },
  transcriptArtifactsRepository: {
    findByTranscriptAndKind: (...a: unknown[]) => m.findArtifact(...a),
  },
  usersRepository: {
    findDisplayById: (...a: unknown[]) => m.findUser(...a),
    findNamesByIds: (...a: unknown[]) => m.findNames(...a),
  },
  agenciesRepository: { getSummaryById: (...a: unknown[]) => m.findAgency(...a) },
  projectRequestsRepository: { findById: (...a: unknown[]) => m.findRequest(...a) },
  requestExpertRelationshipsRepository: {
    findRetainedById: (...a: unknown[]) => m.findRelationship(...a),
  },
}));

const mockMayToggle = vi.fn();
vi.mock('@/lib/cases/may-toggle-case-action-items', () => ({
  mayToggleCaseActionItems: (...a: unknown[]) => mockMayToggle(...a),
}));

const mockFetchMoneyBlock = vi.fn();
vi.mock('@/lib/api/session-money-block', () => ({
  fetchSessionMoneyBlock: (...a: unknown[]) => mockFetchMoneyBlock(...a),
}));

const mockSignedThumbnailUrl = vi.fn();
vi.mock('@/lib/mux/playback', () => ({
  signedThumbnailUrl: (...a: unknown[]) => mockSignedThumbnailUrl(...a),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/meetings/resolve-recap-access', () => ({
  resolveRecapAccess: (...a: unknown[]) => mockResolveAccess(...a),
}));

const mockReadRatingCard = vi.fn();
vi.mock('@/lib/reviews/read-rating-card', () => ({
  readRatingCard: (...a: unknown[]) => mockReadRatingCard(...a),
}));

import { log } from '@/lib/logging';
import { buildReviewCaptureSeeds } from '@/test/fixtures/review-capture-seeds';
import { loadRecap } from './load-recap';

const MEETING = {
  id: MEETING_ID,
  status: 'ended',
  outcome: 'completed',
  scheduledStart: new Date('2026-07-29T04:00:00Z'),
  startedAt: new Date('2026-07-29T04:14:00Z'),
  endedAt: new Date('2026-07-29T04:59:00Z'),
  dailyRoomName: 'room-secret',
  joinUrl: 'https://daily.co/room-secret',
};

const CASE_ACCESS = {
  lens: 'client',
  meeting: MEETING,
  subject: { contextType: 'case', contextId: ENGAGEMENT_ID },
  companyId: COMPANY_ID,
  expertProfileId: PROFILE_ID,
};

/**
 * The fixture deliberately seeds the columns a BARE relational hydrate would return, so the
 * concealment assertions cannot pass vacuously. `rateCents` is the load-bearing one: it is the
 * UN-MARKED-UP consultant rate, and the client lens already carries the all-in charge, so
 * exposing it would hand the client the Balo margin.
 */
const FAT_PROFILE = {
  userId: 'u-expert',
  agencyId: null,
  type: 'freelancer',
  headline: 'Salesforce CPQ specialist',
  publicProfileUsername: 'amara',
  rateCents: 33_700,
  stripeConnectId: 'acct_secret_connect',
};

const AGENCY_PROFILE = {
  userId: 'u-expert',
  agencyId: 'agency-1',
  type: 'agency',
  headline: null,
  publicProfileUsername: null,
};

const FAT_USER = {
  firstName: 'Amara',
  lastName: 'Okafor',
  avatarUrl: null,
  email: 'amara@cloudpeak.example',
  workosId: 'user_secret',
};

const OPEN_CASE = {
  engagementId: ENGAGEMENT_ID,
  deliveringAgencyId: 'agency-1',
  title: 'Flow interview loop',
  closedAt: null,
  closeReason: null,
  resolutionRequestedAt: null,
  resolutionRequestedByUserId: null,
};

/**
 * ⚠ THE UNPROJECTED `credit_sessions` ROW — what `findIdByMeetingId` would hand back if its
 * `.select({ id })` were ever widened to a bare `.select()`. Seeded ONLY into the concealment
 * test: every other assertion here wants the projected `{ id }` the repository really returns.
 * Without a fat row anywhere, the JSON.stringify concealment assertions would pass on a payload
 * that never had anything to leak.
 */
const FAT_SESSION = {
  id: 'sess-1',
  walletId: 'wal-1',
  status: 'ended',
  baloFeeBps: 2500,
  expertRateMinorPerMinute: 41_250,
  expertAccruedMinor: 123_456,
  clientRateMinorPerMinute: 51_562,
  stripePaymentIntentId: 'pi_secret_intent',
};

interface RecapMockSeed {
  profile?: unknown;
  user?: unknown;
  names?: unknown[];
  agency?: unknown;
}

/**
 * ONE seed for every `beforeEach` in this file. Hoisted because the two blocks below had
 * drifted into near-identical 14-line copies — close enough to SonarJS's S4144 threshold that
 * one more shared line would have tripped the duplication gate.
 */
function seedRecapMocks(seed: RecapMockSeed = {}): void {
  vi.clearAllMocks();
  mockResolveAccess.mockResolvedValue(CASE_ACCESS);
  m.listFiles.mockResolvedValue([]);
  m.listRecordings.mockResolvedValue([]);
  m.listActionItems.mockResolvedValue([]);
  m.findTranscript.mockResolvedValue(undefined);
  m.findSession.mockResolvedValue(undefined);
  m.findCompany.mockResolvedValue({ id: COMPANY_ID, name: 'Northwind Industrial' });
  m.findProfile.mockResolvedValue(seed.profile ?? FAT_PROFILE);
  m.findCase.mockResolvedValue(OPEN_CASE);
  m.findEngagement.mockResolvedValue(undefined);
  m.listSiblings.mockResolvedValue([MEETING]);
  m.findArtifact.mockResolvedValue(undefined);
  m.findUser.mockResolvedValue(seed.user ?? FAT_USER);
  m.findNames.mockResolvedValue(seed.names ?? []);
  m.findAgency.mockResolvedValue(seed.agency);
  m.findLiveReview.mockResolvedValue(undefined);
  m.presenceFacts.mockResolvedValue(new Map());
  mockFetchMoneyBlock.mockResolvedValue(null);
  mockReadRatingCard.mockResolvedValue(null);
  mockMayToggle.mockResolvedValue(true);
}

describe('loadRecap', () => {
  beforeEach(() => {
    seedRecapMocks();
  });

  it('returns null for every gate denial', async () => {
    mockResolveAccess.mockResolvedValue(null);
    await expect(loadRecap(MEETING_ID, USER_ID, NOW)).resolves.toBeNull();
    expect(m.listFiles).not.toHaveBeenCalled();
  });

  it('builds the CLIENT arm with a resolve field', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens).toBe('client');
    expect(view && 'resolve' in view).toBe(true);
  });

  it('builds the EXPERT arm WITHOUT any resolve field at all', async () => {
    mockResolveAccess.mockResolvedValue({ ...CASE_ACCESS, lens: 'expert' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens).toBe('expert');
    expect(view && 'resolve' in view).toBe(false);
  });

  it('NEVER lets a meeting row reach the view — no room name, no join URL', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    const serialised = JSON.stringify(view);
    expect(serialised).not.toContain('room-secret');
    expect(serialised).not.toContain('daily.co');
    expect(serialised).not.toContain('dailyRoomName');
  });

  it('NEVER lets the counterparty email or workosId reach the view', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    const serialised = JSON.stringify(view);
    expect(serialised).not.toContain('amara@cloudpeak.example');
    expect(serialised).not.toContain('user_secret');
    expect(serialised).not.toContain('@');
  });

  it('NEVER lets the UN-MARKED-UP expert rate or a vendor id reach the view', async () => {
    // A FAT session row is seeded on purpose: `findIdByMeetingId` projects to `{ id }`, so
    // without this the concealment assertions would run against a payload that never held a
    // margin figure to leak. A widened `.select()` upstream, or a `...session` spread here,
    // must fail LOUDLY on this test.
    m.findSession.mockResolvedValue(FAT_SESSION);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    const serialised = JSON.stringify(view);
    // `expert_profiles.rate_cents` is the consultant's own rate BEFORE the Balo markup. The
    // client lens already carries `money.block.amountAudMinor` (the all-in charge), so a
    // payload holding both is the Balo margin, published to the client.
    expect(serialised).not.toContain('33700');
    expect(serialised).not.toContain('rateCents');
    expect(serialised).not.toContain('acct_secret_connect');
    expect(serialised).not.toContain('stripeConnectId');
    expect(serialised).not.toContain('cro_secret');
    // The SAME rule on the money row: `balo_fee_bps` IS the literal margin,
    // `expert_rate_minor_per_minute` is the un-marked-up expert rate, and the payment intent is
    // a vendor id. None of them may cross to the client lens.
    expect(serialised).not.toContain('baloFeeBps');
    expect(serialised).not.toContain('expertRateMinorPerMinute');
    expect(serialised).not.toContain('expertAccruedMinor');
    expect(serialised).not.toContain('41250');
    expect(serialised).not.toContain('123456');
    expect(serialised).not.toContain('pi_secret_intent');
    // …and the money block itself is unchanged: the id is still what the api is asked about.
    expect(mockFetchMoneyBlock).toHaveBeenCalledWith('sess-1');
  });

  it('BAL-440 — carries an empty recordings array for a meeting with no recording rows', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.recordings).toEqual([]);
    expect(m.listRecordings).toHaveBeenCalledWith(MEETING_ID);
  });

  it('BAL-440 — maps a single ready row with a minted poster', async () => {
    mockSignedThumbnailUrl.mockResolvedValue('https://image.mux.example/thumb.jpg?token=t');
    m.listRecordings.mockResolvedValue([
      {
        id: 'rec-1',
        meetingId: MEETING_ID,
        status: 'ready',
        dailyRecordingId: 'daily-1',
        muxAssetId: 'asset-1',
        muxPlaybackId: 'pb_1',
        failedStage: null,
        failureReason: null,
        startedAt: new Date('2026-07-29T04:14:00Z'),
        captureEndedAt: new Date('2026-07-29T04:58:00Z'),
        durationSeconds: 2640,
        readyAt: new Date('2026-07-29T04:59:00Z'),
        sourceDeletedAt: null,
        createdAt: new Date('2026-07-29T04:14:00Z'),
        updatedAt: new Date('2026-07-29T04:59:00Z'),
        deletedAt: null,
      },
    ]);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.recordings).toHaveLength(1);
    expect(view?.recordings[0]?.posterUrl).toBe('https://image.mux.example/thumb.jpg?token=t');
    expect(view?.recordings[0]?.recording.status).toBe('ready');
  });

  it('BAL-440 — NEVER lets a concealed recording column reach the view', async () => {
    m.listRecordings.mockResolvedValue([
      {
        id: 'rec-1',
        meetingId: MEETING_ID,
        status: 'failed',
        dailyRecordingId: 'daily-SECRET',
        muxAssetId: 'asset-SECRET',
        muxPlaybackId: null,
        failedStage: 'mux_ingest',
        failureReason: 'SECRET-REASON',
        startedAt: null,
        captureEndedAt: new Date('2026-07-29T04:58:00Z'),
        durationSeconds: null,
        readyAt: null,
        sourceDeletedAt: null,
        createdAt: new Date('2026-07-29T04:14:00Z'),
        updatedAt: new Date('2026-07-29T04:59:00Z'),
        deletedAt: null,
      },
    ]);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    const serialised = JSON.stringify(view);
    expect(serialised).not.toContain('daily-SECRET');
    expect(serialised).not.toContain('asset-SECRET');
    expect(serialised).not.toContain('SECRET-REASON');
    expect(serialised).not.toContain('mux_ingest');
  });

  it('computes the duration from the two stamps', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.header.durationMinutes).toBe(45);
  });

  it('OMITS the duration when either stamp is missing — never a bare zero', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, endedAt: null },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.header.durationMinutes).toBeNull();
  });

  it("renders Rule M's ABSENT branch when no credit session exists", async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toEqual({ kind: 'absent' });
    expect(mockFetchMoneyBlock).not.toHaveBeenCalled();
  });

  it('fetches the fee-concealed block when a session row exists', async () => {
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    mockFetchMoneyBlock.mockResolvedValue({
      lens: 'client',
      state: 'pending',
      sessionId: 'sess-1',
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(mockFetchMoneyBlock).toHaveBeenCalledWith('sess-1');
    expect(view?.money).toMatchObject({ kind: 'session' });
  });

  it("degrades a money-block fetch failure to the fragment's own null fallback", async () => {
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    mockFetchMoneyBlock.mockRejectedValue(new Error('api down'));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toEqual({
      kind: 'session',
      block: null,
      elapsedMinutes: 45,
      clientSideEverPresent: null,
    });
  });

  it('carries NO money at all on a non-case context', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_kickoff', contextId: ENGAGEMENT_ID },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toBeNull();
    expect(m.findSession).not.toHaveBeenCalled();
  });

  it('names the engagement pin, not the expert profile, on an engagement-grain non-case meeting', async () => {
    m.findProfile.mockResolvedValue({ ...AGENCY_PROFILE, agencyId: 'agency-profile-b' });
    m.findEngagement.mockResolvedValue({ id: ENGAGEMENT_ID, deliveringAgencyId: 'agency-pin-a' });
    for (const contextType of [
      'project_kickoff',
      'project_call',
      'package_session',
      'retainer_checkin',
    ]) {
      m.findAgency.mockClear();
      mockResolveAccess.mockResolvedValue({
        ...CASE_ACCESS,
        subject: { contextType, contextId: ENGAGEMENT_ID },
      });
      await loadRecap(MEETING_ID, USER_ID, NOW);
      expect(m.findEngagement, contextType).toHaveBeenCalledWith(ENGAGEMENT_ID);
      expect(m.findAgency, contextType).toHaveBeenCalledWith('agency-pin-a');
      expect(m.findAgency, contextType).not.toHaveBeenCalledWith('agency-profile-b');
    }
  });

  it('keeps the expert profile agency on a request-grain meeting and reads no engagement', async () => {
    m.findProfile.mockResolvedValue({ ...AGENCY_PROFILE, agencyId: 'agency-profile-b' });
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_discovery', contextId: 'req-1' },
    });
    m.findRequest.mockResolvedValue({ title: 'Migrate the CPQ stack' });
    await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(m.findEngagement).not.toHaveBeenCalled();
    expect(m.findAgency).toHaveBeenCalledWith('agency-profile-b');
  });

  it('renders the ordinal line only for a case', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.party.ordinalLine).toBe('1st consultation on this case');

    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'package_session', contextId: ENGAGEMENT_ID },
    });
    const other = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(other?.party.ordinalLine).toBeNull();
  });

  it('renders the CLIENT-lens party card around the EXPERT', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.party.name).toBe('Amara Okafor');
    expect(view?.party.headline).toBe('Salesforce CPQ specialist');
    expect(view?.party.profileHref).toBe('/experts/amara');
  });

  it('OMITS the profile href when the public profile does not resolve', async () => {
    m.findProfile.mockResolvedValue({
      userId: 'u-expert',
      agencyId: null,
      type: 'freelancer',
      headline: null,
      publicProfileUsername: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.party.profileHref).toBeNull();
  });

  it('renders the EXPERT-lens party card around the client COMPANY, with no CTA', async () => {
    mockResolveAccess.mockResolvedValue({ ...CASE_ACCESS, lens: 'expert' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.party.name).toBe('Northwind Industrial');
    expect(view?.party.profileHref).toBeNull();
    expect(view?.party.headline).toBeNull();
  });
});

describe('loadRecap — resolve prompt, artefacts and status', () => {
  beforeEach(() => {
    seedRecapMocks({
      profile: AGENCY_PROFILE,
      user: { firstName: 'Amara', lastName: 'Okafor', avatarUrl: null },
      names: [{ id: 'u-expert', firstName: 'Amara', lastName: 'Okafor' }],
      agency: { id: 'agency-1', name: 'CloudPeak', memberCount: 4 },
    });
  });

  it('OFFERS the resolve prompt on an open case with no pending request', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.variant).toBe('offered');
  });

  it('switches to the REQUESTED variant, attributing the person @ agency', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: null,
      closeReason: null,
      resolutionRequestedAt: new Date('2026-08-01T00:00:00Z'),
      resolutionRequestedByUserId: 'u-expert',
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.variant).toBe('requested');
    expect(view?.lens === 'client' && view.resolve.requesterLabel).toBe('Amara Okafor @ CloudPeak');
  });

  it('keeps the wrap-up slot alive once the case is CLOSED, as the success state', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.variant).toBe('none');
  });

  it('promises NO review email for a CLOSED resolved case with no held consultation', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    // Default seed: readRatingCard resolves null — the case-surface close needs no held
    // consultation, so the case-surface "Mark resolved" never minted a token here either.
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved).toEqual({
      reviewLinkSent: false,
      rating: null,
    });
  });

  it('sends the review link for a CONSULTED, not-yet-reviewed resolved case', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    mockReadRatingCard.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      state: { kind: 'none' },
      existingBody: null,
      capture: buildReviewCaptureSeeds(),
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved?.reviewLinkSent).toBe(true);
  });

  it('promises NO review email when this reviewer already rated this expert', async () => {
    m.findLiveReview.mockResolvedValue({ id: 'rev-1' });
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    // `resolveReviewAsk` SKIPS the token in exactly this case, so the copy must not promise one.
    expect(view?.lens === 'client' && view.resolve.resolved).toEqual({
      reviewLinkSent: false,
      rating: null,
    });
    expect(view?.lens === 'client' && view.resolve.reviewWillBeAsked).toBe(false);
  });

  it('promises NO review email for an AUTO-INACTIVE close - no token is minted at all', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'auto_inactive',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved).toEqual({
      reviewLinkSent: false,
      rating: null,
    });
  });

  it('carries NO resolved state while the case is still open', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved).toBeNull();
  });

  it('offers NOTHING once the case is closed, and states the closed note', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.variant).toBe('none');
    expect(view?.header.status.label).toBe('Resolved');
    expect(view?.header.closedNote).toContain('Everything here stays available');
  });

  it('states the auto-inactive close differently, and never as resolved', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'auto_inactive',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.header.status.label).toBe('Closed — inactive');
    expect(view?.header.closedNote).toBe(
      'Closed automatically after 30 days with no consultations, bookings or messages. Everything stays available.'
    );
  });

  it('gives NO rating card for a CLOSED resolved case with no held consultation', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    mockReadRatingCard.mockResolvedValue(null);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved?.rating).toBeNull();
    expect(mockReadRatingCard).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      viewerUserId: USER_ID,
      requireHeldConsultation: true,
      now: NOW,
    });
  });

  it('gives NO rating card for an AUTO-INACTIVE close with no held consultation', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'auto_inactive',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    mockReadRatingCard.mockResolvedValue(null);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved?.rating).toBeNull();
    expect(mockReadRatingCard).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      viewerUserId: USER_ID,
      requireHeldConsultation: true,
      now: NOW,
    });
  });

  it('carries the rating view through once the case is closed and consulted', async () => {
    const rating = {
      engagementId: ENGAGEMENT_ID,
      state: { kind: 'none' },
      existingBody: null,
      capture: buildReviewCaptureSeeds(),
    };
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    mockReadRatingCard.mockResolvedValue(rating);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved?.rating).toEqual(rating);
  });

  it('never calls readRatingCard while the case is still OPEN', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.resolved).toBeNull();
    expect(mockReadRatingCard).not.toHaveBeenCalled();
  });

  it('never calls readRatingCard on the EXPERT lens', async () => {
    m.findCase.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      deliveringAgencyId: 'agency-1',
      title: 'Flow interview loop',
      closedAt: new Date('2026-07-30T00:00:00Z'),
      closeReason: 'resolved',
      resolutionRequestedAt: null,
      resolutionRequestedByUserId: null,
    });
    mockResolveAccess.mockResolvedValue({ ...CASE_ACCESS, lens: 'expert' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view && 'resolve' in view).toBe(false);
    expect(mockReadRatingCard).not.toHaveBeenCalled();
  });

  it('offers NOTHING on a non-case context', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'retainer_checkin', contextId: ENGAGEMENT_ID },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens === 'client' && view.resolve.variant).toBe('none');
  });

  it('renders READY artefacts and a Completed chip when both artefacts have content', async () => {
    m.findTranscript.mockResolvedValue({ id: 't1', status: 'ready' });
    m.findArtifact.mockImplementation(async (_id: string, kind: string) => ({
      content: kind === 'summary' ? 'We agreed to rebuild.' : 'Amara: hello.',
    }));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.artifacts.summary.state).toBe('ready');
    expect(view?.state).toBe('ready');
    expect(view?.header.status.label).toBe('Completed');
  });

  it('renders a Wrapping up chip while the pipeline is still processing', async () => {
    m.findTranscript.mockResolvedValue({ id: 't1', status: 'processing' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.state).toBe('processing');
    expect(view?.header.status.label).toBe('Wrapping up');
  });

  it('renders the ABSENT branch once the pipeline grace window has passed', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.state).toBe('artifacts_absent');
    expect(view?.artifacts.collapsed).toBe(true);
  });

  it('renders PROCESSING inside the grace window right after the meeting ends', async () => {
    const justAfter = new Date(MEETING.endedAt.getTime() + 60_000);
    const view = await loadRecap(MEETING_ID, USER_ID, justAfter);
    expect(view?.state).toBe('processing');
  });

  it('renders the not-held panel and a didn’t-take-place chip for a no-show', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, outcome: 'no_show_client' },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.state).toBe('not_held');
    expect(view?.header.status.label).toBe("Didn't take place");
    expect(view?.notHeld?.body).toBe('Amara Okafor @ CloudPeak joined and waited.');
  });

  it('renders the not-held panel and a didn’t-take-place chip for venue_unavailable — never Completed', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, outcome: 'venue_unavailable' },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.state).toBe('not_held');
    expect(view?.header.status.label).toBe("Didn't take place");
    expect(view?.header.status.label).not.toBe('Completed');
    expect(view?.header.status.label).not.toBe('Wrapping up');
    expect(view?.notHeld?.reason).toBe('venue_unavailable');
    // Presence is read only on `missed_call` — a `venue_unavailable` meeting reads no presence.
    expect(m.presenceFacts).not.toHaveBeenCalled();
  });

  it('renders the cancelled arm', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, status: 'cancelled', outcome: null },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.state).toBe('cancelled');
    expect(view?.header.status.label).toBe('Cancelled');
    // A cancelled meeting DID reach a terminal state, so it renders - as the R11 not-held panel.
    expect(view?.notHeld?.reason).toBe('cancelled');
  });

  /**
   * THE READ GATE DOES NOT DISCHARGE LIFECYCLE, so a participant can open this URL before the
   * call. Without an explicit arm the page rendered a green "Completed" chip over a FUTURE
   * date, "No consultation charge for this one", "This call wasn't written up" and a resolve
   * offer for a consultation nobody has had.
   */
  it.each(['scheduled', 'waiting_for_participants', 'in_progress'] as const)(
    'returns null for a %s meeting - a recap of a call that has not happened is not a recap',
    async (status) => {
      mockResolveAccess.mockResolvedValue({
        ...CASE_ACCESS,
        meeting: {
          ...MEETING,
          status,
          outcome: null,
          startedAt: null,
          endedAt: null,
          scheduledStart: new Date('2026-09-01T04:00:00Z'),
        },
      });
      await expect(loadRecap(MEETING_ID, USER_ID, NOW)).resolves.toBeNull();
      // And it costs NOTHING: the guard sits above every read.
      expect(m.listFiles).not.toHaveBeenCalled();
      expect(m.findTranscript).not.toHaveBeenCalled();
    }
  );

  it('⚠ returns null for a `no_answer` meeting opened by URL - an unanswered Call now ring was never a consultation', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, status: 'ended', outcome: 'no_answer', startedAt: null },
    });
    await expect(loadRecap(MEETING_ID, USER_ID, NOW)).resolves.toBeNull();
    expect(m.listFiles).not.toHaveBeenCalled();
    expect(m.findTranscript).not.toHaveBeenCalled();
  });

  it('numbers the consultation without counting a `no_answer` sibling, as the case page does', async () => {
    m.listSiblings.mockResolvedValue([
      {
        ...MEETING,
        id: 'unanswered-ring',
        outcome: 'no_answer',
        startedAt: null,
        scheduledStart: new Date('2026-07-28T04:00:00Z'),
      },
      MEETING,
    ]);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.party.ordinalLine).toBe('1st consultation on this case');
  });

  it('never renders a FUTURE date under a Completed chip', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: {
        ...MEETING,
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        endedAt: null,
        scheduledStart: new Date('2026-09-01T04:00:00Z'),
      },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view).toBeNull();
  });

  it('RENDERS an ended meeting - the guard is not swallowing the happy path', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view).not.toBeNull();
    expect(view?.header.status.label).toBe('Completed');
  });

  it('builds the action-items panel ONLY for engagement-grain contexts, with no add/edit surface', async () => {
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    // Add / assign / edit / remove gate through `projectEngagementsRepository.findWithMilestones`,
    // which filters engagement_type = 'project' - so a CASE id can never resolve there.
    expect(view?.actionItems?.canWrite).toBe(false);
    expect(view?.actionItems?.engagementId).toBe(ENGAGEMENT_ID);

    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'request_interaction', contextId: 'rel-1' },
    });
    m.findRelationship.mockResolvedValue({ projectRequestId: 'req-1' });
    m.findRequest.mockResolvedValue({ title: 'Intro about CPQ' });
    const requestView = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(requestView?.actionItems).toBeNull();
    // The retained read, so a past call on a handed-over track keeps the request's title.
    expect(m.findRelationship).toHaveBeenCalledWith('rel-1');
    expect(requestView?.header.title).toBe('Intro about CPQ');
    expect(requestView?.header.eyebrow).toBe('Intro call');
  });

  it('treats a project call as engagement-grain: action items on the engagement, fallback title "Call"', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_call', contextId: ENGAGEMENT_ID },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.actionItems?.engagementId).toBe(ENGAGEMENT_ID);
    expect(view?.header.title).toBe('Call');
    expect(view?.header.eyebrow).toBe('Project call');
    expect(view?.money).toBeNull();
  });

  describe('the done toggle on a case recap', () => {
    const ITEM = {
      id: 'ai-1',
      body: 'Send the plan',
      status: 'open',
      assigneeParty: null,
      dueAt: null,
    };

    it('is live (case grain) on an OPEN case when the viewer holds the act right', async () => {
      m.listActionItems.mockResolvedValue([ITEM]);
      const view = await loadRecap(MEETING_ID, USER_ID, NOW);
      expect(view?.actionItems?.toggleGrain).toBe('case');
      expect(mockMayToggle).toHaveBeenCalledWith(
        { id: USER_ID },
        { lens: 'client', engagementId: ENGAGEMENT_ID, companyId: COMPANY_ID }
      );
    });

    it('honours a false act-right answer', async () => {
      m.listActionItems.mockResolvedValue([ITEM]);
      mockMayToggle.mockResolvedValue(false);
      const view = await loadRecap(MEETING_ID, USER_ID, NOW);
      expect(view?.actionItems?.toggleGrain).toBeNull();
    });

    it('is off on a CLOSED case and resolves no act-right read', async () => {
      m.listActionItems.mockResolvedValue([ITEM]);
      m.findCase.mockResolvedValue({ ...OPEN_CASE, closedAt: new Date('2026-07-30T00:00:00Z') });
      const view = await loadRecap(MEETING_ID, USER_ID, NOW);
      expect(view?.actionItems?.toggleGrain).toBeNull();
      expect(mockMayToggle).not.toHaveBeenCalled();
    });

    it('resolves no act-right read when the meeting has no items', async () => {
      const view = await loadRecap(MEETING_ID, USER_ID, NOW);
      expect(view?.actionItems?.toggleGrain).toBeNull();
      expect(mockMayToggle).not.toHaveBeenCalled();
    });
  });

  it('titles a project_discovery from its request', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_discovery', contextId: 'req-1' },
    });
    m.findRequest.mockResolvedValue({ title: 'Migrate the CPQ stack' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.header.title).toBe('Migrate the CPQ stack');
  });

  it('falls back to a humane title when the subject read comes back empty', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_discovery', contextId: 'req-1' },
    });
    m.findRequest.mockResolvedValue(undefined);
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.header.title).toBe('Discovery call');
  });
});

/**
 * `summarisePresence` output for a meeting — the shape `factsByMeetingIds` maps each id to. The
 * instants are DISTINCTIVE so the concealment test below can prove none of them is composed.
 */
function presenceFacts(clientSideEverPresent: boolean): Map<string, unknown> {
  return new Map([
    [
      MEETING_ID,
      {
        expertEverPresent: false,
        expertOpen: false,
        clientSideEverPresent,
        anyOpen: false,
        lastLeftAt: clientSideEverPresent ? new Date('2031-01-02T03:04:05Z') : null,
        expertFirstJoinedAt: null,
      },
    ],
  ]);
}

/** An ended `missed_call` meeting: `started_at` is stamped on `in_progress` only, so it is null. */
const MISSED_CALL_MEETING = { ...MEETING, outcome: 'missed_call', startedAt: null };

const CLIENT_MISSED_CALL_BLOCK = {
  lens: 'client',
  state: 'finalized',
  sessionId: 'sess-1',
  durationMinutes: 0,
  amountAudMinor: 0,
  ratePerMinuteMinor: 333,
  settlementStatus: 'not_required',
  finalizationPath: 'presence',
  actualMinutes: 0,
  billingFloorApplied: false,
  billingFloorMinutes: 15,
  settlementShape: 'missed_call',
};

const NOBODY_JOINED_NOT_HELD = {
  reason: 'nobody_joined',
  headline: "This one didn't go ahead",
  body: 'Neither side joined this call.',
};

describe('loadRecap — missed_call reads client-side presence', () => {
  beforeEach(() => {
    seedRecapMocks({
      profile: AGENCY_PROFILE,
      user: { firstName: 'Amara', lastName: 'Okafor', avatarUrl: null },
      names: [{ id: 'u-expert', firstName: 'Amara', lastName: 'Okafor' }],
      agency: { id: 'agency-1', name: 'CloudPeak', memberCount: 4 },
    });
    mockResolveAccess.mockResolvedValue({ ...CASE_ACCESS, meeting: MISSED_CALL_MEETING });
  });

  it.each([
    ['ended', 'completed'],
    ['ended', 'no_show_client'],
    ['ended', null],
    ['cancelled', null],
  ] as const)('reads NO presence for a %s meeting with outcome %s', async (status, outcome) => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      meeting: { ...MEETING, status, outcome },
    });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    // The render happened — the missing call is not a short-circuit.
    expect(view).not.toBeNull();
    expect(m.listFiles).toHaveBeenCalledTimes(1);
    expect(m.presenceFacts).not.toHaveBeenCalled();
  });

  it('reads presence ONCE, for exactly this meeting, on a missed_call', async () => {
    m.presenceFacts.mockResolvedValue(presenceFacts(true));
    await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(m.presenceFacts).toHaveBeenCalledTimes(1);
    expect(m.presenceFacts).toHaveBeenCalledWith([MEETING_ID]);
  });

  it('names NOBODY on the client lens when nobody client-side ever joined', async () => {
    m.presenceFacts.mockResolvedValue(presenceFacts(false));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens).toBe('client');
    expect(view?.state).toBe('not_held');
    expect(view?.header.status.label).toBe("Didn't take place");
    expect(view?.notHeld).toEqual(NOBODY_JOINED_NOT_HELD);
  });

  it('names NOBODY on the expert lens when nobody client-side ever joined', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      lens: 'expert',
      meeting: MISSED_CALL_MEETING,
    });
    m.presenceFacts.mockResolvedValue(presenceFacts(false));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.lens).toBe('expert');
    expect(view?.notHeld).toEqual(NOBODY_JOINED_NOT_HELD);
  });

  it('keeps naming the expert on the client lens when the client side DID join', async () => {
    m.presenceFacts.mockResolvedValue(presenceFacts(true));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.notHeld?.body).toBe("Amara Okafor @ CloudPeak wasn't able to join.");
  });

  it('keeps the expert-lens body when the client side DID join', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      lens: 'expert',
      meeting: MISSED_CALL_MEETING,
    });
    m.presenceFacts.mockResolvedValue(presenceFacts(true));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.notHeld?.body).toBe("The call didn't start.");
  });

  it('FAILS SAFE to the copy naming the expert when the presence read throws, and logs it', async () => {
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    mockFetchMoneyBlock.mockResolvedValue(CLIENT_MISSED_CALL_BLOCK);
    m.presenceFacts.mockRejectedValue(new Error('presence db down'));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view).not.toBeNull();
    expect(view?.notHeld?.body).toBe("Amara Okafor @ CloudPeak wasn't able to join.");
    expect(view?.money).toEqual({
      kind: 'session',
      block: CLIENT_MISSED_CALL_BLOCK,
      elapsedMinutes: 0,
      clientSideEverPresent: null,
    });
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      'Recap presence read failed',
      expect.objectContaining({ meetingId: MEETING_ID, userId: USER_ID, error: 'presence db down' })
    );
  });

  it('treats a result WITHOUT this meeting as unknown, never as absent', async () => {
    m.presenceFacts.mockResolvedValue(new Map());
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.notHeld?.body).toBe("Amara Okafor @ CloudPeak wasn't able to join.");
  });

  it('hands the presence flag to the session money view', async () => {
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    mockFetchMoneyBlock.mockResolvedValue(CLIENT_MISSED_CALL_BLOCK);
    m.presenceFacts.mockResolvedValue(presenceFacts(false));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toEqual({
      kind: 'session',
      block: CLIENT_MISSED_CALL_BLOCK,
      elapsedMinutes: 0,
      clientSideEverPresent: false,
    });
  });

  it('carries an UNKNOWN presence flag on the money view for any outcome but missed_call', async () => {
    mockResolveAccess.mockResolvedValue(CASE_ACCESS);
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toEqual({
      kind: 'session',
      block: null,
      elapsedMinutes: 45,
      clientSideEverPresent: null,
    });
    expect(m.presenceFacts).not.toHaveBeenCalled();
  });

  it('reads presence WITHOUT a credit session — the absent money line and a neutral body', async () => {
    m.presenceFacts.mockResolvedValue(presenceFacts(false));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(m.findSession).toHaveBeenCalledTimes(1);
    expect(view?.money).toEqual({ kind: 'absent' });
    expect(view?.notHeld).toEqual(NOBODY_JOINED_NOT_HELD);
    expect(m.presenceFacts).toHaveBeenCalledWith([MEETING_ID]);
  });

  it('reads presence on a NON-case context too — every context renders the not-held panel', async () => {
    mockResolveAccess.mockResolvedValue({
      ...CASE_ACCESS,
      subject: { contextType: 'project_discovery', contextId: 'req-1' },
      meeting: MISSED_CALL_MEETING,
    });
    m.findRequest.mockResolvedValue({ title: 'Migrate the CPQ stack' });
    m.presenceFacts.mockResolvedValue(presenceFacts(false));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    expect(view?.money).toBeNull();
    expect(view?.notHeld).toEqual(NOBODY_JOINED_NOT_HELD);
    expect(m.presenceFacts).toHaveBeenCalledWith([MEETING_ID]);
  });

  it('NEVER lets a presence fact beyond the one boolean reach the view', async () => {
    m.findSession.mockResolvedValue({ id: 'sess-1' });
    mockFetchMoneyBlock.mockResolvedValue(CLIENT_MISSED_CALL_BLOCK);
    m.presenceFacts.mockResolvedValue(presenceFacts(true));
    const view = await loadRecap(MEETING_ID, USER_ID, NOW);
    const serialised = JSON.stringify(view);
    // The boolean itself IS carried — so this is not a payload that never saw presence.
    expect(view?.money).toMatchObject({ clientSideEverPresent: true });
    expect(serialised).not.toContain('2031');
    expect(serialised).not.toContain('lastLeftAt');
    expect(serialised).not.toContain('expertEverPresent');
    expect(serialised).not.toContain('anyOpen');
  });
});
