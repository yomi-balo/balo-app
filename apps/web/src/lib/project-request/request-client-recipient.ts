import 'server-only';

import { clientPartyRecipientsRepository } from '@balo/db';
import { log } from '@/lib/logging';

export interface RequestClientRecipientInput {
  id: string;
  companyId: string;
  createdByUserId: string;
}

/**
 * The user id a request-stage notice to "the client" is addressed to (BAL-690): the request's
 * creator while they still hold a live `participate` seat on the company, otherwise the company's
 * owner. One rule for every site, so a removed creator or a staff-raised request reaches the owner.
 *
 * `undefined` means "no client recipient": the company has no owner, so the caller skips the
 * publish. This never throws. The action's work is already committed when a notice goes out, so a
 * failed read logs a warning and FAILS OPEN to the creator, which is the behaviour before this rule
 * existed.
 */
export async function resolveRequestClientRecipientId(
  request: RequestClientRecipientInput
): Promise<string | undefined> {
  try {
    const recipient = await clientPartyRecipientsRepository.resolveRequestClientRecipient({
      companyId: request.companyId,
      createdByUserId: request.createdByUserId,
    });
    if (recipient === null) {
      log.warn('Request client notice skipped — company has no owner', {
        requestId: request.id,
        companyId: request.companyId,
      });
      return undefined;
    }
    return recipient.userId;
  } catch (error) {
    log.warn('Request client recipient lookup failed — notifying the request creator', {
      requestId: request.id,
      companyId: request.companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return request.createdByUserId;
  }
}
