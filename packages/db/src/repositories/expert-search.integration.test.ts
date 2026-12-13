import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import {
  agencies,
  consultations,
  expertProfiles,
  industries,
  languages,
  verticals,
  categories,
  products,
  supportTypes,
  users,
} from '../schema';
import { referenceDataRepository } from './reference-data';
import { expertsRepository } from './experts';
import { usersRepository } from './users';
import { meetingFactory, searchExpertFactory, userFactory } from '../test/factories';
import {
  EXPECTED_CONSULTATION_COUNT,
  UNCOUNTED_CONSULTATION_LABELS,
  seedConsultationCountMatrix,
} from '../test/helpers/consultation-count-matrix';
import {
  expertSearchRepository,
  buildWhereConditions,
  buildOrderBy,
  timeframeBoundary,
  type ExpertSearchParams,
} from './expert-search';

// ── Inline taxonomy seeding (global-setup seeds ONLY the vertical) ──

let seq = 0;
function uniq(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

async function getVerticalId(): Promise<string> {
  return (await referenceDataRepository.getSalesforceVertical()).id;
}

async function createProduct(verticalId: string, name: string): Promise<string> {
  const [cat] = await db
    .insert(categories)
    .values({ verticalId, name: uniq('cat'), slug: uniq('cat-slug') })
    .returning();
  const [row] = await db
    .insert(products)
    .values({ verticalId, categoryId: cat!.id, name, slug: uniq('product-slug') })
    .returning();
  return row!.id;
}

async function createSupportType(verticalId: string, name: string): Promise<string> {
  const [row] = await db
    .insert(supportTypes)
    .values({ verticalId, name, slug: uniq('st-slug') })
    .returning();
  return row!.id;
}

async function createLanguage(
  name: string,
  flagEmoji: string | null = '🏳️',
  sortOrder = 0
): Promise<string> {
  const [row] = await db
    .insert(languages)
    .values({ name, code: uniq('lang'), flagEmoji, sortOrder })
    .returning();
  return row!.id;
}

async function createIndustry(name: string): Promise<string> {
  const [row] = await db
    .insert(industries)
    .values({ name, slug: uniq('ind-slug') })
    .returning();
  return row!.id;
}

async function createAgency(name: string, logoUrl: string | null): Promise<string> {
  const [row] = await db
    .insert(agencies)
    .values({ name, slug: uniq('agency-slug'), logoUrl })
    .returning();
  return row!.id;
}

/** Build a complete ExpertSearchParams with sensible defaults for tests. */
function params(over: Partial<ExpertSearchParams> & { verticalId: string }): ExpertSearchParams {
  return {
    productIds: [],
    supportTypeIds: [],
    languageIds: [],
    industryIds: [],
    timeframe: undefined,
    rateMinCents: undefined,
    rateMaxCents: undefined,
    sort: 'best_match',
    page: 1,
    pageSize: 20,
    now: new Date('2026-06-02T00:00:00.000Z'),
    ...over,
  };
}

const NOW = new Date('2026-06-02T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

// ── resolveVerticalId ───────────────────────────────────────────────

describe('expertSearchRepository.resolveVerticalId', () => {
  it('resolves the salesforce slug to its id', async () => {
    const verticalId = await getVerticalId();
    const resolved = await expertSearchRepository.resolveVerticalId('salesforce');
    expect(resolved).toBe(verticalId);
  });

  it('returns null for an unknown slug', async () => {
    const resolved = await expertSearchRepository.resolveVerticalId('does-not-exist');
    expect(resolved).toBeNull();
  });
});

// ── Vertical-as-data: a SECOND vertical adapts with NO code change ──────────
//
// Guards the load-bearing acceptance criterion (AC #4 / #2): adding a vertical
// is a pure DATA operation. We seed an entire second vertical (vertical →
// categories → products → support types → approved experts) INLINE, using only
// the generic helpers, with support-type slugs that DIFFER from Salesforce's —
// which is only possible because support_types is now (vertical_id, slug)-unique
// rather than globally slug-unique. This whole block fails pre-change (the mock
// support-type slugs collide on the old global unique) and passes post-change.

/** Insert a brand-new vertical with a unique slug; returns its id + slug. */
async function createMockVertical(): Promise<{ id: string; slug: string }> {
  const slug = uniq('mock-vertical');
  const [row] = await db
    .insert(verticals)
    .values({ name: uniq('Mock Vertical'), slug, isActive: true })
    .returning();
  return { id: row!.id, slug };
}

describe('expertSearchRepository — vertical-as-data (second vertical, no code change)', () => {
  it('isolates search + computes facets purely from the mock vertical data', async () => {
    const sfVerticalId = await getVerticalId();

    // ── 1. Seed a second vertical entirely as DATA ──────────────────────────
    const mock = await createMockVertical();

    // Mock products under their own category.
    const mockProductId = await createProduct(mock.id, uniq('Mock Product'));

    // Mock support types with slugs that DIFFER from Salesforce's — only legal
    // post-change (composite (vertical_id, slug) unique).
    const mockSupportTypeId = await createSupportType(mock.id, 'Mock Implementation');
    await createSupportType(mock.id, 'Mock Audit');

    // ── 2. Approved + searchable experts in the mock vertical ───────────────
    const mockExpert = await searchExpertFactory({
      verticalId: mock.id,
      competencies: [{ productId: mockProductId, supportTypeId: mockSupportTypeId }],
    });

    // A Salesforce expert that must NOT leak into mock-vertical results.
    const sfProductId = await createProduct(sfVerticalId, uniq('SF Product'));
    const sfSupportTypeId = await createSupportType(sfVerticalId, 'SF Support');
    const sfExpert = await searchExpertFactory({
      verticalId: sfVerticalId,
      competencies: [{ productId: sfProductId, supportTypeId: sfSupportTypeId }],
    });

    // ── 3a. resolveVerticalId resolves the mock slug ────────────────────────
    const resolved = await expertSearchRepository.resolveVerticalId(mock.slug);
    expect(resolved).toBe(mock.id);

    // ── 3b. search is vertical-isolated ─────────────────────────────────────
    const { rows } = await expertSearchRepository.search(
      params({ verticalId: mock.id, pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(mockExpert.id);
    expect(ids).not.toContain(sfExpert.id);

    // ── 3c. facets are computed from LIVE mock data (not a hardcoded list) ──
    const facets = await expertSearchRepository.facetCounts(mock.id);

    // Support-type facets are the MOCK ones, never Salesforce's.
    const supportTypeIds = facets.supportTypes.map((f) => f.id);
    expect(supportTypeIds).toContain(mockSupportTypeId);
    expect(supportTypeIds).not.toContain(sfSupportTypeId);

    // Product facets are the mock products.
    const productIds = facets.products.map((f) => f.id);
    expect(productIds).toContain(mockProductId);
    expect(productIds).not.toContain(sfProductId);

    // ── 3d. filtering by the mock support type works ────────────────────────
    const filtered = await expertSearchRepository.search(
      params({ verticalId: mock.id, supportTypeIds: [mockSupportTypeId], pageSize: 50 })
    );
    expect(filtered.rows.map((r) => r.id)).toEqual([mockExpert.id]);
  });
});

// ── 1. FTS relevance ordering ───────────────────────────────────────

describe('expertSearchRepository.search — FTS relevance ordering', () => {
  it('ranks experts mentioning the query above unrelated experts', async () => {
    const verticalId = await getVerticalId();
    const matching = await searchExpertFactory({
      verticalId,
      headline: 'Agentforce automation specialist',
      bio: 'I build agentforce bots',
    });
    await searchExpertFactory({
      verticalId,
      headline: 'Marketing Cloud email guru',
      bio: 'Journeys and campaigns',
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'agentforce' })
    );

    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.id).toBe(matching.id);
  });
});

// ── 2. Weighted ranking across all three weights (load-bearing) ─────

describe('expertSearchRepository.search — weighted A > B > C ranking', () => {
  it('headline(A) outranks bio(B) outranks product-name(C)', async () => {
    const verticalId = await getVerticalId();
    const term = 'pardot';

    const expertA = await searchExpertFactory({
      verticalId,
      headline: `${term} expert consultant`,
      bio: 'general salesforce work',
    });
    const expertB = await searchExpertFactory({
      verticalId,
      headline: 'Senior consultant',
      bio: `deep ${term} marketing automation experience`,
    });
    const productC = await createProduct(verticalId, `${term} administration`);
    const supportTypeC = await createSupportType(verticalId, 'Technical');
    const expertC = await searchExpertFactory({
      verticalId,
      headline: 'CRM specialist',
      bio: 'works on opportunities',
      competencies: [{ productId: productC, supportTypeId: supportTypeC }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: term, pageSize: 50 })
    );

    const order = rows.map((r) => r.id);
    const idxA = order.indexOf(expertA.id);
    const idxB = order.indexOf(expertB.id);
    const idxC = order.indexOf(expertC.id);

    expect(idxA).toBeGreaterThanOrEqual(0);
    expect(idxB).toBeGreaterThanOrEqual(0);
    expect(idxC).toBeGreaterThanOrEqual(0);
    expect(idxA).toBeLessThan(idxB); // A (headline) > B (bio)
    expect(idxB).toBeLessThan(idxC); // B (bio) > C (product name)
  });
});

// ── 3. Fuzzy fallback within ranking ────────────────────────────────

describe('expertSearchRepository.search — fuzzy trigram fallback', () => {
  it('ranks the misspelled fuzzy hit above a non-matching expert', async () => {
    const verticalId = await getVerticalId();
    const matching = await searchExpertFactory({
      verticalId,
      headline: 'Salesforce platform architect',
      bio: 'Apex and LWC',
    });
    // Unrelated expert: no trigram overlap with "salesfroce" in headline or bio,
    // so it only survives via base visibility and must rank below the fuzzy hit.
    const unrelated = await searchExpertFactory({
      verticalId,
      headline: 'Marketing Cloud email guru',
      bio: 'Journeys and campaigns',
    });

    // "salesfroce" — close enough trigram similarity to the headline token.
    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'salesfroce', sort: 'best_match', pageSize: 50 })
    );

    const ids = rows.map((r) => r.id);
    // The fuzzy near-miss must be returned at all (exercises the > 0.3 predicate).
    expect(ids).toContain(matching.id);

    const idxMatching = ids.indexOf(matching.id);
    const idxUnrelated = ids.indexOf(unrelated.id);
    // The +0.1 * word_similarity rank bump must lift the fuzzy hit above the
    // non-match. When the unrelated expert is filtered out entirely (no trigram
    // overlap → rank 0 but still base-visible), it ranks last via the browse
    // tiebreakers, so the matching expert still precedes it where both appear.
    if (idxUnrelated >= 0) {
      expect(idxMatching).toBeLessThan(idxUnrelated);
    }
  });
});

