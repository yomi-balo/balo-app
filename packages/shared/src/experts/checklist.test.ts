import { describe, it, expect } from 'vitest';
import {
  EXPERT_CHECKLIST_ITEM_KEYS,
  SEARCHABLE_ITEM_KEYS,
  BOOKABLE_ITEM_KEYS,
  deriveExpertChecklist,
  hasLiveCalendarConnection,
  RECONNECT_NEEDED_CREDENTIAL_STATUSES,
  calendarConnectionNeedsReconnect,
  withCredentialStatusOverride,
  searchabilityTriggerFor,
  buildSearchabilityAnalyticsProperties,
  buildBookabilityAnalyticsProperties,
  type ExpertChecklistInputs,
  type ExpertCalendarConnectionState,
} from './checklist';
import {
  RECONNECT_NEEDED_CREDENTIAL_STATUSES as RECONNECT_FROM_BARREL,
  calendarConnectionNeedsReconnect as needsReconnectFromBarrel,
} from './index';

// ── Helpers ──────────────────────────────────────────────────────

/** A complete set of inputs — every one of the six items satisfied. */
function completeInputs(overrides: Partial<ExpertChecklistInputs> = {}): ExpertChecklistInputs {
  return {
    headline: 'Salesforce Architect',
    bio: 'Ten years building on the platform.',
    avatarUrl: 'https://cdn.example.com/avatar.png',
    phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    rateCents: 313,
    calendarConnections: [{ id: 'conn-1', credentialStatus: 'ACTIVE' }],
    hasActiveAvailabilityRules: true,
    hasPayoutDetails: true,
    ...overrides,
  };
}

function connection(id: string, credentialStatus: string): ExpertCalendarConnectionState {
  return { id, credentialStatus };
}

// ── T1.1 / T1.2 — hasLiveCalendarConnection (D4 ANY-ACTIVE) ────────

describe('hasLiveCalendarConnection', () => {
  it('is false for EXPIRED, REVOKED, SYNC_PENDING, and no connections at all', () => {
    expect(hasLiveCalendarConnection([connection('g', 'EXPIRED')])).toBe(false);
    expect(hasLiveCalendarConnection([connection('g', 'REVOKED')])).toBe(false);
    expect(hasLiveCalendarConnection([connection('g', 'SYNC_PENDING')])).toBe(false);
    expect(hasLiveCalendarConnection([])).toBe(false);
  });

  it('is true when ANY connection in the set is ACTIVE (D4)', () => {
    expect(hasLiveCalendarConnection([connection('g', 'EXPIRED'), connection('m', 'ACTIVE')])).toBe(
      true
    );
  });
});

// ── BAL-566 R2 — calendarConnectionNeedsReconnect (the dashboard banner) ──

describe('RECONNECT_NEEDED_CREDENTIAL_STATUSES', () => {
  it('is exactly EXPIRED and REVOKED — never ACTIVE, never SYNC_PENDING', () => {
    expect([...RECONNECT_NEEDED_CREDENTIAL_STATUSES]).toEqual(['EXPIRED', 'REVOKED']);
    expect(RECONNECT_NEEDED_CREDENTIAL_STATUSES.has('ACTIVE')).toBe(false);
    expect(RECONNECT_NEEDED_CREDENTIAL_STATUSES.has('SYNC_PENDING')).toBe(false);
  });

  it('is reachable through the @balo/shared/experts barrel as the SAME values', () => {
    expect(RECONNECT_FROM_BARREL).toBe(RECONNECT_NEEDED_CREDENTIAL_STATUSES);
    expect(needsReconnectFromBarrel).toBe(calendarConnectionNeedsReconnect);
  });
});

describe('calendarConnectionNeedsReconnect', () => {
  it.each([
    {
      label: 'no connections at all (never connected — setup, not breakage)',
      statuses: [],
      expected: false,
    },
    { label: 'one ACTIVE connection', statuses: ['ACTIVE'], expected: false },
    { label: 'one EXPIRED connection', statuses: ['EXPIRED'], expected: true },
    { label: 'one REVOKED connection', statuses: ['REVOKED'], expected: true },
    {
      label: 'one SYNC_PENDING connection (first-connect provisioning)',
      statuses: ['SYNC_PENDING'],
      expected: false,
    },
    {
      label: 'an EXPIRED connection beside an ACTIVE one (D4 — the calendar still works)',
      statuses: ['EXPIRED', 'ACTIVE'],
      expected: false,
    },
    {
      label: 'SYNC_PENDING beside EXPIRED (nothing works, one has broken)',
      statuses: ['SYNC_PENDING', 'EXPIRED'],
      expected: true,
    },
  ])('$label → $expected', ({ statuses, expected }) => {
    const connections = statuses.map((status, index) => connection(`c${index}`, status));
    expect(connections).toHaveLength(statuses.length);
    expect(calendarConnectionNeedsReconnect(connections)).toBe(expected);
  });

  it('is never true while hasLiveCalendarConnection is true (it consumes the ANY-ACTIVE rule)', () => {
    const healthy = [connection('g', 'REVOKED'), connection('m', 'ACTIVE')];
    expect(hasLiveCalendarConnection(healthy)).toBe(true);
    expect(calendarConnectionNeedsReconnect(healthy)).toBe(false);
  });
});

