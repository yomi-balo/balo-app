import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DELIVERING_EXPERT_REFUSED_LOG, ENGAGEMENT_CAPABILITIES } from '@balo/shared/authz';

/**
 * BAL-421 — unit tests for the ENGAGEMENT-capability web seam (ADR-1046), mirroring the shape
 * of the sibling `platform.test.ts`.
 *
 * ⚠⚠ `@balo/shared/authz` IS REAL, EXACTLY AS IN `platform.test.ts` ("the pure map is REAL so
 * the allow/deny logic is exercised end-to-end through the seam"). Only the three repository
 * reads are mocked. That is what makes these tests capable of failing: if someone re-spelled
 * the holder rule inside `engagement.ts` — the one thing its docblock forbids — a mocked core
 * would keep this file green while the two apps silently disagreed about who may act.
 *
 * ⚠ THE ROLE MATRIX BELOW IS THE ACT AXIS, WHICH IS DELIBERATELY NARROWER THAN THE VISIBILITY
 * AXIS. Agency role `expert` is REFUSED here and ADMITTED by `actorHasExpertSideVisibility`
 * (pinned in `lib/cases/resolve-case-access.test.ts`). ADR-1046 §7 records both widths as
 * deliberate and permanent — a change that made these two files agree is the regression.
 */

const ENGAGEMENT_ID = 'e0000000-0000-4000-8000-000000000001';
const PROFILE_ID = 'p0000000-0000-4000-8000-000000000002';
const AGENCY_ID = 'a0000000-0000-4000-8000-000000000003';
const EXPERT_USER_ID = 'u0000000-0000-4000-8000-000000000004';
const COLLEAGUE_ID = 'u0000000-0000-4000-8000-000000000005';

vi.mock('server-only', () => ({}));

const mockFindEngagement = vi.fn();
const mockFindProfile = vi.fn();
const mockGetMemberRole = vi.fn();

vi.mock('@balo/db', () => ({
  engagementsRepository: { findById: (...a: unknown[]) => mockFindEngagement(...a) },
  expertsRepository: { findProfileById: (...a: unknown[]) => mockFindProfile(...a) },
  partyMembershipsRepository: { getMemberRole: (...a: unknown[]) => mockGetMemberRole(...a) },
}));

import {
  administersDeliveringAgency,
  deliveringExpertStandingFor,
  hasEngagementCapability,
  hasExpertDeliveryCapability,
} from './engagement';
import { log } from '@/lib/logging';

const SUBJECT = { contextType: 'case', contextId: ENGAGEMENT_ID } as const;
const { MANAGE_ENGAGEMENT, HOST_MEETINGS, LOG_TIME } = ENGAGEMENT_CAPABILITIES;

/** A request-grain delivery: no engagement, so the profile's current agency applies. */
const PROFILE_DELIVERY = {
  expertProfileId: PROFILE_ID,
  agency: { from: 'expert_profile' },
} as const;
/** An engagement-grain delivery pinned to `AGENCY_ID`. */
const PINNED_DELIVERY = {
  expertProfileId: PROFILE_ID,
  agency: { from: 'engagement', deliveringAgencyId: AGENCY_ID },
} as const;
/** An engagement-grain delivery whose pin is NULL. */
const UNPINNED_DELIVERY = {
  expertProfileId: PROFILE_ID,
  agency: { from: 'engagement', deliveringAgencyId: null },
} as const;

/** An agency-backed profile, so the agency-role arm is reached. */
function seedAgencyBacked(agencyRole: string | undefined): void {
  mockFindEngagement.mockResolvedValue({
    id: ENGAGEMENT_ID,
    expertProfileId: PROFILE_ID,
    deliveringAgencyId: AGENCY_ID,
  });
  mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
  mockGetMemberRole.mockResolvedValue(agencyRole);
}

beforeEach(() => {
  vi.clearAllMocks();
  seedAgencyBacked(undefined);
});

