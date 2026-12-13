import 'server-only';

import { partyJoinRequestsRepository, partyMembershipsRepository } from '@balo/db';
import type { ContactLanding } from '@balo/shared/project-requests';
import { resolveCompanyDomainStanding } from '@/lib/domain-join/resolve-actionable-company';
import { trackServerAndFlush, PROPOSAL_SHARING_SERVER_EVENTS } from '@/lib/analytics/server';
import { log } from '@/lib/logging';

/**
 * Where a signed-in visitor on an emailed proposal link stands with the company that owns the
 * request. The one definition: the sign-in branch, the shared page and both join actions read it.
 */
export type ProposalViewerStanding =
  | { kind: 'contact' }
  | { kind: 'member' }
  | { kind: 'colleague'; mode: 'auto' | 'request'; pendingRequest: boolean }
  | { kind: 'read_only' }
  | { kind: 'outsider' }
  | { kind: 'needs_onboarding' };

export interface ClassifyProposalViewerInput {
  viewerEmail: string;
  /** The address the contact link is bound to. */
  recipientEmail: string;
  requestCompanyId: string;
  onboardingCompleted: boolean;
  /** Whether the viewer already holds a live membership of the request's company. */
  isMember: boolean;
  /** The company that owns the viewer's verified email domain, or null. */
  domain: { partyId: string; mode: 'auto' | 'request'; standDown: string | null } | null;
  pendingRequest: boolean;
}

/**
 * Classify a viewer. The bound address is always the contact, before any membership or domain
 * fact is read; a domain that belongs to another company, or that is unverified, is an outsider.
 */
export function classifyProposalViewer(input: ClassifyProposalViewerInput): ProposalViewerStanding {
  if (input.viewerEmail.toLowerCase() === input.recipientEmail.toLowerCase()) {
    return { kind: 'contact' };
  }
  if (input.isMember) return { kind: 'member' };
  const { domain } = input;
  if (domain === null || domain.partyId !== input.requestCompanyId) return { kind: 'outsider' };
  if (domain.standDown !== null) return { kind: 'read_only' };
  if (!input.onboardingCompleted) return { kind: 'needs_onboarding' };
  return { kind: 'colleague', mode: domain.mode, pendingRequest: input.pendingRequest };
}

/**
 * Resolve the standing of `viewer` on a contact link. The contact case answers from the two
 * addresses alone; every other viewer is classified from three parallel reads.
 */
export async function resolveProposalViewerStanding(
  viewer: { id: string; email: string; onboardingCompleted: boolean },
  facts: { recipientEmail: string; companyId: string }
): Promise<ProposalViewerStanding> {
  if (viewer.email.toLowerCase() === facts.recipientEmail.toLowerCase()) {
    return { kind: 'contact' };
  }

  const [role, domain, pending] = await Promise.all([
    partyMembershipsRepository.getMemberRole('company', facts.companyId, viewer.id),
    resolveCompanyDomainStanding(viewer.id, viewer.email),
    partyJoinRequestsRepository.findPendingByUserAndParty('company', facts.companyId, viewer.id),
  ]);

  return classifyProposalViewer({
    viewerEmail: viewer.email,
    recipientEmail: facts.recipientEmail,
    requestCompanyId: facts.companyId,
    onboardingCompleted: viewer.onboardingCompleted,
    isMember: role !== undefined,
    domain,
    pendingRequest: pending !== undefined,
  });
}

/**
 * The single gate for an action taken from the emailed link: an outsider is refused, the attempt
 * is logged and counted. Returns whether the viewer was refused.
 */
export function refuseOutsider(
  standing: ProposalViewerStanding,
  action: ContactLanding,
  userId: string
): boolean {
  if (standing.kind !== 'outsider') return false;
  trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.OUTSIDER_BLOCKED, {
    action,
    distinct_id: userId,
  });
  log.warn('Proposal link action refused for outsider', { userId, action });
  return true;
}
