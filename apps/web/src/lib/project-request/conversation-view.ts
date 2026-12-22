import 'server-only';

import {
  conversationContextKey,
  conversationsRepository,
  expertsRepository,
  proposalChangeRequestsRepository,
  proposalsRepository,
  usersRepository,
  type ConversationContextRef,
  type ConversationFile,
  type ProjectRequestWithRelations,
  type Proposal,
} from '@balo/db';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import type { SessionUser } from '@/lib/auth/session';
import { mapMessageRowToView } from '@/lib/conversations/conversation-view';
import { attachRequestFileCards } from '@/lib/request-files/thread-file-cards';
import { isRealtimeConfigured } from '@/lib/realtime/ably-server';
import { log } from '@/lib/logging';
import type { RequestViewerContext } from './resolve-request-lens';
import { resolveChangeRequester } from './change-request-requester';
import { listUpcomingCallsByThread } from './upcoming-calls';
import { loadHandedOverThreads, type HandedOverThread } from './handed-over-threads';
import {
  deriveThreadStage,
  isConversationReadOnly,
  pickDefaultThread,
  messagePreviewText,
  previewOfPlainText,
  threadAdmits,
  type ConversationFileView,
  type ConversationMessageView,
  type ConversationThreadView,
  type ConversationView,
  type ThreadChangeRequestView,
} from './conversation-view-types';

/**
 * Server loader for the conversation stage (BAL-271 / A4 — D6): thread
 * summaries for every OPEN thread + the default thread's first message page
 * and files, in one server render. Tab switches go through the
 * `fetchThreadAction` read Server Action.
 */

type Relationship = ProjectRequestWithRelations['relationships'][number];

const FIRST_PAGE_SIZE = 30;

/**
 * The won thread's engagement, when the request has one (`kickoff_approved`). Its calls live on
 * the engagement's `project_call` context, so the view reads that context for this thread only.
 * `deliveryEngagementId` is resolved by the caller from the request's own `project_engagements`
 * row, never from client input.
 */
function wonProjectCall(
  openThreads: ReadonlyArray<{ relationship: Relationship }>,
  deliveryEngagementId: string | null
): { relationshipId: string; engagementId: string } | null {
  if (deliveryEngagementId === null) return null;
  const won = openThreads.find((t) => t.relationship.status === 'accepted');
  return won === undefined
    ? null
    : { relationshipId: won.relationship.id, engagementId: deliveryEngagementId };
}

/** BAL-424 — the `conversation_contexts` anchor a project thread's relationship names. */
function conversationRefForRelationship(relationshipId: string): ConversationContextRef {
  return { contextType: 'relationship', contextId: relationshipId };
}

function fullName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  fallback: string
): string {
  const full = [firstName, lastName].filter(Boolean).join(' ').trim();
  return full.length > 0 ? full : fallback;
}

function initialsOf(
  firstName: string | null | undefined,
  lastName: string | null | undefined
): string {
  const initials = [firstName, lastName]
    .map((part) => (part ?? '').trim().charAt(0).toUpperCase())
    .filter(Boolean)
    .join('');
  return initials.length > 0 ? initials : 'EX';
}

/**
 * ⚠ MOVED TO `@/lib/conversations/conversation-view` BY BAL-421 — MOVED, NOT COPIED, and
 * RE-EXPORTED here so every existing import of this path keeps working unchanged.
 *
 * It keys on the joined row alone and mentions no request and no relationship, so it was the
 * one mapper in this module a CASE could reuse verbatim — and a case has neither a project
 * request nor a relationship, so importing it from a `project-request` path would have been a
 * lie about ownership. `participantNames` and `mapFileRowToView` below are genuinely
 * request-shaped and DID NOT move.
 */
export { mapMessageRowToView };

/** The two participants' display names — used to attribute file uploads. */
export interface ConversationParticipantNames {
  clientUserId: string;
  clientName: string;
  expertUserId: string | null;
  expertName: string;
}

