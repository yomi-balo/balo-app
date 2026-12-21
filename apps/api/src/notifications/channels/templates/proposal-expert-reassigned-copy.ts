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
  /** Distinct long UTC dates of the cancelled calls, soonest first; empty when none. */
  readonly cancelledCallDates: readonly string[];
  readonly shareLinksRevoked: boolean;
}

const MAX_LISTED_DATES = 3;

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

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

/** ISO instants → distinct long UTC dates in time order; an unparseable entry is dropped. */
function callDates(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const instants = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => new Date(entry))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());
  return [...new Set(instants.map((date) => DATE_FORMAT.format(date)))];
}

/** The payload's snapshotted names and facts, with neutral fallbacks for a missing field. */
export function proposalReassignedFields(data: Record<string, unknown>): ProposalReassignedFields {
  return {
    agencyName: textOr(data.agencyName, "Your expert's agency"),
    expertName: textOr(data.expertName, 'another expert'),
    formerExpertName: textOr(data.formerExpertName, 'Your previous expert'),
    clientCompanyName: textOr(data.clientCompanyName, 'your client'),
    title: textOrNull(data.title),
    proposalStatus: statusOf(data.proposalStatus),
    cancelledCallDates: callDates(data.cancelledCallStartsIso),
    shareLinksRevoked: data.shareLinksRevoked === true,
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

/** The client-side body: one status line, then the cancelled-call and revoked-link lines if any. */
export function proposalReassignedClientBody(fields: ProposalReassignedFields): string {
  return [
    statusLine(fields),
    cancelledCallLine(fields),
    fields.shareLinksRevoked ? SHARE_LINKS_LINE : null,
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

export function proposalReassignedExpertBody({
  clientCompanyName,
}: Pick<ProposalReassignedFields, 'clientCompanyName'>): string {
  return `The proposal for ${clientCompanyName} is ready for you on the request page.`;
}
