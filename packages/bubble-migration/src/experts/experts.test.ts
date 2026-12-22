import {
  SALESFORCE_SUPPORT_TYPES,
  CERT_CATEGORIES,
  LANGUAGES,
  PRODUCT_CATEGORIES,
  slugify,
} from '@balo/db/expert-taxonomy';
import { describe, expect, it, vi } from 'vitest';
import type { LandedRecord, RunRow } from '../contract';
import { PROFICIENCY_SCALE } from '@balo/shared/experts';
import { readSnapshot, snapshotHash } from '../meta';
import { loadSource } from '../load-source';
import { runExperts, type ExpertDeps } from './command';
import { taxonomyIndex } from './taxonomy';
import { baseRateCents, planExperts, TYPES, type Source } from './plan';

const id = '00000000-0000-4000-8000-000000000001';
function row(bubbleId: string, payload: LandedRecord['payload']): LandedRecord {
  return { bubbleId, payload, createdDate: new Date('2024-01-01T00:00Z'), modifiedDate: null };
}
function fixture(profile: Record<string, unknown> = {}, phone = '+12025550123'): Source {
  return {
    agencies: [],
    history: [],
    expertise: [],
    languages: [],
    users: [
      row('u', {
        authentication: { email: { email: 'fixture@example.org' } },
        'Profile: Expert': 'e',
        'Name: First': 'Unit',
        'Name: Last': 'Test',
        Phone: phone,
        '⚙️ Timezone ID': 'Australia/Sydney',
      }),
    ],
    experts: [
      row('e', {
        User: 'u',
        'Profile Headline': '[b]Demo[/b]',
        'Profile Description': 'Synthetic bio',
        'Expert type': 'Freelancer',
        'Application: Status': 'Approved',
        'Rate (per min)': 2.3,
        'Image: Profile': '//example.org/test.webp',
        '⚙️ Cronofy User ID': 'omit-this',
        ...profile,
      }),
    ],
    rules: [
      row('r', { User: 'u', enabled: true, 'day of the week': 'Sunday', Slots: ['s'] }),
      row('off', { User: 'u', enabled: false }),
    ],
    slots: [
      row('s', { 'Rule/Day': 'r', 'Start Time': '10:30 PM', 'End Time': '00:00' }),
      row('ignored', { 'Rule/Day': 'off' }),
      row('deleted', { deleting: true }),
      row('override', { Period: 'period' }),
    ],
    applications: [],
    images: [],
  };
}
function dependencies(source: Source): ExpertDeps {
  return {
    read: vi.fn(async () => source),
    excluded: async () => new Set(),
    open: vi.fn(async () => {
      throw new Error('target opened');
    }),
    out: vi.fn(),
    env: {},
  };
}
describe('approved experts', () => {
  it('normalises wall clocks, phone, plain text, avatar and exact AUD cents without provider details', () => {
    const plan = planExperts(fixture(), new Set(), 'aud');
    expect(plan.ready).toHaveLength(1);
    expect(plan.ready[0]).toMatchObject({
      userBubbleId: 'u',
      phone: '+12025550123',
      headline: 'Demo',
      rateCents: 230,
      timezone: 'Australia/Sydney',
      avatarUrl: 'https://example.org/test.webp',
      slots: [{ bubbleId: 's', dayOfWeek: 0, startTime: '22:30:00', endTime: '00:00:00' }],
    });
    expect(JSON.stringify(plan.ready)).not.toContain('omit-this');
    expect(planExperts(fixture(), new Set(), 'aud')).toEqual(plan);
  });
  it('never assumes rate units and rejects rounding', () => {
    expect(planExperts(fixture(), new Set()).issues.has('rate_unit_required')).toBe(true);
    expect(planExperts(fixture({ 'Rate (per min)': 2.345 }), new Set(), 'aud').blocked).toBe(1);
  });
  it.each([
    [0.01, 1],
    [0.29, 29],
    [1.15, 115],
    [2.3, 230],
    [4, 400],
    [21474836.47, 2147483647],
  ])('maps %d AUD/min exactly to %d base cents, without client markup', (value, expected) => {
    expect(baseRateCents(value, 'aud')).toBe(expected);
  });
  it.each([
    undefined,
    null,
    false,
    '2.30',
    NaN,
    Infinity,
    -Infinity,
    0,
    -1,
    0.001,
    1.005,
    1e-7,
    0.1 + 0.2,
    21474836.48,
    Number.MAX_VALUE,
  ])('rejects invalid, fractional-cent or overflowing input %s', (value) => {
    expect(baseRateCents(value, 'aud')).toBeNull();
  });
  it('carries unambiguous work and social links, rejecting broken joins', () => {
    const s = fixture({
      'Work Experience': ['job'],
      'Linkedin URL': 'https://linkedin.com/in/fixture',
      'Trailblazer profile URL': 'https://invalid.test/id/user',
    });
    expect(planExperts(s, new Set(), 'aud').issues.get('invalid_work_history')).toBe(1);
    s.history.push(
      row('job', {
        'Profile: Expert': 'e',
        Company: 'Synthetic',
        Role: 'Advisor',
        'Current Role?': true,
        'Date: From': '2021-02-01T00:00:00Z',
        Description: '[b]Testing[/b]',
      })
    );
    const plan = planExperts(s, new Set(), 'aud');
    expect(plan.ready[0]?.history[0]?.responsibilities).toContain('Testing');
    expect(plan.ready[0]?.linkedinUrl).toBe('https://linkedin.com/in/fixture');
    expect(plan.ready[0]?.trailheadUrl).toBeNull();
    expect(plan.issues.get('trailhead_unmapped')).toBe(1);
  });
  it('requires an unambiguous expert type and records the agency prerequisite', () => {
    const p = planExperts(
      fixture({ 'Expert type': 'Agency', Agency: 'agency-id' }),
      new Set(),
      'aud'
    );
    expect(p.ready).toEqual([]);
    expect(p.issues.get('agency_missing')).toBe(1);
    expect(p.issues.get('agency_user_link_missing')).toBe(1);
    expect(p.issues.get('needs_mapped_agency_membership')).toBe(1);
    expect(planExperts(fixture({ Agency: 'agency-id' }), new Set(), 'aud').blocked).toBe(1);
  });
  it('keeps an expert with no schedule searchable but not bookable', async () => {
    const s = fixture();
    s.slots = [];
    s.rules = [];
    const deps = dependencies(s);
    expect(await runExperts(['--run=' + id, '--rate-unit=aud'], deps)).toBe(0);
    expect(deps.out).toHaveBeenCalledWith(
      expect.stringContaining('"weekly":0,"phones":1,"searchable":1,"bookable":0')
    );
  });
  it('rejects conflicting links and uses account exclusions', () => {
    const s = fixture();
    expect(planExperts(s, new Set(['fixture@example.org']), 'aud').skipped).toBe(1);
    s.applications.push(row('a', { Expert: 'e', Status: 'rejected' }));
    expect(planExperts(s, new Set(), 'aud').issues.has('application_conflict')).toBe(true);
    s.applications = [];
    s.experts.push(row('e2', { User: 'u', 'Application: Status': 'approved' }));
    expect(planExperts(s, new Set(), 'aud').blocked).toBe(2);
  });
  it.each([
    ['Profile Headline', ' '],
    ['Profile Description', 'a'.repeat(1001)],
    ['Image: Profile', 'https://example.org/x?sig=x'],
    ['Application: Status', 'unknown'],
    ['Expert type', 'unmapped'],
    ['⚙️ Timezone ID', 'made/up'],
  ])('blocks invalid %s', (field, value) => {
    expect(planExperts(fixture({ [field]: value }), new Set(), 'aud').blocked).toBe(1);
  });
  it('reports invalid phones without requiring one to list', () => {
    const p = planExperts(fixture({}, 'not a phone'), new Set(), 'aud');
    expect(p.ready[0]?.phone).toBeNull();
    expect(p.issues.get('invalid_phone')).toBe(1);
  });
  it.each(['started', 'submitted', 'rejected', 'waitlisted'])(
    'skips observed non-approved application status %s',
    (state) => {
      const result = mapped(fixture({ 'Application: Status': state }));
      expect(result.skipped).toBe(1);
      expect(result.ready).toEqual([]);
    }
  );
  it.each(['Pending', 'draft', 'under_review', undefined])(
    'leaves unsupported application values unresolved (%s)',
    (state) => {
      const result = mapped(fixture({ 'Application: Status': state }));
      expect(result.issues.get('approval_unmapped')).toBe(1);
      expect(result.ready).toEqual([]);
    }
  );
  it.each(['22:30', '25:00', ''])('refuses incomplete or invalid weekly slots (%s)', (end) => {
    const s = fixture();
    s.slots = [row('s', { 'Rule/Day': 'r', 'Start Time': '22:30', 'End Time': end })];
    expect(planExperts(s, new Set(), 'aud').issues.has('invalid_weekly_schedule')).toBe(true);
  });
  it('reports an orphan and refuses to lose a referenced slot', () => {
    const s = fixture();
    s.slots = [row('s', { 'Rule/Day': 'other' })];
    const p = planExperts(s, new Set(), 'aud');
    expect(p.issues.get('orphan_weekly_reference')).toBe(1);
    expect(p.blocked).toBe(1);
  });
});