/** The client-side participant uploads are attributed to. */
export interface ConversationClientIdentity {
  userId: string;
  firstName: string | null;
  lastName: string | null;
}

/**
 * The client-side participant of a request: the company's resolved recipient (the creator while
 * they still participate, else the earliest live owner), falling back to the creator. A staff
 * member who raised the request on a client's behalf is therefore never named as the client once
 * an owner has claimed the company.
 */
export async function resolveConversationClient(
  request: ProjectRequestWithRelations
): Promise<ConversationClientIdentity> {
  const { createdByUser } = request;
  const creator: ConversationClientIdentity = {
    userId: request.createdByUserId,
    firstName: createdByUser.firstName,
    lastName: createdByUser.lastName,
  };
  const recipientId = await resolveRequestClientRecipientId(request);
  if (recipientId === undefined || recipientId === request.createdByUserId) return creator;
  const recipient = await usersRepository.findById(recipientId);
  if (recipient === undefined) return creator;
  return { userId: recipient.id, firstName: recipient.firstName, lastName: recipient.lastName };
}

export function participantNames(
  request: ProjectRequestWithRelations,
  relationship: Relationship,
  client?: ConversationClientIdentity
): ConversationParticipantNames {
  const { createdByUser } = request;
  const clientIdentity = client ?? {
    userId: request.createdByUserId,
    firstName: createdByUser.firstName,
    lastName: createdByUser.lastName,
  };
  const expertUser = relationship.expertProfile.user;
  return {
    clientUserId: clientIdentity.userId,
    clientName: fullName(clientIdentity.firstName, clientIdentity.lastName, 'Client'),
    expertUserId: expertUser.id,
    expertName: fullName(expertUser.firstName, expertUser.lastName, 'Invited expert'),
  };
}

/** Repo file row → serialisable view, attributing the uploader by participant. */
export function mapFileRowToView(
  row: ConversationFile,
  names: ConversationParticipantNames
): ConversationFileView {
  let uploadedByName = 'Participant';
  if (row.uploadedByUserId === names.clientUserId) uploadedByName = names.clientName;
  else if (row.uploadedByUserId === names.expertUserId) uploadedByName = names.expertName;
  return {
    id: row.id,
    conversationId: row.conversationId,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    uploadedByUserId: row.uploadedByUserId,
    uploadedByName,
    createdAtIso: row.createdAt.toISOString(),
  };
}

/**
 * Hydrate the PUBLIC profile usernames for the client lens, in ONE batched read. A profile is
 * in the map only when `/experts/{username}` resolves (the shared public-profile rule), so every
 * consumer — the thread header's name link, the mobile "View profile" row, the book-via-profile
 * fallback — links only to a page that renders. Non-critical: a failure yields an empty map so a
 * profile hiccup can never break the conversation page.
 */