describe('deriveExpertChecklist — the calendar item', () => {
  it('D4: an expired Google (oldest) + a healthy Microsoft → calendar true, allComplete true', () => {
    const derivation = deriveExpertChecklist(
      completeInputs({
        calendarConnections: [connection('g', 'EXPIRED'), connection('m', 'ACTIVE')],
      })
    );
    expect(derivation.items.calendar).toBe(true);
    expect(derivation.allComplete).toBe(true);
  });

  it('marks calendar incomplete for a non-ACTIVE credential status (EXPIRED)', () => {
    const derivation = deriveExpertChecklist(
      completeInputs({ calendarConnections: [connection('g', 'EXPIRED')] })
    );
    expect(derivation.items.calendar).toBe(false);
    expect(derivation.failingItems).toContain('calendar');
  });

  it('marks calendar incomplete when there are no connections', () => {
    const derivation = deriveExpertChecklist(completeInputs({ calendarConnections: [] }));
    expect(derivation.items.calendar).toBe(false);
  });
});

// ── T1.3 — each item regressing individually ────────────────────

describe('deriveExpertChecklist — each item regressing knocks out allComplete', () => {
  const cases: Array<{
    key: (typeof EXPERT_CHECKLIST_ITEM_KEYS)[number];
    overrides: Partial<ExpertChecklistInputs>;
  }> = [
    { key: 'profile', overrides: { headline: null } },
    { key: 'profile', overrides: { bio: '   ' } },
    { key: 'profile', overrides: { avatarUrl: null } },
    { key: 'phone', overrides: { phoneVerifiedAt: null } },
    { key: 'rate', overrides: { rateCents: null } },
    { key: 'rate', overrides: { rateCents: 0 } },
    { key: 'calendar', overrides: { calendarConnections: [] } },
    { key: 'availability', overrides: { hasActiveAvailabilityRules: false } },
    { key: 'payouts', overrides: { hasPayoutDetails: false } },
  ];

  it.each(cases)(
    'knocking out $key leaves exactly that key in failingItems',
    ({ key, overrides }) => {
      const derivation = deriveExpertChecklist(completeInputs(overrides));
      expect(derivation.items[key]).toBe(false);
      expect(derivation.allComplete).toBe(false);
      expect(derivation.failingItems).toEqual([key]);
      expect(derivation.completedCount).toBe(EXPERT_CHECKLIST_ITEM_KEYS.length - 1);
    }
  );

  it('is allComplete with completedCount 6 and an empty failingItems array when every item passes', () => {
    const derivation = deriveExpertChecklist(completeInputs());
    expect(derivation.allComplete).toBe(true);
    expect(derivation.completedCount).toBe(6);
    expect(derivation.failingItems).toEqual([]);
  });

  it('does not require the number 6 to be hardcoded — derives from EXPERT_CHECKLIST_ITEM_KEYS', () => {
    expect(EXPERT_CHECKLIST_ITEM_KEYS).toHaveLength(6);
  });
});

// ── S1 (fix round 1) — a soft-deleted user forces allComplete false ─

describe('deriveExpertChecklist — S1, a soft-deleted user', () => {
  it('is allComplete: false when every checklist item passes but the user is soft-deleted', () => {
    const derivation = deriveExpertChecklist(
      completeInputs({ userDeletedAt: new Date('2026-08-01T00:00:00Z') })
    );
    expect(derivation.allComplete).toBe(false);
    // The six-item vocabulary is unaffected — this is not a seventh checklist item the
    // expert can "fix" from their settings page.
    expect(derivation.items).toEqual({
      profile: true,
      phone: true,
      rate: true,
      calendar: true,
      availability: true,
      payouts: true,
    });
    expect(derivation.failingItems).toEqual([]);
  });

  it('is allComplete: true when userDeletedAt is null (the live default)', () => {
    const derivation = deriveExpertChecklist(completeInputs({ userDeletedAt: null }));
    expect(derivation.allComplete).toBe(true);
  });

  it('defaults to live (allComplete unaffected) when userDeletedAt is absent entirely', () => {
    const derivation = deriveExpertChecklist(completeInputs());
    expect(derivation.allComplete).toBe(true);
  });
});

// ── A departed profile (agency membership ended on the retire path) ─