describe('quiet dry run', () => {
  it('does not open the target and emits counts only', async () => {
    const deps = dependencies(fixture());
    expect(await runExperts(['--run=' + id, '--rate-unit=aud'], deps)).toBe(0);
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.out).toHaveBeenCalledWith(expect.stringContaining('"searchable":1,"bookable":0'));
    expect(JSON.stringify(vi.mocked(deps.out).mock.calls)).not.toMatch(
      /example|202555|Synthetic|omit-this/
    );
  });
  it('refuses unpaired flags and never prints untrusted failures', async () => {
    const deps = dependencies(fixture());
    expect(await runExperts(['--run=' + id, '--target-ref=test'], deps)).toBe(2);
    expect(deps.read).not.toHaveBeenCalled();
    vi.mocked(deps.read).mockRejectedValue(new Error('sensitive-input'));
    expect(await runExperts(['--run=' + id], deps)).toBe(1);
    expect(JSON.stringify(vi.mocked(deps.out).mock.calls)).not.toContain('sensitive-input');
  });
  it('checks the complete run, fingerprint, exposure and counts with read methods only', async () => {
    const hash = await snapshotHash();
    const run: RunRow = {
      id,
      status: 'complete',
      snapshotHash: hash,
      startedAt: new Date(),
      typeCounts: { user: { status: 'complete', landed: 1, apiTotal: 1 } },
    };
    const store = {
      getRun: async () => run,
      assertNotAppDatabase: vi.fn(),
      readRecords: async () => fixture().users,
      close: vi.fn(),
    };
    const read = () =>
      loadSource(id, { users: 'user' }, () => store, {
        MIGRATION_LANDING_DATABASE_URL: 'postgres://localhost/synthetic',
      });
    expect((await read()).users).toHaveLength(1);
    run.status = 'running';
    await expect(read()).rejects.toThrow('stale_run');
    run.status = 'complete';
    run.snapshotHash = 'old';
    await expect(read()).rejects.toThrow('stale_run');
    run.snapshotHash = hash;
    run.typeCounts.user = { status: 'not_exposed' };
    await expect(read()).rejects.toThrow('incomplete_type');
    run.typeCounts.user = { status: 'complete', apiTotal: 0, landed: 0 };
    await expect(read()).rejects.toThrow('count_mismatch');
    expect(store.close).toHaveBeenCalledTimes(5);
  });
});

