import { describe, it, expect } from 'vitest';
import type { PublicExpertProfile } from '@balo/db';
import type { PublicReviewEntry } from '@balo/shared/reviews';
import {
  mapProfileToView,
  mapReviewEntriesToView,
  formatPeriod,
  formatDuration,
} from './profile-view';

// Minimal valid PublicExpertProfile graph; tests override the bits they assert.
function makeProfile(overrides: Partial<PublicExpertProfile> = {}): PublicExpertProfile {
  const base = {
    id: 'expert-1',
    agencyId: null,
    rateCents: null,
    yearStartedSalesforce: null,
    headline: 'Salesforce Architect',
    bio: 'A bio.',
    availableForWork: true,
    bookable: true,
    vertical: { name: 'Salesforce', slug: 'salesforce' },
    consultationCount: 0,
    // ⚠ `rating_average` is `numeric(2,1)`, so Drizzle's relational `columns:` allow-list
    // hands back a STRING. The fixture mirrors the raw row so the mapper's
    // `parseRatingAverage` is genuinely exercised rather than bypassed by a pre-parsed
    // number — that string→number seam is the trap this feature had to avoid.
    ratingAverage: null,
    ratingCount: 0,
    user: {
      id: 'user-1',
      firstName: 'Priya',
      lastName: 'Raman',
      avatarUrl: 'avatar-key',
      country: 'Australia',
      countryCode: 'AU',
      timezone: 'Australia/Melbourne',
    },
    agency: null,
    competencies: [],
    certifications: [],
    languages: [],
    industries: [],
    workHistory: [],
  };
  return { ...base, ...overrides } as unknown as PublicExpertProfile;
}

describe('mapProfileToView — bookable', () => {
  it('carries the profile’s bookable flag through, both ways', () => {
    expect(mapProfileToView(makeProfile({ bookable: true })).bookable).toBe(true);
    expect(mapProfileToView(makeProfile({ bookable: false })).bookable).toBe(false);
  });
});

describe('mapProfileToView — names & basics', () => {
  it('joins first + last into name and exposes firstName', () => {
    const view = mapProfileToView(makeProfile());
    expect(view.name).toBe('Priya Raman');
    expect(view.firstName).toBe('Priya');
    expect(view.initials).toBe('PR');
  });

  it('falls back to "Salesforce Expert" / "this expert" when names are null', () => {
    const view = mapProfileToView(
      makeProfile({
        user: {
          id: 'u',
          firstName: null,
          lastName: null,
          avatarUrl: null,
          country: null,
          countryCode: null,
          timezone: 'UTC',
        } as PublicExpertProfile['user'],
      })
    );
    expect(view.name).toBe('Salesforce Expert');
    expect(view.firstName).toBe('this expert');
  });

  it('passes through the avatar key (mapper stays pure — no URL resolution)', () => {
    expect(mapProfileToView(makeProfile()).avatarKey).toBe('avatar-key');
  });

  /**
   * BAL-422 — the mapper's job at this seam is the `numeric`-string → number parse. Drizzle
   * types `rating_average` as `string`, so a mapper that passed it through would put `'4.3'`
   * into a `number | null` field and every `.toFixed(1)` downstream would throw at runtime
   * while typechecking clean.
   */
  it('parses the numeric rating_average STRING into a number', () => {
    // ⚠ NO CAST. `PublicExpertProfile['ratingAverage']` really is `string | null` (Drizzle
    // infers `numeric` as `string`), so the fixture typechecks as-is — and that is the
    // point: this assignment IS the compile-time proof that the repository hands back a
    // string. An `as unknown as` here, which is how this shipped, would suppress exactly
    // the check the design leans on, and would keep passing the day someone "fixed" the
    // column's inferred type to `number`.
    const view = mapProfileToView(makeProfile({ ratingAverage: '4.3', ratingCount: 12 }));
    expect(view.ratingAverage).toBe(4.3);
    expect(typeof view.ratingAverage).toBe('number');
    expect(view.ratingCount).toBe(12);
  });

  /** ⚠ NULL MEANS NO REVIEWS — never coalesced to 0, which would fabricate a bad score. */
  it('keeps a null rating null, and never fabricates a zero', () => {
    const view = mapProfileToView(makeProfile());
    expect(view.ratingAverage).toBeNull();
    expect(view.ratingCount).toBe(0);
  });

  /** ⚠ `topRated` is a separate editorial badge — NOT derived from the rating. */
  it('leaves topRated false even for a highly rated expert', () => {
    const view = mapProfileToView(makeProfile({ ratingAverage: '5.0', ratingCount: 30 }));
    expect(view.topRated).toBe(false);
  });

  it('hard-codes baloVerified true and topRated false', () => {
    const view = mapProfileToView(makeProfile());
    expect(view.baloVerified).toBe(true);
    expect(view.topRated).toBe(false);
  });

  it('passes through the real consultation count', () => {
    expect(mapProfileToView(makeProfile({ consultationCount: 3 })).consultationCount).toBe(3);
    expect(mapProfileToView(makeProfile({ consultationCount: 0 })).consultationCount).toBe(0);
  });
});

