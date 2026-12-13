import { describe, it, expect } from 'vitest';
import { LOOKUP_ENTITY_TYPES, LOOKUP_TYPE_FILTERS, type LookupResult } from '@balo/shared/lookup';
import {
  LOOKUP_FILTER_LABEL,
  LOOKUP_FILTER_TYPES,
  LOOKUP_TYPE_ICON,
  LOOKUP_TYPE_LABEL,
  classifyLookupQuery,
  countsByFilter,
  filterByType,
  resolveApplicationTarget,
  resolveCompanyDetailsTarget,
  resolveDomainsTarget,
  resolveOpenTarget,
  resolveExpertIdentityTarget,
  resolveOwnershipTarget,
  selectionFromRecent,
  selectionFromResult,
} from './lookup-view';

function result(
  overrides: Partial<LookupResult> & Pick<LookupResult, 'id' | 'type'>
): LookupResult {
  return {
    title: 'Title',
    sub: 'Sub',
    publicExpertUsername: null,
    engagementType: null,
    expertApplicationReviewable: null,
    expertIdentityState: null,
    ...overrides,
  };
}

describe('resolveOpenTarget', () => {
  it('always resolves for a project request', () => {
    const target = resolveOpenTarget(result({ id: 'r1', type: 'project_request' }));
    expect(target).toEqual({ href: '/projects/r1', label: 'Open' });
  });

  it('resolves for a published expert', () => {
    const target = resolveOpenTarget(
      result({ id: 'x1', type: 'expert', publicExpertUsername: 'priya' })
    );
    expect(target).toEqual({ href: '/experts/priya', label: 'Open' });
  });

  it('returns null for an unpublished expert (no username)', () => {
    expect(
      resolveOpenTarget(result({ id: 'x2', type: 'expert', publicExpertUsername: null }))
    ).toBeNull();
  });

  it('returns null for every other type', () => {
    for (const type of ['user', 'company', 'agency', 'credit_session'] as const) {
      expect(resolveOpenTarget(result({ id: 'z', type }))).toBeNull();
    }
  });

  it('resolves for a PROJECT engagement (BAL-555 C1)', () => {
    const target = resolveOpenTarget(
      result({ id: 'e1', type: 'engagement', engagementType: 'project' })
    );
    expect(target).toEqual({ href: '/engagements/e1', label: 'Open' });
  });

  it('returns NULL for a CASE engagement — no admin lens exists (BAL-555 C1)', () => {
    expect(
      resolveOpenTarget(result({ id: 'e2', type: 'engagement', engagementType: 'case' }))
    ).toBeNull();
  });

  it('returns null for an engagement with a null engagementType', () => {
    expect(
      resolveOpenTarget(result({ id: 'e3', type: 'engagement', engagementType: null }))
    ).toBeNull();
  });

  it('covers all seven LOOKUP_ENTITY_TYPES', () => {
    expect(LOOKUP_ENTITY_TYPES).toHaveLength(7);
  });
});

describe('resolveApplicationTarget', () => {
  it('resolves an Application link for a reviewable expert application', () => {
    const target = resolveApplicationTarget({
      type: 'expert',
      id: 'x1',
      expertApplicationReviewable: true,
    });
    expect(target).toEqual({ href: '/admin/applications/x1', label: 'Application' });
  });

  it('returns null for an expert whose application is not yet reviewable (still a draft)', () => {
    expect(
      resolveApplicationTarget({ type: 'expert', id: 'x2', expertApplicationReviewable: false })
    ).toBeNull();
  });

  it('returns null for an expert with no reviewability signal', () => {
    expect(
      resolveApplicationTarget({ type: 'expert', id: 'x3', expertApplicationReviewable: null })
    ).toBeNull();
  });

  it('returns null for a non-expert type regardless of the flag', () => {
    expect(
      resolveApplicationTarget({ type: 'user', id: 'u1', expertApplicationReviewable: true })
    ).toBeNull();
  });
});

describe('resolveDomainsTarget', () => {
  it.each(['company', 'agency'] as const)('resolves a Domains link for a %s', (type) => {
    expect(resolveDomainsTarget({ type, id: 'p1' })).toEqual({
      href: `/admin/domains/${type}/p1`,
      label: 'Domains',
    });
  });

  it.each(['user', 'expert', 'engagement', 'credit_session', 'project_request'] as const)(
    'returns null for a %s',
    (type) => {
      expect(resolveDomainsTarget({ type, id: 'x1' })).toBeNull();
    }
  );
});

