import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Comments are stripped first, so the docblocks that EXPLAIN these absences do not trip
// the scans below. ONE shared indexOf-scan implementation (no regex ⇒ no ReDoS surface,
// and no second copy to drift) — see `@balo/shared/testing`'s own docblock.
import { stripComments } from '../testing/strip-comments';
import {
  actorAdministersDeliveringAgency,
  buildHostContextForExpertProfile,
  ENGAGEMENT_CAPABILITIES,
  ENGAGEMENT_ROLE_CAPABILITIES,
  HOST_ROLES,
  hostContextDeliveringExpertStanding,
  hostContextGrants,
  hostRoleHasCapability,
  relationshipDeniesHosting,
  resolveHostRole,
  type EngagementCapability,
  type HostContext,
  type HostContextReads,
  type HostExpertProfile,
  type HostRole,
  type RelationshipHostingStatus,
} from './engagement';
import type { DeliveringAgencySource } from '../parties/delivering-agency';

/**
 * This module's own source, comment-free. Read ONCE at module scope because two
 * describe blocks scan it: the dependency-freedom checks (AC #2) and the
 * "one decline definition" check (AC #11).
 */
const source = stripComments(
  readFileSync(fileURLToPath(new URL('./engagement.ts', import.meta.url)), 'utf8')
);

/**
 * Unit tests for the ENGAGEMENT-capability axis pure core (BAL-413 / ADR-1046).
 *
 * Pure map + pure derivation — mocks nothing, touches no DB. Authorization logic is
 * the "ALWAYS test" category: every allow branch and every deny branch is pinned here
 * so a host role can never silently gain or lose a token, and so the deny branches
 * that exclude clients, delegates, guests and agency `expert`s cannot quietly widen.
 *
 * ⚠ The per-arm context ASSEMBLY (which row names which expert) is NOT tested here —
 * it has no home in a pure module. It lives in
 * `apps/api/src/services/meetings/authorize-engagement-host.test.ts`.
 */

const EXPERT_USER = 'user_expert_1';
const AGENCY_ID = 'agency_1';
const OTHER_USER = 'user_other';

const ALL_TOKENS: readonly EngagementCapability[] = Object.values(ENGAGEMENT_CAPABILITIES);

/** The two tokens the delivering expert and an agency owner/admin share. */
const SHARED_TOKENS: readonly EngagementCapability[] = [
  ENGAGEMENT_CAPABILITIES.HOST_MEETINGS,
  ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT,
];

/**
 * Agency-based expert whose agency membership row for `resolvedForActorId` carries
 * `actorRole`.
 *
 * ⚠ `resolvedForActorId` IS A REQUIRED PARAMETER ON PURPOSE, not defaulted. A default
 * would let a test silently build a context for the wrong actor and re-normalise exactly
 * the confused-deputy bug this brand exists to close — the same way these helpers did
 * before BAL-413's security fix. Every caller must say whose context this is.
 */
function agencyContext(actorRole: string | null, resolvedForActorId: string): HostContext {
  return {
    resolvedForActorId,
    expertUserId: EXPERT_USER,
    agency: { agencyId: AGENCY_ID, actorRole },
  };
}

/** Independent expert — `agency: null` means NO agency lookup was ever performed. */
function independentContext(resolvedForActorId: string): HostContext {
  return { resolvedForActorId, expertUserId: EXPERT_USER, agency: null };
}

// ── resolveHostRole ──────────────────────────────────────────────────────────

