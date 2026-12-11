/**
 * Own-domain party invites (BAL-689) — the PURE, client-safe rules shared by the send action,
 * the composer's inline validation and the accept screen. No `db` import, no I/O, so the web
 * client bundle can import it through `@balo/shared/parties` without pulling in the postgres driver.
 */
import { extractEmailDomain } from '../domains';

export const PARTY_INVITE_TTL_DAYS = 30;
export const PARTY_INVITE_MAX_PER_SEND = 20;

const MS_PER_DAY = 86_400_000;
const MASK_DOTS = '•'.repeat(6);

/** The instant an invite sent at `from` stops being acceptable. */
export function partyInviteExpiresAt(from: Date): Date {
  return new Date(from.getTime() + PARTY_INVITE_TTL_DAYS * MS_PER_DAY);
}

/** Splits free text on whitespace, commas and semicolons into trimmed, lower-cased, de-duplicated addresses. */
export function parseInviteAddresses(raw: string): string[] {
  const addresses = raw
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return [...new Set(addresses)];
}

export type InviteRefusalReason =
  | 'empty'
  | 'too_many'
  | 'malformed'
  | 'outside_domain'
  | 'already_member'
  | 'already_invited';

export interface InviteRefusal {
  reason: InviteRefusalReason;
  addresses: string[];
  memberName?: string;
}

export interface CheckInviteAddressesInput {
  emails: readonly string[];
  domains: readonly string[];
  members: readonly { email: string; name: string }[];
  waitingEmails: readonly string[];
}

/**
 * A full address: one `@`, a non-empty local part, and a domain with a dot that has at least one
 * character on each side. Scanned linearly (no backtracking regex), so crafted input cannot stall it.
 */
function isFullEmailAddress(email: string): boolean {
  if (/\s/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (local === undefined || domain === undefined || local === '') return false;
  const firstDot = domain.indexOf('.');
  const lastDot = domain.lastIndexOf('.');
  return firstDot >= 1 && lastDot <= domain.length - 2;
}

function refusalFor(reason: InviteRefusalReason, addresses: string[]): InviteRefusal | null {
  return addresses.length > 0 ? { reason, addresses } : null;
}

function checkMalformed(emails: readonly string[]): InviteRefusal | null {
  return refusalFor(
    'malformed',
    emails.filter((email) => !isFullEmailAddress(email))
  );
}

function checkOutsideDomain(
  emails: readonly string[],
  domains: readonly string[]
): InviteRefusal | null {
  const allowed = new Set(domains.map((domain) => domain.toLowerCase()));
  return refusalFor(
    'outside_domain',
    emails.filter((email) => {
      const domain = extractEmailDomain(email);
      return domain === null || !allowed.has(domain);
    })
  );
}

function checkAlreadyMember(
  emails: readonly string[],
  members: CheckInviteAddressesInput['members']
): InviteRefusal | null {
  const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member.name]));
  const matches = emails.filter((email) => byEmail.has(email));
  const [first] = matches;
  if (first === undefined) return null;
  const memberName = byEmail.get(first);
  return memberName === undefined
    ? { reason: 'already_member', addresses: matches }
    : { reason: 'already_member', addresses: matches, memberName };
}

function checkAlreadyInvited(
  emails: readonly string[],
  waitingEmails: readonly string[]
): InviteRefusal | null {
  const waiting = new Set(waitingEmails.map((email) => email.toLowerCase()));
  return refusalFor(
    'already_invited',
    emails.filter((email) => waiting.has(email))
  );
}

/**
 * The first refusal among the addresses, or null when every one may be invited. Checked in a fixed
 * order (empty, too many, malformed, outside the team's domains, already a member, already invited)
 * so a send is all-or-nothing and the composer, the action and the repository agree on the reason.
 * Matching is case-insensitive.
 */
export function checkInviteAddresses(input: CheckInviteAddressesInput): InviteRefusal | null {
  const emails = input.emails.map((email) => email.toLowerCase());
  if (emails.length === 0) return { reason: 'empty', addresses: [] };
  if (emails.length > PARTY_INVITE_MAX_PER_SEND) return { reason: 'too_many', addresses: emails };
  return (
    checkMalformed(emails) ??
    checkOutsideDomain(emails, input.domains) ??
    checkAlreadyMember(emails, input.members) ??
    checkAlreadyInvited(emails, input.waitingEmails)
  );
}

function outsideDomainMessage(addresses: readonly string[], domains: readonly string[]): string {
  const allowed = domains.map((domain) => `@${domain}`).join(' or ');
  const verb = addresses.length === 1 ? 'is' : 'are';
  return `Invites go to ${allowed} addresses. ${addresses.join(', ')} ${verb} on another domain. If your team uses another domain, contact Balo support to add it.`;
}

/** The inline copy for a refusal. It always names the address (or member) that caused it. */
export function inviteRefusalMessage(refusal: InviteRefusal, domains: readonly string[]): string {
  const [first = ''] = refusal.addresses;
  switch (refusal.reason) {
    case 'empty':
      return 'Enter an email address.';
    case 'too_many':
      return `Send up to ${PARTY_INVITE_MAX_PER_SEND} addresses at a time.`;
    case 'malformed':
      return `${first} is not a full email address.`;
    case 'outside_domain':
      return outsideDomainMessage(refusal.addresses, domains);
    case 'already_member':
      return `${refusal.memberName ?? first} is already on the team.`;
    case 'already_invited':
      return `${first} already has an invite waiting. Use Resend on its row.`;
  }
}

/** `a••••••@northwind.com` — the invited address with its local part masked, for a viewer who has not proved it is theirs. */
export function maskInviteEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return MASK_DOTS;
  return `${email.charAt(0)}${MASK_DOTS}${email.slice(at)}`;
}

/** Whole days from `from` to `to`, rounded down and never negative. */
export function wholeDaysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / MS_PER_DAY));
}