describe('deriveExpertChecklist — a departed profile', () => {
  it('is allComplete: false when all six items pass but agencyDepartedAt is set', () => {
    const derivation = deriveExpertChecklist(completeInputs({ agencyDepartedAt: new Date() }));
    expect(derivation.allComplete).toBe(false);
    expect(derivation.completedCount).toBe(6);
    // Not a seventh item the expert can fix from settings: the six-item vocabulary is untouched.
    expect(derivation.failingItems).toEqual([]);
    expect(Object.values(derivation.items).every(Boolean)).toBe(true);
  });

  it('is allComplete: true when agencyDepartedAt is null', () => {
    const derivation = deriveExpertChecklist(completeInputs({ agencyDepartedAt: null }));
    expect(derivation.allComplete).toBe(true);
  });

  it('reads "not departed" when agencyDepartedAt is absent entirely', () => {
    const inputs = completeInputs();
    expect('agencyDepartedAt' in inputs).toBe(false);
    expect(deriveExpertChecklist(inputs).allComplete).toBe(true);
  });

  it('still reports the failing items of an incomplete departed profile', () => {
    const derivation = deriveExpertChecklist(
      completeInputs({ agencyDepartedAt: new Date(), hasPayoutDetails: false })
    );
    expect(derivation.allComplete).toBe(false);
    expect(derivation.failingItems).toEqual(['payouts']);
  });
});

// ── ADR-1065 — the two listing flags ────────────────────────────

/** Profile and rate pass; every other item fails. */
function searchableOnlyInputs(
  overrides: Partial<ExpertChecklistInputs> = {}
): ExpertChecklistInputs {
  return completeInputs({
    phoneVerifiedAt: null,
    calendarConnections: [],
    hasActiveAvailabilityRules: false,
    hasPayoutDetails: false,
    ...overrides,
  });
}

describe('SEARCHABLE_ITEM_KEYS / BOOKABLE_ITEM_KEYS', () => {
  it('pins the two rule tuples', () => {
    expect(SEARCHABLE_ITEM_KEYS).toEqual(['profile', 'rate']);
    expect(BOOKABLE_ITEM_KEYS).toEqual(['profile', 'rate', 'calendar', 'availability', 'phone']);
  });

  it('makes every searchable item a bookable item, and leaves payouts out of both', () => {
    for (const key of SEARCHABLE_ITEM_KEYS) expect(BOOKABLE_ITEM_KEYS).toContain(key);
    expect(SEARCHABLE_ITEM_KEYS).not.toContain('payouts');
    expect(BOOKABLE_ITEM_KEYS).not.toContain('payouts');
  });
});

describe('deriveExpertChecklist — searchable and bookable', () => {
  it('is searchable but not bookable with only profile and rate', () => {
    const derivation = deriveExpertChecklist(searchableOnlyInputs());
    expect(derivation.searchable).toBe(true);
    expect(derivation.bookable).toBe(false);
    expect(derivation.allComplete).toBe(false);
    expect(derivation.searchableFailingItems).toEqual([]);
  });

  it('becomes bookable once calendar, availability and phone pass, with payouts still open', () => {
    const derivation = deriveExpertChecklist(completeInputs({ hasPayoutDetails: false }));
    expect(derivation.searchable).toBe(true);
    expect(derivation.bookable).toBe(true);
    expect(derivation.bookableFailingItems).toEqual([]);
    expect(derivation.allComplete).toBe(false);
    expect(derivation.failingItems).toEqual(['payouts']);
  });

  it.each(['calendar', 'availability', 'phone'] as const)(
    'loses only bookable when %s fails',
    (key) => {
      const overrides: Record<typeof key, Partial<ExpertChecklistInputs>> = {
        calendar: { calendarConnections: [connection('g', 'EXPIRED')] },
        availability: { hasActiveAvailabilityRules: false },
        phone: { phoneVerifiedAt: null },
      };
      const derivation = deriveExpertChecklist(completeInputs(overrides[key]));
      expect(derivation.searchable).toBe(true);
      expect(derivation.bookable).toBe(false);
      expect(derivation.bookableFailingItems).toEqual([key]);
      expect(derivation.searchableFailingItems).toEqual([]);
    }
  );

  it.each([
    { key: 'profile', overrides: { avatarUrl: null } },
    { key: 'rate', overrides: { rateCents: 0 } },
  ] as const)('loses both flags when $key fails', ({ key, overrides }) => {
    const derivation = deriveExpertChecklist(completeInputs(overrides));
    expect(derivation.searchable).toBe(false);
    expect(derivation.bookable).toBe(false);
    expect(derivation.searchableFailingItems).toEqual([key]);
    expect(derivation.bookableFailingItems).toEqual([key]);
  });

  it('never moves either flag on payouts', () => {
    for (const base of [completeInputs(), searchableOnlyInputs({ hasPayoutDetails: true })]) {
      const withPayouts = deriveExpertChecklist(base);
      const withoutPayouts = deriveExpertChecklist({ ...base, hasPayoutDetails: false });
      expect(withoutPayouts.searchable).toBe(withPayouts.searchable);
      expect(withoutPayouts.bookable).toBe(withPayouts.bookable);
    }
  });

  it.each([
    {
      label: 'a soft-deleted user',
      overrides: { userDeletedAt: new Date('2026-08-01T00:00:00Z') },
    },
    {
      label: 'a departed profile',
      overrides: { agencyDepartedAt: new Date('2026-08-01T00:00:00Z') },
    },
  ])('is neither searchable nor bookable for $label, with every item passing', ({ overrides }) => {
    const derivation = deriveExpertChecklist(completeInputs(overrides));
    expect(derivation.searchable).toBe(false);
    expect(derivation.bookable).toBe(false);
    expect(derivation.searchableFailingItems).toEqual([]);
    expect(derivation.bookableFailingItems).toEqual([]);
  });

  it("lists each flag's failing items in its own tuple's order, and leaves failingItems canonical", () => {
    const derivation = deriveExpertChecklist({
      headline: null,
      bio: null,
      avatarUrl: null,
      phoneVerifiedAt: null,
      rateCents: null,
      calendarConnections: [],
      hasActiveAvailabilityRules: false,
      hasPayoutDetails: false,
    });
    expect(derivation.searchableFailingItems).toEqual(['profile', 'rate']);
    expect(derivation.bookableFailingItems).toEqual([
      'profile',
      'rate',
      'calendar',
      'availability',
      'phone',
    ]);
    expect(derivation.failingItems).toEqual([...EXPERT_CHECKLIST_ITEM_KEYS]);
  });
});