// ── 3b. Name search (BAL-263) ───────────────────────────────────────
//
// The stored search_vector is generated from headline(A) + bio(B) only — the
// expert's NAME lives on `users` and was never matched before BAL-263. The name
// is controlled via userFactory({ firstName, lastName }) + passing `userId`,
// because the factory's firstName/lastName overrides only feed the username
// slug (createDraft), NOT the users row that search matches on.

describe('expertSearchRepository.search — name matching (BAL-263)', () => {
  it('matches an expert by first name, last name, and full name', async () => {
    const verticalId = await getVerticalId();
    // Distinctive name that does NOT appear in any default headline/bio so the
    // match is unambiguously coming from the name predicate.
    const user = await userFactory({ firstName: 'Zephyrina', lastName: 'Quompublex' });
    const target = await searchExpertFactory({ verticalId, userId: user.id });

    // A decoy expert with a totally different name + default headline/bio.
    const decoyUser = await userFactory({ firstName: 'Bartholomew', lastName: 'Krendlewix' });
    const decoy = await searchExpertFactory({ verticalId, userId: decoyUser.id });

    const byFirst = await expertSearchRepository.search(
      params({ verticalId, query: 'Zephyrina', pageSize: 50 })
    );
    expect(byFirst.rows.map((r) => r.id)).toContain(target.id);
    expect(byFirst.rows.map((r) => r.id)).not.toContain(decoy.id);

    const byLast = await expertSearchRepository.search(
      params({ verticalId, query: 'Quompublex', pageSize: 50 })
    );
    expect(byLast.rows.map((r) => r.id)).toContain(target.id);
    expect(byLast.rows.map((r) => r.id)).not.toContain(decoy.id);

    const byFull = await expertSearchRepository.search(
      params({ verticalId, query: 'Zephyrina Quompublex', pageSize: 50 })
    );
    expect(byFull.rows.map((r) => r.id)).toContain(target.id);
    expect(byFull.rows.map((r) => r.id)).not.toContain(decoy.id);
  });

  it('matches a minor typo in the name via trigram fuzziness', async () => {
    const verticalId = await getVerticalId();
    const user = await userFactory({ firstName: 'Zephyrina', lastName: 'Quompublex' });
    const target = await searchExpertFactory({ verticalId, userId: user.id });

    // "Zephyrena" — one-character typo, close trigram similarity to "Zephyrina".
    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'Zephyrena', pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).toContain(target.id);
  });

  it('ranks a strong name match at the top, above a same-token headline match', async () => {
    const verticalId = await getVerticalId();
    // The person we are searching for, by name. Their headline/bio do NOT contain
    // the query token, so they can only surface (and rank) via the name term.
    const namedUser = await userFactory({ firstName: 'Mxyzptlk', lastName: 'Consultant' });
    const named = await searchExpertFactory({
      verticalId,
      userId: namedUser.id,
      headline: 'Senior delivery lead',
      bio: 'Implementations and rollouts',
    });

    // A different expert whose HEADLINE contains the same token but whose name is
    // unrelated — the name-weighted hit must outrank this headline-only hit.
    const headlineUser = await userFactory({ firstName: 'Greta', lastName: 'Halvorsen' });
    const headlineMatch = await searchExpertFactory({
      verticalId,
      userId: headlineUser.id,
      headline: 'Mxyzptlk platform architect',
      bio: 'General work',
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'Mxyzptlk', sort: 'best_match', pageSize: 50 })
    );

    const ids = rows.map((r) => r.id);
    const idxNamed = ids.indexOf(named.id);
    const idxHeadline = ids.indexOf(headlineMatch.id);
    expect(idxNamed).toBeGreaterThanOrEqual(0);
    expect(idxHeadline).toBeGreaterThanOrEqual(0);
    // A strong name match (word_similarity > 0.5) gets the +10 relevance tier,
    // which decisively outranks the headline-only hit's ts_rank → named tops.
    expect(idxNamed).toBeLessThan(idxHeadline);
  });

  it('does not disturb headline/bio/product matches when the name does not match', async () => {
    const verticalId = await getVerticalId();
    // Expert with a default name; surfaces purely on headline FTS.
    const headlineExpert = await searchExpertFactory({
      verticalId,
      headline: 'Agentforce automation specialist',
      bio: 'I build agentforce bots',
    });
    // Expert whose product name matches but whose name + headline do not.
    const productId = await createProduct(verticalId, 'Agentforce administration');
    const stId = await createSupportType(verticalId, 'Technical');
    const productExpert = await searchExpertFactory({
      verticalId,
      headline: 'CRM specialist',
      bio: 'works on opportunities',
      competencies: [{ productId, supportTypeId: stId }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'agentforce', pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(headlineExpert.id);
    expect(ids).toContain(productExpert.id);
    // Headline (A) still outranks the product-name (C) match — the name term,
    // which neither expert triggers, does not perturb the existing ordering.
    expect(ids.indexOf(headlineExpert.id)).toBeLessThan(ids.indexOf(productExpert.id));
  });
});

// ── 4. OR-within / AND-across ───────────────────────────────────────

describe('expertSearchRepository.search — OR within facet, AND across facets', () => {
  it('(productA OR productB) AND english returns union intersected with english speakers', async () => {
    const verticalId = await getVerticalId();
    const productA = await createProduct(verticalId, uniq('SkillA'));
    const productB = await createProduct(verticalId, uniq('SkillB'));
    const stId = await createSupportType(verticalId, 'Technical');
    const english = await createLanguage('English');
    const spanish = await createLanguage('Spanish');

    // Has productA + English → included
    const e1 = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productA, supportTypeId: stId }],
      languages: [{ languageId: english }],
    });
    // Has productB + English → included
    const e2 = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productB, supportTypeId: stId }],
      languages: [{ languageId: english }],
    });
    // Has productA but only Spanish → excluded (AND across facets)
    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productA, supportTypeId: stId }],
      languages: [{ languageId: spanish }],
    });

    const { rows, total } = await expertSearchRepository.search(
      params({
        verticalId,
        productIds: [productA, productB],
        languageIds: [english],
        pageSize: 50,
      })
    );

    const ids = rows.map((r) => r.id).sort();
    expect(ids).toEqual([e1.id, e2.id].sort());
    expect(total).toBe(2);
    // No row multiplication — each expert appears once.
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ── 5. supportTypes filter ──────────────────────────────────────────

