import 'server-only';

import {
  conversationContextKey,
  conversationsRepository,
  projectEngagementsRepository,
  projectsInboxRepository,
  usersRepository,
  AUTO_ACCEPT_DAYS,
  type PortfolioRequestRow,
  type PortfolioInvitationRow,
  type PortfolioProjectEngagementView,
} from '@balo/db';
import { expertPartyDisplayName, personDisplayName } from '@balo/shared/parties';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import {
  isThreadOpenStatus,
  messagePreviewText,
} from '@/lib/project-request/conversation-view-types';
import { loadRequestDelivery } from '@/lib/project-request/request-delivery';
import { formatPostedRelative } from '@/lib/project-request/request-detail-view';
import type { PortfolioLens } from './resolve-portfolio-lens';
import {
  deriveEngagementRow,
  maxDate,
  needsYouFor,
  needsYouForExpert,
  requestRecencyAt,
  clientRequestRecencyAt,
  stageChipFor,
  stageChipForRelationship,
  adminStallDays,
  tilesFromRows,
  type AdminKanbanCard,
  type AdminKanbanColumn,
  type AdminPortfolioDTO,
  type AdminTriageCard,
  type EngagementRowDeriv,
  type PortfolioDTO,
  type PortfolioRowView,
  type PortfolioThreadRef,
  type RequestThreadSignal,
  type StageKey,
} from './portfolio-row';
import { participantStageLabel } from './project-stages';

/**
 * portfolio-view — the `server-only` loaders for the A7 portfolio dashboard
 * (BAL-274). Each loader: (1) calls the aggregation repo for the lens's request
 * graph, (2) runs ONE batched `conversationsRepository.listThreadSummaries(...)`
 * over the union of OPEN relationship ids, (3) folds the summaries into
 * request-level signals, (4) runs the PURE derivers in `portfolio-row.ts`, and
 * (5) emits a fully serialisable DTO (ISO strings + relative labels — no `Date`
 * crosses the RSC boundary). ≈ 2 round trips per lens, independent of size.
 *
 * Soft hydration misses (a relationship id with no summary row) fail SOFT to "no
 * signal" via `log.warn` — a summary hiccup never crashes the dashboard.
 */

/**
 * One batched thread summary — inferred from the repo method's return type (the
 * `ConversationThreadSummary` interface is internal to the conversations
 * repository and not re-exported from `@balo/db`). Inferring keeps this module
 * decoupled from that private surface.
 */
type ThreadSummary = Awaited<
  ReturnType<typeof conversationsRepository.listThreadSummaries>
>[number];

/** Days threshold for the admin triage "overdue" pill (the design's `>24h`). */
const TRIAGE_OVERDUE_MS = 24 * 60 * 60 * 1000;

/** The D7 auto-accept window in ms — value-imported ONLY in this server-only file. */
const AUTO_ACCEPT_MS = AUTO_ACCEPT_DAYS * 24 * 60 * 60 * 1000;

/**
 * Short absolute auto-accept label ("Jul 14") — UTC-pinned so it is deterministic
 * across viewers and CI runners (memory `reference_web_tests_need_tz_utc`). The
 * date is the completion request plus the D7 window; the loader passes the result
 * to the pure deriver as a preformatted string (no `Date` crosses the boundary).
 */