describe('resolveHostRole', () => {
  it('resolves the DELIVERING EXPERT when the actor is that expert (AC #3)', () => {
    expect(resolveHostRole(independentContext(EXPERT_USER), { id: EXPERT_USER })).toBe(
      HOST_ROLES.DELIVERING_EXPERT
    );
  });

  it('resolves delivering_expert BEFORE any agency consideration (AC #3)', () => {
    // The expert is themselves a non-admin member of their own agency. Identity wins:
    // the agency branch is never reached, so their agency role cannot demote them.
    expect(resolveHostRole(agencyContext('expert', EXPERT_USER), { id: EXPERT_USER })).toBe(
      HOST_ROLES.DELIVERING_EXPERT
    );
  });

  it('resolves NULL for the delivering expert whose agency membership ended (BAL-687)', () => {
    expect(resolveHostRole(agencyContext(null, EXPERT_USER), { id: EXPERT_USER })).toBeNull();
  });

  it('resolves AGENCY_ADMIN for an agency owner (AC #3)', () => {
    expect(resolveHostRole(agencyContext('owner', OTHER_USER), { id: OTHER_USER })).toBe(
      HOST_ROLES.AGENCY_ADMIN
    );
  });

  it('resolves AGENCY_ADMIN for an agency admin (AC #3)', () => {
    expect(resolveHostRole(agencyContext('admin', OTHER_USER), { id: OTHER_USER })).toBe(
      HOST_ROLES.AGENCY_ADMIN
    );
  });

  it('resolves NULL for agency role `expert` — the base bundle has no MANAGE_MEMBERS (AC #4)', () => {
    expect(
      resolveHostRole(agencyContext('expert', 'user_colleague'), { id: 'user_colleague' })
    ).toBeNull();
  });

  it('resolves NULL for role `member` — a company base role never grants on this axis (AC #4)', () => {
    expect(
      resolveHostRole(agencyContext('member', 'user_colleague'), { id: 'user_colleague' })
    ).toBeNull();
  });

  it('resolves NULL for an unknown / empty role string (fail closed)', () => {
    expect(resolveHostRole(agencyContext('finance', OTHER_USER), { id: OTHER_USER })).toBeNull();
    expect(resolveHostRole(agencyContext('', OTHER_USER), { id: OTHER_USER })).toBeNull();
  });

  it('resolves NULL when actorRole is null — the one branch that excludes every client-side actor, delegate and guest (AC #5)', () => {
    // A company `owner` DOES hold MANAGE_MEMBERS — but their role was looked up in the
    // DELIVERING expert's agency, where they have no live row, so `actorRole` is null
    // and their company role is never consulted.
    expect(
      resolveHostRole(agencyContext(null, 'user_client_owner'), { id: 'user_client_owner' })
    ).toBeNull();
  });

  it('resolves NULL for an independent expert when the actor is someone else (AC #6)', () => {
    expect(resolveHostRole(independentContext(OTHER_USER), { id: OTHER_USER })).toBeNull();
  });

  it('resolves NULL for a NULL host context — a no-holder subject (AC #8)', () => {
    expect(resolveHostRole(null, { id: EXPERT_USER })).toBeNull();
    expect(resolveHostRole(null, { id: OTHER_USER })).toBeNull();
  });
});

// ── The confused-deputy guard: a context is an answer about ONE actor ────────

describe('resolveHostRole — cross-actor reuse is denied (BAL-413 security fix)', () => {
  /**
   * THE ATTACK THIS CLOSES. `HostContext.agency.actorRole` is resolved FOR ONE ACTOR, but
   * `resolveHostRole` / `hostContextGrants` take `actor` as a SEPARATE parameter. Without
   * the `resolvedForActorId` brand, the natural resolve-once / check-many shape —
   *
   *   const ctx = await resolveHostContext(subject, agencyOwnerId);  // actorRole: 'owner'
   *   hostContextGrants(ctx, { id: attackerId }, 'host_meetings');   // → true
   *
   * — hands the owner's AGENCY_ADMIN role to every other actor checked against the same
   * context. That is the LIKELY first misuse, not a contrived one: "resolve the meeting's
   * host context, then check each participant" is exactly how BAL-132's admit/deny surface
   * wants to consume this, and `resolveHostContext` is exported to encourage reading the
   * identity out of it.
   *
   * ⚠ The check must sit ABOVE the delivering-expert comparison, or the FIRST case below
   * would still pass: an attacker who happens to BE the delivering expert of some other
   * meeting would otherwise be granted through the identity branch on a context resolved
   * for somebody else entirely.
   */
  it('denies an attacker reusing an agency OWNER’s context — the escalation path', () => {
    const ownersContext = agencyContext('owner', 'user_agency_owner');
    expect(resolveHostRole(ownersContext, { id: 'user_agency_owner' })).toBe(
      HOST_ROLES.AGENCY_ADMIN
    );
    expect(resolveHostRole(ownersContext, { id: 'user_attacker' })).toBeNull();
  });

  it('denies reuse on the DELIVERING-EXPERT path too — the brand is checked first', () => {
    // The context names EXPERT_USER as the delivering expert, so the identity branch
    // WOULD fire for them — but it was resolved for somebody else, so it never gets there.
    const strangersContext = agencyContext(null, 'user_stranger');
    expect(resolveHostRole(strangersContext, { id: EXPERT_USER })).toBeNull();
    expect(resolveHostRole(independentContext('user_stranger'), { id: EXPERT_USER })).toBeNull();
  });

  it('denies BOTH tokens on BOTH paths when a context is reused across actors', () => {
    const reusedContexts: readonly HostContext[] = [
      agencyContext('owner', 'user_agency_owner'), // agency-admin path
      agencyContext('admin', 'user_agency_admin'), // agency-admin path
      independentContext(EXPERT_USER), // delivering-expert path
      agencyContext('expert', EXPERT_USER), // delivering-expert path, agency-based
    ];
    for (const context of reusedContexts) {
      for (const token of ALL_TOKENS) {
        expect(hostContextGrants(context, { id: 'user_attacker' }, token)).toBe(false);
      }
    }
  });

  it('still GRANTS when the context is used for the actor it was resolved for (non-vacuity)', () => {
    // Guards the guard: without this, the four denials above would also pass if the brand
    // check denied unconditionally.
    for (const token of SHARED_TOKENS) {
      expect(
        hostContextGrants(
          agencyContext('owner', 'user_agency_owner'),
          { id: 'user_agency_owner' },
          token
        )
      ).toBe(true);
    }
    for (const token of ALL_TOKENS) {
      expect(hostContextGrants(independentContext(EXPERT_USER), { id: EXPERT_USER }, token)).toBe(
        true
      );
    }
  });
});