describe('expertSearchRepository.search — supportTypes filter', () => {
  it('filters by support_types.id via expert_competency.support_type_id', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const stWanted = await createSupportType(verticalId, 'Architecture');
    const stOther = await createSupportType(verticalId, 'Training');

    const wanted = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productId, supportTypeId: stWanted }],
    });
    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productId, supportTypeId: stOther }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, supportTypeIds: [stWanted], pageSize: 50 })
    );

    expect(rows.map((r) => r.id)).toEqual([wanted.id]);
  });
});

// ── 5b. industries filter ───────────────────────────────────────────

describe('expertSearchRepository.search — industries filter', () => {
  it('filters by industries.id via expert_industries', async () => {
    const verticalId = await getVerticalId();
    const wantedIndustry = await createIndustry('Technology');
    const otherIndustry = await createIndustry('Finance');

    const wanted = await searchExpertFactory({ verticalId });
    await expertsRepository.syncIndustries(wanted.id, [wantedIndustry]);

    const other = await searchExpertFactory({ verticalId });
    await expertsRepository.syncIndustries(other.id, [otherIndustry]);

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, industryIds: [wantedIndustry], pageSize: 50 })
    );

    const ids = rows.map((r) => r.id);
    expect(ids).toContain(wanted.id);
    expect(ids).not.toContain(other.id);
  });
});

// ── 6. Timeframe bands (order, never filter) ────────────────────────

describe('expertSearchRepository.search — availability never filters', () => {
  it('returns searchable experts whether the cached slot is missing, past or future', async () => {
    const verticalId = await getVerticalId();
    const nullCache = await searchExpertFactory({ verticalId, earliestAvailableAt: undefined });
    const pastCache = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() - DAY),
    });
    const futureCache = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY),
    });

    const result = await expertSearchRepository.search(
      params({ verticalId, now: NOW, pageSize: 50 })
    );
    expect(result.rows.map((r) => r.id).sort()).toEqual(
      [nullCache.id, pastCache.id, futureCache.id].sort()
    );
    expect(result.inWindowTotal).toBeNull();
  });
});

describe('expertSearchRepository.search — timeframe bands', () => {
  it('orders in-window, then bookable-later, then not bookable, and removes nobody', async () => {
    const verticalId = await getVerticalId();
    const inHalfDay = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 2),
    });
    const inFiveDays = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });
    const noSlot = await searchExpertFactory({ verticalId, earliestAvailableAt: undefined });
    const notBookableWithSlot = await searchExpertFactory({
      verticalId,
      bookable: false,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 4),
    });

    const today = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', now: NOW, pageSize: 50 })
    );
    expect(today.rows.map((r) => r.id)).toEqual([
      inHalfDay.id,
      inFiveDays.id,
      noSlot.id,
      notBookableWithSlot.id,
    ]);
    expect(today.total).toBe(4);
    expect(today.inWindowTotal).toBe(1);
    expect(today.bookableCount).toBe(3);

    const week = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'week', now: NOW, pageSize: 50 })
    );
    expect(week.inWindowTotal).toBe(2);
    expect(week.rows.map((r) => r.id).slice(0, 2)).toEqual([inHalfDay.id, inFiveDays.id]);
    expect(week.rows.map((r) => r.id).at(-1)).toBe(notBookableWithSlot.id);
  });

  it('a bookable expert whose cached slot is already past is not in the window', async () => {
    const verticalId = await getVerticalId();
    const stale = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() - DAY),
    });
    const live = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 2),
    });

    const result = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', now: NOW, pageSize: 50 })
    );
    expect(result.total).toBe(2);
    expect(result.inWindowTotal).toBe(1);
    expect(result.rows.map((r) => r.id)).toEqual([live.id, stale.id]);
  });

  it('inWindowTotal is 0 (not null) when nobody is in the window', async () => {
    const verticalId = await getVerticalId();
    await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });

    const result = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', now: NOW, pageSize: 50 })
    );
    expect(result.total).toBe(1);
    expect(result.inWindowTotal).toBe(0);
  });

  it('every sort mode keeps the band first', async () => {
    const verticalId = await getVerticalId();
    const inWindow = await searchExpertFactory({
      verticalId,
      rateCents: 900,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 2),
    });
    const later = await searchExpertFactory({
      verticalId,
      rateCents: 100,
      earliestAvailableAt: new Date(NOW.getTime() + 4 * DAY),
    });
    const notBookable = await searchExpertFactory({
      verticalId,
      bookable: false,
      rateCents: 50,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 4),
    });

    for (const sort of ['best_match', 'soonest', 'lowest_rate', 'most_experienced'] as const) {
      const { rows } = await expertSearchRepository.search(
        params({ verticalId, timeframe: 'today', sort, now: NOW, pageSize: 50 })
      );
      expect(rows.map((r) => r.id)).toEqual([inWindow.id, later.id, notBookable.id]);
    }
  });

  it('page 2 continues across the in-window boundary and the counts stay whole-set', async () => {
    const verticalId = await getVerticalId();
    const inWindow = await Promise.all(
      [1, 2].map((n) =>
        searchExpertFactory({
          verticalId,
          earliestAvailableAt: new Date(NOW.getTime() + (n * DAY) / 8),
        })
      )
    );
    const later = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 4 * DAY),
    });

    const page1 = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', sort: 'soonest', now: NOW, pageSize: 2 })
    );
    const page2 = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', sort: 'soonest', now: NOW, page: 2, pageSize: 2 })
    );
    expect(page1.rows.map((r) => r.id).sort()).toEqual(inWindow.map((e) => e.id).sort());
    expect(page2.rows.map((r) => r.id)).toEqual([later.id]);
    for (const page of [page1, page2]) {
      expect(page).toMatchObject({ total: 3, inWindowTotal: 2, bookableCount: 3 });
    }
  });

  it('a page beyond the results still reports total, bookableCount and inWindowTotal', async () => {
    const verticalId = await getVerticalId();
    await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 2),
    });
    await searchExpertFactory({ verticalId, bookable: false });

    const beyond = await expertSearchRepository.search(
      params({ verticalId, timeframe: 'today', now: NOW, page: 5, pageSize: 10 })
    );
    expect(beyond.rows).toHaveLength(0);
    expect(beyond).toMatchObject({ total: 2, bookableCount: 1, inWindowTotal: 1 });

    const beyondNoTimeframe = await expertSearchRepository.search(
      params({ verticalId, now: NOW, page: 5, pageSize: 10 })
    );
    expect(beyondNoTimeframe).toMatchObject({ total: 2, bookableCount: 1, inWindowTotal: null });
  });

  it('hydrates bookable on each row', async () => {
    const verticalId = await getVerticalId();
    const yes = await searchExpertFactory({ verticalId });
    const no = await searchExpertFactory({ verticalId, bookable: false });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    expect(rows.find((r) => r.id === yes.id)?.bookable).toBe(true);
    expect(rows.find((r) => r.id === no.id)?.bookable).toBe(false);
  });
});

