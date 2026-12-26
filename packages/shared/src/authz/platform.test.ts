import { describe, it, expect } from 'vitest';
import {
  PLATFORM_CAPABILITIES,
  PLATFORM_ROLE_CAPABILITIES,
  PLATFORM_STAFF_ROLES,
  platformActorHasCapability,
  platformRoleHasCapability,
  platformRoleIsStaff,
} from './platform';
import { PLATFORM_ADMIN_ROLES, type PlatformRole } from '../parties';

/**
 * Unit tests for the platform-capability axis (BAL-358). Pure map — mocks nothing.
 * Authorization logic is the "ALWAYS test" category: every allow/deny branch is
 * locked here so a role can never silently gain or lose `MANAGE_PLATFORM_FEES`.
 */
describe('platformRoleHasCapability', () => {
  it('grants MANAGE_PLATFORM_FEES to admin', () => {
    expect(platformRoleHasCapability('admin', PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES)).toBe(
      true
    );
  });

  it('grants MANAGE_PLATFORM_FEES to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES)
    ).toBe(true);
  });

  it('denies a plain user', () => {
    expect(platformRoleHasCapability('user', PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES)).toBe(
      false
    );
  });

  it('denies an unknown / empty role', () => {
    expect(platformRoleHasCapability('', PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES)).toBe(false);
    expect(platformRoleHasCapability('owner', PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES)).toBe(
      false
    );
  });
});

/**
 * BAL-410 — the cancel-override token. Same allow/deny table as its siblings: a cancel that
 * bypasses BOTH party axes is Balo-staff-only, and a plain `user` must never hold it.
 */
describe('platformRoleHasCapability — CANCEL_ANY_MEETING', () => {
  it.each(['admin', 'super_admin'])('grants CANCEL_ANY_MEETING to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CANCEL_ANY_MEETING)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])('denies CANCEL_ANY_MEETING to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CANCEL_ANY_MEETING)).toBe(false);
  });
});

/**
 * BAL-431 — the request-file all-access token. Same allow/deny table as its siblings: reading
 * every party's confidential request file crosses tenants and is Balo-staff-only.
 */
describe('platformRoleHasCapability — VIEW_ANY_REQUEST_FILE', () => {
  it.each(['admin', 'super_admin'])('grants VIEW_ANY_REQUEST_FILE to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_ANY_REQUEST_FILE)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies VIEW_ANY_REQUEST_FILE to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_ANY_REQUEST_FILE)).toBe(
        false
      );
    }
  );
});

