import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  projectRequestsRepository,
  expressionsOfInterestRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { resolveRequestLens } from '@/lib/project-request/resolve-request-lens-server';
import { sanitizeProjectHtml } from '@/lib/sanitize/project-html';
import { isDescriptionEmpty } from '@/components/balo/rich-text/plain-text';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import { lockContentionFailure } from './deadlock';
import { resolveEoiBookableRefusal } from './eoi-bookable-gate';
import { expertDisplayName } from './expert-display-name';

const inputSchema = z.object({
  requestId: z.uuid(),
  // 20000 = coarse server DoS bound on the raw HTML payload. The UX min/max is a
  // PLAIN-TEXT limit (DESCRIPTION_MIN_TEXT / MAX_TEXT) enforced client-side via
  // `validateDescription`; this byte guard sits comfortably above 4000 chars.
  message: z.string().min(1).max(20000),
});

export type SubmitEoiInput = z.infer<typeof inputSchema>;

export type SubmitEoiResult =
  | {
      success: true;
      /** Whether the REQUEST-level status advanced `experts_invited → eoi_submitted`. */
      transitioned: boolean;
      relationshipId: string;
      expertProfileId: string;
      /** ms from the relationship invite → this EOI — fired client-side as analytics. */
      timeToEoiMs: number;
    }
  | { success: false; error: string };

type Relationship = ProjectRequestWithRelations['relationships'][number];

/**
 * True when `error` is a Postgres unique-violation (SQLSTATE 23505). postgres-js
 * surfaces driver errors with a string `.code`; we narrow `unknown` structurally
 * (no `any`) so a genuinely concurrent double-submit — two requests both passing
 * the in-tx live-EOI guard, then one hitting the live-EOI partial unique index —
 * maps to the friendly "already have an active EOI" copy instead of the generic
 * fallback. The common stale-UI case is already caught by the pre-check.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23505'
  );
}

/**
 * Branch first-EOI vs resubmit off the relationship status + live-EOI presence and
 * persist the EOI, returning its id (or a friendly stale-state error). Split out of
 * the action so the action's cognitive complexity stays under the gate. `submit()`
 * advances the relationship AND derives the request rollup atomically (ADR-1025 /
 * BAL-295); `resubmit()` moves neither.
 */
async function persistEoi(
  rel: Relationship,
  relationshipId: string,
  safeHtml: string,
  /** BAL-540 / ADR-1030 — the submitting expert; attributes the relationship's audit row. */
  actorUserId: string
): Promise<{ ok: true; eoiId: string } | { ok: false; error: string }> {
  const hasLiveEoi = rel.expressionsOfInterest.length > 0;
  if (rel.status === 'invited') {
    const eoi = await expressionsOfInterestRepository.submit({
      relationshipId,
      message: safeHtml,
      actorUserId,
    });
    return { ok: true, eoiId: eoi.id };
  }
  if (rel.status === 'eoi_submitted' && !hasLiveEoi) {
    const eoi = await expressionsOfInterestRepository.resubmit({
      relationshipId,
      message: safeHtml,
    });
    return { ok: true, eoiId: eoi.id };
  }
  if (rel.status === 'eoi_submitted' && hasLiveEoi) {
    return { ok: false, error: 'You already have an active EOI. Withdraw it first to resubmit.' };
  }
  return { ok: false, error: 'You can no longer submit an EOI for this request.' };
}

/**
 * The viewer's own relationship on this request, resolved server-side through the lens — or
 * `undefined` when they are not an invited expert on it. `isInvitedExpert` is false for an agency
 * owner/admin covering a teammate, which only changes the wording of a refusal.
 */
async function findViewerRelationship(
  user: SessionUser,
  request: ProjectRequestWithRelations
): Promise<{ rel: Relationship; isInvitedExpert: boolean } | undefined> {
  const ctx = await resolveRequestLens(user, request);
  if (ctx?.lens !== 'expert' || ctx.relationshipId === null) {
    return undefined;
  }
  const rel = request.relationships.find((r) => r.id === ctx.relationshipId);
  return rel === undefined ? undefined : { rel, isInvitedExpert: ctx.isInvitedExpert };
}

/**
 * The viewer's relationship, or the failure to return: not an invited expert on this request, or
 * (BAL-706) an expert who is not bookable on the live derivation. The refusal is logged with the
 * steps still missing.
 */
