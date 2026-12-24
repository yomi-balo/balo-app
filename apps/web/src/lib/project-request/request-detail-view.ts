import type { ProjectRequestWithRelations } from '@balo/db';
import {
  PROJECT_BRIEF_FACT_LABELS,
  briefFactChoiceLabel,
  narrowStoredBriefFacts,
  relationshipIsOpened,
  type ProjectBriefChoiceFactKey,
} from '@balo/shared/project-requests';
import { formatBudgetRange } from '@/lib/utils/currency';
import type { RequestViewerContext, ProjectRequestStatus } from './resolve-request-lens';
import type { RelationshipStatus } from './conversation-view-types';
import { narrowToTrackStage, type CloseConsequenceTrack } from './close-copy';
import {
  deriveClosedSummary,
  deriveClosedTracks,
  type ClosedRequestSummary,
  type ClosedSummaryInput,
  type ClosedTrackView,
} from './closed-request-view';

export type {
  ClosedRequestSummary,
  ClosedSummaryInput,
  ClosedTrackView,
} from './closed-request-view';

export interface RequestProductView {
  name: string;
}

export interface RequestTagView {
  name: string;
}

export interface RequestDocumentView {
  id: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
}

/** Derived per-expert display state for the admin pipeline-health panel. */
export type RelationshipState =
  | 'invited'
  | 'eoi_in'
  | 'proposal_requested'
  | 'proposal_in'
  | 'accepted'
  | 'declined';

/**
 * Kickoff-board projection — the checklist state once a request has an accepted
 * expert: client billing → Balo raises the upfront invoice → the invoice is paid.
 * `approved` is the terminal flag (Balo confirmed payment and the request advanced
 * to `kickoff_approved`).
 */
export interface KickoffView {
  acceptedRelationshipId: string;
  /**
   * The billing gate is met. An approved kickoff implies it even when no confirmation was
   * recorded (a legacy or migrated request), so no reader shows billing as outstanding.
   */
  clientBillingConfirmed: boolean;
  /** The upfront invoice is raised — likewise implied by an approved kickoff. */
  upfrontInvoiceRaised: boolean;
  approved: boolean;
  expertName: string;
}

/**
 * What the accepted proposal makes due before kickoff (`upfrontDueCents`). Loaded
 * by the page (`loadKickoffUpfront`); `null` when nothing is due upfront — the
 * checklist then skips the invoice steps. `amountCents` is the client's
 * fee-inclusive invoice amount, and is `null` for a viewer who must not see a
 * client price (the expert lens).
 */
export interface KickoffUpfront {
  amountCents: number | null;
  currency: string;
}

/** Observer-only relationship projection (admin health panel). */
export interface RequestRelationshipView {
  id: string;
  expertName: string;
  /** Raw relationship status (kept for callers that key off the enum). */
  status: string;
  /** Derived display state for the panel. */
  state: RelationshipState;
  /** True when invited + no engagement for >= QUIET_THRESHOLD_DAYS. */
  isQuiet: boolean;
  /** Whole days since last activity (for the "Quiet N days" pill copy). */
  quietDays: number;
  /** Whether the remove control may show for this row (status === 'invited'). */
  removable: boolean;
  /**
   * BAL-540 — whether the per-track decline control may show for this row (admin lens, on the
   * observer relationships panel). Mirrors `removable`'s precedent as an affordance boolean:
   * declinable for every LIVE stage a track can actually be declined FROM, matching
   * `RELATIONSHIP_STATUS_TRANSITIONS.declined`'s allowed sources — never `accepted` (refused by
   * the repository transition guard) and never `declined` (already terminal).
   */
  declinable: boolean;
}

/** One confirmed-or-guessed fact shown beside Budget / Timeline on the request. */
export interface RequestFactView {
  key: ProjectBriefChoiceFactKey;
  label: string;
  value: string;
  /** True when Balo's best guess was never confirmed by the client. */
  assumed: boolean;
}

const DETAIL_FACT_ORDER: readonly ProjectBriefChoiceFactKey[] = [
  'salesforce_status',
  'user_count',
  'records_to_move',
];

/** Facts with a value, in display order, from the stored `brief_facts` (tolerant read). */
function deriveFacts(stored: unknown): RequestFactView[] {
  const facts = narrowStoredBriefFacts(stored);
  const views: RequestFactView[] = [];
  for (const key of DETAIL_FACT_ORDER) {
    const entry = facts[key];
    if (entry === undefined) continue;
    const value = briefFactChoiceLabel(key, entry.value);
    if (value === null) continue;
    views.push({
      key,
      label: PROJECT_BRIEF_FACT_LABELS[key],
      value,
      assumed: entry.basis === 'assumed',
    });
  }
  return views;
}