describe('PLATFORM_CAPABILITIES / PLATFORM_ROLE_CAPABILITIES', () => {
  it('maps MANAGE_PLATFORM_FEES to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES).toBe('manage_platform_fees');
  });

  it('maps CANCEL_ANY_MEETING to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.CANCEL_ANY_MEETING).toBe('cancel_any_meeting');
  });

  it('maps VIEW_ANY_REQUEST_FILE to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.VIEW_ANY_REQUEST_FILE).toBe('view_any_request_file');
  });

  /**
   * ⚠ BAL-541 REWROTE THIS ASSERTION, IT DID NOT DELETE IT. It used to read
   * `expect(admin).toEqual(super_admin)` — the two roles held one shared array. `super_admin` now
   * holds `DELETE_ANY_INTERNAL_NOTE` on top, so the relationship this pins is CONTAINMENT plus an
   * EXACT difference: `admin` ⊆ `super_admin`, and the only thing between them is that one token.
   * Written as a set difference rather than as a length check so a third role-differentiated token
   * fails here loudly and has to be argued for, instead of sliding in.
   *
   * ⚠ BAL-553 WIDENED THE DIFFERENCE, IT DID NOT REWRITE THE SHAPE. `IMPERSONATE_USER` is the
   * exact "a third role-differentiated token fails here loudly and has to be argued for" case
   * this test was written to force — ⟦R3⟧ is the argument. `super_admin` now holds the admin
   * bundle plus `DELETE_ANY_INTERNAL_NOTE` and `IMPERSONATE_USER`, and nothing else.
   *
   * ⚠ BAL-550 WIDENED IT AGAIN, SAME SHAPE — `REDRIVE_JOB` is the THIRD role-differentiated
   * token (this line said "fourth" until BAL-560 fix round 1; the assertion below has always
   * proved it is the third), argued for in its own docblock (a re-drive spends real vendor budget and re-enters a
   * pipeline that publishes to both parties).
   *
   * ⚠ BAL-560 WIDENED IT AGAIN, SAME SHAPE — `MANAGE_STAFF_CAPABILITIES` is the FOURTH
   * role-differentiated token. The argument this test demands (ADR-1035 §A1.3): GRANTING A POWER
   * IS STRICTLY GREATER THAN THE POWER GRANTED. A holder can write any token on this axis —
   * including this one — onto any staff row, so putting it in `PLATFORM_STAFF_BUNDLE` would make
   * every `admin` a latent `super_admin`. That is a strictly stronger version of the
   * `DELETE_ANY_INTERNAL_NOTE` / `IMPERSONATE_USER` / `REDRIVE_JOB` precedent, not a new kind of
   * argument.
   */
  it('gives super_admin the admin bundle plus exactly DELETE_ANY_INTERNAL_NOTE, IMPERSONATE_USER, REDRIVE_JOB, MANAGE_STAFF_CAPABILITIES, TRANSFER_PARTY_OWNERSHIP, MANAGE_EXPERT_IDENTITY and MANAGE_BILLING_CONFIG, and omits user', () => {
    const admin = PLATFORM_ROLE_CAPABILITIES.admin ?? [];
    const superAdmin = PLATFORM_ROLE_CAPABILITIES.super_admin ?? [];

    // Containment: every admin token is a super_admin token.
    expect(superAdmin).toEqual(expect.arrayContaining([...admin]));
    // The difference, in both directions, is exactly seven tokens.
    expect(superAdmin.filter((c) => !admin.includes(c))).toEqual([
      PLATFORM_CAPABILITIES.DELETE_ANY_INTERNAL_NOTE,
      PLATFORM_CAPABILITIES.IMPERSONATE_USER,
      PLATFORM_CAPABILITIES.REDRIVE_JOB,
      PLATFORM_CAPABILITIES.MANAGE_STAFF_CAPABILITIES,
      PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP,
      PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY,
      PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG,
    ]);
    expect(admin.filter((c) => !superAdmin.includes(c))).toEqual([]);
    expect(PLATFORM_ROLE_CAPABILITIES.user).toBeUndefined();
  });

  it('admin does NOT hold REDRIVE_JOB', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(PLATFORM_CAPABILITIES.REDRIVE_JOB);
  });

  it('admin does NOT hold DELETE_ANY_INTERNAL_NOTE', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(
      PLATFORM_CAPABILITIES.DELETE_ANY_INTERNAL_NOTE
    );
  });

  it('admin does NOT hold IMPERSONATE_USER', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(PLATFORM_CAPABILITIES.IMPERSONATE_USER);
  });

  /**
   * BAL-541 — the map's keys and the staff-role list are two spellings of "who is Balo staff".
   * A staff role with no bundle would pass `platformRoleIsStaff` while holding nothing; a bundle
   * under a key that is not a staff role would grant tokens to somebody the eligibility check
   * refuses. Pinned so the two can never drift.
   */
  it('has exactly the staff roles as its keys', () => {
    expect(Object.keys(PLATFORM_ROLE_CAPABILITIES).sort()).toEqual(
      [...PLATFORM_STAFF_ROLES].sort()
    );
  });

  it('bundle includes VIEW_ANY_REQUEST_FILE for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.VIEW_ANY_REQUEST_FILE);
  });

  it('maps CLOSE_ANY_REQUEST to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST).toBe('close_any_request');
  });

  it('bundle includes CLOSE_ANY_REQUEST for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST);
  });

  it('maps VIEW_PLATFORM_ADMIN to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN).toBe('view_platform_admin');
  });

  it('bundle includes VIEW_PLATFORM_ADMIN for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN);
  });
  it('maps ASSIGN_ANY_REQUEST_OWNER to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER).toBe('assign_any_request_owner');
  });

  it('maps MANAGE_INTERNAL_NOTES to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_INTERNAL_NOTES).toBe('manage_internal_notes');
  });

  it('maps DELETE_ANY_INTERNAL_NOTE to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.DELETE_ANY_INTERNAL_NOTE).toBe('delete_any_internal_note');
  });

  it('bundle includes the two BAL-541 staff tokens for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(
      PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER
    );
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.MANAGE_INTERNAL_NOTES);
  });

  it('bundle includes the two BAL-404 engagement tokens for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT);
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(
      PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM
    );
  });

  it('maps FAST_FORWARD_REQUEST to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.FAST_FORWARD_REQUEST).toBe('fast_forward_request');
  });

  it('bundle includes FAST_FORWARD_REQUEST for the staff roles', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(PLATFORM_CAPABILITIES.FAST_FORWARD_REQUEST);
    expect(PLATFORM_ROLE_CAPABILITIES.super_admin).toContain(
      PLATFORM_CAPABILITIES.FAST_FORWARD_REQUEST
    );
  });
});