describe('hasEngagementCapability — who holds it', () => {
  it('GRANTS the delivering expert while they hold a live membership of the pinned agency', async () => {
    seedAgencyBacked('expert');
    expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
  });

  it('GRANTS an INDEPENDENT delivering expert with NO agency lookup at all', async () => {
    mockFindEngagement.mockResolvedValue({
      id: ENGAGEMENT_ID,
      expertProfileId: PROFILE_ID,
      deliveringAgencyId: null,
    });
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });

    expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
    // A null agencyId short-circuits in the pure core. A lookup here would mean the core was
    // bypassed or re-implemented.
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('GRANTS the agency OWNER', async () => {
    seedAgencyBacked('owner');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
  });

  it('GRANTS the agency ADMIN', async () => {
    seedAgencyBacked('admin');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
  });

  /**
   * ⚠⚠ THE LOAD-BEARING REFUSAL. This is the single assertion standing between the act axis
   * and the (wider) visibility axis. An agency colleague with role `expert` READS the whole
   * case surface and cannot ask the client to resolve it. ADR-1046 §7: do not "align" them.
   */
  it('REFUSES agency role `expert` — narrower than visibility, deliberately (ADR-1046 §7)', async () => {
    seedAgencyBacked('expert');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      false
    );
  });

  it('REFUSES agency role `expert` for HOST_MEETINGS too — the refusal is not token-specific', async () => {
    seedAgencyBacked('expert');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, HOST_MEETINGS, SUBJECT)).toBe(false);
  });

  it('REFUSES a total stranger who holds no agency membership', async () => {
    seedAgencyBacked(undefined);
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      false
    );
  });

  it('passes the ACTOR being authorized to the agency lookup, never a captured id', async () => {
    // The confused-deputy defence `HostContextReads` documents: a lookup built for one actor
    // must never answer for another.
    seedAgencyBacked('owner');
    await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, COLLEAGUE_ID);
  });
});

/**
 * The agency is the ENGAGEMENT'S PIN, never the profile's current link: after the expert moves
 * agencies, the agency that delivered the work keeps the rights and the new one gets none.
 */
describe('hasEngagementCapability — the engagement pin decides the agency', () => {
  const NEW_AGENCY_ID = 'a0000000-0000-4000-8000-000000000099';

  it('looks the actor up in the PINNED agency when the profile has since moved to another', async () => {
    seedAgencyBacked('admin');
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: NEW_AGENCY_ID });

    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, COLLEAGUE_ID);
    expect(mockGetMemberRole).not.toHaveBeenCalledWith('agency', NEW_AGENCY_ID, COLLEAGUE_ID);
  });

  it('makes NO agency lookup for a NULL pin even though the profile now has an agency', async () => {
    mockFindEngagement.mockResolvedValue({
      id: ENGAGEMENT_ID,
      expertProfileId: PROFILE_ID,
      deliveringAgencyId: null,
    });
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: NEW_AGENCY_ID });
    mockGetMemberRole.mockResolvedValue('owner');

    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      false
    );
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });
});

describe('hasEngagementCapability — fails closed, and stays silent about it', () => {
  it('returns false when the engagement is MISSING or SOFT-DELETED', async () => {
    // `findById` filters `deleted_at IS NULL`, so both shapes arrive here as `undefined` and
    // share one answer — which is what stops this seam being an existence oracle.
    mockFindEngagement.mockResolvedValue(undefined);
    expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      false
    );
    // …and nothing downstream is even asked.
    expect(mockFindProfile).not.toHaveBeenCalled();
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('returns false when the delivering EXPERT PROFILE is missing', async () => {
    mockFindEngagement.mockResolvedValue({ id: ENGAGEMENT_ID, expertProfileId: PROFILE_ID });
    mockFindProfile.mockResolvedValue(undefined);
    expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      false
    );
  });

  it('logs IDS ONLY on the missing-engagement branch — never a name, email or join url', async () => {
    mockFindEngagement.mockResolvedValue(undefined);
    await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no live engagement'), {
      contextType: 'case',
      contextId: ENGAGEMENT_ID,
      actorId: EXPERT_USER_ID,
    });
  });

  it('does NOT log the ordinary "not a holder" answer — that is noise, not an integrity signal', async () => {
    seedAgencyBacked('expert');
    await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT);
    expect(log.warn).not.toHaveBeenCalled();
  });
});

/**
 * ⚠⚠ THE DOCBLOCK CALLS THIS DELIBERATE: "a repository REJECTION — the database being
 * unreachable — still propagates … swallowing that would turn an outage into a silent uniform
 * deny, which is a worse failure than a 500." Without these two tests, a well-meaning
 * `try/catch … return false` would look like defensive hardening and pass every other test in
 * this file, while converting a database outage into "nobody may act on anything" — with no
 * error anywhere to explain why.
 */