async function hydrateUsernames(
  relationships: Relationship[],
  lens: RequestViewerContext['lens']
): Promise<Map<string, string>> {
  if (lens !== 'client') return new Map();

  const uniqueIds = [...new Set(relationships.map((r) => r.expertProfileId))];
  try {
    return await expertsRepository.findPublicUsernamesByProfileIds(uniqueIds);
  } catch (error) {
    log.warn('Failed to hydrate expert usernames for conversation threads', {
      expertProfileIds: uniqueIds,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}

/**
 * The CURRENT proposals whose threads this viewer can see. The expert lens has at most one
 * thread, so it reads only its own; the client lens takes one read for the whole request.
 */
async function loadCurrentProposals(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): Promise<Proposal[]> {
  if (ctx.lens === 'expert') {
    if (ctx.relationshipId === null) return [];
    const own = await proposalsRepository.findCurrentByRelationship(ctx.relationshipId);
    return own === undefined ? [] : [own];
  }
  const proposals = await proposalsRepository.listByRequest(request.id);
  return proposals.filter((p) => p.isCurrent);
}

/**
 * The open change request per thread, keyed by relationship id — only threads whose CURRENT
 * proposal is `changes_requested` appear. The note + requester reads run only for threads
 * actually in a revision loop, and are sequential per thread (the requester id comes from the
 * note row). Non-critical: any failure resolves to an empty map, so a hiccup here degrades to
 * the plain "with the client" copy rather than breaking the conversation page.
 */
async function loadChangeRequests(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext,
  relationshipIds: ReadonlySet<string>
): Promise<Map<string, ThreadChangeRequestView>> {
  try {
    const proposals = await loadCurrentProposals(request, ctx);
    const awaitingRevision = proposals.filter(
      (p) => p.status === 'changes_requested' && relationshipIds.has(p.relationshipId)
    );
    const entries = await Promise.all(
      awaitingRevision.map(async (proposal) => {
        // `listByProposal` returns newest-first — the most recent note is the open ask.
        const [latest] = await proposalChangeRequestsRepository.listByProposal(proposal.id);
        if (latest === undefined) return null;
        const requester = await resolveChangeRequester({
          requestedByUserId: latest.requestedByUserId,
          companyId: request.companyId,
          companyName: request.company.name,
        });
        // A staff note on a company nobody had joined is the expert's alone: it is never serialised
        // to any other lens, so a client who joins later cannot read it from the page payload.
        const hideNote = requester.raisedByBalo && ctx.lens !== 'expert';
        const view: ThreadChangeRequestView = {
          requestedBy: hideNote ? 'Balo' : requester.label,
          notePreview: hideNote
            ? ''
            : previewOfPlainText(latest.note.replaceAll(/\s+/g, ' ').trim()),
          nextVersion: proposal.version + 1,
          ...(requester.raisedByBalo ? { raisedByBalo: true } : {}),
        };
        return [proposal.relationshipId, view] as const;
      })
    );
    return new Map(entries.filter((entry) => entry !== null));
  } catch (error) {
    log.warn('Failed to load proposal change requests for conversation threads', {
      requestId: request.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}

/**
 * The client's read-only history with handed-over tracks. Non-critical, so a failure leaves the
 * live threads intact. Only the client lens ever sees it: the teammate who took over never
 * reaches the old thread.
 */
async function loadHandedOverForLens(
  requestId: string,
  ctx: RequestViewerContext,
  user: SessionUser
): Promise<HandedOverThread[]> {
  if (ctx.lens !== 'client') return [];
  try {
    return await loadHandedOverThreads(requestId, user.id);
  } catch (error) {
    log.warn('Failed to load handed-over conversation threads', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

/** Attribution names for a handed-over thread's files, in the shape `mapFileRowToView` takes. */
export function handedOverNames(
  client: ConversationClientIdentity,
  handedOver: Pick<HandedOverThread, 'expert'> | undefined
): ConversationParticipantNames {
  return {
    clientUserId: client.userId,
    clientName: fullName(client.firstName, client.lastName, 'Client'),
    expertUserId: handedOver?.expert.userId ?? null,
    expertName: handedOver?.expert.name ?? 'Former expert',
  };
}

export interface LoadConversationViewOptions {
  /**
   * A relationship id the viewer arrived for (a deep link). It opens first when it is among the
   * visible threads; anything else falls back to the smart default.
   */
  preferredThreadId?: string;
}

/**
 * Build the full `ConversationView` for a participant viewer. Listed threads = the
 * relationships `threadAdmits(…, 'records')` admits: the open statuses on a live request, and
 * on a closed one the threads that were open when the close landed (read-only; the expert lens
 * additionally sees ONLY their own). Thread order is invite order
 * (`invitedAt asc, id asc`) — selection, never order, reacts to activity.
 */
export async function loadConversationView(
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext,
  user: SessionUser,
  deliveryEngagementId: string | null,
  options: LoadConversationViewOptions = {}
): Promise<ConversationView> {
  const candidateRelationships = request.relationships
    .filter((r) => threadAdmits(r, request.status, 'records'))
    .filter((r) => ctx.lens !== 'expert' || r.id === ctx.relationshipId)
    .sort((a, b) => a.invitedAt.getTime() - b.invitedAt.getTime() || a.id.localeCompare(b.id));

  /**
   * BAL-424 — relationship → conversation, resolved ONCE for the whole view.
   *
   * ⚠ `ensureManyForContexts` (a WRITE) rather than the read-only
   * `conversationIdsForContexts`: this loader also decides which Ably channels the island
   * subscribes to, and a thread whose conversation did not yet exist would silently drop out
   * of that list. Idempotent; one row per thread ever. `invite()` provisions eagerly, so in
   * practice every entry is a read hit — the repository ensures every miss, so an unresolved
   * relationship below is an impossible state, logged and dropped rather than rendered as a
   * thread that could neither be read nor posted to.
   */
  const conversationIdByRelationship = await conversationsRepository.ensureManyForContexts(
    candidateRelationships.map((r) => conversationRefForRelationship(r.id))
  );

  const openThreads = candidateRelationships.flatMap((relationship) => {
    const conversationId = conversationIdByRelationship.get(
      conversationContextKey(conversationRefForRelationship(relationship.id))
    );
    if (conversationId === undefined) {
      log.error('Conversation thread dropped — no conversation resolved for relationship', {
        requestId: request.id,
        relationshipId: relationship.id,
      });
      return [];
    }
    return [{ relationship, conversationId }];
  });

  const [summaries, usernames, upcomingByRelationship, changeRequests, handedOver] =
    await Promise.all([
      conversationsRepository.listThreadSummaries({
        conversationIds: openThreads.map((t) => t.conversationId),
        viewerUserId: user.id,
      }),
      hydrateUsernames(
        openThreads.map((t) => t.relationship),
        ctx.lens
      ),
      // ONE batched read for the whole page's threads, never N+1. The display rule ("which calls
      // are upcoming") lives in the shared `isUpcomingContextMeeting`, applied by
      // `listUpcomingCallsByThread`, not in the repository.
      listUpcomingCallsByThread({
        relationshipIds: openThreads.map((t) => t.relationship.id),
        projectCall: wonProjectCall(openThreads, deliveryEngagementId),
        // `Date.now()` is safe HERE: this is a `server-only` loader, so the instant is read once
        // per request on the server and never re-evaluated in a browser (no hydration surface).
        // Client components must never format or compare instants this way — see `LocalDateTime`.
        nowMs: Date.now(),
      }),
      loadChangeRequests(request, ctx, new Set(openThreads.map((t) => t.relationship.id))),
      loadHandedOverForLens(request.id, ctx, user),
    ]);
  const summaryById = new Map(summaries.map((s) => [s.conversationId, s]));

  const liveThreads: ConversationThreadView[] = openThreads.map(
    ({ relationship, conversationId }) => {
      const summary = summaryById.get(conversationId);
      const expertUser = relationship.expertProfile.user;
      const latestMessage = summary?.latestMessage ?? null;
      const latestInboundAt = summary?.latestInboundActivityAt ?? null;
      const lastReadAt = summary?.lastReadAt ?? null;
      const unread =
        latestInboundAt !== null &&
        (lastReadAt === null || latestInboundAt.getTime() > lastReadAt.getTime());
      const [liveEoi] = relationship.expressionsOfInterest;
      const expertName = fullName(expertUser.firstName, expertUser.lastName, 'Invited expert');
      const [firstWord] = expertName.split(' ');

      return {
        relationshipId: relationship.id,
        conversationId,
        expertProfileId: relationship.expertProfileId,
        expertUserId: expertUser.id,
        expertName,
        expertFirstName: firstWord ?? expertName,
        expertInitials: initialsOf(expertUser.firstName, expertUser.lastName),
        expertUsername: usernames.get(relationship.expertProfileId) ?? null,
        relationshipStatus: relationship.status,
        stage: deriveThreadStage(relationship.status, request.status),
        invitedAtIso: relationship.invitedAt.toISOString(),
        unread,
        latestMessagePreview:
          latestMessage === null
            ? null
            : messagePreviewText(latestMessage.body, latestMessage.requestSharedFileId),
        latestMessageAtIso: latestMessage === null ? null : latestMessage.createdAt.toISOString(),
        latestMessageFromViewer: latestMessage !== null && latestMessage.senderUserId === user.id,
        latestMessageFromExpert:
          latestMessage !== null && latestMessage.senderUserId === expertUser.id,
        viewerHasSentMessage: (summary?.latestOutboundMessageAt ?? null) !== null,
        latestInboundActivityAtIso: latestInboundAt === null ? null : latestInboundAt.toISOString(),
        lastReadAtIso: lastReadAt === null ? null : lastReadAt.toISOString(),
        fileCount: summary?.fileCount ?? 0,
        eoiHtml: ctx.lens === 'client' ? (liveEoi?.message ?? null) : null,
        eoiSubmittedAtIso:
          ctx.lens === 'client' && liveEoi !== undefined ? liveEoi.submittedAt.toISOString() : null,
        availabilitySharedAtIso: relationship.availabilitySharedAt?.toISOString() ?? null,
        upcomingCalls: upcomingByRelationship.get(relationship.id) ?? [],
        changeRequest: changeRequests.get(relationship.id) ?? null,
      };
    }
  );

  // The client's read-only history with a retired track sits after the live threads in invite
  // order, and is never the default unless it is all there is.
  const threads = [...liveThreads, ...handedOver.map((h) => h.view)].sort(
    (a, b) =>
      a.invitedAtIso.localeCompare(b.invitedAtIso) ||
      a.relationshipId.localeCompare(b.relationshipId)
  );

  const { preferredThreadId } = options;
  const defaultThreadId =
    preferredThreadId !== undefined && threads.some((t) => t.relationshipId === preferredThreadId)
      ? preferredThreadId
      : (pickDefaultThread(liveThreads) ?? pickDefaultThread(threads));

  let initialMessages: ConversationMessageView[] = [];
  let initialHasEarlier = false;
  let initialFiles: ConversationFileView[] = [];

  // `defaultThreadId` is a RELATIONSHIP id — the UI's thread identity is unchanged by
  // BAL-424; only the repository reads move to the conversation.
  const defaultThread = openThreads.find((t) => t.relationship.id === defaultThreadId);
  const defaultHandedOver = handedOver.find((h) => h.view.relationshipId === defaultThreadId);
  const defaultConversationId =
    defaultThread?.conversationId ?? defaultHandedOver?.view.conversationId;
  if (defaultThreadId !== null && defaultConversationId !== undefined) {
    const [page, files] = await Promise.all([
      conversationsRepository.listMessagesPage({
        conversationId: defaultConversationId,
        // Both parties read the whole thread; `{ kind: 'meeting' }` is the guest scope.
        scope: { kind: 'full' },
        limit: FIRST_PAGE_SIZE,
        // The request surface is the ONLY reader that opts in to share cards: it resolves each
        // against the viewer's own audience below, and drops the ones they cannot see.
        includeRequestFileShares: true,
      }),
      conversationsRepository.listFiles(defaultConversationId, { kind: 'full' }),
    ]);
    const client = await resolveConversationClient(request);
    const names =
      defaultThread === undefined
        ? handedOverNames(client, defaultHandedOver)
        : participantNames(request, defaultThread.relationship, client);
    initialMessages = await attachRequestFileCards(user, request.id, page.messages);
    initialHasEarlier = page.hasEarlier;
    // Repo returns oldest-first; the Files panel reads newest-first.
    initialFiles = files.map((file) => mapFileRowToView(file, names)).reverse();
  }

  return {
    viewerUserId: user.id,
    threads,
    defaultThreadId,
    initialMessages,
    initialHasEarlier,
    initialFiles,
    realtimeEnabled: isRealtimeConfigured() && !isConversationReadOnly(request.status),
  };
}