/**
 * BAL-541 — the request-owner token. Same allow/deny table as its siblings: staffing a request is
 * Balo's own business, so both party axes are bypassed and a plain `user` must never hold it.
 */
describe('platformRoleHasCapability — ASSIGN_ANY_REQUEST_OWNER', () => {
  it.each(['admin', 'super_admin'])('grants ASSIGN_ANY_REQUEST_OWNER to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies ASSIGN_ANY_REQUEST_OWNER to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER)).toBe(
        false
      );
    }
  );
});

/**
 * BAL-541 — the internal-notes token. Gates a READ as well as a write (there is no party-axis
 * reader for staff-only text), so the deny half of this table is the entire confidentiality
 * boundary for note bodies — not a formality.
 */
describe('platformRoleHasCapability — MANAGE_INTERNAL_NOTES', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_INTERNAL_NOTES to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_INTERNAL_NOTES)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_INTERNAL_NOTES to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_INTERNAL_NOTES)).toBe(
        false
      );
    }
  );
});

/**
 * BAL-541 — the axis's FIRST role-differentiated token: `super_admin` only. `admin` sits on the
 * DENY side here and nowhere else, which is the whole point — it is what lets "author or
 * super_admin" be expressed without a `platformRole === 'super_admin'` read in feature code.
 */
describe('platformRoleHasCapability — DELETE_ANY_INTERNAL_NOTE', () => {
  it('grants DELETE_ANY_INTERNAL_NOTE to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.DELETE_ANY_INTERNAL_NOTE)
    ).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies DELETE_ANY_INTERNAL_NOTE to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.DELETE_ANY_INTERNAL_NOTE)).toBe(
        false
      );
    }
  );
});

/**
 * BAL-553 ⟦R3⟧ — the impersonation entry-point token. Same shape as `DELETE_ANY_INTERNAL_NOTE`:
 * `super_admin` ONLY, and `admin` sits on the DENY side deliberately — operating as another user
 * is strictly more powerful than every capability in the staff bundle combined.
 */
describe('platformRoleHasCapability — IMPERSONATE_USER', () => {
  it('grants IMPERSONATE_USER to super_admin', () => {
    expect(platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.IMPERSONATE_USER)).toBe(
      true
    );
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies IMPERSONATE_USER to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.IMPERSONATE_USER)).toBe(false);
    }
  );

  it('maps IMPERSONATE_USER to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.IMPERSONATE_USER).toBe('impersonate_user');
  });
});

/**
 * BAL-550 — the capture-health re-drive token. Same shape as `DELETE_ANY_INTERNAL_NOTE` /
 * `IMPERSONATE_USER`: `super_admin` ONLY, `admin` on the DENY side deliberately (D7).
 */
describe('platformRoleHasCapability — REDRIVE_JOB', () => {
  it('grants REDRIVE_JOB to super_admin', () => {
    expect(platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.REDRIVE_JOB)).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies REDRIVE_JOB to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.REDRIVE_JOB)).toBe(false);
    }
  );

  it('maps REDRIVE_JOB to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.REDRIVE_JOB).toBe('redrive_job');
  });
});