// ── 8. Each sort mode ───────────────────────────────────────────────

describe('expertSearchRepository.search — sort modes', () => {
  it('soonest puts experts who are not bookable last even when they have the soonest cached slot', async () => {
    const verticalId = await getVerticalId();
    const staleSlot = await searchExpertFactory({
      verticalId,
      bookable: false,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 8),
    });
    const bookableLater = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });
    const bookableNoSlot = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: undefined,
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'soonest', now: NOW, pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).toEqual([bookableLater.id, bookableNoSlot.id, staleSlot.id]);
  });

  it('best_match with no timeframe ignores bookability (the order is unchanged)', async () => {
    const verticalId = await getVerticalId();
    const notBookableSoonest = await searchExpertFactory({
      verticalId,
      bookable: false,
      earliestAvailableAt: new Date(NOW.getTime() + DAY / 8),
    });
    const bookableLater = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'best_match', now: NOW, pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).toEqual([notBookableSoonest.id, bookableLater.id]);
  });

  it('soonest orders by earliest_available_at ASC NULLS LAST', async () => {
    const verticalId = await getVerticalId();
    const noCache = await searchExpertFactory({ verticalId, earliestAvailableAt: undefined });
    const later = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });
    const sooner = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY),
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'soonest', now: NOW, pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf(sooner.id)).toBeLessThan(ids.indexOf(later.id));
    // null-cache expert sinks last.
    expect(ids.indexOf(later.id)).toBeLessThan(ids.indexOf(noCache.id));
  });

  it('lowest_rate orders by rate_cents ASC NULLS LAST', async () => {
    const verticalId = await getVerticalId();
    const cheap = await searchExpertFactory({ verticalId, rateCents: 100 });
    const pricey = await searchExpertFactory({ verticalId, rateCents: 500 });
    const noRate = await searchExpertFactory({ verticalId, rateCents: null });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'lowest_rate', pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf(cheap.id)).toBeLessThan(ids.indexOf(pricey.id));
    expect(ids.indexOf(pricey.id)).toBeLessThan(ids.indexOf(noRate.id));
  });

  it('most_experienced orders by year_started_salesforce ASC NULLS LAST', async () => {
    const verticalId = await getVerticalId();
    const veteran = await searchExpertFactory({ verticalId, yearStartedSalesforce: 2008 });
    const junior = await searchExpertFactory({ verticalId, yearStartedSalesforce: 2022 });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'most_experienced', pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf(veteran.id)).toBeLessThan(ids.indexOf(junior.id));
  });

  it('best_match uses relevance primary, soonness tiebreaker when ranks tie', async () => {
    const verticalId = await getVerticalId();
    // No query → all ranks 0 → falls through to browse order (soonest first).
    const later = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + 5 * DAY),
    });
    const sooner = await searchExpertFactory({
      verticalId,
      earliestAvailableAt: new Date(NOW.getTime() + DAY),
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, sort: 'best_match', now: NOW, pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf(sooner.id)).toBeLessThan(ids.indexOf(later.id));
  });
});

// ── 9. Pagination ───────────────────────────────────────────────────

describe('expertSearchRepository.search — pagination', () => {
  it('slices by pageSize, total stays correct, no duplicate/missing rows across pages', async () => {
    const verticalId = await getVerticalId();
    const created: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const e = await searchExpertFactory({ verticalId, rateCents: 100 + i });
      created.push(e.id);
    }

    const page1 = await expertSearchRepository.search(
      params({ verticalId, sort: 'lowest_rate', page: 1, pageSize: 2 })
    );
    const page2 = await expertSearchRepository.search(
      params({ verticalId, sort: 'lowest_rate', page: 2, pageSize: 2 })
    );
    const page3 = await expertSearchRepository.search(
      params({ verticalId, sort: 'lowest_rate', page: 3, pageSize: 2 })
    );

    expect(page1.total).toBe(5);
    expect(page2.total).toBe(5);
    expect(page1.rows).toHaveLength(2);
    expect(page2.rows).toHaveLength(2);
    expect(page3.rows).toHaveLength(1);

    const allPaged = [...page1.rows, ...page2.rows, ...page3.rows].map((r) => r.id);
    expect(new Set(allPaged).size).toBe(5); // no duplicates across pages
    expect(allPaged.sort()).toEqual([...created].sort());

    // Page beyond last → empty rows, correct total.
    const page4 = await expertSearchRepository.search(
      params({ verticalId, sort: 'lowest_rate', page: 4, pageSize: 2 })
    );
    expect(page4.rows).toHaveLength(0);
    expect(page4.total).toBe(5);
  });
});

// ── 10. Facet counts (selection-independent) ────────────────────────

describe('expertSearchRepository.facetCounts', () => {
  it('is selection-independent (applied product filter / q does not change totals) and dedupes', async () => {
    const verticalId = await getVerticalId();
    const productA = await createProduct(verticalId, uniq('SkillA'));
    const productB = await createProduct(verticalId, uniq('SkillB'));
    const stTech = await createSupportType(verticalId, 'Technical');
    const stArch = await createSupportType(verticalId, 'Architecture');

    // Expert with productA under TWO support types → count(DISTINCT) must dedupe to 1.
    await searchExpertFactory({
      verticalId,
      competencies: [
        { productId: productA, supportTypeId: stTech },
        { productId: productA, supportTypeId: stArch },
      ],
    });
    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productB, supportTypeId: stTech }],
    });

    const facets = await expertSearchRepository.facetCounts(verticalId);

    const productAFacet = facets.products.find((f) => f.id === productA);
    const productBFacet = facets.products.find((f) => f.id === productB);
    expect(productAFacet?.count).toBe(1); // deduped despite 2 support-type rows
    expect(productBFacet?.count).toBe(1);
    expect(facets).not.toHaveProperty('languages');

    // Selection-independence: the route would pass the same args regardless of
    // applied filters/q, so facetCounts ignores them by construction. Re-running
    // yields identical totals.
    const facetsAgain = await expertSearchRepository.facetCounts(verticalId);
    expect(facetsAgain.products.find((f) => f.id === productA)?.count).toBe(1);
  });

  it('counts experts regardless of cached availability or bookability', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const stId = await createSupportType(verticalId, 'Technical');

    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productId, supportTypeId: stId }],
      earliestAvailableAt: new Date(NOW.getTime() + DAY),
    });
    await searchExpertFactory({
      verticalId,
      bookable: false,
      competencies: [{ productId: productId, supportTypeId: stId }],
      earliestAvailableAt: undefined,
    });

    const facets = await expertSearchRepository.facetCounts(verticalId);
    expect(facets.products.find((f) => f.id === productId)?.count).toBe(2);
  });
});