export interface RequestDetailView {
  id: string;
  title: string;
  descriptionHtml: string;
  products: RequestProductView[];
  tags: RequestTagView[];
  documents: RequestDocumentView[];
  companyName: string;
  /** Named contact — `null` when contact gating drops it (never serialised). */
  contact: { name: string } | null;
  /** "3 days ago" — derived from createdAt. */
  postedRelative: string;
  status: ProjectRequestStatus;
  /** Pre-formatted budget range, or `null` when no budget was captured. */
  budget: string | null;
  /**
   * The request's Balo fee, in basis points — populated ONLY for the observer
   * (admin) lens; `null` for client/expert. The audience boundary (BAL-357): the
   * raw request fee must never cross into a non-admin payload, so it is nulled here
   * in the mapper rather than gated downstream.
   */
  baloFeeBps: number | null;
  /** Free-text timeline, or `null`. */
  timeline: string | null;
  /** The timeline is Balo's guess the client did not confirm (`brief_facts.deadline`). */
  timelineAssumed: boolean;
  /** Brief facts with a value, in display order. Empty for requests without `brief_facts`. */
  facts: RequestFactView[];
  /** Live relationships — populated ONLY for the observer (admin) lens. */
  relationships: RequestRelationshipView[];
  /**
   * The viewer-expert's OWN EOI state — populated ONLY for the expert lens (`null`
   * for client/admin). `messageHtml` is the viewer's own sanitised-HTML pitch (so
   * the EOI-entry island can re-render the submitted state); never another
   * expert's EOI crosses the boundary (gated on the viewer's relationship).
   */
  viewerEoi: { hasLiveEoi: boolean; messageHtml: string | null } | null;
  /**
   * The viewer-expert's OWN relationship status — populated ONLY for the expert
   * lens (`null` for client/admin). BAL-272 makes relationship statuses diverge
   * across threads, so the expert-facing derivers (page nudge, `ProposalSlot`)
   * must key on THIS, not the max-progress request status.
   */
  viewerRelationshipStatus: RelationshipStatus | null;
  /**
   * The viewer is on the DIRECT leg of a direct request — the client who chose the expert while
   * that expert still has a live (non-declined) track, or that chosen expert. `false` for an
   * expert Balo invited alongside (their invitation did come from Balo), for the client once
   * staff decline or remove the chosen expert (the request can sit at `experts_invited` after
   * either), for the admin lens, and for every `match` request. Drives nudge copy only.
   */
  onDirectLeg: boolean;
  /**
   * The chosen expert's first name for the client's progress steps — client lens only, and
   * non-null exactly when {@link RequestDetailView.onDirectLeg} is true (`null` otherwise).
   * Falls back to "Your expert" when the expert has no first name.
   */
  directExpertFirstName: string | null;
  /**
   * At least one expert's track is not declined, whether or not it has opened to the client.
   * `false` once every expert has passed or been removed, which can leave `status` ahead of
   * reality. Drives the client's progress steps only.
   */
  hasLiveExpert: boolean;
  /**
   * Kickoff-board gate state — populated for the client + admin lenses when the
   * request is at `accepted`/`kickoff_approved` and an accepted relationship
   * exists; for the expert lens ONLY when the viewer IS the accepted/winning
   * expert (a losing expert never sees the board). `null` otherwise.
   */
  kickoff: KickoffView | null;
  /**
   * BAL-540 — the close sheet's consequence list, for the CLIENT + ADMIN lenses (never expert —
   * an expert never closes a request). Always `[]` on a closed request (the cascade declines
   * every live track) or when the client/admin has no live tracks to name yet.
   */
  liveTracksForClose: CloseConsequenceTrack[];
  /** BAL-540 — non-null exactly when `status === 'closed'` AND the page supplied the resolved summary input. */
  closed: ClosedRequestSummary | null;
  /**
   * BAL-540 — every relationship's frozen state, for the CLIENT + ADMIN lenses ONLY, ONLY when
   * `status === 'closed'`. Always `[]` on a live request or the expert lens (an expert's OWN
   * closed-out view is `resolve-ended-track-view.ts`'s separate, narrower surface).
   */
  closedTracks: ClosedTrackView[];
}