// ── hostRoleHasCapability ────────────────────────────────────────────────────

describe('hostContextDeliveringExpertStanding (BAL-687)', () => {
  it('is `holds` for the delivering expert, independent or a live member', () => {
    expect(
      hostContextDeliveringExpertStanding(independentContext(EXPERT_USER), { id: EXPERT_USER })
    ).toBe('holds');
    expect(
      hostContextDeliveringExpertStanding(agencyContext('expert', EXPERT_USER), { id: EXPERT_USER })
    ).toBe('holds');
  });

  it('is `membership_ended` for the delivering expert with no live role in the pin', () => {
    expect(
      hostContextDeliveringExpertStanding(agencyContext(null, EXPERT_USER), { id: EXPERT_USER })
    ).toBe('membership_ended');
  });

  it('is `not_delivering_expert` for everyone else, a null context, and a context resolved for another actor', () => {
    expect(
      hostContextDeliveringExpertStanding(agencyContext('owner', OTHER_USER), { id: OTHER_USER })
    ).toBe('not_delivering_expert');
    expect(hostContextDeliveringExpertStanding(null, { id: EXPERT_USER })).toBe(
      'not_delivering_expert'
    );
    expect(
      hostContextDeliveringExpertStanding(agencyContext(null, EXPERT_USER), { id: OTHER_USER })
    ).toBe('not_delivering_expert');
  });
});

describe('after the delivering expert departs (BAL-687, ADR-1046 §2)', () => {
  it('refuses EVERY token to the departed delivering expert', () => {
    for (const token of ALL_TOKENS) {
      expect(hostContextGrants(agencyContext(null, EXPERT_USER), { id: EXPERT_USER }, token)).toBe(
        false
      );
    }
  });

  it('keeps host_meetings and manage_engagement with agency owner/admin, and nobody holds log_time', () => {
    for (const role of ['owner', 'admin']) {
      for (const token of SHARED_TOKENS) {
        expect(hostContextGrants(agencyContext(role, OTHER_USER), { id: OTHER_USER }, token)).toBe(
          true
        );
      }
      expect(
        hostContextGrants(
          agencyContext(role, OTHER_USER),
          { id: OTHER_USER },
          ENGAGEMENT_CAPABILITIES.LOG_TIME
        )
      ).toBe(false);
    }
    expect(
      hostContextGrants(
        agencyContext(null, EXPERT_USER),
        { id: EXPERT_USER },
        ENGAGEMENT_CAPABILITIES.LOG_TIME
      )
    ).toBe(false);
  });

  it('is unchanged for an independent delivering expert (no pin, no membership read)', () => {
    for (const token of ALL_TOKENS) {
      expect(hostContextGrants(independentContext(EXPERT_USER), { id: EXPERT_USER }, token)).toBe(
        true
      );
    }
  });
});