describe('hasEngagementCapability — a repository REJECTION propagates, never a silent deny', () => {
  it('propagates a failure of the ENGAGEMENT read', async () => {
    mockFindEngagement.mockRejectedValue(new Error('connection refused'));
    await expect(
      hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT)
    ).rejects.toThrow('connection refused');
  });

  it('propagates a failure of the AGENCY-ROLE read', async () => {
    seedAgencyBacked('owner');
    mockGetMemberRole.mockRejectedValue(new Error('statement timeout'));
    await expect(
      hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)
    ).rejects.toThrow('statement timeout');
  });
});

/**
 * "NO BRANCH ON `capability`. The token is handed straight to the pure core, so both tokens
 * traverse the identical repository sequence." A resolver that grew a per-token shortcut would
 * be the start of a second holder rule.
 */
describe('hasEngagementCapability — one path for every token', () => {
  it.each([
    ['manage_engagement', MANAGE_ENGAGEMENT],
    ['host_meetings', HOST_MEETINGS],
    ['log_time', LOG_TIME],
  ])('issues the identical read sequence for %s', async (_label, capability) => {
    seedAgencyBacked('owner');
    await hasEngagementCapability({ id: COLLEAGUE_ID }, capability, SUBJECT);
    expect(mockFindEngagement).toHaveBeenCalledWith(ENGAGEMENT_ID);
    expect(mockFindProfile).toHaveBeenCalledWith(PROFILE_ID);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, COLLEAGUE_ID);
  });

  it('grants host_meetings and manage_engagement to the agency owner — one holder set for both', async () => {
    seedAgencyBacked('owner');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, HOST_MEETINGS, SUBJECT)).toBe(true);
  });
});

/**
 * BAL-626 — `log_time` is the one token whose holder set is narrower: the delivering expert
 * only, whatever their agency role. The map in `@balo/shared/authz` decides it; nothing here
 * compares identities.
 */
describe('hasExpertDeliveryCapability — log_time is the delivering expert’s alone', () => {
  const LOG_CONTEXT = { contextType: 'project', contextId: ENGAGEMENT_ID };

  it.each([
    ['the delivering expert with agency role `expert`', true, EXPERT_USER_ID, 'expert'],
    ['the delivering expert who OWNS the agency', true, EXPERT_USER_ID, 'owner'],
    ['an agency OWNER who is not delivering', false, COLLEAGUE_ID, 'owner'],
    ['an agency ADMIN who is not delivering', false, COLLEAGUE_ID, 'admin'],
    ['an agency `expert` colleague', false, COLLEAGUE_ID, 'expert'],
    ['a total stranger', false, COLLEAGUE_ID, undefined],
  ])('%s → %s', async (_label, expected, actorId, agencyRole) => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
    mockGetMemberRole.mockResolvedValue(agencyRole);

    expect(
      await hasExpertDeliveryCapability({ id: actorId }, LOG_TIME, PROFILE_DELIVERY, LOG_CONTEXT)
    ).toBe(expected);
  });

  it('grants an INDEPENDENT delivering expert', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });

    expect(
      await hasExpertDeliveryCapability(
        { id: EXPERT_USER_ID },
        LOG_TIME,
        PROFILE_DELIVERY,
        LOG_CONTEXT
      )
    ).toBe(true);
  });
});

/**
 * BAL-283 — `hasExpertDeliveryCapability`: the SAME rule asked of an already-resolved
 * `expert_profiles.id`, for a caller whose subject is not an `engagements.id`
 * (`shareAvailabilityAction`, on a `request_expert_relationships` row).
 *
 * ⚠⚠ THE POINT OF THIS BLOCK IS THAT THE HOLDER SET IS **IDENTICAL**. It is not a second
 * resolver — `hasEngagementCapability` calls it — and ADR-1046 allows exactly one per app. A
 * change that made these two disagree is the regression these tests exist to catch, so the
 * matrix below is deliberately the same matrix as "who holds it" above, asked the other way in.
 */
