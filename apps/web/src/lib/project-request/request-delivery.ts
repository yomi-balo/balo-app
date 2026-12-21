import 'server-only';

import { cache } from 'react';
import { engagementsRepository, projectEngagementsRepository } from '@balo/db';

/**
 * The delivery engagement of a project request: what the request page, and the lens that
 * guards it, need to know once a kickoff has created one. `undefined` while no engagement
 * exists (not yet approved, or soft-deleted).
 *
 * `wonRelationshipId` is the relationship the kickoff won on (`project_engagements.relationship_id`),
 * and `expertProfileId` is the engagement's CURRENT expert. They name the same expert until an
 * expert handover moves the engagement to a teammate: the won relationship is kept for its file
 * lineage and still names the former expert. `null` once the relationship row is gone.
 */
export interface RequestDelivery {
  readonly id: string;
  readonly status: string;
  readonly expertProfileId: string;
  readonly deliveringAgencyId: string | null;
  readonly wonRelationshipId: string | null;
}

/**
 * Request-deduped: the page, its metadata, the lens and the conversation gate all ask in one
 * render, and share one pair of reads. At most one live project engagement exists per request.
 */
export const loadRequestDelivery = cache(
  async (projectRequestId: string): Promise<RequestDelivery | undefined> => {
    const found = await projectEngagementsRepository.findByProjectRequestId(projectRequestId);
    if (found === undefined) {
      return undefined;
    }
    const engagement = await engagementsRepository.findById(found.id);
    if (engagement === undefined) {
      return undefined;
    }
    return {
      id: engagement.id,
      status: found.status,
      expertProfileId: engagement.expertProfileId,
      deliveringAgencyId: engagement.deliveringAgencyId,
      wonRelationshipId: found.relationshipId,
    };
  }
);

/**
 * The delivery engagement's id for a request that has been kicked off, or `undefined` before
 * there is one. A relationship-thread notification carries it as `engagementId` so the
 * notification engine can tell a delivering expert whose membership ended from a live one;
 * it is absent on the request-grain payload before kickoff.
 */
export async function findKickoffEngagementId(request: {
  id: string;
  status: string;
}): Promise<string | undefined> {
  if (request.status !== 'kickoff_approved') {
    return undefined;
  }
  return (await loadRequestDelivery(request.id))?.id;
}