/**
 * BAL-560 — the per-user override WRITE token. Same shape as `DELETE_ANY_INTERNAL_NOTE` /
 * `IMPERSONATE_USER` / `REDRIVE_JOB`: `super_admin` ONLY, `admin` on the DENY side deliberately.
 * ADR-1035 §A1.3 — granting a power is strictly greater than the power granted, so a holder in
 * the shared staff bundle would make every `admin` a latent `super_admin`.
 */
describe('platformRoleHasCapability — MANAGE_STAFF_CAPABILITIES', () => {
  it('grants MANAGE_STAFF_CAPABILITIES to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.MANAGE_STAFF_CAPABILITIES)
    ).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_STAFF_CAPABILITIES to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_STAFF_CAPABILITIES)).toBe(
        false
      );
    }
  );

  it('maps MANAGE_STAFF_CAPABILITIES to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_STAFF_CAPABILITIES).toBe('manage_staff_capabilities');
  });

  // D13 — `PLATFORM_STAFF_BUNDLE` is module-private, so the "not in the bundle" claim is asserted
  // via the role map exactly as the three sibling tokens above already do. Do NOT export the
  // bundle to make this read more directly.
  it('admin does NOT hold MANAGE_STAFF_CAPABILITIES', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(
      PLATFORM_CAPABILITIES.MANAGE_STAFF_CAPABILITIES
    );
  });
});

/**
 * BAL-541 — `platformRoleIsStaff` answers a question about a SUBJECT (may this user be named as a
 * request's Balo owner?), not about an actor's rights. Its truth table is locked here because
 * `@balo/db`'s `assignOwner` refuses a candidate on its say-so, in-transaction.
 */
describe('platformRoleIsStaff', () => {
  it.each([...PLATFORM_STAFF_ROLES])('treats %s as staff', (role) => {
    expect(platformRoleIsStaff(role)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert', 'ADMIN', 'superadmin'])(
    'treats %s as NOT staff',
    (role) => {
      expect(platformRoleIsStaff(role)).toBe(false);
    }
  );
});

/**
 * BAL-540 — the request-close override token. Same allow/deny table as its siblings: closing
 * somebody else's sourcing process bypasses BOTH party axes and is Balo-staff-only.
 */
describe('platformRoleHasCapability — CLOSE_ANY_REQUEST', () => {
  it.each(['admin', 'super_admin'])('grants CLOSE_ANY_REQUEST to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])('denies CLOSE_ANY_REQUEST to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST)).toBe(false);
  });
});

/**
 * BAL-534 / ADR-1053 Amendment 1 — the "see the Balo admin surfaces at all" token. Same
 * allow/deny table as its siblings.
 */
describe('platformRoleHasCapability — VIEW_PLATFORM_ADMIN', () => {
  it.each(['admin', 'super_admin'])('grants VIEW_PLATFORM_ADMIN to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])('denies VIEW_PLATFORM_ADMIN to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)).toBe(false);
  });
});

/**
 * BAL-548 / ADR-1055 — the alert-close capability. Same allow/deny table as its siblings:
 * closing a no-finder `admin_alerts` row is the support role's ordinary work, so BOTH staff
 * roles hold it and a plain `user` must never.
 */
describe('platformRoleHasCapability — RESOLVE_ADMIN_ALERTS', () => {
  it.each(['admin', 'super_admin'])('grants RESOLVE_ADMIN_ALERTS to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.RESOLVE_ADMIN_ALERTS)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies RESOLVE_ADMIN_ALERTS to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.RESOLVE_ADMIN_ALERTS)).toBe(
        false
      );
    }
  );

  it('maps RESOLVE_ADMIN_ALERTS to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.RESOLVE_ADMIN_ALERTS).toBe('resolve_admin_alerts');
  });
});

/**
 * BAL-549 — the application-decision capability. Same allow/deny table as its siblings:
 * deciding an expert application is the support role's ordinary work, so BOTH staff roles hold
 * it and a plain `user` must never.
 */