const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * Days an `invited` expert may stay silent before the panel flags them "going
 * quiet". 3 days sits inside a typical 1-business-day review SLA — long enough to
 * not nag, short enough to surface a stall. Named const, never a magic number.
 * (Product decision — tunable; flag to reviewer.)
 */
export const QUIET_THRESHOLD_DAYS = 3;

/** Raw relationship status → derived panel display state. */
const RELATIONSHIP_STATE_MAP: Record<string, RelationshipState> = {
  invited: 'invited',
  eoi_submitted: 'eoi_in',
  proposal_requested: 'proposal_requested',
  proposal_submitted: 'proposal_in',
  accepted: 'accepted',
  declined: 'declined',
};

/**
 * Coarse relative "posted" label. Whole-day granularity is enough for a brief
 * ("Posted 3 days ago"); we never show sub-day precision here.
 */
export function formatPostedRelative(createdAt: Date, now: Date = new Date()): string {
  const diffMs = now.getTime() - createdAt.getTime();
  const days = Math.floor(diffMs / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function contactName(createdByUser: ProjectRequestWithRelations['createdByUser']): string {
  const full = [createdByUser.firstName, createdByUser.lastName].filter(Boolean).join(' ').trim();
  if (full.length > 0) return full;
  // Fallback to the email local-part — never the full address.
  const localPart = createdByUser.email.split('@')[0];
  return localPart && localPart.length > 0 ? localPart : 'Client contact';
}

function relationshipName(
  relationship: ProjectRequestWithRelations['relationships'][number]
): string {
  const { user } = relationship.expertProfile;
  const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return full.length > 0 ? full : 'Invited expert';
}

/**
 * Last-activity timestamp for a relationship: the most recent of its invite, its
 * row's last update, its newest live EOI, and its newest live message. Each child
 * collection is `limit:1` newest-first (see `findByIdWithRelations`).
 */
function lastActivityAt(relationship: ProjectRequestWithRelations['relationships'][number]): Date {
  // `updatedAt`, plus the newest live EOI / message if present. `invitedAt` seeds
  // the reduce as its initial value, so the fold always has a base (no empty-array
  // reduce) and the result is the most-recent of invite / update / EOI / message.
  const candidates: Date[] = [relationship.updatedAt];

  const [latestEoi] = relationship.expressionsOfInterest;
  if (latestEoi !== undefined) candidates.push(latestEoi.submittedAt);

  const [latestMessage] = relationship.conversationMessages;
  if (latestMessage !== undefined) candidates.push(latestMessage.createdAt);

  return candidates.reduce(
    (max, d) => (d.getTime() > max.getTime() ? d : max),
    relationship.invitedAt
  );
}

/**
 * Pure per-expert deriver: raw relationship row → panel view-model. `now` is
 * injectable so the quiet-days math is deterministic in tests.
 */
function deriveRelationshipView(
  relationship: ProjectRequestWithRelations['relationships'][number],
  now: Date
): RequestRelationshipView {
  const state = RELATIONSHIP_STATE_MAP[relationship.status] ?? 'invited';
  const quietDays = Math.floor((now.getTime() - lastActivityAt(relationship).getTime()) / DAY_MS);
  const isQuiet = state === 'invited' && quietDays >= QUIET_THRESHOLD_DAYS;

  return {
    id: relationship.id,
    expertName: relationshipName(relationship),
    status: relationship.status,
    state,
    isQuiet,
    quietDays,
    removable: relationship.status === 'invited',
    // BAL-540 — ONE narrowing for "is this track declinable", shared with the close sheet,
    // the conversation thread and both Server Actions (`@balo/shared/project-requests`).
    declinable: narrowToTrackStage(relationship.status) !== null,
  };
}

/**
 * The viewer-expert's own EOI projection (expert lens only). Finds the viewer's
 * relationship by `ctx.relationshipId` and reads its newest live EOI (hydrated
 * `limit:1` newest-first). Returns `null` for any non-expert lens or when the
 * resolver produced no relationship id — so a client/admin payload never carries
 * EOI HTML. Pure + deterministic.
 */
function deriveViewerEoi(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): { hasLiveEoi: boolean; messageHtml: string | null } | null {
  if (ctx.lens !== 'expert' || ctx.relationshipId === null) return null;
  const relationship = request.relationships.find((r) => r.id === ctx.relationshipId);
  const [eoi] = relationship?.expressionsOfInterest ?? [];
  return { hasLiveEoi: eoi !== undefined, messageHtml: eoi?.message ?? null };
}

/**
 * The viewer-expert's own relationship status (expert lens only — `null` for
 * client/admin, so a non-expert payload never carries another expert's state).
 * Pure + deterministic; mirrors {@link deriveViewerEoi}.
 */
function deriveViewerRelationshipStatus(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): RelationshipStatus | null {
  if (ctx.lens !== 'expert' || ctx.relationshipId === null) return null;
  const relationship = request.relationships.find((r) => r.id === ctx.relationshipId);
  return relationship?.status ?? null;
}

/**
 * The chosen expert's live (non-declined) relationship on a direct request, or `undefined` for a
 * `match` request or once that expert declined or was removed. `relationships` already excludes
 * soft-deleted (removed) rows.
 */
function liveDirectRelationship(
  request: ProjectRequestWithRelations
): ProjectRequestWithRelations['relationships'][number] | undefined {
  if (request.sendTo !== 'direct') return undefined;
  return request.relationships.find(
    (r) => r.expertProfileId === request.expertProfileId && r.status !== 'declined'
  );
}

const DIRECT_EXPERT_NAME_FALLBACK = 'Your expert';

/** See {@link RequestDetailView.directExpertFirstName}. */
function deriveDirectExpertFirstName(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): string | null {
  if (ctx.lens !== 'client') return null;
  const relationship = liveDirectRelationship(request);
  if (relationship === undefined) return null;
  const firstName = relationship.expertProfile.user.firstName?.trim();
  return firstName ? firstName : DIRECT_EXPERT_NAME_FALLBACK;
}

/** See {@link RequestDetailView.onDirectLeg}. */
function deriveOnDirectLeg(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): boolean {
  if (request.sendTo !== 'direct') return false;
  if (ctx.lens === 'client') {
    return liveDirectRelationship(request) !== undefined;
  }
  if (ctx.lens !== 'expert' || ctx.relationshipId === null) return false;
  const relationship = request.relationships.find((r) => r.id === ctx.relationshipId);
  return relationship?.expertProfileId === request.expertProfileId;
}

/**
 * Kickoff-board projection — the checklist state. Returns `null`
 * unless the request is at `accepted`/`kickoff_approved` AND has an accepted
 * relationship (it stays `accepted` even after `kickoff_approved` — there is no
 * `kickoff_approved` relationship status). The expert lens is gated to the
 * accepted/winning expert only (a losing expert never sees the board); client +
 * admin are never gated here. Pure + deterministic.
 */
function deriveKickoffView(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): KickoffView | null {
  if (request.status !== 'accepted' && request.status !== 'kickoff_approved') return null;
  const accepted = request.relationships.find((r) => r.status === 'accepted');
  if (accepted === undefined) return null;
  // Only the winning expert sees the board; client + admin are never gated here.
  if (ctx.lens === 'expert' && ctx.relationshipId !== accepted.id) return null;
  const approved = request.status === 'kickoff_approved';
  return {
    acceptedRelationshipId: accepted.id,
    clientBillingConfirmed: request.clientBillingConfirmedAt !== null || approved,
    upfrontInvoiceRaised: request.upfrontInvoiceRaisedAt !== null || approved,
    approved,
    expertName: relationshipName(accepted),
  };
}

/**
 * BAL-540 — the close sheet's consequence list, for the client + admin lenses only. `partyLabel`
 * collapses to `expertName` (see `close-copy.ts`'s docblock — agency data is not yet hydrated
 * onto this view). A relationship whose status doesn't narrow to a `TrackStage` (i.e.
 * `declined`; `accepted` cannot coexist with a still-closable request — see `close()`'s
 * `STATUS_TRANSITIONS`) is skipped rather than guessed at.
 */
function deriveLiveTracksForClose(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): CloseConsequenceTrack[] {
  if (ctx.lens !== 'client' && ctx.lens !== 'admin') return [];
  const tracks: CloseConsequenceTrack[] = [];
  for (const relationship of request.relationships) {
    const stage = narrowToTrackStage(relationship.status);
    if (stage === null) continue;
    const expertName = relationshipName(relationship);
    tracks.push({ expertName, partyLabel: expertName, stage });
  }
  return tracks;
}

/**
 * The graph as the CLIENT may see it: only experts whose track has opened
 * (`relationshipIsOpened`). Every other lens reads the full graph.
 */
function clientVisibleRequest(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): ProjectRequestWithRelations {
  if (ctx.lens !== 'client') return request;
  return { ...request, relationships: request.relationships.filter(relationshipIsOpened) };
}

/**
 * The closed banner's counts. The audit row counts every track the close ended; a client counts
 * only the ones it could see, re-derived from the narrowed graph (the close cascade stamps
 * `request_closed` on exactly the tracks it ended).
 */
function closedSummaryInputFor(
  visible: ProjectRequestWithRelations,
  ctx: RequestViewerContext,
  input: ClosedSummaryInput | null
): ClosedSummaryInput | null {
  if (input === null || ctx.lens !== 'client') return input;
  const tracksEnded = visible.relationships.filter(
    (r) => r.declineReason === 'request_closed'
  ).length;
  return { ...input, counts: { ...input.counts, tracksEnded } };
}

/**
 * Pure mapper: hydrated DB graph → fully serializable view-model the leaf
 * components consume. Mirrors `mapProfileToView`.
 *
 * THE SERVER-SIDE CONTACT-GATING ENFORCEMENT POINT: when `ctx.canSeeContact` is
 * false, `contact` is `null` and the contact's name is NEVER placed into the
 * payload — so it cannot cross the RSC boundary (no CSS-hidden DOM node carries
 * it). The observer-only `relationships` projection is populated for admins only.
 */
export function mapRequestToDetailView(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext,
  now: Date = new Date(),
  /**
   * BAL-540 — the two async-resolved primitives {@link deriveClosedSummary} needs (the
   * closer's name + the close audit row's counts). `page.tsx` reads them ONLY when
   * `request.status === 'closed'`, so a live request pays nothing extra. Defaulted to `null`
   * so every existing call site (and every existing test) keeps compiling unchanged.
   */
  closedSummaryInput: ClosedSummaryInput | null = null
): RequestDetailView {
  const visible = clientVisibleRequest(request, ctx);
  return {
    id: request.id,
    title: request.title,
    descriptionHtml: request.description,
    products: request.products.map((p) => ({ name: p.product.name })),
    tags: request.tags.map((t) => ({ name: t.projectTag.name })),
    documents: request.documents.map((d) => ({
      id: d.id,
      fileName: d.fileName,
      sizeBytes: d.sizeBytes,
      contentType: d.contentType,
    })),
    companyName: request.company.name,
    contact: ctx.canSeeContact ? { name: contactName(request.createdByUser) } : null,
    postedRelative: formatPostedRelative(request.createdAt, now),
    status: request.status,
    budget: formatBudgetRange(
      request.budgetMinCents,
      request.budgetMaxCents,
      request.budgetCurrency
    ),
    // Audience boundary: only the observer (admin) lens carries the raw fee.
    baloFeeBps: ctx.archetype === 'observer' ? request.baloFeeBps : null,
    timeline: request.timeline,
    timelineAssumed: narrowStoredBriefFacts(request.briefFacts).deadline?.basis === 'assumed',
    facts: deriveFacts(request.briefFacts),
    relationships:
      ctx.archetype === 'observer'
        ? request.relationships.map((r) => deriveRelationshipView(r, now))
        : [],
    viewerEoi: deriveViewerEoi(request, ctx),
    viewerRelationshipStatus: deriveViewerRelationshipStatus(request, ctx),
    onDirectLeg: deriveOnDirectLeg(request, ctx),
    directExpertFirstName: deriveDirectExpertFirstName(request, ctx),
    hasLiveExpert: request.relationships.some((r) => r.status !== 'declined'),
    kickoff: deriveKickoffView(request, ctx),
    liveTracksForClose: deriveLiveTracksForClose(visible, ctx),
    closed: deriveClosedSummary(
      request,
      ctx,
      closedSummaryInputFor(visible, ctx, closedSummaryInput)
    ),
    // BAL-540 — the closed-track list's AUDIENCE narrowing lives here, with every other
    // per-lens projection choice this mapper makes; `deriveClosedTracks` itself is
    // context-free (see its docblock: it is scanned by the ADR-1029 capability invariant, so
    // it may not name a lens). An expert never sees the counterparty track list — their own
    // closed-state surface is `resolve-ended-track-view.ts`.
    closedTracks: ctx.lens === 'expert' ? [] : deriveClosedTracks(visible),
  };
}