export function formatAutoAcceptLabel(completionRequestedAt: Date): string {
  const at = new Date(completionRequestedAt.getTime() + AUTO_ACCEPT_MS);
  return new Intl.DateTimeFormat('en-GB', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(at);
}

/**
 * The set of `projectRequestId`s that already have an engagement row — used to
 * suppress the superseded `kickoff_approved` request/invitation row (one project,
 * one row). Retainer engagements (`projectRequestId === null`) NEVER enter the set
 * — a null must never key the dedup.
 */
function buildEngagedRequestIds(
  engagementRows: ReadonlyArray<PortfolioProjectEngagementView>
): Set<string> {
  const ids = new Set<string>();
  for (const e of engagementRows) {
    if (e.projectRequestId !== null) {
      ids.add(e.projectRequestId);
    }
  }
  return ids;
}

/**
 * The request ids whose kicked-off invitation is superseded by an engagement the viewer
 * delivers, for the expert lens. `engagedRequestIds` is built from the viewer's own portfolio,
 * which drops an engagement whose delivering expert no longer stands in its pinned agency
 * (BAL-687), so on its own it would resurrect that expert's kicked-off invitation as a live
 * row. A kicked-off invitation the portfolio did not cover is therefore also hidden when the
 * request's engagement is delivered by the viewer's own expert profile. Only the won
 * (`accepted`) relationship can be that, so no delivery is read for a request the expert lost. An invitation whose
 * engagement belongs to another expert (a losing candidate's "Not selected" row) stays. This
 * scopes a list; it grants nothing.
 */
async function withEngagedKickoffRequestIds(
  engagedRequestIds: ReadonlySet<string>,
  invitations: ReadonlyArray<{
    projectRequestId: string;
    requestStatus: string;
    relationshipStatus: string;
  }>,
  viewerExpertProfileId: string
): Promise<Set<string>> {
  const uncovered = [
    ...new Set(
      invitations
        .filter(
          (i) => i.requestStatus === 'kickoff_approved' && i.relationshipStatus === 'accepted'
        )
        .map((i) => i.projectRequestId)
        .filter((id) => !engagedRequestIds.has(id))
    ),
  ];
  const found = await Promise.all(
    uncovered.map(async (id) => ({ id, delivery: await loadRequestDelivery(id) }))
  );
  const all = new Set(engagedRequestIds);
  for (const { id, delivery } of found) {
    if (delivery?.expertProfileId === viewerExpertProfileId) {
      all.add(id);
    }
  }
  return all;
}

/** Counterpart label for an inbound signal, by lens. */
const COUNTERPART_LABEL: Record<'client' | 'expert', string> = {
  client: 'Expert',
  expert: 'Client',
};

/** The OPEN relationship ids the client/admin lens summarises for a request. */
function openRelationshipIds(row: PortfolioRequestRow): string[] {
  return row.relationships.filter((r) => isThreadOpenStatus(r.status)).map((r) => r.id);
}

/** A thread is unread when inbound activity is newer than the viewer's read mark. */
export function summaryIsUnread(summary: ThreadSummary): boolean {
  const inboundAt = summary.latestInboundActivityAt;
  if (inboundAt === null) return false;
  const lastReadAt = summary.lastReadAt;
  return lastReadAt === null || inboundAt.getTime() > lastReadAt.getTime();
}

/** The viewer owes a reply when the latest message is not theirs. */
function summaryAwaitsReply(summary: ThreadSummary, viewerUserId: string): boolean {
  const latest = summary.latestMessage;
  return latest !== null && latest.senderUserId !== viewerUserId;
}

/** A hydrated thread summary paired with the relationship it belongs to. */
interface ResolvedSummary {
  relationshipId: string;
  summary: ThreadSummary;
}

/** Resolve the open-thread summaries the loader hydrated for a request. */
function resolveSummaries(
  relationshipIds: string[],
  summaryById: Map<string, ThreadSummary>
): ResolvedSummary[] {
  const resolved: ResolvedSummary[] = [];
  for (const relationshipId of relationshipIds) {
    const summary = summaryById.get(relationshipId);
    if (summary === undefined) {
      log.warn('Portfolio thread summary missing for open relationship', { relationshipId });
      continue;
    }
    resolved.push({ relationshipId, summary });
  }
  return resolved;
}

/**
 * The freshest inbound signal preview across a request's threads, or null. Only a thread whose
 * latest message the counterparty sent can win, so the viewer's own message is never previewed as
 * inbound. `from` is the sender's real first name when known (from the batched summary), falling
 * back to the lens's counterpart label when the name is unset; `relationshipId` names the
 * winning thread.
 */
function freshestInboundSignal(
  resolved: ResolvedSummary[],
  viewerUserId: string,
  counterpartLabel: string
): { from: string; messagePreview: string; relationshipId: string } | null {
  const ranked = resolved
    .filter(
      ({ summary }) =>
        summary.latestInboundActivityAt !== null &&
        summary.latestMessage !== null &&
        summary.latestMessage.senderUserId !== viewerUserId
    )
    .sort(
      (a, b) =>
        (b.summary.latestInboundActivityAt?.getTime() ?? 0) -
        (a.summary.latestInboundActivityAt?.getTime() ?? 0)
    );
  for (const { relationshipId, summary } of ranked) {
    const latest = summary.latestMessage;
    const preview =
      latest === null ? null : messagePreviewText(latest.body, latest.requestSharedFileId);
    if (preview !== null && latest !== null) {
      return {
        from: latest.senderFirstName ?? counterpartLabel,
        messagePreview: preview,
        relationshipId,
      };
    }
  }
  return null;
}

/**
 * Fold a request's open-thread summaries into a single request-level signal.
 * `viewerUserId` decides whether the latest message is the viewer's (no reply
 * owed) or inbound (reply owed); unread mirrors `conversation-view.ts`.
 */
function foldSignal(
  relationshipIds: string[],
  summaryById: Map<string, ThreadSummary>,
  viewerUserId: string,
  counterpartLabel: string
): RequestThreadSignal {
  const resolved = resolveSummaries(relationshipIds, summaryById);
  return {
    anyUnread: resolved.some(({ summary }) => summaryIsUnread(summary)),
    awaitingViewerReply: resolved.some(({ summary }) => summaryAwaitsReply(summary, viewerUserId)),
    freshestSignal: freshestInboundSignal(resolved, viewerUserId, counterpartLabel),
    viewerHasSentMessage: resolved.some(
      ({ summary }) => (summary.latestOutboundMessageAt ?? null) !== null
    ),
  };
}

/**
 * Batch-load + index thread summaries for a set of relationship ids.
 *
 * ⚠ BAL-424: the SIGNATURE IS UNCHANGED and the returned Map is still keyed by RELATIONSHIP
 * id — the whole conversation→relationship mapping is PRIVATE to this function, so
 * `PortfolioDTO` and every caller stay untouched.
 *
 * ⚠ `conversationIdsForContexts` (a READ), NEVER `ensureManyForContexts`. A portfolio list
 * must not write; a relationship with no conversation simply has no summary, which
 * `resolveSummaries` already logs and copes with.
 */
async function loadSummaryIndex(
  relationshipIds: string[],
  viewerUserId: string
): Promise<Map<string, ThreadSummary>> {
  const conversationIdByRelationship = await conversationsRepository.conversationIdsForContexts(
    relationshipIds.map((id) => ({ contextType: 'relationship' as const, contextId: id }))
  );

  const relationshipIdByConversation = new Map<string, string>();
  for (const relationshipId of relationshipIds) {
    const conversationId = conversationIdByRelationship.get(
      conversationContextKey({ contextType: 'relationship', contextId: relationshipId })
    );
    if (conversationId !== undefined) {
      relationshipIdByConversation.set(conversationId, relationshipId);
    }
  }

  const summaries = await conversationsRepository.listThreadSummaries({
    conversationIds: [...relationshipIdByConversation.keys()],
    viewerUserId,
  });

  const byRelationship = new Map<string, ThreadSummary>();
  for (const summary of summaries) {
    const relationshipId = relationshipIdByConversation.get(summary.conversationId);
    if (relationshipId !== undefined) {
      byRelationship.set(relationshipId, summary);
    }
  }
  return byRelationship;
}

/** Build a participant request row view from a hydrated request + its signal. */
function toClientRowView(
  row: PortfolioRequestRow,
  signal: RequestThreadSignal,
  now: Date
): PortfolioRowView {
  const recencyAt = clientRequestRecencyAt(row);
  const { needsYou, nudgeLabel, clientMoveKind } = needsYouFor('client', row, signal, now);
  const chip = stageChipFor(row.status);
  return {
    id: row.id,
    href: `/projects/${row.id}`,
    title: row.title,
    companyName: row.company.name,
    stage: chip.key,
    stageLabel: participantStageLabel('client', chip.key),
    needsYou,
    nudgeLabel,
    unread: signal.anyUnread,
    updatedRelative: formatPostedRelative(recencyAt, now),
    recencyAtIso: recencyAt.toISOString(),
    signal: signal.freshestSignal,
    kind: 'request',
    moveKind: null,
    clientMoveKind,
    threadRefs: row.relationships
      .filter((r) => isThreadOpenStatus(r.status))
      .map((r) => ({
        contextType: 'relationship' as const,
        contextId: r.id,
        expertProfileId: r.expertProfileId,
      })),
  };
}

/**
 * The expert's one thread on a request row. Empty when the thread is closed, the request is
 * closed, or the request was decided for another expert ("Not selected").
 */
function expertThreadRefs(invitation: PortfolioInvitationRow): PortfolioThreadRef[] {
  const requestDecided =
    invitation.requestStatus === 'accepted' || invitation.requestStatus === 'kickoff_approved';
  const open =
    isThreadOpenStatus(invitation.relationshipStatus) &&
    invitation.requestStatus !== 'closed' &&
    (!requestDecided || invitation.relationshipStatus === 'accepted');
  return open
    ? [
        {
          contextType: 'relationship',
          contextId: invitation.relationshipId,
          expertProfileId: null,
        },
      ]
    : [];
}

/** Build an expert invitation row view from a flat invitation + its signal. */
function toExpertRowView(
  invitation: PortfolioInvitationRow,
  signal: RequestThreadSignal,
  now: Date
): PortfolioRowView {
  const { needsYou, nudgeLabel, moveKind } = needsYouForExpert(invitation, signal);
  // BAL-540 — a closed REQUEST always wins the chip, even though the relationship itself is
  // `declined` by the close cascade (which `stageChipForRelationship` alone would read as
  // stage `'invited'` — RELATIONSHIP_STATUS_TO_STAGE has no `'closed'` arm, since a relationship
  // status can never BE `'closed'`). Only the request-level status carries that terminal label.
  const chip =
    invitation.requestStatus === 'closed'
      ? stageChipFor('closed')
      : stageChipForRelationship(invitation.relationshipStatus);
  // The expert's recency: newest of invite, row update, and newest EOI.
  const recencyAt = maxDate(
    invitation.invitedAt,
    invitation.newestEoiAt === null
      ? [invitation.relationshipUpdatedAt]
      : [invitation.relationshipUpdatedAt, invitation.newestEoiAt]
  );
  return {
    id: invitation.projectRequestId,
    href: `/projects/${invitation.projectRequestId}`,
    title: invitation.title,
    companyName: invitation.companyName,
    stage: chip.key,
    stageLabel: participantStageLabel('expert', chip.key),
    needsYou,
    nudgeLabel,
    unread: signal.anyUnread,
    updatedRelative: formatPostedRelative(recencyAt, now),
    recencyAtIso: recencyAt.toISOString(),
    signal: signal.freshestSignal,
    kind: 'request',
    moveKind,
    relationshipId: invitation.relationshipId,
    threadRefs: expertThreadRefs(invitation),
  };
}

/**
 * The shared engagement-row derivation for every lens: formats the UTC-pinned auto-accept label
 * for a `pending_acceptance` engagement and runs the pure deriver. Returns the label too, since
 * the agency lens shows it as row detail.
 */
export function deriveRowForEngagement(
  e: PortfolioProjectEngagementView,
  lens: 'client' | 'expert' | 'agency',
  counterpartName: string
): { derived: EngagementRowDeriv; autoAcceptLabel: string | null } {
  const autoAcceptLabel =
    e.status === 'pending_acceptance' && e.completionRequestedAt !== null
      ? formatAutoAcceptLabel(e.completionRequestedAt)
      : null;
  const derived = deriveEngagementRow({
    engagementId: e.id,
    status: e.status,
    lens,
    hasChangeRequest: e.status === 'active' && e.changeRequestNote !== null,
    counterpartName,
    totalMilestones: e.totalMilestones,
    completedMilestones: e.completedMilestones,
    autoAcceptLabel,
  });
  return { derived, autoAcceptLabel };
}

/**
 * Build a delivery-engagement inbox row from a hydrated portfolio engagement.
 * The counterpart (client lens → the expert party display name; expert lens → the
 * client company) is resolved here, so only the resulting string crosses the RSC
 * boundary. The auto-accept date is preformatted server-side (UTC-pinned).
 */
function toEngagementRowView(
  e: PortfolioProjectEngagementView,
  lens: 'client' | 'expert',
  now: Date
): PortfolioRowView {
  const counterpartName =
    lens === 'client'
      ? expertPartyDisplayName({
          type: e.expertProfile.type,
          agencyName: e.deliveringAgency?.name ?? null,
          firstName: e.expertProfile.user.firstName,
          lastName: e.expertProfile.user.lastName,
        })
      : e.company.name;

  const { derived } = deriveRowForEngagement(e, lens, counterpartName);
  const { needsYou, nudgeLabel, href, progressLabel, moveKind, clientMoveKind, deliveryState } =
    derived;

  const recencyAt = e.lastActivityAt ?? e.createdAt;

  const completion: PortfolioRowView['completion'] =
    lens === 'client' && e.status === 'pending_acceptance' && e.completionRequestedAt !== null
      ? {
          milestonesDone: e.completedMilestones,
          milestonesTotal: e.totalMilestones,
          completionRequestedAtIso: e.completionRequestedAt.toISOString(),
          autoAcceptAtIso: new Date(
            e.completionRequestedAt.getTime() + AUTO_ACCEPT_MS
          ).toISOString(),
        }
      : null;
  const threadRefs: PortfolioThreadRef[] =
    e.status === 'active' || e.status === 'pending_acceptance'
      ? [
          {
            contextType: 'engagement',
            contextId: e.id,
            expertProfileId: lens === 'client' ? e.expertProfileId : null,
          },
        ]
      : [];

  return {
    id: e.id,
    href,
    title: e.projectRequest?.title ?? 'Ongoing engagement',
    companyName: counterpartName,
    stage: 'kicked',
    stageLabel: participantStageLabel(lens, 'kicked'),
    needsYou,
    nudgeLabel,
    progressLabel,
    unread: false,
    updatedRelative: formatPostedRelative(recencyAt, now),
    recencyAtIso: recencyAt.toISOString(),
    signal: null,
    kind: 'engagement',
    deliveryState,
    moveKind,
    clientMoveKind: lens === 'client' ? clientMoveKind : null,
    threadRefs,
    ...(lens === 'client' ? { expertProfileId: e.expertProfileId, completion } : {}),
    delivery:
      moveKind === 'delivery_changes' && e.changeRequestNote !== null
        ? {
            changeRequestNote: e.changeRequestNote,
            milestonesDone: e.completedMilestones,
            milestonesTotal: e.totalMilestones,
          }
        : null,
  };
}

/** Sort needs-you-first, then recency desc (the canonical portfolio ORDER BY). */
function rankRows(rows: PortfolioRowView[]): PortfolioRowView[] {
  return [...rows].sort((a, b) => {
    if (a.needsYou !== b.needsYou) return a.needsYou ? -1 : 1;
    return Date.parse(b.recencyAtIso) - Date.parse(a.recencyAtIso);
  });
}

/**
 * BAL-540 — partition the ranked rows into live vs. closed, AFTER ranking (so the live slice's
 * relative order is unaffected). `stage === 'closed'` is the reliable signal for BOTH lenses:
 * `toClientRowView` derives it from the request's own status, and `toExpertRowView` now checks
 * `requestStatus === 'closed'` before falling back to the relationship-status chip. An
 * engagement row's stage is never `'closed'`, so this never misclassifies one.
 */
function partitionClosed(rows: PortfolioRowView[]): {
  rows: PortfolioRowView[];
  closedRows: PortfolioRowView[];
} {
  const rowsOut: PortfolioRowView[] = [];
  const closedRows: PortfolioRowView[] = [];
  for (const row of rows) {
    (row.stage === 'closed' ? closedRows : rowsOut).push(row);
  }
  return { rows: rowsOut, closedRows };
}

/** Client lens loader (requests + delivery engagements, deduped on request id). */
export async function loadClientPortfolio(
  user: SessionUser,
  allowedLenses: PortfolioLens[],
  now: Date = new Date()
): Promise<PortfolioDTO> {
  const [requests, engagementRows] = await Promise.all([
    projectsInboxRepository.listByCompany(user.companyId),
    projectEngagementsRepository.listPortfolio({ companyId: user.companyId }),
  ]);

  const engagedRequestIds = buildEngagedRequestIds(engagementRows);
  // One project, one row: drop the kickoff_approved request row once its
  // engagement exists. A kickoff_approved request with NO engagement yet is KEPT
  // — the project never vanishes from the inbox.
  const survivingRequests = requests.filter(
    (r) => !(r.status === 'kickoff_approved' && engagedRequestIds.has(r.id))
  );

  const relationshipIds = survivingRequests.flatMap(openRelationshipIds);
  const summaryById = await loadSummaryIndex(relationshipIds, user.id);

  const requestRows = survivingRequests.map((row) => {
    const signal = foldSignal(
      openRelationshipIds(row),
      summaryById,
      user.id,
      COUNTERPART_LABEL.client
    );
    return toClientRowView(row, signal, now);
  });

  const engagementViews = engagementRows.map((e) => toEngagementRowView(e, 'client', now));

  const ranked = rankRows([...requestRows, ...engagementViews]);
  const { rows, closedRows } = partitionClosed(ranked);
  return {
    lens: 'client',
    allowedLenses,
    rows,
    tiles: tilesFromRows(rows),
    isEmpty: rows.length === 0,
    closedRows,
  };
}

/** Expert lens loader (invitations + delivery engagements, deduped on request id). */
export async function loadExpertPortfolio(
  user: SessionUser & { expertProfileId: string },
  allowedLenses: PortfolioLens[],
  now: Date = new Date()
): Promise<PortfolioDTO> {
  const [invitations, engagementRows] = await Promise.all([
    projectsInboxRepository.listInvitationsByExpert(user.expertProfileId),
    projectEngagementsRepository.listPortfolio({ expertProfileId: user.expertProfileId }),
  ]);

  const engagedRequestIds = await withEngagedKickoffRequestIds(
    buildEngagedRequestIds(engagementRows),
    invitations,
    user.expertProfileId
  );
  // FIX the live double-render: a kicked-off invitation is superseded by its
  // engagement row (both carry the same projectRequestId today), so drop it.
  const survivingInvitations = invitations.filter(
    (i) => !(i.requestStatus === 'kickoff_approved' && engagedRequestIds.has(i.projectRequestId))
  );

  // Only the viewer's own relationship threads matter for the expert lens; one
  // relationship id per surviving invitation row (no wasted lookup for suppressed).
  const relationshipIds = survivingInvitations.map((i) => i.relationshipId);
  const summaryById = await loadSummaryIndex(relationshipIds, user.id);

  const invitationRows = survivingInvitations.map((invitation) => {
    const signal = foldSignal(
      [invitation.relationshipId],
      summaryById,
      user.id,
      COUNTERPART_LABEL.expert
    );
    return toExpertRowView(invitation, signal, now);
  });

  const engagementViews = engagementRows.map((e) => toEngagementRowView(e, 'expert', now));

  const ranked = rankRows([...invitationRows, ...engagementViews]);
  const { rows, closedRows } = partitionClosed(ranked);
  return {
    lens: 'expert',
    allowedLenses,
    rows,
    tiles: tilesFromRows(rows),
    isEmpty: rows.length === 0,
    closedRows,
  };
}

/** The admin kanban stage order (the design's pipeline columns). */
const KANBAN_STAGES: ReadonlyArray<{ stage: StageKey; label: string }> = [
  { stage: 'exploratory', label: 'Exploratory call' },
  { stage: 'invited', label: 'Inviting' },
  { stage: 'eoi', label: 'Conversations' },
  { stage: 'prop_req', label: 'Proposal requested' },
  { stage: 'prop_in', label: 'Proposals' },
  { stage: 'accepted', label: 'Kickoff gate' },
];

/**
 * Admin lens loader (triage hero + pipeline kanban + tiles). Returns
 * platform-wide data, so it asserts the caller actually qualifies for the admin
 * lens (defence-in-depth — the loader cannot leak even if a future call site
 * forgets to gate on the resolved lens).
 */
export async function loadAdminPortfolio(
  allowedLenses: PortfolioLens[],
  now: Date = new Date()
): Promise<AdminPortfolioDTO> {
  if (!allowedLenses.includes('admin')) {
    throw new Error('loadAdminPortfolio called for a viewer without the admin lens');
  }

  const [requests, engagementRows] = await Promise.all([
    // BAL-540 — excluded IN SQL: a terminal request must never enter the triage board or the
    // pipeline kanban, and hydrating every child row of every closed request first (the old
    // JavaScript-filter shape) is pure waste. The origination columns, the triage filter and
    // the gate tile below need NO `closed` clause as a result — `requests` never carries one.
    projectsInboxRepository.listAll({ excludeStatuses: ['closed'] }),
    projectEngagementsRepository.listPortfolio({ platform: true }),
  ]);

  // Triage hero = status 'requested' (+ draft), newest first.
  const triage: AdminTriageCard[] = requests
    .filter((r) => r.status === 'requested' || r.status === 'draft')
    .map((r) => ({
      id: r.id,
      href: `/projects/${r.id}`,
      title: r.title,
      companyName: r.company.name,
      raisedRelative: formatPostedRelative(r.createdAt, now),
      overdue: now.getTime() - r.createdAt.getTime() > TRIAGE_OVERDUE_MS,
    }));

  // BAL-541 (§11.4b) — one batched name read for every distinct Balo owner across the
  // origination requests. `findNamesByIds` is soft-delete-filtered and empty-input
  // short-circuited, and returns id/firstName/lastName ONLY — never a hydrated user row.
  // ⚠ NO ROLE FILTER (D7) — a demoted past owner still displays.
  const ownerIds = [
    ...new Set(requests.map((r) => r.baloOwnerUserId).filter((id): id is string => id !== null)),
  ];
  const ownerNames = new Map(
    (await usersRepository.findNamesByIds(ownerIds)).map((u) => [
      u.id,
      personDisplayName(u.firstName, u.lastName, 'A team member'),
    ])
  );
  const baloOwnerFor = (ownerUserId: string | null): AdminKanbanCard['baloOwner'] =>
    ownerUserId === null
      ? null
      : { userId: ownerUserId, name: ownerNames.get(ownerUserId) ?? 'A team member' };

  // Origination kanban columns by stage (requested → triage hero; kickoff_approved
  // → in delivery, excluded here and appended below).
  const originationColumns: AdminKanbanColumn[] = KANBAN_STAGES.map(({ stage, label }) => ({
    stage,
    label,
    items: requests
      .filter((r) => {
        if (r.status === 'requested' || r.status === 'draft' || r.status === 'kickoff_approved') {
          return false;
        }
        return stageChipFor(r.status).key === stage;
      })
      .map((r) => {
        const stall = adminStallDays(r, now);
        // An accepted request is held up on the client: billing details, or paying the
        // upfront invoice Balo has raised.
        let stalledLabel: string | null = null;
        if (r.status === 'experts_invited' && stall !== null) {
          stalledLabel = `No EOIs · ${stall}d`;
        } else if (r.status === 'accepted' && r.clientBillingConfirmedAt === null) {
          stalledLabel = 'Kickoff gate';
        } else if (r.status === 'accepted' && r.upfrontInvoiceRaisedAt !== null) {
          stalledLabel = 'Awaiting payment';
        }
        return {
          id: r.id,
          href: `/projects/${r.id}`,
          title: r.title,
          companyName: r.company.name,
          updatedRelative: formatPostedRelative(requestRecencyAt(r), now),
          stalledLabel,
          baloOwner: baloOwnerFor(r.baloOwnerUserId),
        };
      }),
  }));

  // Pipeline + stalled tiles span the ORIGINATION columns ONLY — computed BEFORE
  // appending the delivery column so the tile semantics stay stable.
  const pipeline = originationColumns.reduce((sum, col) => sum + col.items.length, 0);
  const stalled = originationColumns.reduce(
    (sum, col) => sum + col.items.filter((i) => i.stalledLabel !== null).length,
    0
  );
  const gate = requests.filter(
    (r) =>
      r.status === 'accepted' &&
      (r.clientBillingConfirmedAt === null || r.upfrontInvoiceRaisedAt !== null)
  ).length;

  // "In delivery" — post-kickoff engagements still in flight (terminal excluded).
  // Presence + link only; delivery-oversight metrics belong to D5 (not this slice).
  const delivery: AdminKanbanCard[] = engagementRows
    .filter((e) => e.status === 'active' || e.status === 'pending_acceptance')
    .map((e) => ({
      id: e.id,
      href: `/engagements/${e.id}?from=inbox`,
      title: e.projectRequest?.title ?? 'Ongoing engagement',
      companyName: e.company.name,
      updatedRelative: formatPostedRelative(e.lastActivityAt ?? e.createdAt, now),
      stalledLabel: e.status === 'pending_acceptance' ? 'Awaiting client' : null,
      // BAL-541 — delivery (engagement) cards have no Balo owner; out of scope.
      baloOwner: null,
    }));

  const kanban: AdminKanbanColumn[] = [
    ...originationColumns,
    { stage: 'kicked', label: 'In delivery', items: delivery },
  ];

  return {
    lens: 'admin',
    allowedLenses,
    triage,
    kanban,
    tiles: { untriaged: triage.length, stalled, pipeline, gate },
    isEmpty: triage.length === 0 && pipeline === 0 && delivery.length === 0,
  };
}