describe('platformRoleHasCapability — REVIEW_EXPERT_APPLICATIONS', () => {
  it.each(['admin', 'super_admin'])('grants REVIEW_EXPERT_APPLICATIONS to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.REVIEW_EXPERT_APPLICATIONS)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies REVIEW_EXPERT_APPLICATIONS to %s',
    (role) => {
      expect(
        platformRoleHasCapability(role, PLATFORM_CAPABILITIES.REVIEW_EXPERT_APPLICATIONS)
      ).toBe(false);
    }
  );

  it('maps REVIEW_EXPERT_APPLICATIONS to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.REVIEW_EXPERT_APPLICATIONS).toBe('review_expert_applications');
  });
});

/**
 * BAL-404 — the engagement-cancel override token. Same allow/deny table as its siblings: a
 * cancel that bypasses BOTH party axes is Balo-staff-only, and a plain `user` must never hold it.
 */
describe('platformRoleHasCapability — CANCEL_ANY_ENGAGEMENT', () => {
  it.each(['admin', 'super_admin'])('grants CANCEL_ANY_ENGAGEMENT to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies CANCEL_ANY_ENGAGEMENT to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT)).toBe(
        false
      );
    }
  );

  it('maps CANCEL_ANY_ENGAGEMENT to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.CANCEL_ANY_ENGAGEMENT).toBe('cancel_any_engagement');
  });
});

/**
 * BAL-404 — the engagement action-item write token. Same allow/deny table as its siblings: the
 * Balo-staff arm of `gateEngagementParticipant`, made explicit where it used to pass by
 * fall-through.
 */
describe('platformRoleHasCapability — MANAGE_ANY_ENGAGEMENT_ACTION_ITEM', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_ANY_ENGAGEMENT_ACTION_ITEM to %s', (role) => {
    expect(
      platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM)
    ).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_ANY_ENGAGEMENT_ACTION_ITEM to %s',
    (role) => {
      expect(
        platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM)
      ).toBe(false);
    }
  );

  it('maps MANAGE_ANY_ENGAGEMENT_ACTION_ITEM to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_ANY_ENGAGEMENT_ACTION_ITEM).toBe(
      'manage_any_engagement_action_item'
    );
  });
});

/**
 * BAL-534 fix round F1/F4 (SEC LOW) — `PLATFORM_ROLE_CAPABILITIES[role]` is a bare index into a
 * plain object literal, which also resolves INHERITED members. A role of `constructor` /
 * `__proto__` / `toString` must still deny every capability rather than returning an inherited
 * function/object and throwing out of `.includes`.
 */
describe('platformRoleHasCapability — prototype-chain role names', () => {
  const pollutingRoles = ['constructor', '__proto__', 'toString'];
  const everyCapability = Object.values(PLATFORM_CAPABILITIES);

  it.each(pollutingRoles)('denies every capability for role %s, without throwing', (role) => {
    for (const capability of everyCapability) {
      expect(() => platformRoleHasCapability(role, capability)).not.toThrow();
      expect(platformRoleHasCapability(role, capability)).toBe(false);
    }
  });
});

describe('platformRoleHasCapability — MANAGE_ANY_REQUEST_SOURCING', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_ANY_REQUEST_SOURCING to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_ANY_REQUEST_SOURCING to %s',
    (role) => {
      expect(
        platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING)
      ).toBe(false);
    }
  );

  it('maps MANAGE_ANY_REQUEST_SOURCING to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING).toBe('manage_any_request_sourcing');
  });
});

describe('platformRoleHasCapability — MANAGE_ANY_KICKOFF_GATE', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_ANY_KICKOFF_GATE to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_ANY_KICKOFF_GATE to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE)).toBe(
        false
      );
    }
  );

  it('maps MANAGE_ANY_KICKOFF_GATE to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE).toBe('manage_any_kickoff_gate');
  });
});

describe('platformRoleHasCapability — MANAGE_PARTY_DOMAINS', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_PARTY_DOMAINS to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_PARTY_DOMAINS)).toBe(true);
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_PARTY_DOMAINS to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_PARTY_DOMAINS)).toBe(
        false
      );
    }
  );

  it('maps MANAGE_PARTY_DOMAINS to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_PARTY_DOMAINS).toBe('manage_party_domains');
  });
});

