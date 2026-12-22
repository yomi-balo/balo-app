import { sql, type SQL } from 'drizzle-orm';
import {
  agencyMembers,
  companyMembers,
  conversationContexts,
  conversationMessages,
  engagements,
  expertProfiles,
} from '../../schema';

/**
 * Whether the sender of the `conversation_messages` row in scope is on the CLIENT side of the
 * case in scope: any `company_members` row on `engagements.company_id`.
 *
 * ⚠ SOFT-DELETED MEMBERSHIP ROWS ARE READ ON PURPOSE, an exemption from the soft-delete rule.
 * A message keeps the side its sender held when they wrote it, so a person who has since left
 * the company or agency does not flip a case between "awaiting" and "answered".
 */
export const senderIsClientSide: SQL = sql`exists (
  select 1 from ${companyMembers}
  where ${companyMembers.companyId} = ${engagements.companyId}
    and ${companyMembers.userId} = ${conversationMessages.senderUserId}
)`;

/**
 * Whether the sender of the message in scope is on the EXPERT side: the delivering expert's own
 * user, or any member of the engagement's delivering agency. Soft-deleted agency memberships
 * are read for the same reason as {@link senderIsClientSide}.
 */
export const senderIsExpertSide: SQL = sql`(
  ${conversationMessages.senderUserId} = (
    select ${expertProfiles.userId} from ${expertProfiles}
    where ${expertProfiles.id} = ${engagements.expertProfileId}
  )
  or exists (
    select 1 from ${agencyMembers}
    where ${agencyMembers.agencyId} = ${engagements.deliveringAgencyId}
      and ${agencyMembers.userId} = ${conversationMessages.senderUserId}
  )
)`;

/**
 * Live, written messages in the engagement's thread whose sender satisfies `side`. A request-share
 * card or an empty-bodied message (a file with no text) is not a message in this sense.
 */
export function threadHasMessageFrom(side: SQL): SQL {
  return sql`exists (
    select 1 from ${conversationMessages}
    inner join ${conversationContexts}
      on ${conversationContexts.conversationId} = ${conversationMessages.conversationId}
    where ${conversationContexts.contextType} = 'engagement'
      and ${conversationContexts.contextId} = ${engagements.id}
      and ${conversationContexts.deletedAt} is null
      and ${conversationMessages.deletedAt} is null
      and ${conversationMessages.requestSharedFileId} is null
      and ${conversationMessages.body} <> ''
      and ${side}
  )`;
}