// ── 10b. Language facet counts (result-scoped) ──────────────────────

describe('expertSearchRepository.languageFacetCounts', () => {
  async function seedLanguageMatrix(): Promise<{
    verticalId: string;
    productA: string;
    productB: string;
    polish: string;
    english: string;
    danish: string;
  }> {
    const verticalId = await getVerticalId();
    const productA = await createProduct(verticalId, uniq('LangSkillA'));
    const productB = await createProduct(verticalId, uniq('LangSkillB'));
    const stId = await createSupportType(verticalId, 'Technical');
    const polish = await createLanguage(uniq('Polish'));
    const english = await createLanguage(uniq('English'));
    const danish = await createLanguage(uniq('Danish'));

    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productA, supportTypeId: stId }],
      languages: [{ languageId: polish }, { languageId: english }],
    });
    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productA, supportTypeId: stId }],
      languages: [{ languageId: english }],
    });
    await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productB, supportTypeId: stId }],
      languages: [{ languageId: danish }],
    });

    return { verticalId, productA, productB, polish, english, danish };
  }

  function countsFor(
    facets: { id: string; count: number }[],
    ids: string[]
  ): Record<string, number | undefined> {
    return Object.fromEntries(ids.map((id) => [id, facets.find((f) => f.id === id)?.count]));
  }

  it('offers only the languages spoken by experts in the results', async () => {
    const m = await seedLanguageMatrix();

    const facets = await expertSearchRepository.languageFacetCounts(
      params({ verticalId: m.verticalId, productIds: [m.productA] })
    );

    expect(countsFor(facets, [m.polish, m.english, m.danish])).toEqual({
      [m.polish]: 1,
      [m.english]: 2,
      [m.danish]: undefined, // spoken only by the productB expert, who is not in the results
    });
  });

  it('applies the query and every non-language filter, like the search itself', async () => {
    const m = await seedLanguageMatrix();
    const languageIds = [m.polish, m.english, m.danish];

    const bothProducts = params({ verticalId: m.verticalId, productIds: [m.productA, m.productB] });
    const unfiltered = await expertSearchRepository.languageFacetCounts(bothProducts);
    expect(countsFor(unfiltered, languageIds)).toEqual({
      [m.polish]: 1,
      [m.english]: 2,
      [m.danish]: 1,
    });

    // A rate ceiling no seeded expert is under empties the result set, and with it the list.
    const priced = await expertSearchRepository.languageFacetCounts({
      ...bothProducts,
      rateMaxCents: 0,
    });
    expect(countsFor(priced, languageIds)).toEqual({
      [m.polish]: undefined,
      [m.english]: undefined,
      [m.danish]: undefined,
    });
  });

  it('ignores its own selection, so the other languages in the results stay on offer', async () => {
    const m = await seedLanguageMatrix();

    const facets = await expertSearchRepository.languageFacetCounts(
      params({
        verticalId: m.verticalId,
        productIds: [m.productA, m.productB],
        languageIds: [m.polish],
      })
    );

    expect(countsFor(facets, [m.polish, m.english, m.danish])).toEqual({
      [m.polish]: 1,
      [m.english]: 2,
      [m.danish]: 1,
    });
  });

  it('keeps a selected language at count 0 when no expert in the results speaks it', async () => {
    const m = await seedLanguageMatrix();

    const facets = await expertSearchRepository.languageFacetCounts(
      params({ verticalId: m.verticalId, productIds: [m.productA], languageIds: [m.danish] })
    );

    expect(facets.find((f) => f.id === m.danish)).toEqual({
      id: m.danish,
      name: expect.stringContaining('Danish'),
      count: 0,
    });
    expect(countsFor(facets, [m.polish, m.english])).toEqual({
      [m.polish]: 1,
      [m.english]: 2,
    });
  });

  it('orders by the curated sort order, then by name', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('OrderLangSkill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const zulu = await createLanguage(uniq('Zulu'), null, 0);
    const beta = await createLanguage(uniq('Beta'), null, 2);
    const alpha = await createLanguage(uniq('Alpha'), null, 2);
    const mid = await createLanguage(uniq('Mid'), null, 1);

    await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId }],
      languages: [beta, alpha, mid, zulu].map((languageId) => ({ languageId })),
    });

    const facets = await expertSearchRepository.languageFacetCounts(
      params({ verticalId, productIds: [productId] })
    );

    expect(facets.map((f) => f.id)).toEqual([zulu, mid, alpha, beta]);
  });

  it('counts languages of experts regardless of cached availability or bookability', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('GateLangSkill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const withSlot = await createLanguage(uniq('WithSlot'));
    const notBookable = await createLanguage(uniq('NotBookable'));

    await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId }],
      languages: [{ languageId: withSlot }],
      earliestAvailableAt: new Date(NOW.getTime() + DAY),
    });
    await searchExpertFactory({
      verticalId,
      bookable: false,
      competencies: [{ productId, supportTypeId: stId }],
      languages: [{ languageId: notBookable }],
      earliestAvailableAt: undefined,
    });

    const counts = await expertSearchRepository.languageFacetCounts(
      params({ verticalId, productIds: [productId] })
    );
    expect(countsFor(counts, [withSlot, notBookable])).toEqual({
      [withSlot]: 1,
      [notBookable]: 1,
    });
  });
});

// ── 11. Rate range ──────────────────────────────────────────────────

describe('expertSearchRepository.search — rate range', () => {
  it('applies bounds; null-rate excluded when a bound is set, included otherwise', async () => {
    const verticalId = await getVerticalId();
    const cheap = await searchExpertFactory({ verticalId, rateCents: 100 });
    const mid = await searchExpertFactory({ verticalId, rateCents: 300 });
    const pricey = await searchExpertFactory({ verticalId, rateCents: 900 });
    const noRate = await searchExpertFactory({ verticalId, rateCents: null });

    const bounded = await expertSearchRepository.search(
      params({ verticalId, rateMinCents: 200, rateMaxCents: 500, pageSize: 50 })
    );
    const boundedIds = bounded.rows.map((r) => r.id);
    expect(boundedIds).toEqual([mid.id]);
    expect(boundedIds).not.toContain(noRate.id);
    expect(boundedIds).not.toContain(cheap.id);
    expect(boundedIds).not.toContain(pricey.id);

    // No bound → null-rate expert included.
    const unbounded = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    expect(unbounded.rows.map((r) => r.id)).toContain(noRate.id);
  });
});

// ── 12. Base visibility ─────────────────────────────────────────────

describe('expertSearchRepository.search — base visibility', () => {
  it('excludes non-searchable and non-approved experts', async () => {
    const verticalId = await getVerticalId();
    const visible = await searchExpertFactory({ verticalId, searchable: true });

    // searchable=false expert
    await searchExpertFactory({ verticalId, searchable: false });

    // An approved+searchable expert whose approvedAt is then cleared → not
    // visible. (updateProfile does not expose approvedAt, so set it directly.)
    const unapproved = await searchExpertFactory({ verticalId, searchable: true });
    await db
      .update(expertProfiles)
      .set({ approvedAt: null })
      .where(eq(expertProfiles.id, unapproved.id));

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(visible.id);
    expect(ids).not.toContain(unapproved.id);
  });
});