describe('hostRoleHasCapability', () => {
  it('grants host_meetings to the delivering expert (AC #3)', () => {
    expect(
      hostRoleHasCapability(HOST_ROLES.DELIVERING_EXPERT, ENGAGEMENT_CAPABILITIES.HOST_MEETINGS)
    ).toBe(true);
  });

  it('grants manage_engagement to the delivering expert — the SECOND token, same holder (AC #3)', () => {
    expect(
      hostRoleHasCapability(HOST_ROLES.DELIVERING_EXPERT, ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT)
    ).toBe(true);
  });

  it('grants host_meetings and manage_engagement to an agency admin (AC #3)', () => {
    for (const token of SHARED_TOKENS) {
      expect(hostRoleHasCapability(HOST_ROLES.AGENCY_ADMIN, token)).toBe(true);
    }
  });

  it('grants log_time to the delivering expert and NOT to an agency admin (BAL-626)', () => {
    expect(
      hostRoleHasCapability(HOST_ROLES.DELIVERING_EXPERT, ENGAGEMENT_CAPABILITIES.LOG_TIME)
    ).toBe(true);
    expect(hostRoleHasCapability(HOST_ROLES.AGENCY_ADMIN, ENGAGEMENT_CAPABILITIES.LOG_TIME)).toBe(
      false
    );
  });

  it('grants nothing to an unrecognised host role (fail closed)', () => {
    for (const token of ALL_TOKENS) {
      // A role string that is not in the map — the runtime shape of a future
      // mis-wired caller. Cast is confined to this fail-closed assertion.
      expect(hostRoleHasCapability('spectator' as HostRole, token)).toBe(false);
    }
  });
});

// ── hostContextGrants (the composition every resolver ends in) ───────────────

describe('hostContextGrants', () => {
  it('grants EVERY token to the delivering expert', () => {
    for (const token of ALL_TOKENS) {
      expect(hostContextGrants(independentContext(EXPERT_USER), { id: EXPERT_USER }, token)).toBe(
        true
      );
    }
  });

  it('grants host_meetings and manage_engagement to an agency owner and an agency admin', () => {
    for (const role of ['owner', 'admin']) {
      for (const token of SHARED_TOKENS) {
        // Resolved FOR this actor — see the cross-actor block above for what happens when
        // a context resolved for somebody else is reused here.
        expect(hostContextGrants(agencyContext(role, OTHER_USER), { id: OTHER_USER }, token)).toBe(
          true
        );
      }
    }
  });

  it('grants log_time to a delivering expert who owns the agency, never to a non-delivering owner/admin', () => {
    expect(
      hostContextGrants(
        agencyContext('owner', EXPERT_USER),
        { id: EXPERT_USER },
        ENGAGEMENT_CAPABILITIES.LOG_TIME
      )
    ).toBe(true);
    for (const role of ['owner', 'admin']) {
      expect(
        hostContextGrants(
          agencyContext(role, OTHER_USER),
          { id: OTHER_USER },
          ENGAGEMENT_CAPABILITIES.LOG_TIME
        )
      ).toBe(false);
    }
  });

  it('is FALSE for EVERY token when the host role is null (AC #5, AC #8)', () => {
    // Every context here is resolved FOR `OTHER_USER`, so each denial is attributable to
    // the branch it names rather than to the cross-actor brand.
    const nonHolderContexts: readonly [string, HostContext | null][] = [
      ['null context (match-routed discovery / admin / declined)', null],
      ['independent expert, different actor', independentContext(OTHER_USER)],
      ['non-member of the delivering agency', agencyContext(null, OTHER_USER)],
      ['agency role expert', agencyContext('expert', OTHER_USER)],
      ['company base role member', agencyContext('member', OTHER_USER)],
    ];

    for (const [, context] of nonHolderContexts) {
      for (const token of ALL_TOKENS) {
        expect(hostContextGrants(context, { id: OTHER_USER }, token)).toBe(false);
      }
    }
  });
});

