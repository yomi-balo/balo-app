import 'server-only';

import {
  conversationsRepository,
  projectRequestsRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import type { RequestViewerContext } from './resolve-request-lens';
import { resolveRequestLens } from './resolve-request-lens-server';
import { loadRequestDelivery } from './request-delivery';
import { threadAdmits, type ThreadAdmission } from './conversation-view-types';

/**
 * Per-action conversation guard (BAL-271 / A4) — the multi-thread extension of
 * the BAL-270 IDOR pattern. Every conversation Server Action takes the
 * `relationshipId` ONLY as a CLAIM and validates it here against the
 * server-loaded request graph + the viewer's resolved lens:
 *
 *  - viewer must be a PARTICIPANT (admin observers are denied — A4 has no
 *    admin chat);
 *  - expert lens → the claimed id MUST equal `ctx.relationshipId`: the viewer's own relationship,
 *    or one they administer as an agency `owner`/`admin` (the lens resolves the claimed id and
 *    admits it only when the viewer holds delivery of it);
 *  - client lens → the claimed id must be one of the OWNED request's live
 *    relationships with an OPEN thread status;
 *  - both lenses → the relationship's thread must be admitted for the caller's
 *    {@link ThreadAdmission} (`threadAdmits`): `'live'` (the default) is an open thread on a
 *    request that still takes messages; `'records'` also admits a closed request's surviving
 *    threads, for reads and the read watermark ONLY — never a content write.
 *
 * Error copy is uniform so probing leaks nothing about other requests/threads.
 *
 * BAL-424: this is the `relationship` arm of the ADR-1045 §2 tenancy obligation —
 * it resolves the owning party through the request graph before it will name a
 * conversation. The `engagement` arm is
 * `@/lib/conversations/authorize-conversation-context`.
 */

const DENIED = 'You do not have access to this conversation.';

type ConversationRecipient =
  | { role: 'client'; userId: string }
  | { role: 'expert'; expertProfileId: string };

export type ConversationAccess =
  | {
      ok: true;
      ctx: RequestViewerContext;
      request: ProjectRequestWithRelations;
      relationship: ProjectRequestWithRelations['relationships'][number];
      /**
       * BAL-424 — the thread this relationship anchors. Resolved AFTER authorization,
       * never before: an unauthenticated or non-participant caller must not be able to
       * make this function write a row.
       *
       * ⚠ `ensureForContext`, NOT `findByContext`. `invite()` provisions eagerly so this
       * is a read hit in practice, but a get-or-create removes the alternative — a
       * nullable `conversationId` threaded through 8 call sites, 3 wire types and 2 view
       * builders, every one of which would need a "no thread yet" branch that can only
       * ever be dead. The write is idempotent and bounded: at most one row per
       * relationship, ever.
       */
      conversationId: string;
      /** The OTHER party — who a posted message/file notifies. */
      recipient: ConversationRecipient;
    }
  | { ok: false; error: string };

/**
 * {@link readConversationAccess}'s answer. Identical to {@link ConversationAccess} except
 * that `conversationId` may be `undefined` — a thread that was never provisioned is an EMPTY
 * thread, which is what a READ should report rather than minting one to avoid the branch.
 */
export type ConversationReadAccess =
  | {
      ok: true;
      ctx: RequestViewerContext;
      request: ProjectRequestWithRelations;
      relationship: ProjectRequestWithRelations['relationships'][number];
      /** `undefined` when no thread has been provisioned yet ⇒ read as empty. */
      conversationId: string | undefined;
      recipient: ConversationRecipient;
    }
  | { ok: false; error: string };

function denied(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  lens: string | null
): ConversationAccess {
  log.warn('Conversation access denied', {
    requestId,
    relationshipId,
    userId: user.id,
    lens,
  });
  return { ok: false, error: DENIED };
}

/** Everything the gate proves BEFORE any conversation row is read or written. */
type AuthorizedThread =
  | {
      ok: true;
      ctx: RequestViewerContext;
      request: ProjectRequestWithRelations;
      relationship: ProjectRequestWithRelations['relationships'][number];
      recipient: ConversationRecipient;
    }
  | { ok: false; error: string };

/**
 * The OTHER party of a thread. A client-lens sender addresses the expert; an expert-lens sender
 * addresses the request's client contact — the creator while they still participate in the
 * company, else the company's owner. With no owner to resolve (a staff-raised request nobody has
 * claimed yet) it falls back to the creator, so the callers' creator-participation gate still
 * skips the notice.
 *
 * On the won thread of a kicked-off request the expert is the engagement's CURRENT expert, not the
 * relationship's: an expert handover keeps the won relationship (BAL-702), which still names the
 * former expert.
 */
async function resolveThreadExpertProfileId(
  request: ProjectRequestWithRelations,
  relationship: ProjectRequestWithRelations['relationships'][number]
): Promise<string> {
  if (request.status !== 'kickoff_approved') {
    return relationship.expertProfileId;
  }
  const delivery = await loadRequestDelivery(request.id);
  return delivery?.wonRelationshipId === relationship.id
    ? delivery.expertProfileId
    : relationship.expertProfileId;
}

async function resolveRecipient(
  ctx: RequestViewerContext,
  request: ProjectRequestWithRelations,
  relationship: ProjectRequestWithRelations['relationships'][number]
): Promise<ConversationRecipient> {
  if (ctx.lens === 'client') {
    return {
      role: 'expert',
      expertProfileId: await resolveThreadExpertProfileId(request, relationship),
    };
  }
  const clientRecipientId = await resolveRequestClientRecipientId(request);
  return { role: 'client', userId: clientRecipientId ?? request.createdByUserId };
}

/**
 * THE AUTHORIZATION CORE, shared by both variants below. It performs NO conversation I/O at
 * all — which is what lets the read-only variant stay genuinely read-only while both run
 * byte-identical checks in byte-identical order.
 */
async function authorizeThread(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  admission: ThreadAdmission
): Promise<AuthorizedThread> {
  const request = await projectRequestsRepository.findByIdWithRelations(requestId);
  if (request === undefined) {
    return denied(user, requestId, relationshipId, null);
  }

  const ctx = await resolveRequestLens(user, request, { relationshipId });
  if (ctx?.archetype !== 'participant') {
    return denied(user, requestId, relationshipId, ctx?.lens ?? null);
  }

  // The expert lens covers one relationship (own, or administered); the claimed id must be it.
  if (ctx.lens === 'expert' && relationshipId !== ctx.relationshipId) {
    return denied(user, requestId, relationshipId, ctx.lens);
  }

  const relationship = request.relationships.find((r) => r.id === relationshipId);
  if (relationship === undefined || !threadAdmits(relationship, request.status, admission)) {
    return denied(user, requestId, relationshipId, ctx.lens);
  }

  // The recipient is the OTHER party: sender client → recipient expert;
  // sender expert → recipient client (the request's client contact, see
  // `resolveRequestClientRecipientId`).
  return {
    ok: true,
    ctx,
    request,
    relationship,
    recipient: await resolveRecipient(ctx, request, relationship),
  };
}

/**
 * The WRITING variant — for MUTATING actions only (post, mark-read, presign, confirm,
 * request-proposal). Get-or-creates the thread, so `conversationId` is non-nullable.
 *
 * `admission` defaults to `'live'` and fails closed: only the read watermark (mark-read)
 * passes `'records'`, never a content write.
 *
 * ⚠ `'records'` ON A CLOSED REQUEST NEVER CREATES (BAL-616). It admits a thread to be READ, so a
 * missing row is an empty thread — resolved through `findByContext`, with `conversationId`
 * `undefined` — rather than a row minted on a request that no longer takes writes. A live
 * request keeps the get-or-create under either admission, hence the second overload's
 * {@link ConversationReadAccess} result.
 *
 * ⚠ IT WRITES, TRANSITIVELY. Every caller must therefore authenticate with
 * `requireOnboardedUser()`, and none may sit on `onboarding-mutation-gate.test.ts`'s
 * `READ_ONLY_ALLOWLIST` — that invariant test inspects the action file's own source and
 * cannot see a write reached through an import. Read-only callers use
 * {@link readConversationAccess} instead.
 */
export async function resolveConversationAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  admission?: 'live'
): Promise<ConversationAccess>;
export async function resolveConversationAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  admission: ThreadAdmission
): Promise<ConversationReadAccess>;
export async function resolveConversationAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  admission: ThreadAdmission = 'live'
): Promise<ConversationReadAccess> {
  const authorized = await authorizeThread(user, requestId, relationshipId, admission);
  if (!authorized.ok) {
    return authorized;
  }

  if (admission === 'records' && authorized.request.status === 'closed') {
    const existing = await conversationsRepository.findByContext({
      contextType: 'relationship',
      contextId: relationshipId,
    });
    return { ...authorized, conversationId: existing?.id };
  }

  // AUTHORIZATION IS COMPLETE ABOVE THIS LINE. Only now may we touch (and, if it is
  // somehow missing, mint) the thread — see `ConversationAccess.conversationId`.
  const { conversation, created } = await conversationsRepository.ensureForContext({
    contextType: 'relationship',
    contextId: relationshipId,
  });
  if (created) {
    // `invite()` provisions eagerly, so a create here is BOTH a business event and a signal
    // that this relationship predates the seam. Logged only on the create, never on the
    // read hit — and only on the `ok` path, so a denial can never confirm a thread exists.
    log.info('Conversation provisioned', {
      requestId,
      relationshipId,
      conversationId: conversation.id,
      userId: user.id,
    });
  }

  return { ...authorized, conversationId: conversation.id };
}