describe('resolveOwnershipTarget', () => {
  it.each(['company', 'agency'] as const)('resolves an Ownership link for a %s', (type) => {
    expect(resolveOwnershipTarget({ type, id: 'p1' })).toEqual({
      href: `/admin/ownership/${type}/p1`,
      label: 'Ownership',
    });
  });

  it.each(['user', 'expert', 'engagement', 'credit_session', 'project_request'] as const)(
    'returns null for a %s',
    (type) => {
      expect(resolveOwnershipTarget({ type, id: 'x1' })).toBeNull();
    }
  );
});

describe('resolveExpertIdentityTarget (BAL-692)', () => {
  it.each(['dormant', 'unfinished'] as const)(
    'resolves a Dormant profile link for an expert in state %s',
    (expertIdentityState) => {
      expect(
        resolveExpertIdentityTarget({ type: 'expert', id: 'x1', expertIdentityState })
      ).toEqual({ href: '/admin/expert-identity/x1', label: 'Dormant profile' });
    }
  );

  it('returns null for an expert with no identity state', () => {
    expect(
      resolveExpertIdentityTarget({ type: 'expert', id: 'x1', expertIdentityState: null })
    ).toBeNull();
  });

  it.each([
    'user',
    'company',
    'agency',
    'engagement',
    'credit_session',
    'project_request',
  ] as const)('returns null for a %s even with a state', (type) => {
    expect(
      resolveExpertIdentityTarget({ type, id: 'x1', expertIdentityState: 'dormant' })
    ).toBeNull();
  });

  it('selectionFromResult carries the state; selectionFromRecent never does', () => {
    expect(
      selectionFromResult(result({ id: 'x1', type: 'expert', expertIdentityState: 'dormant' }))
        .expertIdentityState
    ).toBe('dormant');
    expect(
      selectionFromRecent({ type: 'expert', id: 'x1', title: 'Kai', sub: 'Dormant expert' })
        .expertIdentityState
    ).toBeNull();
  });
});

describe('resolveCompanyDetailsTarget', () => {
  it('resolves a Company details link for a company', () => {
    expect(resolveCompanyDetailsTarget({ type: 'company', id: 'co1' })).toEqual({
      href: '/admin/companies/co1',
      label: 'Company details',
    });
  });

  it.each(['agency', 'user', 'expert', 'engagement', 'credit_session', 'project_request'] as const)(
    'returns null for a %s',
    (type) => {
      expect(resolveCompanyDetailsTarget({ type, id: 'x1' })).toBeNull();
    }
  );
});

describe('filterByType / countsByFilter', () => {
  const results: LookupResult[] = [
    result({ id: 'u1', type: 'user' }),
    result({ id: 'x1', type: 'expert' }),
    result({ id: 'co1', type: 'company' }),
    result({ id: 'ag1', type: 'agency' }),
    result({ id: 'r1', type: 'project_request' }),
    result({ id: 'e1', type: 'engagement', engagementType: 'project' }),
    result({ id: 's1', type: 'credit_session' }),
  ];

  it('"all" keeps every result', () => {
    expect(filterByType(results, 'all')).toEqual(results);
  });

  it('"people" keeps user + expert', () => {
    expect(filterByType(results, 'people').map((r) => r.id)).toEqual(['u1', 'x1']);
  });

  it('"orgs" keeps company + agency', () => {
    expect(filterByType(results, 'orgs').map((r) => r.id)).toEqual(['co1', 'ag1']);
  });

  it('"sessions" keeps credit_session only', () => {
    expect(filterByType(results, 'sessions').map((r) => r.id)).toEqual(['s1']);
  });

  it('"requests" keeps project_request only', () => {
    expect(filterByType(results, 'requests').map((r) => r.id)).toEqual(['r1']);
  });

  it('"engagements" keeps engagement only', () => {
    expect(filterByType(results, 'engagements').map((r) => r.id)).toEqual(['e1']);
  });

  it('countsByFilter reports a live count per chip', () => {
    expect(countsByFilter(results)).toEqual({
      all: 7,
      people: 2,
      orgs: 2,
      sessions: 1,
      requests: 1,
      engagements: 1,
    });
  });

  it('countsByFilter is all zero except "all" on an empty result set', () => {
    expect(countsByFilter([])).toEqual({
      all: 0,
      people: 0,
      orgs: 0,
      sessions: 0,
      requests: 0,
      engagements: 0,
    });
  });
});