function skills(
  profile: Record<string, unknown> = {},
  product: Record<string, unknown> = {},
  language: Record<string, unknown> = {}
): Source {
  const data = fixture({
    'Product Expertise': ['p'],
    Languages: ['l'],
    Certifications: ['Administrator', 'ai-specialist-admin'],
    'Industry Expertise': ['Financial Services'],
    'No. Salesforce projects involved': '10-25',
    'No. Salesforce projects lead': '1–9',
    ...profile,
  });
  data.expertise.push(
    row('p', {
      'Profile: Expert': 'e',
      User: 'u',
      Product: 'Pardot',
      Status: 'Completed',
      'Support Types': [
        'Technical Fix / Support',
        'Architecture / Integrations',
        'Strategy / Best Practices',
      ],
      'Score: Technical Fix / Support': '7',
      'Score: Architecture / Integrations': '9',
      'Score: Strategy / Best Practices': 5,
      'Score: Platform Training': '0',
      ...product,
    })
  );
  data.languages.push(
    row('l', { User: 'u', Language: 'English', Proficiency: 'Native', ...language })
  );
  return data;
}
function mapped(source: Source) {
  return planExperts(source, new Set(), 'aud');
}

function withoutProducts(source: Source): Source {
  source.expertise = [];
  source.experts[0]!.payload['Product Expertise'] = [];
  return source;
}