// ── 12b. Owner liveness (BAL-591 Part B) ───────────────────────────

describe('expertSearchRepository — owner liveness', () => {
  /**
   * Seeds one live expert plus one expert per non-live owner state (soft-deleted, suspended,
   * inactive), all on the same product and language, so every surface can be asserted to
   * count exactly the live one.
   */
  async function seedOwnerStates(): Promise<{
    verticalId: string;
    productId: string;
    languageId: string;
    liveId: string;
    hiddenIds: string[];
  }> {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('LiveSkill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const languageId = await createLanguage(uniq('Lang'));
    const seed = (): ReturnType<typeof searchExpertFactory> =>
      searchExpertFactory({
        verticalId,
        competencies: [{ productId, supportTypeId: stId }],
        languages: [{ languageId }],
      });

    const live = await seed();
    const deleted = await seed();
    const suspended = await seed();
    const inactive = await seed();
    await usersRepository.softDelete(deleted.userId);
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, suspended.userId));
    await db.update(users).set({ status: 'inactive' }).where(eq(users.id, inactive.userId));

    return {
      verticalId,
      productId,
      languageId,
      liveId: live.id,
      hiddenIds: [deleted.id, suspended.id, inactive.id],
    };
  }

  it('search returns only the expert whose owner is live (soft-deleted, suspended, inactive excluded)', async () => {
    const seeded = await seedOwnerStates();

    const result = await expertSearchRepository.search(
      params({ verticalId: seeded.verticalId, productIds: [seeded.productId], pageSize: 50 })
    );

    expect(result.rows.map((r) => r.id)).toEqual([seeded.liveId]);
    expect(result.total).toBe(1);
  });

  it('a page beyond the results still reports a total that excludes non-live owners', async () => {
    const seeded = await seedOwnerStates();

    const result = await expertSearchRepository.search(
      params({
        verticalId: seeded.verticalId,
        productIds: [seeded.productId],
        page: 2,
        pageSize: 1,
      })
    );

    expect(result.rows).toHaveLength(0);
    expect(result.total).toBe(1);
  });

  it('facet totals count only the live expert', async () => {
    const seeded = await seedOwnerStates();

    const facets = await expertSearchRepository.facetCounts(seeded.verticalId);
    const languageFacets = await expertSearchRepository.languageFacetCounts(
      params({ verticalId: seeded.verticalId, productIds: [seeded.productId] })
    );

    expect(facets.products.find((f) => f.id === seeded.productId)?.count).toBe(1);
    expect(languageFacets.find((f) => f.id === seeded.languageId)?.count).toBe(1);
  });

  it('a paused expert stays searchable and carries availableForWork=false', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('PausedSkill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const available = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId }],
    });
    const paused = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId }],
    });
    await expertsRepository.setAvailableForWork({
      expertProfileId: paused.id,
      availableForWork: false,
      actorUserId: paused.userId,
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, productIds: [productId], pageSize: 50 })
    );

    const byId = new Map(rows.map((r) => [r.id, r.availableForWork]));
    expect(byId.size).toBe(2);
    expect(byId.get(available.id)).toBe(true);
    expect(byId.get(paused.id)).toBe(false);
  });
});

// ── 13. consultationCount proxy ─────────────────────────────────────

describe('expertSearchRepository.search — consultationCount proxy', () => {
  it('counts ONLY delivered consultations; excludes future bookings, no-shows, cancelled and soft-deleted', async () => {
    // BAL-428 CRITICAL 2 — the search-card half of the shared count expression. Same matrix
    // as `experts.integration.test.ts`'s hero-stat assertion, from
    // `test/helpers/consultation-count-matrix.ts`: ONE SQL expression feeds both surfaces so
    // they can never disagree about what "consultation count" means, and two hand-maintained
    // fixture copies would be exactly how that guarantee rotted.
    const verticalId = await getVerticalId();
    const withConsults = await searchExpertFactory({ verticalId });
    const withoutConsults = await searchExpertFactory({ verticalId });

    await seedConsultationCountMatrix(withConsults.id);

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const a = rows.find((r) => r.id === withConsults.id);
    const b = rows.find((r) => r.id === withoutConsults.id);
    expect(
      a?.consultationCount,
      `search card must exclude: ${UNCOUNTED_CONSULTATION_LABELS.join('; ')}`
    ).toBe(EXPECTED_CONSULTATION_COUNT);
    // …and an expert with no consultations at all still degrades to 0, not null.
    expect(b?.consultationCount).toBe(0);
  });

  it('a FUTURE booking does not inflate the search card', async () => {
    // Isolated from the matrix on purpose: the count is also the search TIEBREAKER, so a
    // future booking that counted would reorder the marketplace, not just mislabel a card.
    const verticalId = await getVerticalId();
    const expert = await searchExpertFactory({ verticalId });
    const { meeting } = await meetingFactory({
      contexts: [],
      values: {
        scheduledStart: new Date(NOW.getTime() + DAY),
        scheduledEnd: new Date(NOW.getTime() + DAY + 60 * 60 * 1000),
        status: 'scheduled',
      },
    });
    await db.insert(consultations).values({
      meetingId: meeting.id,
      expertProfileId: expert.id,
      startAt: meeting.scheduledStart,
      endAt: meeting.scheduledEnd,
      status: 'confirmed',
    });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    expect(rows.find((r) => r.id === expert.id)?.consultationCount).toBe(0);
  });
});

// ── 14. Mapper-relevant row fields ──────────────────────────────────