describe('LOOKUP_TYPE_LABEL / LOOKUP_TYPE_ICON / LOOKUP_FILTER_LABEL / LOOKUP_FILTER_TYPES', () => {
  it('has a label for every entity type', () => {
    for (const type of LOOKUP_ENTITY_TYPES) {
      expect(LOOKUP_TYPE_LABEL[type]).toBeTruthy();
    }
  });

  it('has an icon for every entity type', () => {
    for (const type of LOOKUP_ENTITY_TYPES) {
      expect(LOOKUP_TYPE_ICON[type]).toBeDefined();
    }
  });

  it('has a filter-types entry for every LOOKUP_TYPE_FILTERS key', () => {
    for (const filter of LOOKUP_TYPE_FILTERS) {
      expect(filter in LOOKUP_FILTER_TYPES).toBe(true);
      expect(LOOKUP_FILTER_LABEL[filter]).toBeTruthy();
    }
  });

  it('the orgs chip label is "Companies & agencies"', () => {
    expect(LOOKUP_FILTER_LABEL.orgs).toBe('Companies & agencies');
  });

  it('the engagements chip label is "Engagements"', () => {
    expect(LOOKUP_FILTER_LABEL.engagements).toBe('Engagements');
  });
});

describe('classifyLookupQuery', () => {
  it('classifies a full uuid as "id"', () => {
    expect(classifyLookupQuery('3f9a1b2c-1234-4abc-89ab-1234567890ab')).toBe('id');
  });

  it('classifies a pi_-prefixed value as "id"', () => {
    expect(classifyLookupQuery('pi_3NqTEST0001')).toBe('id');
  });

  it('classifies an @-containing value as "email"', () => {
    expect(classifyLookupQuery('dana@northwind.com.au')).toBe('email');
  });

  it('classifies anything else as "name"', () => {
    expect(classifyLookupQuery('Dana Whitfield')).toBe('name');
  });

  it('is a shape heuristic — a uuid-shaped title still classifies as "id" even though it did not necessarily match on id', () => {
    // Documents the heuristic's own limit rather than asserting match provenance.
    expect(classifyLookupQuery('3f9a1b2c-1234-4abc-89ab-1234567890ab')).toBe('id');
  });
});

describe('selectionFromResult / selectionFromRecent', () => {
  it('selectionFromResult carries the live publicExpertUsername through', () => {
    const selection = selectionFromResult(
      result({ id: 'x1', type: 'expert', title: 'Priya', sub: 'x', publicExpertUsername: 'priya' })
    );
    expect(selection).toEqual({
      key: 'expert:x1',
      type: 'expert',
      id: 'x1',
      title: 'Priya',
      sub: 'x',
      publicExpertUsername: 'priya',
      engagementType: null,
      expertApplicationReviewable: null,
      expertIdentityState: null,
      via: 'search',
    });
  });

  it('selectionFromResult carries the live engagementType through', () => {
    const selection = selectionFromResult(
      result({ id: 'e1', type: 'engagement', title: 'CPQ', sub: 'x', engagementType: 'project' })
    );
    expect(selection.engagementType).toBe('project');
  });

  it('selectionFromRecent always carries publicExpertUsername: null (no live Open link from Recent — BAL-551 F12: usernames can be renamed)', () => {
    const selection = selectionFromRecent({
      type: 'expert',
      id: 'x1',
      title: 'Priya',
      sub: 'x',
    });
    expect(selection.publicExpertUsername).toBeNull();
    expect(selection.key).toBe('expert:x1');
    expect(selection.via).toBe('recent');
  });

  it('selectionFromRecent carries a stored engagementType through', () => {
    const selection = selectionFromRecent({
      type: 'engagement',
      id: 'e1',
      title: 'CPQ',
      sub: 'x',
      engagementType: 'project',
    });
    expect(selection.engagementType).toBe('project');
  });

  it('selectionFromRecent normalises a legacy entry with no engagementType to null (BAL-555 — NOT the F12 staleness case: engagement_type is immutable)', () => {
    const selection = selectionFromRecent({
      type: 'engagement',
      id: 'e1',
      title: 'CPQ',
      sub: 'x',
    });
    expect(selection.engagementType).toBeNull();
  });

  it('selectionFromRecent carries a stored expertApplicationReviewable through', () => {
    const selection = selectionFromRecent({
      type: 'expert',
      id: 'x1',
      title: 'Priya',
      sub: 'x',
      expertApplicationReviewable: true,
    });
    expect(selection.expertApplicationReviewable).toBe(true);
  });

  it('selectionFromRecent normalises a legacy entry with no expertApplicationReviewable to null (BAL-593 — a profile id is never re-claimed, unlike a username)', () => {
    const selection = selectionFromRecent({
      type: 'expert',
      id: 'x1',
      title: 'Priya',
      sub: 'x',
    });
    expect(selection.expertApplicationReviewable).toBeNull();
  });
});