describe('platformRoleHasCapability — MANAGE_COMPANY_DETAILS', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_COMPANY_DETAILS to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_COMPANY_DETAILS)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_COMPANY_DETAILS to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_COMPANY_DETAILS)).toBe(
        false
      );
    }
  );

  it('maps MANAGE_COMPANY_DETAILS to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_COMPANY_DETAILS).toBe('manage_company_details');
  });
});

describe('platformRoleHasCapability — PROVISION_CLIENT_COMPANY', () => {
  it.each(['admin', 'super_admin'])('grants PROVISION_CLIENT_COMPANY to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies PROVISION_CLIENT_COMPANY to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY)).toBe(
        false
      );
    }
  );

  it('maps PROVISION_CLIENT_COMPANY to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.PROVISION_CLIENT_COMPANY).toBe('provision_client_company');
  });
});

describe('platformRoleHasCapability — SEND_PROPOSAL_TO_CLIENT', () => {
  it.each(['admin', 'super_admin'])('grants SEND_PROPOSAL_TO_CLIENT to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies SEND_PROPOSAL_TO_CLIENT to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT)).toBe(
        false
      );
    }
  );

  it('maps SEND_PROPOSAL_TO_CLIENT to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT).toBe('send_proposal_to_client');
  });
});

describe('platformRoleHasCapability — VIEW_REQUEST_EMAIL_REPLIES', () => {
  it.each(['admin', 'super_admin'])('grants VIEW_REQUEST_EMAIL_REPLIES to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies VIEW_REQUEST_EMAIL_REPLIES to %s',
    (role) => {
      expect(
        platformRoleHasCapability(role, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES)
      ).toBe(false);
    }
  );

  it('maps VIEW_REQUEST_EMAIL_REPLIES to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES).toBe('view_request_email_replies');
  });
});

describe('platformRoleHasCapability — MANAGE_EXPERT_IDENTITY (BAL-692, super_admin only)', () => {
  it('grants MANAGE_EXPERT_IDENTITY to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY)
    ).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_EXPERT_IDENTITY to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY)).toBe(
        false
      );
    }
  );

  it('holders are exactly {super_admin} on the role-only and null-override arms', () => {
    const token = PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY;
    const roles = ['user', 'admin', 'super_admin'] as const satisfies readonly PlatformRole[];
    const byRole = roles.filter((r) => platformRoleHasCapability(r, token));
    const byActor = roles.filter((r) => platformActorHasCapability(r, null, token));
    expect(byRole).toEqual(['super_admin']);
    expect(byActor).toEqual(['super_admin']);
  });

  it('is not in the staff bundle an admin holds', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(
      PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY
    );
  });

  it('maps MANAGE_EXPERT_IDENTITY to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_EXPERT_IDENTITY).toBe('manage_expert_identity');
  });
});

describe('platformRoleHasCapability — MANAGE_BILLING_CONFIG (BAL-711, super_admin only)', () => {
  it('grants MANAGE_BILLING_CONFIG to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG)
    ).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_BILLING_CONFIG to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG)).toBe(
        false
      );
    }
  );

  it('holders are exactly {super_admin} on the role-only and null-override arms', () => {
    const token = PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG;
    const roles = ['user', 'admin', 'super_admin'] as const satisfies readonly PlatformRole[];
    const byRole = roles.filter((r) => platformRoleHasCapability(r, token));
    const byActor = roles.filter((r) => platformActorHasCapability(r, null, token));
    expect(byRole).toEqual(['super_admin']);
    expect(byActor).toEqual(['super_admin']);
  });

  it('is not in the staff bundle an admin holds', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(
      PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG
    );
  });

  it('maps MANAGE_BILLING_CONFIG to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG).toBe('manage_billing_config');
  });
});