describe('actorAdministersDeliveringAgency', () => {
  it.each([
    [
      'delivering expert who owns the agency',
      agencyContext('owner', EXPERT_USER),
      EXPERT_USER,
      true,
    ],
    [
      'delivering expert with agency role expert',
      agencyContext('expert', EXPERT_USER),
      EXPERT_USER,
      false,
    ],
    ['non-delivering agency admin', agencyContext('admin', OTHER_USER), OTHER_USER, true],
    ['independent expert (no agency)', independentContext(EXPERT_USER), EXPERT_USER, false],
    ['no agency role', agencyContext(null, OTHER_USER), OTHER_USER, false],
    ['context resolved for another actor', agencyContext('owner', EXPERT_USER), OTHER_USER, false],
  ])('%s', (_name, context, actorId, expected) => {
    expect(actorAdministersDeliveringAgency(context, { id: actorId })).toBe(expected);
  });

  it('is false for a null context', () => {
    expect(actorAdministersDeliveringAgency(null, { id: EXPERT_USER })).toBe(false);
  });
});

// ── The one-holder-set invariant (AC #13) ────────────────────────────────────

describe('ENGAGEMENT_ROLE_CAPABILITIES', () => {
  it('maps each token to its snake_case wire value', () => {
    expect(ENGAGEMENT_CAPABILITIES.HOST_MEETINGS).toBe('host_meetings');
    expect(ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT).toBe('manage_engagement');
    expect(ENGAGEMENT_CAPABILITIES.LOG_TIME).toBe('log_time');
  });

  it('pins each host role’s bundle: log_time is the ONLY divergence (AC #13, BAL-626)', () => {
    // Pins the ADR-1046 2026-07-31 amendment and BAL-626's one divergence. Holder sets
    // diverge HERE, in the map — never by a second resolver or a call-site identity
    // check — and this is the test a further divergence must consciously edit.
    expect([...ENGAGEMENT_ROLE_CAPABILITIES[HOST_ROLES.DELIVERING_EXPERT]].sort()).toEqual(
      ['host_meetings', 'log_time', 'manage_engagement'].sort()
    );
    expect([...ENGAGEMENT_ROLE_CAPABILITIES[HOST_ROLES.AGENCY_ADMIN]].sort()).toEqual(
      ['host_meetings', 'manage_engagement'].sort()
    );
  });

  it('covers EVERY EngagementCapability token — a new token cannot be silently unmapped (AC #13)', () => {
    expect(ALL_TOKENS.length).toBeGreaterThan(0); // non-vacuity
    const granted = new Set(Object.values(ENGAGEMENT_ROLE_CAPABILITIES).flat());
    expect([...granted].sort()).toEqual([...ALL_TOKENS].sort());
  });

  it('covers EVERY HostRole — a third host role cannot be silently unmapped', () => {
    const mapped = Object.keys(ENGAGEMENT_ROLE_CAPABILITIES).sort();
    expect(mapped).toEqual([...Object.values(HOST_ROLES)].sort());
  });
});

// ── The shared relationship-status predicate (AC #11) ───────────────────────

describe('relationshipDeniesHosting — the SINGLE definition of "declined"', () => {
  /**
   * ONE predicate, consumed by BOTH request-grain arms of the async resolver
   * (`project_discovery` arm 5 and `request_interaction` arm 6). Its correctness is
   * pinned here, in the pure module; that the two arms actually AGREE is pinned in
   * `apps/api/src/services/meetings/authorize-engagement-host.test.ts`.
   */
  const DECLINED_AT = new Date('2026-08-01T00:00:00.000Z');

  const DENIES: readonly [string, RelationshipHostingStatus][] = [
    ['both representations agree', { status: 'declined', declinedAt: DECLINED_AT }],
    ['the enum label alone (timestamp never stamped)', { status: 'declined', declinedAt: null }],
    // The asymmetric case is the one a re-inlined second definition would get wrong.
    [
      'the timestamp alone (label went stale)',
      { status: 'proposal_submitted', declinedAt: DECLINED_AT },
    ],
  ];

  it.each(DENIES)('denies hosting on %s', (_label, relationship) => {
    expect(relationshipDeniesHosting(relationship)).toBe(true);
  });

  it.each(['invited', 'eoi_submitted', 'proposal_requested', 'proposal_submitted', 'accepted'])(
    'permits hosting on a live `%s` relationship — non-vacuity for the denials above',
    (status) => {
      expect(relationshipDeniesHosting({ status, declinedAt: null })).toBe(false);
    }
  );

  it('reads ONLY the two decline representations — no other status is special', () => {
    // A future enum member must not accidentally deny (or accidentally permit) because
    // the predicate grew an unrelated branch.
    expect(relationshipDeniesHosting({ status: 'some_future_status', declinedAt: null })).toBe(
      false
    );
    expect(relationshipDeniesHosting({ status: '', declinedAt: null })).toBe(false);
  });

  it('is defined exactly ONCE — the literal lives here and nowhere else', () => {
    // Constraint (a), asserted where the definition actually lives. Its mirror — that the
    // async resolver names no decline literal of its own and calls this predicate from
    // BOTH arms — is in `authorize-engagement-host.test.ts`. Together they make a second
    // definition of "declined" impossible to add without failing a test.
    expect(source).toContain('export function relationshipDeniesHosting');
    expect([...source.matchAll(/'declined'/g)]).toHaveLength(1);
  });
});