describe('expertSearchRepository.search — row field hydration', () => {
  it('hydrates earliestAvailableAt, rate, languages w/ flagEmoji, agency, distinctions, country', async () => {
    const verticalId = await getVerticalId();
    const agencyId = await createAgency('Acme Consulting', 'https://cdn.example.com/acme.png');
    const english = await createLanguage('English', '🇬🇧');
    const french = await createLanguage('French', '🇫🇷');
    const user = await userFactory({
      firstName: 'Ada',
      lastName: 'Lovelace',
      countryCode: 'GB',
      avatarUrl: 'https://cdn.example.com/ada.png',
    });

    const slot = new Date(NOW.getTime() + DAY);
    const expert = await searchExpertFactory({
      verticalId,
      userId: user.id,
      agencyId,
      headline: 'Distinguished Architect',
      bio: 'CTA + MVP',
      rateCents: 250,
      isSalesforceMvp: true,
      isSalesforceCta: true,
      isCertifiedTrainer: true,
      languages: [{ languageId: english }, { languageId: french }],
      earliestAvailableAt: slot,
    });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const row = rows.find((r) => r.id === expert.id);
    expect(row).toBeDefined();
    expect(row!.firstName).toBe('Ada');
    expect(row!.lastName).toBe('Lovelace');
    expect(row!.countryCode).toBe('GB');
    expect(row!.avatarUrl).toBe('https://cdn.example.com/ada.png');
    expect(row!.rateCents).toBe(250);
    expect(row!.earliestAvailableAt?.getTime()).toBe(slot.getTime());
    expect(row!.agencyName).toBe('Acme Consulting');
    expect(row!.agencyLogoUrl).toBe('https://cdn.example.com/acme.png');
    expect(row!.isSalesforceMvp).toBe(true);
    expect(row!.isSalesforceCta).toBe(true);
    expect(row!.isCertifiedTrainer).toBe(true);
    const langNames = row!.languages.map((l) => l.name).sort();
    expect(langNames).toEqual(['English', 'French']);
    const englishLang = row!.languages.find((l) => l.name === 'English');
    expect(englishLang?.flagEmoji).toBe('🇬🇧');
  });

  it('returns null agency fields and null rate when not set', async () => {
    const verticalId = await getVerticalId();
    const expert = await searchExpertFactory({
      verticalId,
      agencyId: null,
      rateCents: null,
    });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const row = rows.find((r) => r.id === expert.id);
    expect(row!.agencyName).toBeNull();
    expect(row!.agencyLogoUrl).toBeNull();
    expect(row!.rateCents).toBeNull();
  });

  it('returns an agency with a null logoUrl when the agency has no logo', async () => {
    const verticalId = await getVerticalId();
    const agencyId = await createAgency('No Logo Agency', null);
    const expert = await searchExpertFactory({ verticalId, agencyId });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const row = rows.find((r) => r.id === expert.id);
    expect(row!.agencyName).toBe('No Logo Agency');
    expect(row!.agencyLogoUrl).toBeNull();
  });

  it('hydrates per-expert competencies (product name + support-type slug + proficiency)', async () => {
    const verticalId = await getVerticalId();
    const productName = uniq('Sales Cloud');
    const productId = await createProduct(verticalId, productName);
    const [supportType] = await db
      .insert(supportTypes)
      .values({ verticalId, name: 'Technical Fix & Support', slug: uniq('st-slug') })
      .returning();
    const expert = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: productId, supportTypeId: supportType!.id, proficiency: 4 }],
    });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const row = rows.find((r) => r.id === expert.id);
    expect(row).toBeDefined();
    expect(row!.competencies).toEqual([
      {
        productId: productId,
        productName: productName,
        supportTypeSlug: supportType!.slug,
        proficiency: 4,
      },
    ]);
  });

  it('returns an empty competencies array for an expert with no competencies', async () => {
    const verticalId = await getVerticalId();
    const expert = await searchExpertFactory({ verticalId });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    const row = rows.find((r) => r.id === expert.id);
    expect(row!.competencies).toEqual([]);
  });
});

// ── BAL-639: sentence queries, ranking pins, the 7+ rating rule ─────

describe('expertSearchRepository.search — sentence queries (BAL-639)', () => {
  it('finds a product named in a sentence, not an expert whose headline shares one word', async () => {
    const verticalId = await getVerticalId();
    const slack = await createProduct(verticalId, 'Slack');
    const govCloud = await createProduct(verticalId, 'Government Cloud');
    const stId = await createSupportType(verticalId, 'Technical');

    const headlineOnly = await searchExpertFactory({
      verticalId,
      headline: 'non-profit Government Cloud implementations done right',
      competencies: [{ productId: govCloud, supportTypeId: stId, proficiency: 8 }],
    });
    const slackStrong = await searchExpertFactory({
      verticalId,
      headline: 'CRM specialist',
      bio: 'Works on opportunities',
      competencies: [{ productId: slack, supportTypeId: stId, proficiency: 8 }],
    });
    const slackWeak = await searchExpertFactory({
      verticalId,
      headline: 'CRM specialist',
      bio: 'Works on opportunities',
      competencies: [{ productId: slack, supportTypeId: stId, proficiency: 3 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'I need help with Slack implementation', pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(slackStrong.id);
    expect(ids).not.toContain(headlineOnly.id);
    expect(ids).not.toContain(slackWeak.id);
  });

  it('does not treat a shared generic word as a product mention', async () => {
    const verticalId = await getVerticalId();
    const dataCloud = await createProduct(verticalId, 'Data Cloud');
    const stId = await createSupportType(verticalId, 'Technical');
    const dataExpert = await searchExpertFactory({
      verticalId,
      headline: 'CRM specialist',
      bio: 'Works on opportunities',
      competencies: [{ productId: dataCloud, supportTypeId: stId, proficiency: 8 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'I need help with Sales Cloud', pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).not.toContain(dataExpert.id);
  });
});

describe('expertSearchRepository.search — product mention threshold (BAL-639)', () => {
  const neutral = { headline: 'CRM specialist', bio: 'Works on opportunities' };

  it.each([
    ['help with case management', 'Order Management'],
    ['invoice approvals', 'Voice'],
  ])('%j does not admit a %s expert on an incidental shared word', async (query, productName) => {
    const verticalId = await getVerticalId();
    const product = await createProduct(verticalId, productName);
    const stId = await createSupportType(verticalId, 'Technical');
    const expert = await searchExpertFactory({
      verticalId,
      ...neutral,
      competencies: [{ productId: product, supportTypeId: stId, proficiency: 8 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query, pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).not.toContain(expert.id);
  });

  it('admits a Sales Cloud expert when a sentence names Sales Cloud', async () => {
    const verticalId = await getVerticalId();
    const product = await createProduct(verticalId, 'Sales Cloud');
    const stId = await createSupportType(verticalId, 'Technical');
    const expert = await searchExpertFactory({
      verticalId,
      ...neutral,
      competencies: [{ productId: product, supportTypeId: stId, proficiency: 8 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'help setting up Sales Cloud for my team', pageSize: 50 })
    );
    expect(rows.map((r) => r.id)).toContain(expert.id);
  });
});

describe('expertSearchRepository.search — name and product ranking (BAL-639)', () => {
  it('finds an expert by a four-token full name', async () => {
    const verticalId = await getVerticalId();
    const user = await userFactory({ firstName: 'Maria', lastName: 'de la Cruz' });
    const maria = await searchExpertFactory({
      verticalId,
      userId: user.id,
      headline: 'Senior delivery lead',
      bio: 'Rollouts',
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'Maria de la Cruz', pageSize: 50 })
    );
    expect(rows[0]?.id).toBe(maria.id);
  });

  it('puts the expert named Charles ahead of a Charleston headline match', async () => {
    const verticalId = await getVerticalId();
    const charlesUser = await userFactory({ firstName: 'Charles', lastName: 'Whitlock' });
    const charles = await searchExpertFactory({
      verticalId,
      userId: charlesUser.id,
      headline: 'Senior delivery lead',
      bio: 'Rollouts',
    });
    const charleston = await searchExpertFactory({
      verticalId,
      headline: 'Charleston Salesforce admin',
      bio: 'General work',
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'charles', pageSize: 50 })
    );
    expect(rows[0]?.id).toBe(charles.id);
    expect(rows.map((r) => r.id)).toContain(charleston.id);
  });

  it('ranks a Sales Cloud expert ahead of a Service Cloud one and drops a sub-7 Sales Cloud one', async () => {
    const verticalId = await getVerticalId();
    const salesCloud = await createProduct(verticalId, 'Sales Cloud');
    const serviceCloud = await createProduct(verticalId, 'Service Cloud');
    const stId = await createSupportType(verticalId, 'Technical');
    const neutral = { headline: 'CRM specialist', bio: 'Works on opportunities' };

    const sales = await searchExpertFactory({
      verticalId,
      ...neutral,
      competencies: [{ productId: salesCloud, supportTypeId: stId, proficiency: 8 }],
    });
    const service = await searchExpertFactory({
      verticalId,
      ...neutral,
      competencies: [{ productId: serviceCloud, supportTypeId: stId, proficiency: 8 }],
    });
    const salesWeak = await searchExpertFactory({
      verticalId,
      ...neutral,
      competencies: [{ productId: salesCloud, supportTypeId: stId, proficiency: 3 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, query: 'Sales Cloud', pageSize: 50 })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(sales.id);
    expect(ids).toContain(service.id);
    expect(ids.indexOf(sales.id)).toBeLessThan(ids.indexOf(service.id));
    expect(ids).not.toContain(salesWeak.id);
  });
});

describe('expertSearchRepository.search — the 7+ rating rule (BAL-639)', () => {
  it('counts a product rating of 7 and ignores one of 6', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const atFloor = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId, proficiency: 7 }],
    });
    const belowFloor = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId, proficiency: 6 }],
    });

    const { rows, total } = await expertSearchRepository.search(
      params({ verticalId, productIds: [productId] })
    );
    expect(rows.map((r) => r.id)).toEqual([atFloor.id]);
    expect(total).toBe(1);
    expect(rows.map((r) => r.id)).not.toContain(belowFloor.id);
  });

  it('a support-type filter counts a 7+ rating on any product', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const training = await createSupportType(verticalId, uniq('Training'));
    const strong = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: training, proficiency: 8 }],
    });
    const weak = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: training, proficiency: 2 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, supportTypeIds: [training] })
    );
    expect(rows.map((r) => r.id)).toEqual([strong.id]);
    expect(rows.map((r) => r.id)).not.toContain(weak.id);
  });

  it('product + support type must match on one 7+ rating row', async () => {
    const verticalId = await getVerticalId();
    const salesCloud = await createProduct(verticalId, uniq('SalesCloud'));
    const other = await createProduct(verticalId, uniq('Other'));
    const implementation = await createSupportType(verticalId, uniq('Implementation'));
    const training = await createSupportType(verticalId, uniq('Training'));

    const split = await searchExpertFactory({
      verticalId,
      competencies: [
        { productId: salesCloud, supportTypeId: implementation, proficiency: 2 },
        { productId: other, supportTypeId: training, proficiency: 8 },
      ],
    });
    const single = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: salesCloud, supportTypeId: training, proficiency: 8 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, productIds: [salesCloud], supportTypeIds: [training] })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(single.id);
    expect(ids).not.toContain(split.id);
  });

  it('excludes an expert whose 7+ ratings split across the selected product and support type', async () => {
    const verticalId = await getVerticalId();
    const salesCloud = await createProduct(verticalId, uniq('SalesCloud'));
    const other = await createProduct(verticalId, uniq('Other'));
    const implementation = await createSupportType(verticalId, uniq('Implementation'));
    const training = await createSupportType(verticalId, uniq('Training'));

    const split = await searchExpertFactory({
      verticalId,
      competencies: [
        { productId: salesCloud, supportTypeId: implementation, proficiency: 8 },
        { productId: other, supportTypeId: training, proficiency: 8 },
      ],
    });
    const single = await searchExpertFactory({
      verticalId,
      competencies: [{ productId: salesCloud, supportTypeId: training, proficiency: 8 }],
    });

    const { rows } = await expertSearchRepository.search(
      params({ verticalId, productIds: [salesCloud], supportTypeIds: [training] })
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(single.id);
    expect(ids).not.toContain(split.id);
  });

  it('browse with no product, support-type or q filter still returns a sub-7 expert', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const stId = await createSupportType(verticalId, 'Technical');
    const lowOnly = await searchExpertFactory({
      verticalId,
      competencies: [{ productId, supportTypeId: stId, proficiency: 3 }],
    });

    const { rows } = await expertSearchRepository.search(params({ verticalId, pageSize: 50 }));
    expect(rows.map((r) => r.id)).toContain(lowOnly.id);
  });

  it('facet counts equal the result count for selecting that option', async () => {
    const verticalId = await getVerticalId();
    const productId = await createProduct(verticalId, uniq('Skill'));
    const otherProduct = await createProduct(verticalId, uniq('Other'));
    const stId = await createSupportType(verticalId, uniq('Technical'));
    const supportType = await createSupportType(verticalId, uniq('Coaching'));

    for (const proficiency of [8, 7, 6]) {
      await searchExpertFactory({
        verticalId,
        competencies: [{ productId, supportTypeId: stId, proficiency }],
      });
    }
    for (const proficiency of [8, 5]) {
      await searchExpertFactory({
        verticalId,
        competencies: [{ productId: otherProduct, supportTypeId: supportType, proficiency }],
      });
    }

    const facets = await expertSearchRepository.facetCounts(verticalId);
    const productCount = facets.products.find((f) => f.id === productId)?.count;
    const supportTypeCount = facets.supportTypes.find((f) => f.id === supportType)?.count;
    expect(productCount).toBe(2);
    expect(supportTypeCount).toBe(1);

    const byProduct = await expertSearchRepository.search(
      params({ verticalId, productIds: [productId] })
    );
    const bySupportType = await expertSearchRepository.search(
      params({ verticalId, supportTypeIds: [supportType] })
    );
    expect(byProduct.total).toBe(productCount);
    expect(bySupportType.total).toBe(supportTypeCount);
  });
});