/**
 * BAL-493 / D1 — this block PREVIOUSLY PINNED THE BUG: it asserted `rateCents: 950 → 9.5`,
 * i.e. the un-marked-up consultant rate, which is LOWER than the client is actually charged.
 * The public profile now emits the client all-in rate, matching `/experts`.
 */
describe('mapProfileToView — vertical', () => {
  it('exposes the vertical name and slug for the paused booking card', () => {
    const view = mapProfileToView(
      makeProfile({
        vertical: { name: 'Workday', slug: 'workday' } as PublicExpertProfile['vertical'],
      })
    );
    expect(view.vertical).toEqual({ name: 'Workday', slug: 'workday' });
  });
});

describe('mapProfileToView — rate', () => {
  it('emits the CLIENT ALL-IN rate per minute (Balo fee included)', () => {
    // applyBaloFee(950, 2500) = round(950 × 12500 / 10000) = round(1187.5) = 1188 → 11.88
    expect(mapProfileToView(makeProfile({ rateCents: 950 })).rate).toBe(11.88);
    // Was 9.5 before D1 — the consultant rate must not be what the public page shows.
    expect(mapProfileToView(makeProfile({ rateCents: 950 })).rate).not.toBe(9.5);
  });

  it('keeps a zero rate as 0, never null', () => {
    expect(mapProfileToView(makeProfile({ rateCents: 0 })).rate).toBe(0);
  });

  it('maps null rateCents to null rate', () => {
    expect(mapProfileToView(makeProfile({ rateCents: null })).rate).toBeNull();
  });
});

/**
 * BAL-493 AC-5 / D1 — the PUBLIC SERIALIZER BOUNDARY invariant, mirrored from
 * `apps/api/src/routes/experts/mapper.test.ts`. Two public serializers, one invariant: the
 * emitted rate is marked up, and no margin / fee-bps / expert-earnings field reaches the
 * client. The un-marked-up `rateCents` stays on the DB row, where
 * `packages/db/src/repositories/experts.integration.test.ts` pins it — that test must keep
 * passing unchanged; if it fails, the markup was put in the wrong layer.
 */
describe('mapProfileToView — public serializer boundary (BAL-493 AC-5)', () => {
  it('leaks no margin, fee-bps or expert-earnings field to the client view-model', () => {
    const view = mapProfileToView(makeProfile({ rateCents: 950 }));
    expect(view).not.toHaveProperty('rateCents');
    expect(view).not.toHaveProperty('baloFeeBps');
    expect(view).not.toHaveProperty('feeBps');
    expect(view).not.toHaveProperty('margin');
    expect(view).not.toHaveProperty('expertEarnings');
    expect(view).not.toHaveProperty('payout');
  });

  it('carries the money figure ONLY as the marked-up `rate` field', () => {
    const view = mapProfileToView(makeProfile({ rateCents: 950 }));
    const moneyKeys = Object.keys(view).filter(
      (k) => k === 'rate' || k.endsWith('Cents') || k.endsWith('Minor') || k.endsWith('Bps')
    );
    expect(moneyKeys).toEqual(['rate']);
    expect(view.rate).toBe(11.88);
  });
});

describe('mapProfileToView — yearsExperience', () => {
  it('computes years from the start year', () => {
    const startYear = new Date().getUTCFullYear() - 11;
    expect(
      mapProfileToView(makeProfile({ yearStartedSalesforce: startYear })).yearsExperience
    ).toBe(11);
  });

  it('maps a null start year to null', () => {
    expect(
      mapProfileToView(makeProfile({ yearStartedSalesforce: null })).yearsExperience
    ).toBeNull();
  });

  it('never returns a negative number', () => {
    const future = new Date().getUTCFullYear() + 5;
    expect(mapProfileToView(makeProfile({ yearStartedSalesforce: future })).yearsExperience).toBe(
      0
    );
  });
});