// ── BAL-421: the ONE host-context assembly, shared by both per-app resolvers ──

describe('buildHostContextForExpertProfile (BAL-421 — one assembly, two apps)', () => {
  const EXPERT_USER = 'user-expert';
  const ACTOR = 'user-actor';
  const AGENCY = 'agency-1';
  const PROFILE_SOURCE: DeliveringAgencySource = { from: 'expert_profile' };

  /** Records every injected read so the short-circuit is provable by CALL COUNT. */
  function makeReads(profile: HostExpertProfile | undefined, agencyRole?: string) {
    const calls = { findExpertProfile: [] as string[], findAgencyRole: [] as string[][] };
    const reads: HostContextReads = {
      findExpertProfile: (id) => {
        calls.findExpertProfile.push(id);
        return Promise.resolve(profile);
      },
      findAgencyRole: (agencyId, actorId) => {
        calls.findAgencyRole.push([agencyId, actorId]);
        return Promise.resolve(agencyRole);
      },
    };
    return { reads, calls };
  }

  it('reports a MISSING profile as its own reason, never as a bare non-holder', async () => {
    const { reads } = makeReads(undefined);
    await expect(
      buildHostContextForExpertProfile('missing', ACTOR, reads, PROFILE_SOURCE)
    ).resolves.toEqual({
      ok: false,
      reason: 'expert_profile_missing',
    });
  });

  /**
   * ⚠ ADR-1046 §2. The INDEPENDENT expert has no agency for anyone to be a colleague of, so
   * NO agency lookup is performed. Asserted by CALL COUNT — that is the only way the
   * guarantee is observable, and it is why `agency` is `null` rather than `{agencyId: null}`.
   */
  it('SHORT-CIRCUITS an independent expert with ZERO agency lookups', async () => {
    const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: null });

    const resolution = await buildHostContextForExpertProfile('p1', ACTOR, reads, PROFILE_SOURCE);

    expect(resolution).toEqual({
      ok: true,
      hostContext: { resolvedForActorId: ACTOR, expertUserId: EXPERT_USER, agency: null },
    });
    expect(calls.findAgencyRole).toHaveLength(0);
  });

  /**
   * ⚠ AND IT DOES **NOT** SHORT-CIRCUIT FOR THE DELIVERING EXPERT OF AN AGENCY. Doing so
   * would be cheaper but would return a context that LIES about the world.
   */
  it('still resolves the agency when the actor IS the delivering agency expert', async () => {
    const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, 'expert');

    const resolution = await buildHostContextForExpertProfile(
      'p1',
      EXPERT_USER,
      reads,
      PROFILE_SOURCE
    );

    expect(resolution).toMatchObject({
      ok: true,
      hostContext: { agency: { agencyId: AGENCY, actorRole: 'expert' } },
    });
    expect(calls.findAgencyRole).toEqual([[AGENCY, EXPERT_USER]]);
  });

  it('passes the ACTOR to the lookup per call — never a captured id', async () => {
    const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, 'owner');
    await buildHostContextForExpertProfile('p1', ACTOR, reads, PROFILE_SOURCE);
    expect(calls.findAgencyRole).toEqual([[AGENCY, ACTOR]]);
  });

  it('maps a non-member (undefined role) to actorRole null', async () => {
    const { reads } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, undefined);
    await expect(
      buildHostContextForExpertProfile('p1', ACTOR, reads, PROFILE_SOURCE)
    ).resolves.toEqual({
      ok: true,
      hostContext: {
        resolvedForActorId: ACTOR,
        expertUserId: EXPERT_USER,
        agency: { agencyId: AGENCY, actorRole: null },
      },
    });
  });

  describe('agency source', () => {
    it('resolves the PIN agency when the profile now links a different agency', async () => {
      const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: 'agency-b' }, 'admin');

      const resolution = await buildHostContextForExpertProfile('p1', ACTOR, reads, {
        from: 'engagement',
        deliveringAgencyId: AGENCY,
      });

      expect(resolution).toEqual({
        ok: true,
        hostContext: {
          resolvedForActorId: ACTOR,
          expertUserId: EXPERT_USER,
          agency: { agencyId: AGENCY, actorRole: 'admin' },
        },
      });
      expect(calls.findAgencyRole).toEqual([[AGENCY, ACTOR]]);
    });

    it('a NULL pin yields agency null with NO lookup, even when the profile has an agency', async () => {
      const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, 'owner');

      const resolution = await buildHostContextForExpertProfile('p1', ACTOR, reads, {
        from: 'engagement',
        deliveringAgencyId: null,
      });

      expect(resolution).toEqual({
        ok: true,
        hostContext: { resolvedForActorId: ACTOR, expertUserId: EXPERT_USER, agency: null },
      });
      expect(calls.findAgencyRole).toHaveLength(0);
    });

    it('an expert_profile source uses the profile agency', async () => {
      const { reads, calls } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, 'owner');

      await buildHostContextForExpertProfile('p1', ACTOR, reads, PROFILE_SOURCE);

      expect(calls.findAgencyRole).toEqual([[AGENCY, ACTOR]]);
    });
  });

  /** End-to-end over the pure core: the holder set, assembled the way both apps assemble it. */
  describe('composed with hostContextGrants — the holder set', () => {
    it.each([
      { name: 'the delivering expert', actorId: EXPERT_USER, role: 'expert', grants: true },
      { name: 'an agency OWNER', actorId: ACTOR, role: 'owner', grants: true },
      { name: 'an agency ADMIN', actorId: ACTOR, role: 'admin', grants: true },
      // ⚠ The colleague holds VISIBILITY (a wider, separate rule) but NOT the act.
      { name: 'agency role EXPERT (a colleague)', actorId: ACTOR, role: 'expert', grants: false },
      { name: 'a non-member', actorId: ACTOR, role: undefined, grants: false },
    ])('$name → grants manage_engagement: $grants', async ({ actorId, role, grants }) => {
      const { reads } = makeReads({ userId: EXPERT_USER, agencyId: AGENCY }, role);
      const resolution = await buildHostContextForExpertProfile(
        'p1',
        actorId,
        reads,
        PROFILE_SOURCE
      );
      const hostContext = resolution.ok ? resolution.hostContext : null;

      expect(
        hostContextGrants(hostContext, { id: actorId }, ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT)
      ).toBe(grants);
    });
  });

  /** A missing profile denies every actor on both tokens — fail closed. */
  it('denies BOTH tokens when the profile is missing', async () => {
    const { reads } = makeReads(undefined);
    const resolution = await buildHostContextForExpertProfile(
      'gone',
      EXPERT_USER,
      reads,
      PROFILE_SOURCE
    );
    const hostContext = resolution.ok ? resolution.hostContext : null;

    for (const capability of Object.values(ENGAGEMENT_CAPABILITIES)) {
      expect(hostContextGrants(hostContext, { id: EXPERT_USER }, capability)).toBe(false);
    }
  });
});

// ── AC #2: the pure core stays importable from apps/api ──────────────────────

describe('the pure core is dependency-free (AC #2)', () => {
  it('reads its own source (non-vacuity guard for the scans below)', () => {
    expect(source).toContain('export function resolveHostRole');
  });

  it("never imports 'server-only' — it must be callable from apps/api and a client bundle", () => {
    expect(source).not.toContain('server-only');
  });

  it('never imports @balo/db — the pure core performs no I/O', () => {
    expect(source).not.toContain('@balo/db');
  });

  it('never imports a logger — a pure predicate observes nothing', () => {
    expect(source).not.toContain('@balo/shared/logging');
    expect(source).not.toContain('createLogger');
  });

  it('never compares a role string directly — every role decision goes through roleHasCapability', () => {
    expect(source).toContain('roleHasCapability(');
    expect(source).not.toMatch(/role\s*===\s*'/);
    expect(source).not.toMatch(/actorRole\s*===\s*'/);
  });
});
