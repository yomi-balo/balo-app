import { describe, it, expect } from 'vitest';
import type { ProjectRequestWithRelations } from '@balo/db';
import {
  mapRequestToDetailView,
  formatPostedRelative,
  QUIET_THRESHOLD_DAYS,
} from './request-detail-view';
import type { KickoffView } from './request-detail-view';
import type { RequestViewerContext } from './resolve-request-lens';

const NOW = new Date('2025-01-10T00:00:00Z');

type Relationship = ProjectRequestWithRelations['relationships'][number];

/** Loosened override shape — lets tests pass a raw status string. */
type RelOverrides = Omit<Partial<Relationship>, 'status'> & { status?: string };

/** Build a single hydrated relationship row with the A2 last-activity fields. */
function rel(overrides: RelOverrides = {}): Relationship {
  const status = overrides.status ?? 'eoi_submitted';
  return {
    id: 'rel-1',
    expertProfileId: 'expert-1',
    status: 'eoi_submitted',
    invitedAt: new Date('2025-01-08T00:00:00Z'),
    updatedAt: new Date('2025-01-08T00:00:00Z'),
    // An engaged track has opened, as production's advance stamps it.
    openedAt:
      status === 'invited' || status === 'declined' ? null : new Date('2025-01-08T00:00:00Z'),
    expertProfile: {
      id: 'expert-1',
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
    expressionsOfInterest: [],
    conversationMessages: [],
    ...overrides,
  } as Relationship;
}

function request(
  overrides: Partial<ProjectRequestWithRelations> = {}
): ProjectRequestWithRelations {
  return {
    id: 'req-1',
    companyId: 'company-1',
    expertProfileId: null,
    createdByUserId: 'user-client',
    sendTo: 'match',
    status: 'requested',
    source: 'manual',
    title: 'CPQ implementation',
    description: '<p>Brief</p>',
    budgetMinCents: 4500000,
    budgetMaxCents: 7000000,
    budgetCurrency: 'aud',
    baloFeeBps: 2500,
    timeline: 'Target go-live: end of Q3',
    clientBillingConfirmedAt: null,
    upfrontInvoiceRaisedAt: null,
    createdAt: new Date('2025-01-07T00:00:00Z'),
    updatedAt: new Date('2025-01-07T00:00:00Z'),
    company: { id: 'company-1', name: 'Northwind Industrial' },
    createdByUser: {
      id: 'user-client',
      firstName: 'Dana',
      lastName: 'Whitfield',
      email: 'dana@northwind.test',
    },
    tags: [
      { projectTag: { id: 'tag-1', name: 'Implementation' } },
    ] as ProjectRequestWithRelations['tags'],
    products: [
      { product: { id: 'prod-1', name: 'Revenue Cloud (CPQ)' } },
    ] as ProjectRequestWithRelations['products'],
    documents: [
      { id: 'doc-1', fileName: 'brief.pdf', sizeBytes: 1024, contentType: 'application/pdf' },
    ],
    relationships: [rel()],
    ...overrides,
  } as ProjectRequestWithRelations;
}

function ctx(overrides: Partial<RequestViewerContext> = {}): RequestViewerContext {
  return {
    lens: 'expert',
    archetype: 'participant',
    isOwner: false,
    isInvitedExpert: true,
    relationshipId: 'rel-1',
    canSeeContact: true,
    canSeeStaffOnly: false,
    canSeeBaloPanel: false,
    ...overrides,
  };
}

describe('mapRequestToDetailView', () => {
  it('maps the core fields to a serializable view-model', () => {
    const view = mapRequestToDetailView(request(), ctx(), NOW);
    expect(view.id).toBe('req-1');
    expect(view.title).toBe('CPQ implementation');
    expect(view.descriptionHtml).toBe('<p>Brief</p>');
    expect(view.products).toEqual([{ name: 'Revenue Cloud (CPQ)' }]);
    expect(view.tags).toEqual([{ name: 'Implementation' }]);
    expect(view.companyName).toBe('Northwind Industrial');
    expect(view.documents).toEqual([
      { id: 'doc-1', fileName: 'brief.pdf', sizeBytes: 1024, contentType: 'application/pdf' },
    ]);
  });

  it('formats the budget range and passes the timeline through', () => {
    const view = mapRequestToDetailView(request(), ctx(), NOW);
    expect(view.budget).toBe('A$45,000 – A$70,000');
    expect(view.timeline).toBe('Target go-live: end of Q3');
  });

  it('returns null budget + timeline when none captured', () => {
    const view = mapRequestToDetailView(
      request({ budgetMinCents: null, budgetMaxCents: null, timeline: null }),
      ctx(),
      NOW
    );
    expect(view.budget).toBeNull();
    expect(view.timeline).toBeNull();
  });

  it('includes the contact name when contact is visible', () => {
    const view = mapRequestToDetailView(request(), ctx({ canSeeContact: true }), NOW);
    expect(view.contact).toEqual({ name: 'Dana Whitfield' });
  });

  it('drops the contact entirely when gated (client lens)', () => {
    const view = mapRequestToDetailView(
      request(),
      ctx({ lens: 'client', canSeeContact: false }),
      NOW
    );
    expect(view.contact).toBeNull();
    // The name must NOT be embedded anywhere in the serialized payload.
    expect(JSON.stringify(view)).not.toContain('Dana');
  });

  it('falls back to the email local-part when the contact has no name', () => {
    const view = mapRequestToDetailView(
      request({
        createdByUser: {
          id: 'u',
          firstName: null,
          lastName: null,
          email: 'dana@northwind.test',
        },
      }),
      ctx({ canSeeContact: true }),
      NOW
    );
    expect(view.contact).toEqual({ name: 'dana' });
  });

  it('projects relationships only for the observer (admin) lens', () => {
    const observerView = mapRequestToDetailView(
      request(),
      ctx({ lens: 'admin', archetype: 'observer' }),
      NOW
    );
    expect(observerView.relationships).toEqual([
      {
        id: 'rel-1',
        expertName: 'Priya Nair',
        status: 'eoi_submitted',
        state: 'eoi_in',
        isQuiet: false,
        quietDays: expect.any(Number),
        removable: false,
        declinable: true,
      },
    ]);
  });

  it('omits the relationships projection for participants', () => {
    const view = mapRequestToDetailView(request(), ctx({ archetype: 'participant' }), NOW);
    expect(view.relationships).toEqual([]);
  });
});

describe('mapRequestToDetailView — baloFeeBps audience boundary (BAL-358)', () => {
  it('carries the raw fee for the observer (admin) lens', () => {
    const view = mapRequestToDetailView(
      request({ baloFeeBps: 1750 }),
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
      NOW
    );
    expect(view.baloFeeBps).toBe(1750);
  });

  it('is null for the client lens (raw fee never crosses to a non-admin payload)', () => {
    const view = mapRequestToDetailView(
      request({ baloFeeBps: 1750 }),
      ctx({ lens: 'client', archetype: 'participant', relationshipId: null }),
      NOW
    );
    expect(view.baloFeeBps).toBeNull();
    expect(JSON.stringify(view)).not.toContain('1750');
  });

  it('is null for the expert lens', () => {
    const view = mapRequestToDetailView(
      request({ baloFeeBps: 1750 }),
      ctx({ lens: 'expert', archetype: 'participant', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.baloFeeBps).toBeNull();
  });
});

/**
 * BAL-541 (D9) — the dual-DTO leak invariant, Detail-DTO half. `RequestDetailView` must
 * structurally lack `baloOwner`/`notes` on EVERY lens, including admin/observer — the owner
 * reaches an admin viewer only through `loadBaloPanel`'s separate `BaloPanelView` (its own
 * positive control lives in `load-balo-panel.test.ts`), never through this mapper. The mirror
 * of `mapRequestToDetailView — baloFeeBps audience boundary` above, one step stricter: THERE IS
 * NO POSITIVE CASE HERE ON ANY LENS, and that absence is deliberate — do not "fix" it by adding
 * one.
 */
describe('mapRequestToDetailView — Balo owner never leaks onto ANY lens (BAL-541 / D9)', () => {
  const OWNER_SENTINEL = '00000000-beef-4bad-9541-000000000541';

  it('client lens: carries neither baloOwner nor notes, and the owner id never serialises', () => {
    const view = mapRequestToDetailView(
      request({ baloOwnerUserId: OWNER_SENTINEL }),
      ctx({ lens: 'client', archetype: 'participant', relationshipId: null }),
      NOW
    );
    expect('baloOwner' in view).toBe(false);
    expect('notes' in view).toBe(false);
    expect(JSON.stringify(view)).not.toContain(OWNER_SENTINEL);
  });

  it('expert lens: carries neither baloOwner nor notes, and the owner id never serialises', () => {
    const view = mapRequestToDetailView(
      request({ baloOwnerUserId: OWNER_SENTINEL }),
      ctx({ lens: 'expert', archetype: 'participant', relationshipId: 'rel-1' }),
      NOW
    );
    expect('baloOwner' in view).toBe(false);
    expect('notes' in view).toBe(false);
    expect(JSON.stringify(view)).not.toContain(OWNER_SENTINEL);
  });

  it('admin/observer lens: SAME assertions — the owner reaches the admin only via loadBaloPanel', () => {
    const view = mapRequestToDetailView(
      request({ baloOwnerUserId: OWNER_SENTINEL }),
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null, canSeeBaloPanel: true }),
      NOW
    );
    expect('baloOwner' in view).toBe(false);
    expect('notes' in view).toBe(false);
    expect(JSON.stringify(view)).not.toContain(OWNER_SENTINEL);
  });
});

/**
 * BAL-713 — the ten staff-only tax columns on `project_requests` reach staff through
 * `loadAdminKickoffBilling`'s separate view, never through this mapper. Each carries a sentinel here
 * and must neither serialise nor appear as a key on the client or expert views.
 */
describe('mapRequestToDetailView — staff-only tax columns never leak (BAL-713)', () => {
  const RULE_SENTINEL = '00000000-beef-4bad-9713-000000000001';
  const ENTITY_SENTINEL = '00000000-beef-4bad-9713-000000000002';
  const LABEL_SENTINEL = 'TAX-LABEL-SENTINEL-713';
  const NOTE_SENTINEL = 'TAX-NOTE-SENTINEL-713';
  const COUNTRY_SENTINEL = 'QQ';
  const RATE_SENTINEL = 713_713;
  const PREVIEW_RATE_SENTINEL = 713_714;

  const STAFF_ONLY_KEYS = [
    'taxRuleId',
    'billingEntityId',
    'taxRateBps',
    'taxLabel',
    'taxNote',
    'taxCountryCode',
    'taxLockedAt',
    'taxPreviewDiffered',
    'taxPreviewRateBps',
    'deliveredToAustralia',
  ];

  const SENTINEL_VALUES = [
    RULE_SENTINEL,
    ENTITY_SENTINEL,
    LABEL_SENTINEL,
    NOTE_SENTINEL,
    String(RATE_SENTINEL),
    String(PREVIEW_RATE_SENTINEL),
  ];

  function taxedRequest(): ProjectRequestWithRelations {
    return request({
      taxRuleId: RULE_SENTINEL,
      billingEntityId: ENTITY_SENTINEL,
      taxRateBps: RATE_SENTINEL,
      taxLabel: LABEL_SENTINEL,
      taxNote: NOTE_SENTINEL,
      taxCountryCode: COUNTRY_SENTINEL,
      taxLockedAt: new Date('2025-01-09T00:00:00Z'),
      taxPreviewDiffered: true,
      taxPreviewRateBps: PREVIEW_RATE_SENTINEL,
      deliveredToAustralia: true,
    });
  }

  it.each([
    ['client', ctx({ lens: 'client', archetype: 'participant', relationshipId: null })],
    ['expert', ctx({ lens: 'expert', archetype: 'participant', relationshipId: 'rel-1' })],
  ])('%s lens: no staff-only tax key or sentinel value serialises', (_lens, viewer) => {
    const view = mapRequestToDetailView(taxedRequest(), viewer, NOW);
    const serialised = JSON.stringify(view);

    for (const key of STAFF_ONLY_KEYS) {
      expect(key in view).toBe(false);
      expect(serialised).not.toContain(`"${key}"`);
    }
    for (const value of SENTINEL_VALUES) {
      expect(serialised).not.toContain(value);
    }
    expect(serialised).not.toContain(`"${COUNTRY_SENTINEL}"`);
  });
});

describe('mapRequestToDetailView — viewerEoi (expert lens)', () => {
  const liveEoi = [
    { id: 'eoi-1', submittedAt: new Date('2025-01-09T00:00:00Z'), message: '<p>My pitch</p>' },
  ] as Relationship['expressionsOfInterest'];

  it('returns hasLiveEoi:true + the message HTML when the viewer-expert has a live EOI', () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ expressionsOfInterest: liveEoi })] }),
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.viewerEoi).toEqual({ hasLiveEoi: true, messageHtml: '<p>My pitch</p>' });
  });

  it('returns hasLiveEoi:false + null message when the viewer-expert has no live EOI', () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ expressionsOfInterest: [] })] }),
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.viewerEoi).toEqual({ hasLiveEoi: false, messageHtml: null });
  });

  it('is null for the client lens (no EOI HTML crosses the boundary)', () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ expressionsOfInterest: liveEoi })] }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.viewerEoi).toBeNull();
    expect(JSON.stringify(view)).not.toContain('My pitch');
  });

  it('is null for the admin (observer) lens', () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ expressionsOfInterest: liveEoi })] }),
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
      NOW
    );
    expect(view.viewerEoi).toBeNull();
  });

  it('is null when the expert lens has no resolved relationshipId', () => {
    const view = mapRequestToDetailView(
      request(),
      ctx({ lens: 'expert', relationshipId: null }),
      NOW
    );
    expect(view.viewerEoi).toBeNull();
  });
});