describe('mapProfileToView — competencies', () => {
  it('dedupes a product across support types to its MAX proficiency and sorts desc', () => {
    const competencies = [
      { product: { id: 's1', name: 'Apex' }, supportType: { id: 't1' }, proficiency: 6 },
      { product: { id: 's1', name: 'Apex' }, supportType: { id: 't2' }, proficiency: 9 },
      { product: { id: 's2', name: 'Flow' }, supportType: { id: 't1' }, proficiency: 4 },
    ];
    const view = mapProfileToView(
      makeProfile({ competencies: competencies as unknown as PublicExpertProfile['competencies'] })
    );
    expect(view.competencies).toHaveLength(2);
    // sorted by proficiency desc → Apex (9) first
    expect(view.competencies[0]).toMatchObject({ name: 'Apex', proficiency: 9, title: 'Expert' });
    expect(view.competencies[1]).toMatchObject({
      name: 'Flow',
      proficiency: 4,
      title: 'Novice',
    });
    expect(view.competencies[0]?.pct).toBe(90);
    expect(view.competencies[0]).not.toHaveProperty('level');
    expect(view.competencies[0]).not.toHaveProperty('tone');
  });

  it('returns an empty array when there are no competencies', () => {
    expect(mapProfileToView(makeProfile()).competencies).toEqual([]);
  });
});

describe('mapProfileToView — languages', () => {
  it('maps language rows and builds a comma-joined label', () => {
    const languages = [
      { language: { name: 'English', flagEmoji: '🇬🇧' } },
      { language: { name: 'Tamil', flagEmoji: null } },
    ];
    const view = mapProfileToView(
      makeProfile({ languages: languages as unknown as PublicExpertProfile['languages'] })
    );
    expect(view.languages).toEqual([
      { name: 'English', flagEmoji: '🇬🇧' },
      { name: 'Tamil', flagEmoji: null },
    ]);
    expect(view.languagesLabel).toBe('English, Tamil');
  });
});

describe('mapProfileToView — certifications', () => {
  it('maps certs and counts them', () => {
    const certifications = [
      { certification: { id: 'c1', name: 'CTA', logoUrl: 'cta.png' } },
      { certification: { id: 'c2', name: 'Platform Dev II', logoUrl: null } },
    ];
    const view = mapProfileToView(
      makeProfile({
        certifications: certifications as unknown as PublicExpertProfile['certifications'],
      })
    );
    expect(view.certCount).toBe(2);
    expect(view.certifications[0]).toEqual({ id: 'c1', name: 'CTA', logoUrl: 'cta.png' });
  });
});

describe('mapProfileToView — agency', () => {
  it('returns null for a freelancer (no agency)', () => {
    expect(mapProfileToView(makeProfile()).agency).toBeNull();
    expect(mapProfileToView(makeProfile()).agencyId).toBeNull();
  });

  it('maps an agency lockup with derived initials', () => {
    const view = mapProfileToView(
      makeProfile({
        agencyId: 'agency-1',
        agency: {
          id: 'agency-1',
          name: 'MIDCAI Consulting',
          slug: 'midcai',
          logoUrl: 'logo.png',
        } as PublicExpertProfile['agency'],
      })
    );
    expect(view.agencyId).toBe('agency-1');
    expect(view.agency).toEqual({
      name: 'MIDCAI Consulting',
      slug: 'midcai',
      logoUrl: 'logo.png',
      initials: 'MC',
    });
  });
});

describe('mapProfileToView — work history formatting', () => {
  it('formats a current role period as "— Present" with an empty duration', () => {
    const view = mapProfileToView(
      makeProfile({
        workHistory: [
          {
            role: 'Founder',
            company: 'MIDCAI',
            startedAt: new Date(Date.UTC(2025, 3, 1)),
            endedAt: null,
            isCurrent: true,
            responsibilities: 'Lead.',
          },
        ] as unknown as PublicExpertProfile['workHistory'],
      })
    );
    expect(view.workHistory[0]).toMatchObject({
      role: 'Founder',
      periodLabel: 'Apr 2025 — Present',
      durationLabel: '',
      isCurrent: true,
      // Legacy plain text arrives as escaped, sanitised paragraph HTML.
      responsibilitiesHtml: '<p>Lead.</p>',
    });
  });

  it('formats a past role period and a year-only duration', () => {
    const view = mapProfileToView(
      makeProfile({
        workHistory: [
          {
            role: 'MD',
            company: 'Horizontal',
            startedAt: new Date(Date.UTC(2020, 3, 1)),
            endedAt: new Date(Date.UTC(2025, 3, 1)),
            isCurrent: false,
            responsibilities: null,
          },
        ] as unknown as PublicExpertProfile['workHistory'],
      })
    );
    expect(view.workHistory[0]?.periodLabel).toBe('Apr 2020 — Apr 2025');
    expect(view.workHistory[0]?.responsibilitiesHtml).toBeNull();
    expect(view.workHistory[0]?.durationLabel).toBe('5 yrs');
  });
});

