import { usableRecipientZone } from './sms-templates.js';

/**
 * Shared wording for `proposal.expert_reassigned`, used by the email and in-app templates so the
 * two never drift. Prospective copy names the party (the agency); retrospective copy names the
 * person (the former and the new expert).
 */

export type ReassignedProposalStatus = 'draft' | 'submitted' | 'changes_requested';

export interface ProposalReassignedFields {
  readonly agencyName: string;
  readonly expertName: string;
  readonly formerExpertName: string;
  readonly clientCompanyName: string;
  /** `null` when the payload carried no title. */
  readonly title: string | null;
  /** `null` when the payload carried no recognisable status. */
  readonly proposalStatus: ReassignedProposalStatus | null;
  /**
   * Distinct long dates of the cancelled calls, soonest first; empty when none. In the
   * recipient's own zone when the email adapter supplied one, else UTC.
   */
  readonly cancelledCallDates: readonly string[];
  /** A link the client side shared was revoked. */
  readonly shareLinksRevoked: boolean;
  /** A link the Balo team sent was revoked. */
  readonly staffLinksRevoked: boolean;
  /** Who the revoked staff-sent links went to, for the owner's notice. */
  readonly staffLinkRecipients: readonly string[];
}

const MAX_LISTED_DATES = 3;

function dateFormat(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone,
  });
}

const STATUSES: readonly ReassignedProposalStatus[] = ['draft', 'submitted', 'changes_requested'];

function textOrNull(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > 0 ? text : null;
}

function textOr(value: unknown, fallback: string): string {
  return textOrNull(value) ?? fallback;
}

function statusOf(value: unknown): ReassignedProposalStatus | null {
  return STATUSES.find((status) => status === value) ?? null;
}

/**
 * ISO instants → distinct long dates in time order, in `recipientTimezone` when it names a real
 * non-UTC zone and in UTC otherwise; an unparseable entry is dropped.
 */
function callDates(value: unknown, recipientTimezone: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const format = dateFormat(usableRecipientZone(recipientTimezone) ?? 'UTC');
  const instants = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => new Date(entry))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());
  return [...new Set(instants.map((date) => format.format(date)))];
}

/** The recipients of the revoked staff-sent links: the address, led by the first name when known. */
function staffLinkRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const email = textOrNull((entry as Record<string, unknown>).recipientEmail);
    if (email === null) return [];
    const firstName = textOrNull((entry as Record<string, unknown>).recipientFirstName);
    return [firstName === null ? email : `${firstName} (${email})`];
  });
}

/** The payload's snapshotted names and facts, with neutral fallbacks for a missing field. */
export function proposalReassignedFields(data: Record<string, unknown>): ProposalReassignedFields {
  const recipients = staffLinkRecipients(data.revokedStaffLinks);
  return {
    agencyName: textOr(data.agencyName, "Your expert's agency"),
    expertName: textOr(data.expertName, 'another expert'),
    formerExpertName: textOr(data.formerExpertName, 'Your previous expert'),
    clientCompanyName: textOr(data.clientCompanyName, 'your client'),
    title: textOrNull(data.title),
    proposalStatus: statusOf(data.proposalStatus),
    cancelledCallDates: callDates(data.cancelledCallStartsIso, data.recipientTimezone),
    shareLinksRevoked: data.shareLinksRevoked === true,
    staffLinkRecipients: recipients,
    staffLinksRevoked: recipients.length > 0,
  };
}

/** The label on the email's call-to-action button. */
export function proposalReassignedButtonLabel({
  title,
}: Pick<ProposalReassignedFields, 'title'>): string {
  return title === null ? 'Open the request' : `Open ${title}`;
}

/** The deep link: the request page, where the new expert's proposal lives. */
export function proposalReassignedPath(data: Record<string, unknown>): string {
  const requestId = typeof data.projectRequestId === 'string' ? data.projectRequestId : '';
  return requestId.length === 0 ? '/dashboard' : `/projects/${requestId}`;
}

export function proposalReassignedClientHeadline({
  agencyName,
  expertName,
  title,
}: Pick<ProposalReassignedFields, 'agencyName' | 'expertName' | 'title'>): string {
  const proposal = title === null ? 'your proposal' : `your ${title} proposal`;
  return `${agencyName} has handed ${proposal} to ${expertName}`;
}

function statusLine({
  agencyName,
  expertName,
  formerExpertName,
  proposalStatus,
}: Pick<
  ProposalReassignedFields,
  'agencyName' | 'expertName' | 'formerExpertName' | 'proposalStatus'
>): string {
  const movedOn = `${formerExpertName} has moved on from ${agencyName}`;
  switch (proposalStatus) {
    case 'submitted':
      return `${movedOn}, so ${expertName} now has the proposal and the files you shared with it.`;
    case 'draft':
      return `${movedOn}, so your proposal will now come from ${expertName}.`;
    case 'changes_requested':
      return `${movedOn}, and ${expertName} has your requested changes.`;
    default:
      return `${movedOn}, so ${expertName} now has your proposal.`;
  }
}