// ── Pure helper unit-style coverage (executed against the real DB run) ──

describe('buildWhereConditions / buildOrderBy / timeframeBoundary (pure)', () => {
  it('base conditions only when no filters supplied', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const conds = buildWhereConditions(params({ verticalId }));
    // vertical + searchable + approved + live owner = 4 base conditions, no filters.
    expect(conds).toHaveLength(4);
  });

  it('products+supportTypes share one competency EXISTS; languages and industries one each', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const conds = buildWhereConditions(
      params({
        verticalId,
        productIds: ['a', 'b'],
        supportTypeIds: ['c'],
        languageIds: ['d'],
        industryIds: ['e'],
      })
    );
    // 4 base + 1 shared competency EXISTS + languages + industries.
    expect(conds).toHaveLength(7);
  });

  it('a timeframe adds no WHERE predicate (it only orders)', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const base = buildWhereConditions(params({ verticalId }));
    const tf = buildWhereConditions(params({ verticalId, timeframe: 'today' }));
    expect(tf).toHaveLength(base.length);
  });

  it('adds rate-bound predicates', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const base = buildWhereConditions(params({ verticalId }));
    const ranged = buildWhereConditions(
      params({ verticalId, rateMinCents: 100, rateMaxCents: 500 })
    );
    expect(ranged.length - base.length).toBe(2);
  });

  it('adds a single FTS match condition when a query is present', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const base = buildWhereConditions(params({ verticalId }));
    const withQ = buildWhereConditions(params({ verticalId, query: 'agentforce' }));
    expect(withQ.length - base.length).toBe(1);
  });

  it('skips FTS when the query is blank/whitespace', () => {
    const verticalId = '00000000-0000-0000-0000-000000000000';
    const base = buildWhereConditions(params({ verticalId }));
    const blank = buildWhereConditions(params({ verticalId, query: '   ' }));
    expect(blank).toHaveLength(base.length);
  });

  it('buildOrderBy returns a stable id tiebreaker for every sort mode', () => {
    for (const sort of ['best_match', 'soonest', 'lowest_rate', 'most_experienced'] as const) {
      const order = buildOrderBy(sort, null);
      expect(order.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('timeframeBoundary computes now + N days', () => {
    expect(timeframeBoundary('today', NOW).getTime()).toBe(NOW.getTime() + DAY);
    expect(timeframeBoundary('3days', NOW).getTime()).toBe(NOW.getTime() + 3 * DAY);
    expect(timeframeBoundary('week', NOW).getTime()).toBe(NOW.getTime() + 7 * DAY);
  });
});
