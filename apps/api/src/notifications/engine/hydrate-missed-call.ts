import {
  caseMissedCallsRepository,
  conversationContextKey,
  conversationsRepository,
} from '@balo/db';
import { expertHasSignedInToNewBalo } from '@balo/shared/experts';
import { personWithOrgLabel } from '@balo/shared/parties';
import { htmlToPlainText } from '@balo/shared/rich-text';

/** The most characters of a client's message an email quotes. */
export const MISSED_CALL_MESSAGE_MAX_CHARS = 600;

const HYDRATED_EVENTS: ReadonlySet<string> = new Set(['call.no_answer', 'call.missed_email_due']);

/** Plain text of a message body, cut at {@link MISSED_CALL_MESSAGE_MAX_CHARS} with an ellipsis. */
function quotedMessageText(html: string): string {
  const text = htmlToPlainText(html);
  if (text.length <= MISSED_CALL_MESSAGE_MAX_CHARS) {
    return text;
  }
  return `${text.slice(0, MISSED_CALL_MESSAGE_MAX_CHARS).trimEnd()}…`;
}

/**
 * BAL-707 — what the missed-call emails to an EXPERT callee and to Balo staff need beyond the
 * ring itself: how the expert can be reached (signed in, bookable, calendar, verified mobile), the
 * expert's name with their agency, and, on the message path, the client's message.
 *
 * Runs only for a client caller (the callee is the expert). It sets strings and booleans only
 * (the BAL-530 rule: no `Date`, no object, nothing a template would have to narrow).
 */
export async function hydrateMissedCallExpertFacts(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  const { engagementId, callerSide, leftMessageId } = payload;
  if (!HYDRATED_EVENTS.has(event) || callerSide !== 'client' || typeof engagementId !== 'string') {
    return;
  }

  const facts = await caseMissedCallsRepository.findExpertReachFacts(engagementId);
  if (facts !== undefined) {
    data.expertSignedIn = expertHasSignedInToNewBalo({
      legacyBubbleId: facts.legacyBubbleId,
      lastActiveAt: facts.lastActiveAt,
    });
    data.expertBookable = facts.bookable;
    data.expertHasCalendar = facts.hasActiveCalendar;
    data.expertPhoneVerified = facts.phoneVerified;
    const expertName = [facts.expertFirstName, facts.expertLastName]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (expertName.length > 0) {
      data.calleeExpertLabel = personWithOrgLabel(expertName, facts.agencyName);
    }
  }

  const { callerUserId } = payload;
  if (
    event === 'call.missed_email_due' &&
    typeof leftMessageId === 'string' &&
    typeof callerUserId === 'string'
  ) {
    const ref = { contextType: 'engagement', contextId: engagementId } as const;
    const conversationIds = await conversationsRepository.conversationIdsForContexts([ref]);
    const conversationId = conversationIds.get(conversationContextKey(ref));
    if (conversationId === undefined) {
      return;
    }
    const body = await conversationsRepository.findLiveMessageBody({
      messageId: leftMessageId,
      conversationId,
      senderUserId: callerUserId,
    });
    if (body !== undefined) {
      const text = quotedMessageText(body);
      if (text.length > 0) {
        data.leftMessage = text;
      }
    }
  }
}