// ── T1.4 — withCredentialStatusOverride ─────────────────────────

describe('withCredentialStatusOverride', () => {
  it('replaces only the named connection id, without mutating the input array', () => {
    const original = [connection('g', 'ACTIVE'), connection('m', 'ACTIVE')];
    const next = withCredentialStatusOverride(original, 'g', 'EXPIRED');

    expect(next).toEqual([connection('g', 'EXPIRED'), connection('m', 'ACTIVE')]);
    // Original untouched.
    expect(original).toEqual([connection('g', 'ACTIVE'), connection('m', 'ACTIVE')]);
    expect(next).not.toBe(original);
  });

  it('is a no-op (returns an equivalent, new array) when the id is not present', () => {
    const original = [connection('g', 'ACTIVE')];
    const next = withCredentialStatusOverride(original, 'unknown-id', 'EXPIRED');
    expect(next).toEqual(original);
    expect(next).not.toBe(original);
  });
});

// ── searchabilityTriggerFor ──────────────────────────────────────

describe('searchabilityTriggerFor', () => {
  it('derives the trigger from the NEW boolean, never a stored direction', () => {
    expect(searchabilityTriggerFor(true)).toBe('checklist_complete');
    expect(searchabilityTriggerFor(false)).toBe('checklist_regressed');
  });
});

// ── buildSearchabilityAnalyticsProperties ────────────────────────

describe('buildSearchabilityAnalyticsProperties', () => {
  it('builds the exact D7 property bag, with distinct_id set to expertProfileId', () => {
    const props = buildSearchabilityAnalyticsProperties({
      expertProfileId: 'profile-1',
      searchable: false,
      previousSearchable: true,
      failingItems: ['calendar', 'payouts'],
    });

    expect(props).toEqual({
      expert_id: 'profile-1',
      searchable: false,
      trigger: 'checklist_regressed',
      failing_items: ['calendar', 'payouts'],
      previous_state: true,
      distinct_id: 'profile-1',
    });
  });

  it('failing_items is always present and empty when searchable', () => {
    const props = buildSearchabilityAnalyticsProperties({
      expertProfileId: 'profile-1',
      searchable: true,
      previousSearchable: false,
      failingItems: [],
    });
    expect(props.failing_items).toEqual([]);
    expect(props.trigger).toBe('checklist_complete');
  });
});

// ── buildBookabilityAnalyticsProperties ──────────────────────────

describe('buildBookabilityAnalyticsProperties', () => {
  it('builds the exact property bag, with distinct_id set to expertProfileId', () => {
    const failingItems = ['calendar', 'phone'] as const;
    const props = buildBookabilityAnalyticsProperties({
      expertProfileId: 'profile-1',
      bookable: false,
      previousBookable: true,
      failingItems,
      source: 'calendar_credential_break',
    });

    expect(props).toEqual({
      expert_id: 'profile-1',
      bookable: false,
      previous_state: true,
      failing_items: ['calendar', 'phone'],
      source: 'calendar_credential_break',
      distinct_id: 'profile-1',
    });
    expect(props.failing_items).not.toBe(failingItems);
  });
});
