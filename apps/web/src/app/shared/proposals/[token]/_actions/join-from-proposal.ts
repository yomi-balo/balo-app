'use server';
import 'server-only';

import { z } from 'zod';
import type { ContactLanding } from '@balo/shared/project-requests';
import { companyWorkspaceKey, type WorkspaceSwitchTrigger } from '@balo/shared/workspaces';
import { partyJoinRequestsRepository, partyMembershipsRepository } from '@balo/db';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { getSession, requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { trackServerAndFlush, PROPOSAL_SHARING_SERVER_EVENTS } from '@/lib/analytics/server';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { switchWorkspace } from '@/lib/workspaces/switch-workspace';
import {
  acceptRefusal,
  errorDetail,
  landingSchema,
  refuse,
  tokenSchema,
  type ContactSignInRefusal,
} from '@/lib/proposal-contact/contact-sign-in-shared';
import { resolveLiveContactLink } from '@/lib/proposal-contact/resolve-contact-link';
import { contactLandingPath, proposalPagePath } from '@/lib/proposal-contact/return-to';
import {
  refuseOutsider,
  resolveProposalViewerStanding,
  type ProposalViewerStanding,
} from '@/lib/proposal-contact/viewer-standing';
import { runAcceptProposal } from '@/app/(dashboard)/projects/[requestId]/_actions/_shared/accept-proposal-core';

export type JoinCompanyFromProposalResult =
  | { ok: true; redirectTo: string; notice?: string }
  | ContactSignInRefusal;

export type RequestToJoinFromProposalResult =
  | { ok: true; status: 'pending' }
  | ContactSignInRefusal;

const joinSchema = z
  .object({
    token: tokenSchema,
    action: landingSchema,
    accept: z.boolean(),
    termsAgreed: z.boolean().optional(),
  })
  .refine((value) => !value.accept || value.action === 'accept');

const requestSchema = z.object({ token: tokenSchema, action: landingSchema });

type ResolvedLink = NonNullable<Awaited<ReturnType<typeof resolveLiveContactLink>>>;

interface JoinContext {
  sessionUser: SessionUser;
  resolved: ResolvedLink;
  standing: ProposalViewerStanding;
}

type LoadedJoinContext = { ok: true; context: JoinContext } | ContactSignInRefusal;

/**
 * The checks every join action starts with, in order: an onboarded session that is not an
 * impersonation and belongs to a live account, a live contact link, and the viewer's standing on
 * it. An outsider is refused here, counted, before anything is written.
 */
async function loadJoinContext(token: string, action: ContactLanding): Promise<LoadedJoinContext> {
  const sessionUser = await requireOnboardedUser().catch(() => null);
  if (sessionUser === null) return refuse('sign_in_required');
  if (isImpersonatedSession(sessionUser)) return refuse('failed');
  if ((await accountRefusalFor(sessionUser.id, { path: 'action', emit: true })) !== null) {
    return refuse('sign_in_required');
  }

  const resolved = await resolveLiveContactLink(token);
  if (resolved === null) return refuse('link_not_active');

  const standing = await resolveProposalViewerStanding(sessionUser, {
    recipientEmail: resolved.link.recipientEmail,
    companyId: resolved.request.companyId,
  });
  if (refuseOutsider(standing, action, sessionUser.id)) return refuse('not_allowed');

  return { ok: true, context: { sessionUser, resolved, standing } };
}

/** The fresh join's notification, sent as soon as the membership is written. */
function announceFreshJoin(userId: string, companyId: string, membershipId: string): void {
  publishNotificationEvent('party.member_joined_via_domain', {
    correlationId: membershipId,
    partyType: 'company',
    partyId: companyId,
    userId,
  }).catch(() => {
    // publishNotificationEvent logs internally.
  });
}

/** The fresh join's event and log line, recorded once the accept outcome is known. */
function recordFreshJoin(userId: string, companyId: string, thenAccepted: boolean): void {
  trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.COLLEAGUE_JOINED, {
    join_mode: 'auto',
    then_accepted: thenAccepted,
    distinct_id: userId,
  });
  log.info('Colleague joined from proposal', { userId, companyId, thenAccepted });
}

/**
 * Make the company the session's active workspace and return the session's patched user, or null
 * when the switch was refused. The membership stands either way, so a retry finds a member.
 */
async function switchToCompany(
  sessionUser: SessionUser,
  companyId: string,
  trigger: WorkspaceSwitchTrigger
): Promise<SessionUser | null> {
  const session = await getSession();
  const result = await switchWorkspace(
    sessionUser,
    companyWorkspaceKey(companyId),
    trigger,
    session
  );
  if (!result.ok) {
    log.warn('Colleague workspace switch refused', {
      userId: sessionUser.id,
      companyId,
      reason: result.reason,
    });
    return null;
  }
  return session.user ?? null;
}

/** Write the colleague's `domain_match` membership; returns whether it was freshly created. */
async function writeColleagueMembership(userId: string, companyId: string): Promise<boolean> {
  const membership = await partyMembershipsRepository.findOrCreateDomainMembership({
    partyType: 'company',
    partyId: companyId,
    userId,
    actorUserId: userId,
  });
  if (membership.outcome !== 'joined') return false;
  announceFreshJoin(userId, companyId, membership.membershipId);
  return true;
}