// The parser can compare syntactic candidates against the seed, even when the
// planner must block the profile pending evidence about Bubble's option meanings.
function candidates(s: Source) {
  const report = vi.fn();
  const taxonomy = taxonomyIndex(s, report)(s.experts[0]!, 'u', report);
  return { taxonomy, report };
}

describe('expert taxonomy', () => {
  it('uses the snapshot link directions and all four actual score captions', async () => {
    const snapshot = await readSnapshot();
    const fields = (type: string) =>
      new Map(snapshot.types[type]?.fields.map((f) => [f.display, f.type]));
    const expert = fields(TYPES.experts);
    expect(expert.get('Product Expertise')).toBe('list.custom.' + TYPES.expertise);
    expect(expert.get('Languages')).toBe('list.custom.' + TYPES.languages);
    expect(expert.get('Certifications')).toBe('list.option.____salesforce_credential');
    expect(fields(TYPES.languages).get('User')).toBe('user');
    expect(fields(TYPES.expertise).get('Profile: Expert')).toBe('custom.' + TYPES.experts);
    expect(fields(TYPES.expertise).get('Status')).toBe('option.___status__product_expertise');
    expect(fields(TYPES.expertise).get('Support Types')).toBe('list.option.type_of_help');
    expect(fields(TYPES.agencies).get('Expert Profiles')).toBe('list.custom.' + TYPES.experts);
    expect(fields(TYPES.agencies).get('Admin')).toBe('user');
    expect(expert.get('Application: Status')).toBe('option.___application__status');
    expect(fields(TYPES.agencies).get('Application: Status')).toBe(
      expert.get('Application: Status')
    );
    for (const key of [TYPES.experts, TYPES.users, TYPES.applications]) {
      expect(fields(key).get('Agency')).toBe('custom.' + TYPES.agencies);
    }
    expect(fields(TYPES.applications).get('Expert')).toBe('custom.' + TYPES.experts);
    expect(fields(TYPES.applications).get('Status')).toBe(expert.get('Application: Status'));
    const scores = [...fields(TYPES.expertise)]
      .filter(([, t]) => t === 'option.___self_assessment_score')
      .map(([key]) => key);
    expect(scores.sort()).toEqual(
      SALESFORCE_SUPPORT_TYPES.map(([name]) => 'Score: ' + name).sort()
    );
  });
  it('maps genuine aliases, four dimensions including zero, explicit credentials and canonical languages', () => {
    const blocked = mapped(skills());
    expect(blocked.ready).toEqual([]);
    expect(blocked.blocked).toBe(1);
    expect(Object.fromEntries(blocked.issues)).toEqual({
      product_history_unverified: 1,
    });
    expect(blocked.previewCompetencies).toBe(4);
    expect(mapped(skills())).toEqual(blocked);
    expect(candidates(skills()).taxonomy.competencies).toEqual(
      SALESFORCE_SUPPORT_TYPES.map(([, supportSlug], i) => ({
        productSlug: 'account-engagement',
        supportSlug,
        proficiency: [7, 9, 5, 0][i],
      }))
    );
    const result = mapped(withoutProducts(skills()));
    expect(result.blocked).toBe(0);
    expect(result.ready[0]).toMatchObject({
      projectCountMin: 10,
      projectLeadCountMin: 1,
      taxonomy: {
        competencies: [],
        certificationSlugs: ['administrator', 'ai-specialist-admin'],
        languages: [{ code: 'en', proficiency: 'native' }],
        industrySlugs: ['financial-services'],
      },
    });
    expect(mapped(withoutProducts(skills()))).toEqual(result);
  });
  it('resolves every canonical product, credential slug and language code in the seed', () => {
    for (const name of PRODUCT_CATEGORIES.flatMap(([, , names]) => names)) {
      const result = candidates(skills({}, { Product: name }));
      expect(result.taxonomy.competencies[0]?.productSlug).toBe(slugify(name));
    }
    const slugs = CERT_CATEGORIES.flatMap(([, , rows]) =>
      rows.map((r) => (typeof r === 'string' ? slugify(r) : r[1]))
    );
    expect(
      mapped(withoutProducts(skills({ Certifications: slugs }))).ready[0]?.taxonomy
        .certificationSlugs
    ).toEqual([...slugs].sort());
    for (const [name, code] of LANGUAGES) {
      for (const Language of [name, code]) {
        expect(
          mapped(withoutProducts(skills({}, {}, { Language }))).ready[0]?.taxonomy.languages[0]
            ?.code
        ).toBe(code);
      }
    }
  });
  it('recognises target-shaped candidates for review only, without rounding, rescaling or applying the search floor', () => {
    for (const level of PROFICIENCY_SCALE) {
      for (const value of [level.value, String(level.value)]) {
        const source = skills({}, { 'Score: Technical Fix / Support': value });
        const p = candidates(source);
        expect(p.report).not.toHaveBeenCalled();
        expect(mapped(source).ready).toEqual([]);
        expect(
          p.taxonomy.competencies.find((c) => c.supportSlug === 'technical-fix-support')
            ?.proficiency
        ).toBe(level.value);
      }
    }
  });
  it('refuses an orphaned product or language without printing its data', async () => {
    const source = skills();
    source.expertise.push(row('orphan-row', { 'Profile: Expert': 'absent', Product: 'untrusted' }));
    source.languages.push(row('orphan-locale', { User: 'absent', Language: 'untrusted' }));
    const deps = dependencies(source);
    expect(await runExperts(['--run=' + id, '--rate-unit=aud'], deps)).toBe(1);
    const log = JSON.stringify(vi.mocked(deps.out).mock.calls);
    expect(log).toContain('orphan_language');
    expect(log).toContain('orphan_product');
    expect(log).not.toMatch(/untrusted|absent|orphan-row|orphan-locale/);
    expect(deps.open).not.toHaveBeenCalled();
  });
  const invalid: [string, Source][] = [
    ['certification_ambiguous', skills({ Certifications: ['AI Specialist'] })],
    ['certification_ambiguous', skills({ Certifications: ['Platform App Builder'] })],
    ['certification_unmapped', skills({ Certifications: ['Not a real certification'] })],
    ['certification_duplicate', skills({ Certifications: ['Administrator', 'administrator'] })],
    ['certification_invalid_list', skills({ Certifications: 'Administrator' })],
    ['industry_unmapped', skills({ 'Industry Expertise': ['unknown'] })],
    ['product_unmapped', skills({}, { Product: 'Agent Builder' })],
    ['product_unmapped', skills({}, { Product: 'Revenue Cloud' })],
    ['product_status_unmapped', skills({}, { Status: 'Archived' })],
    ['product_status_missing', skills({}, { Status: undefined })],
    ['product_status_unmapped', skills({}, { Status: 'Approved' })],
    ['score_missing_platform-training', skills({}, { 'Score: Platform Training': null })],
    ['product_link_conflict', skills({}, { 'Profile: Expert': 'wrong-owner' })],
    ['product_user_conflict', skills({}, { User: 'wrong-user' })],
    ['product_link_conflict', skills({ 'Product Expertise': [] })],
    ['score_unmapped', skills({}, { 'Score: Platform Training': undefined })],
    ['score_unmapped', skills({}, { 'Score: Platform Training': 11 })],
    ['score_unmapped', skills({}, { 'Score: Platform Training': '7.5' })],
    ['score_unmapped', skills({}, { 'Score: Platform Training': 'High' })],
    ['support_type_unmapped', skills({}, { 'Support Types': ['Not a dimension'] })],
    ['support_score_conflict', skills({}, { 'Support Types': ['Platform Training'] })],
    ['language_link_conflict', skills({}, {}, { User: 'wrong-user' })],
    ['language_link_conflict', skills({ Languages: ['missing'] })],
    ['language_unmapped', skills({}, {}, { Language: 'no-such-language' })],
    ['language_proficiency_unmapped', skills({}, {}, { Proficiency: 'Fluent' })],
    ['project_ranges_inconsistent', skills({ 'No. Salesforce projects lead': '26-50' })],
    ['project_range_unmapped', skills({ 'No. Salesforce projects involved': '20+' })],
  ];
  it.each(invalid)('blocks %s without partial profile output', (reason, source) => {
    const plan = mapped(source);
    expect(plan.ready).toEqual([]);
    expect(plan.blocked).toBe(1);
    expect(plan.issues.has(reason)).toBe(true);
  });
  it('rejects conflicting aliases and duplicate language codes rather than selecting one', () => {
    const s = skills({ Languages: ['l', 'l2'], 'Product Expertise': ['p', 'p2'] });
    s.languages.push(row('l2', { User: 'u', Language: 'en', Proficiency: 'Advanced' }));
    s.expertise.push(
      row('p2', {
        'Profile: Expert': 'e',
        User: 'u',
        Product: 'Account Engagement',
        Status: 'Completed',
      })
    );
    const plan = mapped(s);
    expect(plan.issues.get('product_duplicate')).toBe(1);
    expect(plan.issues.get('language_duplicate')).toBe(1);
  });
  it('refuses over-limit language lists without truncation', () => {
    const s = skills({ Languages: LANGUAGES.map(([, code]) => code) });
    s.languages = LANGUAGES.map(([, code]) =>
      row(code, { User: 'u', Language: code, Proficiency: 'beginner' })
    );
    expect(mapped(s).issues.has('language_limit')).toBe(true);
  });
  it('reports dry-run taxonomy counts with no source labels, untrusted values or target access', async () => {
    const good = dependencies(withoutProducts(skills()));
    const args = ['--run=' + id, '--rate-unit=aud'];
    expect(await runExperts(args, good)).toBe(0);
    expect(good.out).toHaveBeenCalledWith(
      expect.stringContaining('"competencies":0,"certifications":2,"languages":1,"industries":1')
    );
    expect(good.open).not.toHaveBeenCalled();
    const bad = dependencies(skills({ Certifications: ['sensitive-label'] }));
    expect(await runExperts(args, bad)).toBe(1);
    expect(bad.open).not.toHaveBeenCalled();
    expect(bad.out).toHaveBeenCalledWith(expect.stringContaining('"certification_unmapped":1'));
    expect(
      JSON.stringify([vi.mocked(good.out).mock.calls, vi.mocked(bad.out).mock.calls])
    ).not.toMatch(/sensitive-label|Pardot|Administrator|English/);
  });
});