describe('mapRequestToDetailView — viewerRelationshipStatus (BAL-272)', () => {
  it("returns the viewer-expert's OWN relationship status for the expert lens", () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ status: 'proposal_requested' })] }),
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.viewerRelationshipStatus).toBe('proposal_requested');
  });

  it("returns the VIEWER'S status even when another relationship has progressed further", () => {
    const view = mapRequestToDetailView(
      request({
        status: 'proposal_requested',
        relationships: [
          rel({ status: 'eoi_submitted' }),
          rel({ id: 'rel-2', expertProfileId: 'expert-2', status: 'proposal_requested' }),
        ],
      }),
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.viewerRelationshipStatus).toBe('eoi_submitted');
  });

  it('is null for the client lens', () => {
    const view = mapRequestToDetailView(
      request(),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.viewerRelationshipStatus).toBeNull();
  });

  it('is null for the admin (observer) lens', () => {
    const view = mapRequestToDetailView(
      request(),
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
      NOW
    );
    expect(view.viewerRelationshipStatus).toBeNull();
  });

  it('is null when the expert lens has no resolved relationshipId', () => {
    const view = mapRequestToDetailView(
      request(),
      ctx({ lens: 'expert', relationshipId: null }),
      NOW
    );
    expect(view.viewerRelationshipStatus).toBeNull();
  });
});