/**
 * Accept the proposal as the newly switched user. A failed accept keeps the membership and sends
 * the visitor to the in-app accept page with the reason, rather than undoing the join.
 */
async function acceptAfterJoin(
  user: SessionUser,
  resolved: ResolvedLink
): Promise<{ result: JoinCompanyFromProposalResult; accepted: boolean }> {
  const requestId = resolved.request.id;
  const relationshipId = resolved.relationship.id;
  const accepted = await runAcceptProposal(user, {
    requestId,
    relationshipId,
    proposalId: resolved.proposal.id,
  });
  if (accepted.success) {
    return {
      result: { ok: true, redirectTo: contactLandingPath('project', requestId, relationshipId) },
      accepted: true,
    };
  }
  log.warn('Colleague joined but the accept did not go through', {
    userId: user.id,
    requestId,
    relationshipId,
    reason: accepted.error,
  });
  return {
    result: {
      ok: true,
      redirectTo: contactLandingPath('accept', requestId, relationshipId),
      notice: accepted.error,
    },
    accepted: false,
  };
}

/** Whether `standing` may take the one-step join: a member (no write) or a colleague in auto mode. */
function canJoinNow(standing: ProposalViewerStanding): boolean {
  if (standing.kind === 'member') return true;
  return standing.kind === 'colleague' && standing.mode === 'auto';
}

/** Where a join that did not accept lands: the proposal page for an accept, else the action. */
function landingAfterJoin(
  action: ContactLanding,
  requestId: string,
  relationshipId: string
): string {
  if (action === 'accept') return proposalPagePath(requestId, relationshipId);
  return contactLandingPath(action, requestId, relationshipId);
}

/**
 * Join the company from an emailed proposal link, in one step: write the membership (a member
 * skips the write), make the company the active workspace, then either accept the proposal or land
 * on the chosen action. Takes no company id from the client: the company comes from the link and
 * the viewer's standing is re-derived here. When the accept fails after the join, the membership
 * stands and the visitor lands on the in-app accept page with the reason.
 */
export async function joinCompanyFromProposal(input: {
  token: string;
  action: ContactLanding;
  accept: boolean;
  termsAgreed?: boolean;
}): Promise<JoinCompanyFromProposalResult> {
  const parsed = joinSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, action, accept, termsAgreed } = parsed.data;

  try {
    const loaded = await loadJoinContext(token, action);
    if (!loaded.ok) return loaded;
    const { sessionUser, resolved, standing } = loaded.context;
    if (!canJoinNow(standing)) return refuse('not_allowed');

    if (accept) {
      const refusal = acceptRefusal(resolved, action, termsAgreed);
      if (refusal !== null) return refusal;
    }

    const { companyId, id: requestId } = resolved.request;
    const relationshipId = resolved.relationship.id;

    const freshJoin =
      standing.kind === 'colleague'
        ? await writeColleagueMembership(sessionUser.id, companyId)
        : false;

    let thenAccepted = false;
    try {
      const trigger = standing.kind === 'member' ? 'deep_link_auto' : 'domain_joined';
      const switchedUser = await switchToCompany(sessionUser, companyId, trigger);
      if (switchedUser === null) return refuse('join_unavailable');

      if (!accept) {
        return { ok: true, redirectTo: landingAfterJoin(action, requestId, relationshipId) };
      }

      const outcome = await acceptAfterJoin(switchedUser, resolved);
      thenAccepted = outcome.accepted;
      return outcome.result;
    } finally {
      if (freshJoin) recordFreshJoin(sessionUser.id, companyId, thenAccepted);
    }
  } catch (error) {
    log.error('Colleague join from proposal failed', errorDetail(error));
    return refuse('failed');
  }
}

/**
 * File a pending request to join the company from an emailed proposal link, for a colleague whose
 * company asks to approve joiners. The visitor reads the proposal until an admin approves.
 */
export async function requestToJoinFromProposal(input: {
  token: string;
  action: ContactLanding;
}): Promise<RequestToJoinFromProposalResult> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, action } = parsed.data;

  try {
    const loaded = await loadJoinContext(token, action);
    if (!loaded.ok) return loaded;
    const { sessionUser, resolved, standing } = loaded.context;
    if (standing.kind !== 'colleague' || standing.mode !== 'request') {
      return refuse('not_allowed');
    }

    const { companyId } = resolved.request;
    const filed = await partyJoinRequestsRepository.findOrCreatePending({
      partyType: 'company',
      partyId: companyId,
      userId: sessionUser.id,
    });
    if (filed.outcome === 'created') {
      publishNotificationEvent('party.join_request_created', {
        correlationId: filed.request.id,
        partyType: 'company',
        partyId: companyId,
        userId: sessionUser.id,
      }).catch(() => {
        // publishNotificationEvent logs internally.
      });
      trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.COLLEAGUE_JOINED, {
        join_mode: 'request',
        then_accepted: false,
        distinct_id: sessionUser.id,
      });
      log.info('Colleague requested to join from proposal', {
        userId: sessionUser.id,
        companyId,
      });
    }
    return { ok: true, status: 'pending' };
  } catch (error) {
    log.error('Colleague join request from proposal failed', errorDetail(error));
    return refuse('failed');
  }
}