describe('formatPeriod / formatDuration helpers', () => {
  it('formatPeriod uses Present for current or open-ended roles', () => {
    expect(formatPeriod(new Date(Date.UTC(2025, 3, 1)), null, true)).toBe('Apr 2025 — Present');
    expect(formatPeriod(new Date(Date.UTC(2025, 3, 1)), null, false)).toBe('Apr 2025 — Present');
  });

  it('formatDuration renders "yrs" + "mos"', () => {
    expect(formatDuration(new Date(Date.UTC(2017, 10, 1)), new Date(Date.UTC(2020, 3, 1)))).toBe(
      '2 yrs 5 mos'
    );
  });

  it('formatDuration renders months-only spans', () => {
    expect(formatDuration(new Date(Date.UTC(2020, 0, 1)), new Date(Date.UTC(2020, 8, 1)))).toBe(
      '8 mos'
    );
  });

  it('formatDuration renders a singular year', () => {
    expect(formatDuration(new Date(Date.UTC(2020, 0, 1)), new Date(Date.UTC(2021, 0, 1)))).toBe(
      '1 yr'
    );
  });

  it('formatDuration handles sub-month spans', () => {
    expect(formatDuration(new Date(Date.UTC(2020, 0, 1)), new Date(Date.UTC(2020, 0, 15)))).toBe(
      '< 1 mo'
    );
  });
});

function makeReviewEntry(overrides: Partial<PublicReviewEntry> = {}): PublicReviewEntry {
  return {
    key: 'review-1',
    kind: 'project',
    concludedOnIso: '2026-10-31T23:00:00.000Z',
    products: ['Sales Cloud'],
    engagementRating: 4.5,
    raters: [
      {
        reviewId: 'review-1',
        rating: 5,
        body: 'Great work.',
        name: 'Sam K.',
        descriptor: 'RevOps Lead',
        initials: 'SK',
        ratedAtIso: '2026-10-30T01:00:00.000Z',
      },
    ],
    companyHeader: 'Northwind',
    ...overrides,
  };
}

describe('mapReviewEntriesToView', () => {
  it('maps an entry to exactly the view keys', () => {
    const [view] = mapReviewEntriesToView([makeReviewEntry()]);
    expect(Object.keys(view ?? {}).sort()).toEqual([
      'dateLabel',
      'engagementKind',
      'key',
      'raters',
      'rating',
      'sharedCompanyName',
      'topics',
    ]);
    expect(view).toMatchObject({
      key: 'review-1',
      engagementKind: 'project',
      rating: 4.5,
      topics: ['Sales Cloud'],
      sharedCompanyName: 'Northwind',
    });
  });

  it('renames the rater fields to the component shape and drops ratedAtIso', () => {
    const [view] = mapReviewEntriesToView([makeReviewEntry()]);
    const [rater] = view?.raters ?? [];
    expect(Object.keys(rater ?? {}).sort()).toEqual(['attribution', 'id', 'note', 'rating']);
    expect(rater).toEqual({
      id: 'review-1',
      rating: 5,
      note: 'Great work.',
      attribution: { name: 'Sam K.', descriptor: 'RevOps Lead', initials: 'SK' },
    });
    expect(JSON.stringify(view)).not.toContain('ratedAtIso');
    expect(JSON.stringify(view)).not.toContain('2026-10-30');
  });

  it('formats the conclusion date as month and year in UTC', () => {
    const [view] = mapReviewEntriesToView([makeReviewEntry()]);
    expect(view?.dateLabel).toBe('Oct 2026');
  });

  it('passes a null company header and a null note through', () => {
    const base = makeReviewEntry();
    const [view] = mapReviewEntriesToView([
      makeReviewEntry({
        companyHeader: null,
        raters: [{ ...(base.raters[0] as PublicReviewEntry['raters'][number]), body: null }],
      }),
    ]);
    expect(view?.sharedCompanyName).toBeNull();
    expect(view?.raters[0]?.note).toBeNull();
  });
});

describe('mapProfileToView — reviews', () => {
  it('carries the mapped entries', () => {
    const view = mapProfileToView(makeProfile(), [makeReviewEntry()]);
    expect(view.reviews).toHaveLength(1);
    expect(view.reviews?.[0]?.key).toBe('review-1');
  });

  it('passes null through when the entries failed to load', () => {
    expect(mapProfileToView(makeProfile(), null).reviews).toBeNull();
  });

  it('carries an empty list for an unreviewed expert', () => {
    expect(mapProfileToView(makeProfile(), []).reviews).toEqual([]);
  });
});
