import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  projectRequestsRepository,
  proposalShareLinksRepository,
  proposalsRepository,
  requestExpertRelationshipsRepository,
  type ProjectRequestWithRelations,
  type Proposal,
  type ProposalShareLink,
} from '@balo/db';

type Relationship = ProjectRequestWithRelations['relationships'][number];

export interface ResolvedContactLink {
  link: ProposalShareLink;
  request: ProjectRequestWithRelations;
  relationship: Relationship;
  /** The relationship's current proposal; never a draft. */
  proposal: Proposal;
}

/** SHA-256 hex of a raw link token: the only form of it that is stored or compared. */
export function hashContactToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time equality of two hex strings (belt-and-braces over the DB lookup). */
function hashesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** Best-effort client address for the per-instance rate limiter (a spoofable header). */
export function contactRequestIp(headerList: Pick<Headers, 'get'>): string {
  const first = headerList.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (first !== undefined && first.length > 0) return first;
  return headerList.get('x-real-ip') ?? 'unknown';
}

/**
 * Resolve a raw token to the live CONTACT link it names, with the request, relationship and
 * current non-draft proposal behind it, or null for anything else: an unknown, expired, revoked
 * or deleted link, a colleague link, or a proposal or request that is gone. The caller cannot
 * tell these apart, by design. Stamps nothing.
 */
export async function resolveLiveContactLink(token: string): Promise<ResolvedContactLink | null> {
  const tokenHash = hashContactToken(token);
  const link = await proposalShareLinksRepository.findLiveByTokenHash(tokenHash);
  if (link === undefined || !hashesMatch(tokenHash, link.tokenHash) || !link.isContactLink) {
    return null;
  }

  const proposal = await proposalsRepository.findCurrentByRelationship(link.relationshipId);
  if (proposal === undefined || proposal.status === 'draft') return null;

  const relationshipRow = await requestExpertRelationshipsRepository.findById(link.relationshipId);
  if (relationshipRow === undefined) return null;
  const request = await projectRequestsRepository.findByIdWithRelations(
    relationshipRow.projectRequestId
  );
  const relationship = request?.relationships.find((r) => r.id === link.relationshipId);
  if (!request || relationship === undefined) return null;

  return { link, request, relationship, proposal };
}
