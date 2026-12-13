import 'server-only';

import { emailReplyRoutesRepository } from '@balo/db';
import {
  formatReplyAddress,
  generateReplyRouteToken,
  hashReplyRouteToken,
} from '@balo/shared/inbound-email';
import { log } from '@/lib/logging';

/**
 * The domain replies to a proposal email are received on, or `null` while it is unset. Unset keeps
 * the owner's address as Reply-To, so nothing changes before the receiving domain is live.
 */
export function inboundReplyDomain(): string | null {
  const domain = process.env.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase();
  return domain === undefined || domain === '' ? null : domain;
}

/**
 * Mint the per-send Reply-To address of one proposal email: a fresh random token whose hash is
 * stored on a route for the request. Returns `null` when the receiving domain is unset, and also
 * when the route cannot be stored, so a routing fault never blocks a proposal send: the email then
 * falls back to the owner's address as Reply-To.
 *
 * The returned address carries the credential, so it is never logged.
 */
export async function mintReplyAddress(input: {
  projectRequestId: string;
  proposalShareLinkId: string;
  createdByUserId: string | null;
}): Promise<string | null> {
  const domain = inboundReplyDomain();
  if (domain === null) return null;

  try {
    const token = generateReplyRouteToken();
    await emailReplyRoutesRepository.create({
      projectRequestId: input.projectRequestId,
      proposalShareLinkId: input.proposalShareLinkId,
      createdByUserId: input.createdByUserId,
      tokenHash: hashReplyRouteToken(token),
    });
    return formatReplyAddress(token, domain);
  } catch (error) {
    log.error('Reply route mint failed; falling back to the owner Reply-To', {
      projectRequestId: input.projectRequestId,
      proposalShareLinkId: input.proposalShareLinkId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}