async function resolveSubmitTarget(
  user: SessionUser,
  request: ProjectRequestWithRelations
): Promise<{ rel: Relationship } | { failure: SubmitEoiResult }> {
  const viewerRelationship = await findViewerRelationship(user, request);
  if (viewerRelationship === undefined) {
    return {
      failure: { success: false, error: 'You are not an invited expert on this request.' },
    };
  }
  const { rel, isInvitedExpert } = viewerRelationship;

  const refusal = await resolveEoiBookableRefusal(rel.expertProfileId, isInvitedExpert);
  if (refusal !== null) {
    log.info('EOI refused — expert not bookable', {
      requestId: request.id,
      relationshipId: rel.id,
      expertProfileId: rel.expertProfileId,
      missing: refusal.missing,
      blockedBeyondSteps: refusal.blockedBeyondSteps,
    });
    return { failure: { success: false, error: refusal.reason } };
  }
  return { rel };
}

/**
 * Tells the client (the request client recipient, BAL-690) that an expert expressed interest.
 * Fire-and-forget — a notification failure must not block the expert's submit — and skipped when
 * the company has no recipient.
 */
async function notifyClientOfEoi(
  request: ProjectRequestWithRelations,
  eoiId: string,
  expertName: string
): Promise<void> {
  const clientRecipientId = await resolveRequestClientRecipientId(request);
  if (clientRecipientId === undefined) return;
  publishNotificationEvent('project.eoi_submitted', {
    correlationId: eoiId,
    recipientId: clientRecipientId,
    projectRequestId: request.id,
    title: request.title,
    expertName,
  }).catch(() => {
    // publishNotificationEvent logs internally.
  });
}

export async function runSubmitEoi(
  user: SessionUser,
  input: SubmitEoiInput
): Promise<SubmitEoiResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId, message } = parsed.data;

  // SECURITY BOUNDARY: sanitise in the web caller before persist (never in @balo/db).
  const safeHtml = sanitizeProjectHtml(message);
  if (isDescriptionEmpty(safeHtml)) {
    return { success: false, error: 'Add a few words about why you’re a strong fit.' };
  }

  try {
    const request = await projectRequestsRepository.findByIdWithRelations(requestId);
    if (request === undefined) {
      return { success: false, error: 'This request no longer exists.' };
    }

    const target = await resolveSubmitTarget(user, request);
    if ('failure' in target) return target.failure;
    const { rel } = target;
    const relationshipId = rel.id; // server-derived, never client-supplied

    // Persist the EOI (first-submit or resubmit). `submit()` derives the
    // request-level status atomically (ADR-1025 / BAL-295); `request.status`
    // captured here is the pre-op floor.
    const beforeStatus = request.status;
    const persisted = await persistEoi(rel, relationshipId, safeHtml, user.id);
    if (!persisted.ok) {
      return { success: false, error: persisted.error };
    }
    const eoiId = persisted.eoiId;

    // Re-source the `transitioned` flag from the now-coherent stored column
    // (ADR-1025 / BAL-295): compare the pre-op floor against a fresh re-read. The
    // request rollup advanced atomically inside `submit()`; a re-read that races
    // past it (another expert advancing concurrently) is the same race-tolerant
    // snapshot semantics the old explicit transition had.
    const after = await projectRequestsRepository.findById(requestId);
    const transitioned = after !== undefined && after.status !== beforeStatus;

    const resubmit = rel.status === 'eoi_submitted';
    log.info('EOI submitted', {
      requestId,
      relationshipId,
      userId: user.id,
      resubmit,
      transitioned,
    });

    await notifyClientOfEoi(request, eoiId, expertDisplayName(rel));

    revalidatePath(`/projects/${requestId}`);

    return {
      success: true,
      transitioned,
      relationshipId,
      expertProfileId: rel.expertProfileId,
      timeToEoiMs: Date.now() - rel.invitedAt.getTime(),
    };
  } catch (error) {
    // ⚠ fix round R1 — `expressionsOfInterestRepository.submit` is one of the twelve writers
    // serialised on the per-request advisory lock (`_shared/request-lock.ts`); a 55P03 here
    // means the EOI never wrote anything and a retry queues again. WARN + retryable copy,
    // checked BEFORE the log.error below — never `log.error` for an expected-rare, self-healing
    // event.
    const lockContention = lockContentionFailure(
      error,
      'EOI submit aborted by lock contention — retryable',
      { requestId, userId: user.id }
    );
    if (lockContention !== null) return lockContention;
    log.error('Failed to submit EOI', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    // A concurrent double-submit can race past the in-tx live-EOI guard and trip
    // the partial unique index (23505) — surface the same friendly copy as the
    // pre-check rather than the generic fallback.
    if (isUniqueViolation(error)) {
      return {
        success: false,
        error: 'You already have an active EOI. Withdraw it first to resubmit.',
      };
    }
    return { success: false, error: 'Could not submit your interest. Please try again.' };
  }
}