describe('mapRequestToDetailView — onDirectLeg', () => {
  const direct = (relationships = [rel()]) =>
    request({ sendTo: 'direct', expertProfileId: 'expert-1', relationships });

  it('is true for the client of a direct request', () => {
    const view = mapRequestToDetailView(
      direct(),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.onDirectLeg).toBe(true);
  });

  it('is false for the client once staff decline the chosen expert', () => {
    const view = mapRequestToDetailView(
      direct([rel({ status: 'declined' }), rel({ id: 'rel-2', expertProfileId: 'expert-2' })]),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.onDirectLeg).toBe(false);
  });

  it('is false for the client once staff remove the chosen expert', () => {
    // A removed (soft-deleted) relationship is absent from the projection.
    const view = mapRequestToDetailView(
      direct([rel({ id: 'rel-2', expertProfileId: 'expert-2' })]),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.onDirectLeg).toBe(false);
  });

  it('is true for the expert the client chose', () => {
    const view = mapRequestToDetailView(
      direct(),
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(view.onDirectLeg).toBe(true);
  });

  it('is false for an expert Balo invited alongside the chosen one', () => {
    const view = mapRequestToDetailView(
      direct([rel(), rel({ id: 'rel-2', expertProfileId: 'expert-2' })]),
      ctx({ lens: 'expert', relationshipId: 'rel-2' }),
      NOW
    );
    expect(view.onDirectLeg).toBe(false);
  });

  it('is false for the admin lens and for every match request', () => {
    expect(
      mapRequestToDetailView(
        direct(),
        ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
        NOW
      ).onDirectLeg
    ).toBe(false);
    expect(
      mapRequestToDetailView(request(), ctx({ lens: 'client', relationshipId: null }), NOW)
        .onDirectLeg
    ).toBe(false);
    expect(
      mapRequestToDetailView(
        request({ relationships: [rel()] }),
        ctx({ lens: 'expert', relationshipId: 'rel-1' }),
        NOW
      ).onDirectLeg
    ).toBe(false);
  });
});

describe('mapRequestToDetailView — directExpertFirstName', () => {
  const direct = (relationships = [rel()]) =>
    request({ sendTo: 'direct', expertProfileId: 'expert-1', relationships });
  const clientCtx = ctx({ lens: 'client', relationshipId: null });

  it('is the chosen expert first name on the client lens of a live direct request', () => {
    const view = mapRequestToDetailView(direct(), clientCtx, NOW);
    expect(view.directExpertFirstName).toBe('Priya');
    expect(view.onDirectLeg).toBe(true);
  });

  it('is null once the chosen expert declined, and on a match request', () => {
    expect(
      mapRequestToDetailView(direct([rel({ status: 'declined' })]), clientCtx, NOW)
        .directExpertFirstName
    ).toBeNull();
    expect(mapRequestToDetailView(request(), clientCtx, NOW).directExpertFirstName).toBeNull();
  });

  it('is null for the expert and admin lenses', () => {
    expect(
      mapRequestToDetailView(direct(), ctx({ lens: 'expert', relationshipId: 'rel-1' }), NOW)
        .directExpertFirstName
    ).toBeNull();
    expect(
      mapRequestToDetailView(
        direct(),
        ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
        NOW
      ).directExpertFirstName
    ).toBeNull();
  });

  it.each([[null], ['   '], ['']])('falls back to "Your expert" for first name %j', (firstName) => {
    const noName = rel({
      expertProfile: {
        id: 'expert-1',
        user: { id: 'user-expert', firstName, lastName: 'Nair' },
      } as Relationship['expertProfile'],
    });
    const view = mapRequestToDetailView(direct([noName]), clientCtx, NOW);
    expect(view.directExpertFirstName).toBe('Your expert');
  });

  it('trims the first name', () => {
    const padded = rel({
      expertProfile: {
        id: 'expert-1',
        user: { id: 'user-expert', firstName: '  Priya ', lastName: 'Nair' },
      } as Relationship['expertProfile'],
    });
    expect(mapRequestToDetailView(direct([padded]), clientCtx, NOW).directExpertFirstName).toBe(
      'Priya'
    );
  });
});

describe('mapRequestToDetailView — hasLiveExpert', () => {
  const clientCtx = ctx({ lens: 'client', relationshipId: null });
  const direct = (relationships = [rel()]) =>
    request({ sendTo: 'direct', expertProfileId: 'expert-1', relationships });

  it('is false once the direct expert declined', () => {
    const view = mapRequestToDetailView(direct([rel({ status: 'declined' })]), clientCtx, NOW);
    expect(view.hasLiveExpert).toBe(false);
  });

  it('is true while an expert track is live', () => {
    expect(mapRequestToDetailView(direct(), clientCtx, NOW).hasLiveExpert).toBe(true);
  });

  it('counts a live track the client cannot see yet', () => {
    const view = mapRequestToDetailView(
      request({ relationships: [rel({ status: 'invited' })] }),
      clientCtx,
      NOW
    );
    expect(view.hasLiveExpert).toBe(true);
  });
});

describe('mapRequestToDetailView — per-expert derived state (observer lens)', () => {
  const observerCtx = ctx({ lens: 'admin', archetype: 'observer' });

  function deriveOne(r: RelOverrides, now = NOW) {
    const view = mapRequestToDetailView(request({ relationships: [rel(r)] }), observerCtx, now);
    const [first] = view.relationships;
    if (first === undefined) throw new Error('expected one relationship');
    return first;
  }

  it('maps each raw status to its display state', () => {
    const cases: Array<[string, string]> = [
      ['invited', 'invited'],
      ['eoi_submitted', 'eoi_in'],
      ['proposal_requested', 'proposal_requested'],
      ['proposal_submitted', 'proposal_in'],
      ['accepted', 'accepted'],
      ['declined', 'declined'],
    ];
    for (const [status, state] of cases) {
      expect(deriveOne({ status }).state).toBe(state);
    }
  });

  it('marks a row removable only while invited', () => {
    expect(deriveOne({ status: 'invited' }).removable).toBe(true);
    expect(deriveOne({ status: 'eoi_submitted' }).removable).toBe(false);
    expect(deriveOne({ status: 'declined' }).removable).toBe(false);
  });

  it('BAL-540: marks a row declinable for every live stage, never accepted/declined', () => {
    expect(deriveOne({ status: 'invited' }).declinable).toBe(true);
    expect(deriveOne({ status: 'eoi_submitted' }).declinable).toBe(true);
    expect(deriveOne({ status: 'proposal_requested' }).declinable).toBe(true);
    expect(deriveOne({ status: 'proposal_submitted' }).declinable).toBe(true);
    expect(deriveOne({ status: 'accepted' }).declinable).toBe(false);
    expect(deriveOne({ status: 'declined' }).declinable).toBe(false);
  });

  it('uses the most recent activity timestamp for quietDays', () => {
    // invitedAt 9 days ago, but a message 1 day ago → quietDays = 1, not quiet.
    const result = deriveOne({
      status: 'invited',
      invitedAt: new Date('2025-01-01T00:00:00Z'),
      updatedAt: new Date('2025-01-01T00:00:00Z'),
      conversationMessages: [
        { id: 'm-1', createdAt: new Date('2025-01-09T00:00:00Z') },
      ] as Relationship['conversationMessages'],
    });
    expect(result.quietDays).toBe(1);
    expect(result.isQuiet).toBe(false);
  });

  it('flags an invited row quiet at exactly the threshold (N days)', () => {
    const invitedAt = new Date(NOW.getTime() - QUIET_THRESHOLD_DAYS * 24 * 60 * 60 * 1000);
    const result = deriveOne({ status: 'invited', invitedAt, updatedAt: invitedAt });
    expect(result.quietDays).toBe(QUIET_THRESHOLD_DAYS);
    expect(result.isQuiet).toBe(true);
  });

  it('does NOT flag quiet just below the threshold (N-1 days)', () => {
    const invitedAt = new Date(NOW.getTime() - (QUIET_THRESHOLD_DAYS - 1) * 24 * 60 * 60 * 1000);
    const result = deriveOne({ status: 'invited', invitedAt, updatedAt: invitedAt });
    expect(result.quietDays).toBe(QUIET_THRESHOLD_DAYS - 1);
    expect(result.isQuiet).toBe(false);
  });

  it('never flags a non-invited row quiet, even when stale', () => {
    const old = new Date('2024-01-01T00:00:00Z');
    const result = deriveOne({ status: 'eoi_submitted', invitedAt: old, updatedAt: old });
    expect(result.quietDays).toBeGreaterThan(QUIET_THRESHOLD_DAYS);
    expect(result.isQuiet).toBe(false);
  });

  it('prefers the latest EOI submittedAt as a recency signal', () => {
    const result = deriveOne({
      status: 'invited',
      invitedAt: new Date('2025-01-01T00:00:00Z'),
      updatedAt: new Date('2025-01-01T00:00:00Z'),
      expressionsOfInterest: [
        { id: 'eoi-1', submittedAt: new Date('2025-01-10T00:00:00Z') },
      ] as Relationship['expressionsOfInterest'],
    });
    expect(result.quietDays).toBe(0);
    expect(result.isQuiet).toBe(false);
  });
});

describe('mapRequestToDetailView — kickoff (BAL-291)', () => {
  /** An accepted relationship for the winning expert (`rel-1`). */
  const acceptedRel = rel({ status: 'accepted' });

  it('is null before the request is accepted (e.g. proposal_submitted)', () => {
    const view = mapRequestToDetailView(
      request({
        status: 'proposal_submitted',
        relationships: [rel({ status: 'proposal_submitted' })],
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff).toBeNull();
  });

  it('is null when accepted but no relationship has reached accepted status', () => {
    const view = mapRequestToDetailView(
      request({ status: 'accepted', relationships: [rel({ status: 'proposal_submitted' })] }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff).toBeNull();
  });

  it('populates at accepted with every step outstanding when timestamps are null', () => {
    const view = mapRequestToDetailView(
      request({ status: 'accepted', relationships: [acceptedRel] }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff).toEqual<KickoffView>({
      acceptedRelationshipId: 'rel-1',
      clientBillingConfirmed: false,
      upfrontInvoiceRaised: false,
      approved: false,
      expertName: 'Priya Nair',
    });
  });

  it('reflects each step when its timestamp is set', () => {
    const view = mapRequestToDetailView(
      request({
        status: 'accepted',
        relationships: [acceptedRel],
        clientBillingConfirmedAt: new Date('2025-01-09T00:00:00Z'),
        upfrontInvoiceRaisedAt: null,
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff?.clientBillingConfirmed).toBe(true);
    expect(view.kickoff?.upfrontInvoiceRaised).toBe(false);

    const both = mapRequestToDetailView(
      request({
        status: 'accepted',
        relationships: [acceptedRel],
        clientBillingConfirmedAt: new Date('2025-01-09T00:00:00Z'),
        upfrontInvoiceRaisedAt: new Date('2025-01-10T00:00:00Z'),
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(both.kickoff?.clientBillingConfirmed).toBe(true);
    expect(both.kickoff?.upfrontInvoiceRaised).toBe(true);
  });

  it('treats billing and the invoice as done on a legacy kickoff approved without either timestamp', () => {
    const view = mapRequestToDetailView(
      request({
        status: 'kickoff_approved',
        relationships: [acceptedRel],
        clientBillingConfirmedAt: null,
        upfrontInvoiceRaisedAt: null,
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff?.clientBillingConfirmed).toBe(true);
    expect(view.kickoff?.upfrontInvoiceRaised).toBe(true);
  });

  it('keeps billing and the invoice outstanding before approval when neither is recorded', () => {
    const view = mapRequestToDetailView(
      request({
        status: 'accepted',
        relationships: [acceptedRel],
        clientBillingConfirmedAt: null,
        upfrontInvoiceRaisedAt: null,
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff?.clientBillingConfirmed).toBe(false);
    expect(view.kickoff?.upfrontInvoiceRaised).toBe(false);
  });

  it('marks approved true at kickoff_approved (relationship stays accepted)', () => {
    const view = mapRequestToDetailView(
      request({
        status: 'kickoff_approved',
        relationships: [acceptedRel],
        clientBillingConfirmedAt: new Date('2025-01-09T00:00:00Z'),
        upfrontInvoiceRaisedAt: new Date('2025-01-09T00:00:00Z'),
      }),
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(view.kickoff?.approved).toBe(true);
    expect(view.kickoff?.acceptedRelationshipId).toBe('rel-1');
  });

  it('gates the expert lens to the winning expert only', () => {
    const req = request({
      status: 'accepted',
      relationships: [
        acceptedRel,
        rel({ id: 'rel-2', expertProfileId: 'expert-2', status: 'declined' }),
      ],
    });

    // Non-winning expert (relationshipId ≠ accepted) → null.
    const losing = mapRequestToDetailView(
      req,
      ctx({ lens: 'expert', relationshipId: 'rel-2' }),
      NOW
    );
    expect(losing.kickoff).toBeNull();

    // Winning expert (relationshipId === accepted) → populated.
    const winning = mapRequestToDetailView(
      req,
      ctx({ lens: 'expert', relationshipId: 'rel-1' }),
      NOW
    );
    expect(winning.kickoff?.acceptedRelationshipId).toBe('rel-1');
  });

  it('populates for client + admin lenses regardless of relationshipId', () => {
    const req = request({ status: 'accepted', relationships: [acceptedRel] });

    const clientView = mapRequestToDetailView(
      req,
      ctx({ lens: 'client', relationshipId: null }),
      NOW
    );
    expect(clientView.kickoff?.acceptedRelationshipId).toBe('rel-1');

    const adminView = mapRequestToDetailView(
      req,
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
      NOW
    );
    expect(adminView.kickoff?.acceptedRelationshipId).toBe('rel-1');
  });
});

describe('mapRequestToDetailView — BAL-540 closed summary + closed tracks', () => {
  function closedRequest(overrides: Partial<ProjectRequestWithRelations> = {}) {
    return request({
      status: 'closed',
      closedAt: new Date('2026-09-05T10:00:00Z'),
      closedByUserId: 'user-admin',
      closeReason: 'unfilled',
      closeNote: 'Two of three tracks went quiet.',
      relationships: [
        rel({
          status: 'declined',
          declineReason: 'request_closed',
          openedAt: new Date('2025-01-08T00:00:00Z'),
        }),
      ],
      ...overrides,
    } as Partial<ProjectRequestWithRelations>);
  }

  const CLOSED_INPUT = {
    closedByName: 'Adeeb',
    counts: { tracksEnded: 1, proposalsWithdrawn: 0, meetingsCancelled: 1 },
  };

  it('is null for a live request even with input supplied', () => {
    const view = mapRequestToDetailView(request(), ctx(), NOW, CLOSED_INPUT);
    expect(view.closed).toBeNull();
    expect(view.closedTracks).toEqual([]);
  });

  it('is null for a closed request when the page supplied no input (defensive default)', () => {
    const view = mapRequestToDetailView(closedRequest(), ctx(), NOW);
    expect(view.closed).toBeNull();
  });

  it('populates closed + closedTracks for the client lens when input is supplied', () => {
    const view = mapRequestToDetailView(
      closedRequest(),
      ctx({ lens: 'client', archetype: 'participant', canSeeStaffOnly: false }),
      NOW,
      CLOSED_INPUT
    );
    expect(view.closed?.reason).toBe('unfilled');
    expect(view.closed?.closedByParty).toBe('balo');
    expect(view.closedTracks).toHaveLength(1);
  });

  it('D11 negative: close_note is null on the client lens even though closeNote is set', () => {
    const view = mapRequestToDetailView(
      closedRequest(),
      ctx({ lens: 'client', archetype: 'participant', canSeeStaffOnly: false }),
      NOW,
      CLOSED_INPUT
    );
    expect(view.closed?.note).toBeNull();
  });

  it('D11 negative: close_note is null on the expert lens even though closeNote is set', () => {
    const view = mapRequestToDetailView(
      closedRequest(),
      ctx({ lens: 'expert', archetype: 'participant', canSeeStaffOnly: false }),
      NOW,
      CLOSED_INPUT
    );
    expect(view.closed?.note).toBeNull();
    expect(view.closedTracks).toEqual([]); // expert never sees the counterparty track list
  });

  /**
   * ⚠ THE CLIENT IS BLIND TO EXPERTS WHOSE TRACK NEVER OPENED — no name in the closed list, and
   * not in the "N tracks ended" count either, even though the audit row counted them.
   */
  it('hides never-opened tracks from the client closed list and count; staff see them all', () => {
    const req = closedRequest({
      relationships: [
        rel({
          id: 'rel-opened',
          status: 'declined',
          declineReason: 'request_closed',
          openedAt: new Date('2025-01-08T00:00:00Z'),
        }),
        rel({
          id: 'rel-invited',
          status: 'declined',
          declineReason: 'request_closed',
          openedAt: null,
          expertProfile: {
            id: 'expert-2',
            user: { id: 'user-expert-2', firstName: 'Benny', lastName: 'Legros' },
          } as Relationship['expertProfile'],
        }),
      ],
    });
    const input = { ...CLOSED_INPUT, counts: { ...CLOSED_INPUT.counts, tracksEnded: 2 } };

    const clientView = mapRequestToDetailView(
      req,
      ctx({ lens: 'client', archetype: 'participant', relationshipId: null }),
      NOW,
      input
    );
    expect(clientView.closedTracks.map((t) => t.relationshipId)).toStrictEqual(['rel-opened']);
    expect(clientView.closed?.counts.tracksEnded).toBe(1);
    expect(JSON.stringify(clientView)).not.toContain('Benny');

    const adminView = mapRequestToDetailView(
      req,
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null, canSeeStaffOnly: true }),
      NOW,
      input
    );
    expect(adminView.closedTracks.map((t) => t.relationshipId)).toStrictEqual([
      'rel-opened',
      'rel-invited',
    ]);
    expect(adminView.closed?.counts.tracksEnded).toBe(2);
  });

  it('hides an expert who passed from invited from the client; staff see them as expert_passed', () => {
    const req = closedRequest({
      relationships: [
        rel({
          id: 'rel-opened',
          status: 'declined',
          declineReason: 'request_closed',
          openedAt: new Date('2025-01-08T00:00:00Z'),
        }),
        rel({
          id: 'rel-passed',
          status: 'declined',
          declineReason: 'expert_declined',
          openedAt: null,
          expertProfile: {
            id: 'expert-2',
            user: { id: 'user-expert-2', firstName: 'Benny', lastName: 'Legros' },
          } as Relationship['expertProfile'],
        }),
      ],
    });

    const clientView = mapRequestToDetailView(
      req,
      ctx({ lens: 'client', archetype: 'participant', relationshipId: null }),
      NOW,
      CLOSED_INPUT
    );
    expect(clientView.closedTracks.map((t) => t.relationshipId)).toStrictEqual(['rel-opened']);
    expect(clientView.closed?.counts.tracksEnded).toBe(1);
    expect(JSON.stringify(clientView)).not.toContain('Benny');

    const adminView = mapRequestToDetailView(
      req,
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null, canSeeStaffOnly: true }),
      NOW,
      CLOSED_INPUT
    );
    expect(adminView.closedTracks.map((t) => [t.relationshipId, t.finalChip])).toStrictEqual([
      ['rel-opened', 'ended_request_closed'],
      ['rel-passed', 'expert_passed'],
    ]);
  });

  it('close_note IS populated for a viewer holding canSeeStaffOnly (D11)', () => {
    const view = mapRequestToDetailView(
      closedRequest(),
      ctx({ lens: 'admin', archetype: 'observer', canSeeStaffOnly: true }),
      NOW,
      CLOSED_INPUT
    );
    expect(view.closed?.note).toBe('Two of three tracks went quiet.');
  });
});

describe('mapRequestToDetailView — the close sheet lists only tracks the client can see', () => {
  const live = request({
    status: 'eoi_submitted',
    relationships: [
      rel({ id: 'rel-opened', status: 'eoi_submitted' }),
      rel({
        id: 'rel-invited',
        status: 'invited',
        expertProfile: {
          id: 'expert-2',
          user: { id: 'user-expert-2', firstName: 'Benny', lastName: 'Legros' },
        } as Relationship['expertProfile'],
      }),
    ],
  });

  it('omits an invited (unopened) expert from the client close sheet', () => {
    const view = mapRequestToDetailView(
      live,
      ctx({ lens: 'client', archetype: 'participant', relationshipId: null }),
      NOW
    );
    expect(view.liveTracksForClose.map((t) => t.expertName)).toStrictEqual(['Priya Nair']);
  });

  it('keeps every track on the staff close sheet', () => {
    const view = mapRequestToDetailView(
      live,
      ctx({ lens: 'admin', archetype: 'observer', relationshipId: null }),
      NOW
    );
    expect(view.liveTracksForClose.map((t) => t.expertName)).toStrictEqual([
      'Priya Nair',
      'Benny Legros',
    ]);
  });
});

describe('formatPostedRelative', () => {
  const base = new Date('2025-06-10T12:00:00Z');
  it('returns "today" for the same day', () => {
    expect(formatPostedRelative(new Date('2025-06-10T06:00:00Z'), base)).toBe('today');
  });
  it('returns "yesterday" for one day prior', () => {
    expect(formatPostedRelative(new Date('2025-06-09T06:00:00Z'), base)).toBe('yesterday');
  });
  it('returns "N days ago" within a week', () => {
    expect(formatPostedRelative(new Date('2025-06-07T06:00:00Z'), base)).toBe('3 days ago');
  });
  it('returns weeks for multi-week spans', () => {
    // 2025-05-27 → 2025-06-10 is 14 days = 2 weeks.
    expect(formatPostedRelative(new Date('2025-05-27T06:00:00Z'), base)).toBe('2 weeks ago');
  });
  it('returns months for multi-month spans', () => {
    expect(formatPostedRelative(new Date('2025-03-01T06:00:00Z'), base)).toBe('3 months ago');
  });
  it('returns years for spans over a year', () => {
    expect(formatPostedRelative(new Date('2023-06-10T06:00:00Z'), base)).toBe('2 years ago');
  });
});

describe('mapRequestToDetailView brief facts', () => {
  const briefFacts = {
    deadline: { basis: 'assumed' },
    user_count: { value: '10_to_50', basis: 'confirmed' },
    salesforce_status: { value: 'in_use', basis: 'assumed' },
  };

  it.each(['client', 'expert', 'admin'] as const)(
    '%s lens: ordered facts and assumed flags',
    (lens) => {
      const view = mapRequestToDetailView(
        request({ briefFacts } as Partial<ProjectRequestWithRelations>),
        ctx({ lens }),
        NOW
      );
      expect(view.timelineAssumed).toBe(true);
      expect(view.facts).toEqual([
        {
          key: 'salesforce_status',
          label: 'Salesforce today',
          value: 'Already in use',
          assumed: true,
        },
        { key: 'user_count', label: 'People using it', value: '10 to 50', assumed: false },
      ]);
    }
  );

  it('null brief_facts gives no facts and no assumed timeline', () => {
    const view = mapRequestToDetailView(
      request({ briefFacts: null } as Partial<ProjectRequestWithRelations>),
      ctx(),
      NOW
    );
    expect(view.facts).toEqual([]);
    expect(view.timelineAssumed).toBe(false);
  });
});