describe('hasExpertDeliveryCapability — the identical holder set, one hop earlier', () => {
  const LOG_CONTEXT = { contextType: 'request_interaction', contextId: 'rel-1' };

  it.each([
    ['the delivering expert (a live member)', EXPERT_USER_ID, 'expert', true],
    ['an agency OWNER', COLLEAGUE_ID, 'owner', true],
    ['an agency ADMIN', COLLEAGUE_ID, 'admin', true],
    // ⚠ Agency role `expert` is REFUSED on the ACT axis and ADMITTED on the VISIBILITY axis
    // (ADR-1046 §7). Do not "align" them.
    ['an agency `expert` colleague', COLLEAGUE_ID, 'expert', false],
    ['a total stranger', COLLEAGUE_ID, undefined, false],
  ])('%s → %s', async (_label, actorId, agencyRole, expected) => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
    mockGetMemberRole.mockResolvedValue(agencyRole);

    expect(
      await hasExpertDeliveryCapability(
        { id: actorId as string },
        MANAGE_ENGAGEMENT,
        PROFILE_DELIVERY,
        LOG_CONTEXT
      )
    ).toBe(expected);
  });

  it('an INDEPENDENT delivering expert short-circuits with NO agency lookup at all', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });

    expect(
      await hasExpertDeliveryCapability(
        { id: EXPERT_USER_ID },
        MANAGE_ENGAGEMENT,
        PROFILE_DELIVERY,
        LOG_CONTEXT
      )
    ).toBe(true);
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('NEVER reads engagements — the caller has no engagement to read', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });
    await hasExpertDeliveryCapability(
      { id: EXPERT_USER_ID },
      MANAGE_ENGAGEMENT,
      PROFILE_DELIVERY,
      LOG_CONTEXT
    );
    expect(mockFindEngagement).not.toHaveBeenCalled();
  });

  it('fails CLOSED when the expert profile is missing, and logs ids only', async () => {
    mockFindProfile.mockResolvedValue(undefined);

    expect(
      await hasExpertDeliveryCapability(
        { id: EXPERT_USER_ID },
        MANAGE_ENGAGEMENT,
        PROFILE_DELIVERY,
        LOG_CONTEXT
      )
    ).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(expect.any(String), {
      contextType: 'request_interaction',
      contextId: 'rel-1',
      actorId: EXPERT_USER_ID,
      expertProfileId: PROFILE_ID,
    });
  });

  it('passes the ACTOR being authorized to the agency lookup, never a captured id', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
    mockGetMemberRole.mockResolvedValue('owner');
    await hasExpertDeliveryCapability(
      { id: COLLEAGUE_ID },
      MANAGE_ENGAGEMENT,
      PROFILE_DELIVERY,
      LOG_CONTEXT
    );
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, COLLEAGUE_ID);
  });
});

describe('administersDeliveringAgency', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['expert', false],
    [undefined, false],
  ])('agency role %s -> %s', async (role, expected) => {
    seedAgencyBacked(role);
    expect(await administersDeliveringAgency({ id: COLLEAGUE_ID }, PINNED_DELIVERY)).toBe(expected);
  });

  it('is true for the delivering expert who owns the agency (no delivering-expert short-circuit)', async () => {
    seedAgencyBacked('owner');
    expect(await administersDeliveringAgency({ id: EXPERT_USER_ID }, PINNED_DELIVERY)).toBe(true);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, EXPERT_USER_ID);
  });

  it('is false for an independent expert', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });
    expect(await administersDeliveringAgency({ id: EXPERT_USER_ID }, UNPINNED_DELIVERY)).toBe(
      false
    );
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('fails closed and warns when the profile is missing', async () => {
    mockFindProfile.mockResolvedValue(undefined);
    expect(await administersDeliveringAgency({ id: EXPERT_USER_ID }, PINNED_DELIVERY)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(expect.any(String), {
      actorId: EXPERT_USER_ID,
      expertProfileId: PROFILE_ID,
    });
  });
});

/**
 * BAL-687 — the delivering expert holds only while they are a live member of the pinned
 * agency. The rule lives in `deliveringExpertStanding`; these tests pin the web seam's
 * refusal and its one warning.
 */