describe('observed options versus historical evidence', () => {
  it.each([
    ['To assess', 'product_to_assess'],
    ['Locked', 'product_locked_unresolved'],
    ['Active', 'product_status_unmapped'],
    [null, 'product_status_missing'],
  ])('withholds all scores for %s even with a full matrix', (Status, code) => {
    const plan = mapped(skills({}, { Status }));
    expect(plan.issues.get(code)).toBe(1);
    expect(plan.previewCompetencies).toBe(0);
    expect(plan.ready).toEqual([]);
  });
  it.each([
    'No Experience',
    'Very Limited Experience',
    'Very limited',
    'Expert',
    'Master',
    '01',
    '1.0',
    ' 1 ',
    1.5,
    -1,
    true,
    { Display: '1' },
  ])('does not infer display indices from %j', (value) => {
    const plan = mapped(skills({}, { 'Score: Architecture / Integrations': value }));
    expect(plan.issues.get('score_unmapped_architecture-integrations')).toBe(1);
    expect(plan.previewCompetencies).toBe(0);
    expect(plan.ready).toEqual([]);
  });
  it('withholds the whole preview when a second product is locked', () => {
    const s = skills({ 'Product Expertise': ['p', 'p2'] });
    s.expertise.push(
      row('p2', { ...s.expertise[0]!.payload, Product: 'Sales Cloud', Status: 'Locked' })
    );
    const plan = mapped(s);
    expect(Object.fromEntries(plan.issues)).toEqual({ product_locked_unresolved: 1 });
    expect(plan.previewCompetencies).toBe(0);
    expect(plan.ready).toEqual([]);
  });
  it('exposes only counts for a complete score preview and keeps it out of the target', async () => {
    const deps = dependencies(skills());
    expect(await runExperts(['--run=' + id, '--rate-unit=aud'], deps)).toBe(1);
    const [line] = vi.mocked(deps.out).mock.calls[0]!;
    expect(JSON.parse(line)).toMatchObject({
      planned: 0,
      previewCompetencies: 4,
      competencies: 0,
      blocked: 1,
      issues: { product_history_unverified: 1 },
    });
    expect(line).not.toMatch(/Pardot|Completed|Administrator|example.org/);
    expect(deps.open).not.toHaveBeenCalled();
  });

  // Compare the observed pairs to the actual category/entry triples. Do not
  // invent a representation of a role-bearing Bubble export for the loader.
  it.each([
    ['AI Specialist', 'salesforce-administrator', 'ai-specialist-admin'],
    ['AI Specialist', 'salesforce-architect', 'ai-specialist-architect'],
    ['AI Specialist', 'salesforce-developer', 'ai-specialist-developer'],
    ['Platform App Builder', 'salesforce-administrator', 'platform-app-builder-admin'],
    ['Platform App Builder', 'salesforce-developer', 'platform-app-builder-developer'],
  ])('pins %s in %s to its explicit slug only', (name, role, slug) => {
    const matches = CERT_CATEGORIES.flatMap(([, category, entries]) =>
      category === role ? entries.filter((entry) => Array.isArray(entry) && entry[0] === name) : []
    );
    expect(matches).toEqual([[name, slug]]);
    const plan = mapped(fixture({ Certifications: [slug] }));
    expect(plan.ready[0]?.taxonomy.certificationSlugs).toEqual([slug]);
    const object = mapped(fixture({ Certifications: [{ Display: name, Role: role }] }));
    expect(object.issues.get('certification_unmapped')).toBe(1);
    expect(object.ready).toEqual([]);
  });

  it('reports all six collisions once per profile without guessing from adjacent slugs or related names', () => {
    const names = [
      'AI Specialist',
      'Platform App Builder',
      'Business Analyst',
      'Marketing Cloud Account Engagement Consultant',
      'Marketing Cloud Administrator',
      'Marketing Cloud Developer',
    ];
    const plan = mapped(
      fixture({ Certifications: [...names, 'AI Specialist', 'ai-specialist-admin'] })
    );
    expect(plan.ready).toEqual([]);
    expect(plan.issues.get('certification_ambiguous')).toBe(1);
    for (const name of names)
      expect(plan.issues.get('certification_ambiguous_' + slugify(name))).toBe(1);
  });
});

