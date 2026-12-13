import type { InboundReplySenderClass } from '@balo/analytics/events';
import { extractEmailDomain } from '@balo/shared/domains';

export interface ClassifySenderInput {
  /** The reply's sender, any case. */
  sender: string;
  /** The address the proposal email went to (the link's recipient). */
  contactEmail: string;
  /** Whether the sender is a live member of the request's company. */
  isMember: boolean;
  /** The company's live claimed domains. */
  companyDomains: readonly string[];
  /** The receiving server recorded a failed SPF or DMARC check: the From address is not trusted. */
  authenticationFailed?: boolean;
}

/**
 * Who sent the reply, by precedence: a failed SPF/DMARC check makes any sender an outside
 * address; otherwise the proposal's contact, then a company member, then any address on one of
 * the company's domains, else an outside address (which is held, not filed). The class follows
 * the From address and the authentication verdict; it does not prove who wrote the email.
 * Comparisons are case-insensitive.
 */
export function classifySender(input: ClassifySenderInput): InboundReplySenderClass {
  if (input.authenticationFailed === true) return 'outside';
  const sender = input.sender.trim().toLowerCase();
  if (sender === input.contactEmail.trim().toLowerCase()) return 'contact';
  if (input.isMember) return 'member';
  const domain = extractEmailDomain(sender);
  if (domain !== null && input.companyDomains.some((owned) => owned.toLowerCase() === domain)) {
    return 'domain';
  }
  return 'outside';
}
