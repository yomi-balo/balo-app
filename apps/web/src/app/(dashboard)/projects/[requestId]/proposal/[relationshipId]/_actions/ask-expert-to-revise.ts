'use server';
import 'server-only';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  InvalidProposalTransitionError,
  projectRequestsRepository,
  proposalShareLinksRepository,
  proposalsRepository,
} from '@balo/db';
import { PROPOSAL_CHANGE_SECTIONS } from '@balo/shared/project-requests';
import { requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { canSendProposalToClient } from '@/lib/authz/send-proposal-to-client';
import { companyAwaitsClaim } from '@/lib/client-setup/company-awaiting-claim';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { PROPOSAL_SHARING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { loadCurrentSubmittedProposal } from '../../../_actions/_shared/load-current-submitted-proposal';

export type AskToReviseError =
  | 'forbidden'
  | 'validation'
  | 'not_found'
  | 'company_joined'
  | 'stale'
  | 'failed';

export type AskExpertToReviseResult =
  | { ok: true; expertFirstName: string }
  | { ok: false; error: AskToReviseError };

const inputSchema = z.object({
  requestId: z.uuid(),
  relationshipId: z.uuid(),
  proposalId: z.uuid(),
  section: z.enum(PROPOSAL_CHANGE_SECTIONS).default('general'),
  note: z.string().trim().min(1).max(4000),
});

// `z.input` so `section` stays optional for callers: the schema applies the `general` default.
export type AskExpertToReviseInput = z.input<typeof inputSchema>;

/**
 * The staff gate: a signed-in, onboarded session that LIVE-holds `SEND_PROPOSAL_TO_CLIENT`.
 * `requireOnboardedUser` throws for no session or an unfinished onboarding; both read as
 * `forbidden`, exactly like a revoked capability.
 */
async function authorizeStaff(): Promise<SessionUser | null> {
  let user: SessionUser;
  try {
    user = await requireOnboardedUser();
  } catch {
    return null;
  }
  return (await canSendProposalToClient(user)) ? user : null;
}

/** "{first} @ Balo", or "Balo" when the staff member has no first name. */
function staffLabelOf(user: { firstName: string | null }): string {
  const first = user.firstName?.trim() ?? '';
  return first === '' ? 'Balo' : `${first} @ Balo`;
}

/**
 * Balo staff ask the expert to revise a submitted proposal BEFORE anything goes to the client
 * (BAL-720). A sibling of `request-proposal-changes.ts`, which stays client-only: the gate here
 * is the staff send capability plus "nobody has joined the client company", both re-checked live.
 *
 * ORDER IS LOAD-BEARING: the capability gate runs before the input is parsed; the relationship is
 * resolved from the request's own list (a foreign id is `not_found`); the claim check precedes
 * the write; the notification is published only after the commit. The expert hears it from
 * "{first} @ Balo", never from the client.
 */
export async function askExpertToRevise(
  input: AskExpertToReviseInput
): Promise<AskExpertToReviseResult> {
  const user = await authorizeStaff();
  if (user === null) return { ok: false, error: 'forbidden' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const { requestId, relationshipId, proposalId, section, note } = parsed.data;

  try {
    const request = await projectRequestsRepository.findByIdWithRelations(requestId);
    const relationship = request?.relationships.find((r) => r.id === relationshipId);
    if (request === undefined || relationship === undefined) {
      return { ok: false, error: 'not_found' };
    }
    if (!(await companyAwaitsClaim(request.companyId))) {
      return { ok: false, error: 'company_joined' };
    }

    const proposal = await loadCurrentSubmittedProposal(proposalId, relationshipId);
    if (proposal === undefined) return { ok: false, error: 'stale' };

    // Sending is the approval: once a live contact link exists the proposal is out, and a revise
    // would surface the next version on that live link.
    if ((await proposalShareLinksRepository.findLiveContactLink(relationshipId)) !== undefined) {
      return { ok: false, error: 'stale' };
    }

    try {
      await proposalsRepository.requestChanges({
        proposalId,
        requestedByUserId: user.id,
        section,
        note,
      });
    } catch (error) {
      if (error instanceof InvalidProposalTransitionError) return { ok: false, error: 'stale' };
      throw error;
    }

    log.info('Staff asked expert to revise proposal', {
      requestId,
      relationshipId,
      proposalId,
      section,
      userId: user.id,
    });

    publishNotificationEvent('project.changes_requested', {
      correlationId: proposalId,
      projectRequestId: requestId,
      relationshipId,
      expertProfileId: relationship.expertProfileId,
      clientName: staffLabelOf(user),
      projectTitle: request.title,
      section,
      note,
      requestedBy: 'balo',
    }).catch(() => {
      // publishNotificationEvent logs internally.
    });

    trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.REVISION_REQUESTED_BY_STAFF, {
      section,
      proposal_version: proposal.version,
      distinct_id: user.id,
    });

    revalidatePath(`/projects/${requestId}`);
    revalidatePath(`/projects/${requestId}/proposal/${relationshipId}`);

    const expertFirstName = relationship.expertProfile.user.firstName?.trim() ?? '';
    return { ok: true, expertFirstName };
  } catch (error) {
    log.error('Ask expert to revise failed', {
      requestId,
      relationshipId,
      proposalId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'failed' };
  }
}