function joinDates(dates: readonly string[]): string {
  const listed = dates.slice(0, MAX_LISTED_DATES);
  const rest = dates.length - listed.length;
  if (rest > 0) return `${listed.join(', ')} and ${rest} more`;
  const last = listed.at(-1);
  if (listed.length < 2 || last === undefined) return listed.join('');
  return `${listed.slice(0, -1).join(', ')} and ${last}`;
}

function cancelledCallLine({
  cancelledCallDates,
  formerExpertName,
  expertName,
}: Pick<ProposalReassignedFields, 'cancelledCallDates' | 'formerExpertName' | 'expertName'>):
  | string
  | null {
  if (cancelledCallDates.length === 0) return null;
  const plural = cancelledCallDates.length > 1;
  const subject = plural ? 'calls' : 'call';
  const verb = plural ? 'were' : 'was';
  return `Your ${subject} on ${joinDates(cancelledCallDates)} with ${formerExpertName} ${verb} cancelled — book a time with ${expertName} whenever suits.`;
}

const SHARE_LINKS_LINE =
  'Links you shared to this proposal have stopped working; share it again from the proposal page.';

const STAFF_LINK_LINE =
  'Any link the Balo team emailed about this proposal has stopped working; the Balo team can send a new one.';

/** The client-side body: one status line, then the cancelled-call and revoked-link lines if any. */
export function proposalReassignedClientBody(fields: ProposalReassignedFields): string {
  return [
    statusLine(fields),
    cancelledCallLine(fields),
    fields.shareLinksRevoked ? SHARE_LINKS_LINE : null,
    fields.staffLinksRevoked ? STAFF_LINK_LINE : null,
  ]
    .filter((line): line is string => line !== null)
    .join(' ');
}

export function proposalReassignedExpertHeadline({
  agencyName,
  title,
}: Pick<ProposalReassignedFields, 'agencyName' | 'title'>): string {
  const proposal = title === null ? 'a proposal' : `a proposal for ${title}`;
  return `${agencyName} has handed you ${proposal}`;
}

function expertStatusLine({
  clientCompanyName,
  proposalStatus,
}: Pick<ProposalReassignedFields, 'clientCompanyName' | 'proposalStatus'>): string {
  switch (proposalStatus) {
    case 'submitted':
      return `The proposal for ${clientCompanyName} has already been sent to them, and it's on the request page for you.`;
    case 'draft':
      return `The proposal for ${clientCompanyName} is still a draft, ready for you to finish and send from the request page.`;
    case 'changes_requested':
      return `${clientCompanyName} asked for changes to the proposal, and you've inherited them: the changes to make are on the request page.`;
    default:
      return `The proposal for ${clientCompanyName} is ready for you on the request page.`;
  }
}

function expertCancelledCallLine({
  cancelledCallDates,
  clientCompanyName,
  formerExpertName,
}: Pick<
  ProposalReassignedFields,
  'cancelledCallDates' | 'clientCompanyName' | 'formerExpertName'
>): string | null {
  if (cancelledCallDates.length === 0) return null;
  const calls = cancelledCallDates.length > 1 ? 'calls' : 'call';
  return `${clientCompanyName} had ${calls} booked with ${formerExpertName} that we cancelled, so they may soon book a time with you.`;
}

/** The new expert's body: the proposal's status, then the cancelled-call heads-up if any. */
export function proposalReassignedExpertBody(fields: ProposalReassignedFields): string {
  return [expertStatusLine(fields), expertCancelledCallLine(fields)]
    .filter((line): line is string => line !== null)
    .join(' ');
}

export function proposalReassignedOwnerHeadline({
  title,
}: Pick<ProposalReassignedFields, 'title'>): string {
  return title === null
    ? 'A proposal link you sent needs sending again'
    : `The proposal link you sent for ${title} needs sending again`;
}

/** The Balo owner's body: which link died, and where the proposal lives now. */
export function proposalReassignedOwnerBody({
  agencyName,
  expertName,
  formerExpertName,
  clientCompanyName,
  staffLinkRecipients: recipients,
}: ProposalReassignedFields): string {
  const links = recipients.length > 1 ? 'links' : 'link';
  const who = recipients.length === 0 ? clientCompanyName : recipients.join(', ');
  return `${formerExpertName} has moved on from ${agencyName}, so the proposal now sits with ${expertName} and the ${links} sent to ${who} no longer work. Open the request and send the proposal again from ${expertName}'s track.`;
}