describe('platformRoleHasCapability — MANAGE_REQUEST_STARTERS (BAL-726, both staff roles)', () => {
  it.each(['admin', 'super_admin'])('grants MANAGE_REQUEST_STARTERS to %s', (role) => {
    expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS)).toBe(
      true
    );
  });

  it.each(['user', '', 'owner', 'member', 'expert'])(
    'denies MANAGE_REQUEST_STARTERS to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS)).toBe(
        false
      );
    }
  );

  it('holders are exactly {admin, super_admin} on the role-only and null-override arms', () => {
    const token = PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS;
    const roles = ['user', 'admin', 'super_admin'] as const satisfies readonly PlatformRole[];
    expect(roles.filter((r) => platformRoleHasCapability(r, token))).toEqual([
      'admin',
      'super_admin',
    ]);
    expect(roles.filter((r) => platformActorHasCapability(r, null, token))).toEqual([
      'admin',
      'super_admin',
    ]);
  });

  it('is in the staff bundle an admin holds', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).toContain(
      PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS
    );
  });

  it('maps MANAGE_REQUEST_STARTERS to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS).toBe('manage_request_starters');
  });
});

describe('platformRoleHasCapability — TRANSFER_PARTY_OWNERSHIP (BAL-691, super_admin only)', () => {
  it('grants TRANSFER_PARTY_OWNERSHIP to super_admin', () => {
    expect(
      platformRoleHasCapability('super_admin', PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP)
    ).toBe(true);
  });

  it.each(['admin', 'user', '', 'owner', 'member', 'expert'])(
    'denies TRANSFER_PARTY_OWNERSHIP to %s',
    (role) => {
      expect(platformRoleHasCapability(role, PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP)).toBe(
        false
      );
    }
  );

  it('holders are exactly {super_admin} on the role-only and null-override arms', () => {
    const token = PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP;
    const roles = ['user', 'admin', 'super_admin'] as const satisfies readonly PlatformRole[];
    const byRole = roles.filter((r) => platformRoleHasCapability(r, token));
    const byActor = roles.filter((r) => platformActorHasCapability(r, null, token));
    expect(byRole).toEqual(['super_admin']);
    expect(byActor).toEqual(['super_admin']);
  });

  it('is not in the staff bundle an admin holds', () => {
    expect(PLATFORM_ROLE_CAPABILITIES.admin).not.toContain(
      PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP
    );
  });

  it('maps TRANSFER_PARTY_OWNERSHIP to its snake_case token', () => {
    expect(PLATFORM_CAPABILITIES.TRANSFER_PARTY_OWNERSHIP).toBe('transfer_party_ownership');
  });
});

/**
 * BAL-558 — "pinned by a test asserting exactly that" (the ticket's AC): the two new tokens are
 * held by EXACTLY the actor set the deleted `requireAdmin()` admitted, `{admin, super_admin}` =
 * `PLATFORM_ADMIN_ROLES`. Checked on both the role-only arm and the null-override actor arm, so
 * a bundle move that only one of the two functions sees still fails here.
 */
const EVERY_PLATFORM_ROLE = [
  'user',
  'admin',
  'super_admin',
] as const satisfies readonly PlatformRole[];

describe('BAL-558 — the two new tokens are held by EXACTLY the actor set requireAdmin() admitted', () => {
  it.each([
    PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING,
    PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE,
  ])('%s holders === PLATFORM_ADMIN_ROLES (role-only AND null-override arms)', (token) => {
    const byRole = EVERY_PLATFORM_ROLE.filter((r) => platformRoleHasCapability(r, token));
    const byActor = EVERY_PLATFORM_ROLE.filter((r) => platformActorHasCapability(r, null, token));
    // SonarCloud S2871 — a bare `.sort()` coerces to string and orders by UTF-16 code unit;
    // `localeCompare` is stable and locale-independent over these lowercase role names.
    const roleComparator = (a: string, b: string): number => a.localeCompare(b);
    expect([...byRole].sort(roleComparator)).toEqual(
      [...PLATFORM_ADMIN_ROLES].sort(roleComparator)
    );
    expect(byRole).toHaveLength(2);
    expect(byActor).toEqual(byRole);
    expect(PLATFORM_ADMIN_ROLES.size).toBe(2); // non-vacuity: the comparison set is not empty
  });
});