/**
 * The READ-ONLY variant — identical authorization (`admission` defaults to `'live'`; reads of a
 * closed request's conversation pass `'records'`), `findByContext` instead of
 * `ensureForContext`, and therefore NO WRITE ON ANY PATH.
 *
 * ⚠ WHY IT EXISTS. `fetch-thread.ts` — and, until BAL-431 (OSD-2) retired it,
 * `get-conversation-file-download.ts` — authenticate with bare `requireUser()` and sit on
 * `READ_ONLY_ALLOWLIST` with justifications ("pure read", "no mutation"). Once
 * `resolveConversationAccess` began get-or-creating, they
 * became TRANSITIVE WRITERS and their allowlist entries became false — invisibly, because the
 * invariant test reads the action's own source and the write arrives through an import. An
 * un-onboarded member could insert rows. Keeping them genuinely read-only restores the
 * invariant instead of relaxing it.
 *
 * ⚠ `conversationId` IS OPTIONAL HERE, AND THAT IS THE CORRECT READ SEMANTICS: a thread that
 * has not been provisioned is an EMPTY thread, not an error. Eager provisioning at `invite()`
 * / `create()` means it is present in practice; both callers render empty rather than fail.
 */
export async function readConversationAccess(
  user: SessionUser,
  requestId: string,
  relationshipId: string,
  admission: ThreadAdmission = 'live'
): Promise<ConversationReadAccess> {
  const authorized = await authorizeThread(user, requestId, relationshipId, admission);
  if (!authorized.ok) {
    return authorized;
  }

  const conversation = await conversationsRepository.findByContext({
    contextType: 'relationship',
    contextId: relationshipId,
  });

  return { ...authorized, conversationId: conversation?.id };
}