function sharedAgency(): Source {
  const s = fixture({ 'Expert type': 'Agency', Agency: 'shared' });
  Object.assign(s.users[0]!.payload, { Agency: 'shared', 'Role: Active': 'agency-admin' });
  s.agencies.push(
    row('shared', { Admin: 'u', 'Expert Profiles': ['e'], 'Application: Status': 'approved' })
  );
  s.applications.push(row('app', { Expert: 'e', Agency: 'shared', Status: 'approved' }));
  return s;
}

describe('agency affiliation evidence', () => {
  it('keeps the live target membership prerequisite even for matching admin and approval links', async () => {
    const s = sharedAgency();
    const plan = mapped(s);
    expect(plan.ready).toEqual([]);
    expect(Object.fromEntries(plan.issues)).toEqual({ needs_mapped_agency_membership: 1 });
    const deps = dependencies(s);
    expect(await runExperts(['--run=' + id, '--rate-unit=aud'], deps)).toBe(1);
    expect(deps.open).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(deps.out).mock.calls)).not.toMatch(
      /shared|agency-admin|example.org/
    );
  });
  it.each([
    ['users', 'Agency', 'elsewhere', 'agency_user_conflict'],
    ['applications', 'Agency', 'elsewhere', 'agency_application_conflict'],
    ['agencies', 'Expert Profiles', [], 'agency_roster_link_missing'],
    ['agencies', 'Expert Profiles', ['e', 'e'], 'agency_roster_conflict'],
    ['agencies', 'Admin', 'missing', 'agency_admin_unresolved'],
  ] as const)('rejects inconsistent %s %s evidence (%j)', (key, field, value, code) => {
    const s = sharedAgency();
    s[key][0]!.payload[field] = value;
    const plan = mapped(s);
    expect(plan.issues.get(code)).toBe(1);
    expect(plan.ready).toEqual([]);
  });
  it.each(['started', 'waitlisted', undefined])(
    'does not inherit expert approval for an agency (%s)',
    (value) => {
      const s = sharedAgency();
      s.agencies[0]!.payload['Application: Status'] = value;
      expect(mapped(s).issues.get('agency_approval_unverified')).toBe(1);
    }
  );

  it('never falls back to a solo agency for a reverse-only roster or application link', () => {
    const s = fixture();
    s.agencies = sharedAgency().agencies;
    expect(mapped(s).issues.get('agency_roster_conflict')).toBe(1);
    s.agencies = [];
    s.applications = sharedAgency().applications;
    expect(mapped(s).issues.get('agency_application_conflict')).toBe(1);
  });
  it('detects competing rosters regardless of ordering', () => {
    const s = sharedAgency();
    s.agencies.push(row('other', { 'Expert Profiles': ['e'] }));
    expect(mapped(s).issues.get('agency_roster_conflict')).toBe(1);
    s.agencies.reverse();
    expect(mapped(s).issues.get('agency_roster_conflict')).toBe(1);
  });
});