describe('hasEngagementCapability — a delivering expert whose membership ended', () => {
  it.each([
    ['manage_engagement', MANAGE_ENGAGEMENT],
    ['host_meetings', HOST_MEETINGS],
    ['log_time', LOG_TIME],
  ])(
    'REFUSES %s and warns once with exactly { userId, engagementId, surface }',
    async (_l, cap) => {
      seedAgencyBacked(undefined);

      expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, cap, SUBJECT)).toBe(false);

      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(DELIVERING_EXPERT_REFUSED_LOG, {
        userId: EXPERT_USER_ID,
        engagementId: ENGAGEMENT_ID,
        surface: 'act:case',
      });
    }
  );

  it("asks for the delivering expert's own role in the pinned agency", async () => {
    seedAgencyBacked(undefined);
    await hasEngagementCapability({ id: EXPERT_USER_ID }, MANAGE_ENGAGEMENT, SUBJECT);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, EXPERT_USER_ID);
  });

  it('keeps the agency owner holding manage_engagement and host_meetings after the expert left', async () => {
    seedAgencyBacked('owner');
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, MANAGE_ENGAGEMENT, SUBJECT)).toBe(
      true
    );
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, HOST_MEETINGS, SUBJECT)).toBe(true);
    expect(await hasEngagementCapability({ id: COLLEAGUE_ID }, LOG_TIME, SUBJECT)).toBe(false);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('does not refuse an INDEPENDENT delivering expert (no pin) and logs nothing', async () => {
    mockFindEngagement.mockResolvedValue({
      id: ENGAGEMENT_ID,
      expertProfileId: PROFILE_ID,
      deliveringAgencyId: null,
    });
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });
    expect(await hasEngagementCapability({ id: EXPERT_USER_ID }, LOG_TIME, SUBJECT)).toBe(true);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('labels the surface by the context type for an expert-delivery call', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
    mockGetMemberRole.mockResolvedValue(undefined);

    expect(
      await hasExpertDeliveryCapability(
        { id: EXPERT_USER_ID },
        MANAGE_ENGAGEMENT,
        PINNED_DELIVERY,
        {
          contextType: 'project',
          contextId: ENGAGEMENT_ID,
        }
      )
    ).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(DELIVERING_EXPERT_REFUSED_LOG, {
      userId: EXPERT_USER_ID,
      engagementId: ENGAGEMENT_ID,
      surface: 'act:project',
    });
  });
});

describe('hasExpertDeliveryCapability — the refusal log on a request-grain delivery', () => {
  it('warns with a null engagement id, not the relationship id', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
    mockGetMemberRole.mockResolvedValue(undefined);

    expect(
      await hasExpertDeliveryCapability(
        { id: EXPERT_USER_ID },
        MANAGE_ENGAGEMENT,
        PROFILE_DELIVERY,
        { contextType: 'request_interaction', contextId: 'rel-1' }
      )
    ).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(DELIVERING_EXPERT_REFUSED_LOG, {
      userId: EXPERT_USER_ID,
      engagementId: null,
      surface: 'act:request_interaction',
    });
  });
});

describe('deliveringExpertStandingFor', () => {
  const LOG_FIELDS = { engagementId: ENGAGEMENT_ID, surface: 'engagement_lens' };

  beforeEach(() => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: AGENCY_ID });
  });

  it.each([
    ['a live member', 'expert', 'holds'],
    ['a live owner', 'owner', 'holds'],
  ])('is holds for the delivering expert as %s, with no warning', async (_l, role, expected) => {
    mockGetMemberRole.mockResolvedValue(role);
    expect(
      await deliveringExpertStandingFor({ id: EXPERT_USER_ID }, PINNED_DELIVERY, LOG_FIELDS)
    ).toBe(expected);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('is membership_ended with no live row, and warns once with the caller surface', async () => {
    mockGetMemberRole.mockResolvedValue(undefined);
    expect(
      await deliveringExpertStandingFor({ id: EXPERT_USER_ID }, PINNED_DELIVERY, LOG_FIELDS)
    ).toBe('membership_ended');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(DELIVERING_EXPERT_REFUSED_LOG, {
      userId: EXPERT_USER_ID,
      engagementId: ENGAGEMENT_ID,
      surface: 'engagement_lens',
    });
  });

  it('is holds for an independent delivering expert with no agency lookup', async () => {
    mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId: null });
    expect(
      await deliveringExpertStandingFor({ id: EXPERT_USER_ID }, UNPINNED_DELIVERY, LOG_FIELDS)
    ).toBe('holds');
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('is not_delivering_expert for anyone else, with no warning', async () => {
    mockGetMemberRole.mockResolvedValue(undefined);
    expect(
      await deliveringExpertStandingFor({ id: COLLEAGUE_ID }, PINNED_DELIVERY, LOG_FIELDS)
    ).toBe('not_delivering_expert');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('fails closed to not_delivering_expert when the profile is missing, and warns about it', async () => {
    mockFindProfile.mockResolvedValue(undefined);
    expect(
      await deliveringExpertStandingFor({ id: EXPERT_USER_ID }, PINNED_DELIVERY, LOG_FIELDS)
    ).toBe('not_delivering_expert');
    expect(log.warn).toHaveBeenCalledWith(expect.any(String), {
      actorId: EXPERT_USER_ID,
      expertProfileId: PROFILE_ID,
      surface: 'engagement_lens',
    });
  });
});
