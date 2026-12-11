import {
  proposalShareLinksRepository,
  usersRepository,
  type ContactUnopenedCandidateRow,
} from '@balo/db';
import {
  REMINDER_SEQUENCE_AUDIENCE,
  REMINDER_SEQUENCE_CHANNELS,
  REMINDER_SEQUENCE_EXEMPT_FROM_DAILY_LIMIT,
} from '@balo/shared/notifications';
import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import { contactLinkUnopenedWait } from '@balo/shared/project-requests';
import { userHasPlatformCapability } from '../../authz/platform.js';
import type { ReminderSequence, SequenceEntity } from './types.js';

/**
 * Pure. Keeps the contact links the shared `contactLinkUnopenedWait` rule says are still
 * unopened, and maps each to its entity: the relationship, anchored on the live contact link's
 * creation (a resend moves it), whose only candidate is the request's Balo owner.
 */
export function proposalContactUnopenedEntities(
  rows: readonly ContactUnopenedCandidateRow[],
  now: Date
): SequenceEntity[] {
  const entities: SequenceEntity[] = [];
  for (const row of rows) {
    const wait = contactLinkUnopenedWait(row, now);
    if (wait === null || row.baloOwnerUserId === null) {
      continue;
    }
    entities.push({
      entityId: row.relationshipId,
      anchor: wait.anchor,
      companyId: row.companyId,
      candidateUserIds: [row.baloOwnerUserId],
      fresh: {
        projectRequestId: row.projectRequestId,
        contactFirstName: row.contactFirstName ?? 'The contact',
        proposalTitle: row.proposalTitle,
        pdfAttached: row.pdfAttached === true,
      },
    });
  }
  return entities;
}

function freshString(entity: SequenceEntity, field: string): string {
  const value = entity.fresh[field];
  return typeof value === 'string' ? value : '';
}

/**
 * The staff follow-up on a proposal sent to a client's contact: the request's Balo owner is told,
 * in-app, when the contact's link is still unopened three days after it was sent. The recipient
 * is the Balo owner only, and only while they are still a live user who holds
 * `SEND_PROPOSAL_TO_CLIENT`.
 */
export const proposalContactUnopenedSequence: ReminderSequence<'proposal.contact_unopened_reminder'> =
  {
    id: 'proposal_contact_unopened',
    event: 'proposal.contact_unopened_reminder',
    channels: REMINDER_SEQUENCE_CHANNELS.proposal_contact_unopened,
    audience: REMINDER_SEQUENCE_AUDIENCE.proposal_contact_unopened,
    cadence: 'hourly',
    exemptFromDailyLimit: REMINDER_SEQUENCE_EXEMPT_FROM_DAILY_LIMIT.proposal_contact_unopened,

    async find(now) {
      const rows = await proposalShareLinksRepository.listContactUnopenedCandidates();
      return proposalContactUnopenedEntities(rows, now);
    },

    async evaluate(entityId) {
      const rows = await proposalShareLinksRepository.listContactUnopenedCandidates({
        relationshipIds: [entityId],
      });
      const [entity] = proposalContactUnopenedEntities(rows, new Date());
      return entity ?? null;
    },

    async resolveRecipients(entity) {
      const owners = await Promise.all(
        entity.candidateUserIds.map((userId) => usersRepository.findById(userId))
      );
      return entity.candidateUserIds.filter((_, index) => {
        const owner = owners[index];
        return (
          owner !== undefined &&
          userHasPlatformCapability(owner, PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT)
        );
      });
    },

    payloadMatchesEntity(payload, entityId) {
      return payload.relationshipId === entityId;
    },

    buildPayload(entity, stepKey, recipientUserId, correlationId) {
      return {
        correlationId,
        sequenceId: 'proposal_contact_unopened',
        step: stepKey,
        entityId: entity.entityId,
        anchorIso: entity.anchor.toISOString(),
        recipientUserId,
        relationshipId: entity.entityId,
        projectRequestId: freshString(entity, 'projectRequestId'),
      };
    },
  };
