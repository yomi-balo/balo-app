import { CASE_INACTIVITY_DAYS, joinTitles } from '@balo/shared/engagements';
import { personWithOrgLabel, possessive } from '@balo/shared/parties';
import { readMilestoneTitles } from './engagement-review-decision-emails.js';
import { reassignedPath } from './engagement-expert-reassigned-copy.js';
import { formatMeetingWindowWithDuration } from './meeting-guest-emails.js';
import { optionalText, pluralize } from './shared.js';

/**
 * BAL-700 — the agency-voiced copy for a notice rerouted from a departed delivering expert to the
 * pinned agency's owners and admins (BAL-687). The registry lookups in `index.ts` and
 * `in-app-templates.ts` consult `REROUTED_NOTICE_COPY` under the template's UNCHANGED name; when
 * `isReroutedToAgency` is false, nothing here runs and the expert's own copy renders untouched.
 */

interface InAppOutput {
  title: string;
  body: string;
  actionUrl?: string;
  metadata?: Readonly<Record<string, string>>;
}

export interface ReroutedLabels {
  agency: string;
  Agency: string;
  expert: string;
  Expert: string;
  client: string;
  Client: string;
  actor: string;
}

export type ReroutedState = 'live' | 'closed';

export interface ReroutedCopy {
  title: string;
  subject?: string;
  /** Both channels. */
  body: string;
  /** Email only: one paragraph each, after the body. */
  details?: readonly string[];
  /** Email only: a quoted note under the paragraphs. */
  callout?: { heading: string; text: string };
  ctaLabel: string;
  ctaPath: string;
  /** Overrides the in-app factory's own link; absent keeps it. */
  inAppActionUrl?: string;
  state: ReroutedState;
}

type ReroutedRow = (data: Record<string, unknown>, l: ReroutedLabels) => ReroutedCopy;

/**
 * True only for a delivery to one of the owners/admins a departed expert's notice was rerouted
 * to. `deliveringExpertDeparted` is set per event, not per recipient, so a client rendering the
 * same shared template (recap-ready, action-item-assigned, conversation-*) must not match: the
 * adapters stamp `deliveryRecipientId` and it has to be in the reroute list.
 */
export function isReroutedToAgency(data: Record<string, unknown>): boolean {
  const ids = data.deliveringAgencyAdminUserIds;
  const recipientId = data.deliveryRecipientId;
  return (
    data.deliveringExpertDeparted === true &&
    typeof recipientId === 'string' &&
    Array.isArray(ids) &&
    (ids as unknown[]).includes(recipientId)
  );
}

export function reroutedLabels(data: Record<string, unknown>): ReroutedLabels {
  const agency = optionalText(data.deliveringAgencyName);
  const expert = optionalText(data.deliveringExpertName) ?? optionalText(data.expertName);
  const client = optionalText(data.clientCompanyName);
  return {
    agency: agency ?? 'your agency',
    Agency: agency ?? 'Your agency',
    expert: expert ?? 'the delivering expert',
    Expert: expert ?? 'The delivering expert',
    client: client ?? 'the client',
    Client: client ?? 'The client',
    actor: optionalText(data.actorClientLabel) ?? client ?? 'The client',
  };
}

/** Where an owner or admin hands work to a teammate; one phrase for the email, the in-app note and the help guides. */
export const NEEDS_AN_EXPERT_PLACE =
  "Needs an expert in Expert Settings → Team (Agency settings → Team if you don't consult)";

/** The email's "Why this came to you" paragraph; the one place copy addresses the recipient. */
export function reroutedExplanation(state: ReroutedState, l: ReroutedLabels): string {
  const departed = `${l.Expert} is no longer with ${l.agency}, so updates on this work now come to you and any other owners and admins.`;
  if (state === 'closed') {
    return `${departed} Nothing more is needed.`;
  }
  return `${departed} You can hand it to a teammate from ${NEEDS_AN_EXPERT_PLACE}.`;
}

/** The sentence appended to the in-app body. */
function inAppSuffix(state: ReroutedState, l: ReroutedLabels): string {
  if (state === 'closed') {
    return `${l.Expert} is no longer with ${l.agency}.`;
  }
  return `${l.Expert} is no longer with ${l.agency}. To hand it to a teammate, see ${NEEDS_AN_EXPERT_PLACE}.`;
}

function text(data: Record<string, unknown>, key: string): string | undefined {
  return optionalText(data[key]);
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function casePath(data: Record<string, unknown>): string {
  const id = text(data, 'engagementId');
  return id === undefined ? '/dashboard' : `/cases/${id}`;
}

/** The agency's own project link: `?from=agency` returns the back link to the Agency view. */
function projectPath(data: Record<string, unknown>): string {
  const id = text(data, 'engagementId');
  return id === undefined ? '/dashboard' : `/engagements/${id}?from=agency`;
}

/** CTA and in-app link for a row that opens the project, so both channels carry the suffix. */
function projectLink(data: Record<string, unknown>): { ctaPath: string; inAppActionUrl: string } {
  const path = projectPath(data);
  return { ctaPath: path, inAppActionUrl: path };
}

/** `${prefix} ${window}.` for a booking time, or nothing when the payload carries no start. */
function windowDetail(prefix: string, data: Record<string, unknown>, key: string): string[] {
  const iso = text(data, key);
  if (iso === undefined) return [];
  const window = formatMeetingWindowWithDuration(
    iso,
    count(data.durationMinutes),
    text(data, 'recipientTimezone') ?? null,
    'the booked time'
  );
  return [`${prefix} ${window}.`];
}

function note(heading: string, value: unknown): ReroutedCopy['callout'] {
  const body = optionalText(value);
  return body === undefined ? undefined : { heading, text: body };
}

/** A row's optional fields only when set, so `details`/`callout` keys never read `undefined`. */
function withExtras(
  copy: ReroutedCopy,
  extras: { details?: readonly string[]; callout?: ReroutedCopy['callout'] }
): ReroutedCopy {
  return {
    ...copy,
    ...(extras.details !== undefined && extras.details.length > 0
      ? { details: extras.details }
      : {}),
    ...(extras.callout === undefined ? {} : { callout: extras.callout }),
  };
}

const caseTitle = (data: Record<string, unknown>): string => text(data, 'caseTitle') ?? 'the case';
const projectTitle = (data: Record<string, unknown>): string =>
  text(data, 'projectTitle') ?? 'the project';

const bookingConfirmed: ReroutedRow = (data, l) => {
  const t = caseTitle(data);
  return withExtras(
    {
      title: 'New booking',
      subject: `${l.Client} booked a consultation on ${t}`,
      body: `${l.Client} booked a consultation on '${t}' with ${l.expert}.`,
      ctaLabel: 'View case',
      ctaPath: casePath(data),
      state: 'live',
    },
    { details: windowDetail("It's set for", data, 'scheduledStartIso') }
  );
};

const bookingRescheduled: ReroutedRow = (data, l) => {
  const t = caseTitle(data);
  const acceptedNewTime = data.initiatedBy === 'expert';
  const body = acceptedNewTime
    ? `${l.Client} accepted a new time for the consultation on '${t}'.`
    : `${l.Client} moved the consultation on '${t}' to a new time.`;
  const subject = acceptedNewTime
    ? `${l.Client} accepted a new time for ${t}`
    : `${l.Client} moved a consultation on ${t}`;
  return withExtras(
    {
      title: 'Booking moved',
      subject,
      body,
      ctaLabel: 'View case',
      ctaPath: casePath(data),
      state: 'live',
    },
    { details: windowDetail("It's now", data, 'scheduledStartIso') }
  );
};

const bookingCancelled: ReroutedRow = (data, l) => {
  const t = caseTitle(data);
  const fallbackActor = data.cancelledBy === 'expert' ? l.Expert : l.Client;
  const cancelledBy = text(data, 'cancelledByLabel') ?? fallbackActor;
  return withExtras(
    {
      title: 'Booking cancelled',
      subject: `A consultation on ${t} was cancelled`,
      body: `${cancelledBy} cancelled the consultation on '${t}'. That slot is open again.`,
      ctaLabel: 'View case',
      ctaPath: casePath(data),
      state: 'live',
    },
    { details: windowDetail('It was set for', data, 'scheduledStartIso') }
  );
};

const proposalDeclined: ReroutedRow = (data, l) => {
  const t = caseTitle(data);
  const declinedBy = text(data, 'declinedByLabel') ?? l.Client;
  return withExtras(
    {
      title: 'Original time kept',
      subject: `${declinedBy} kept the original time`,
      body: `${declinedBy} kept the original time for '${t}'.`,
      ctaLabel: 'View case',
      ctaPath: casePath(data),
      state: 'live',
    },
    { details: windowDetail('The consultation stays at', data, 'originalScheduledStartIso') }
  );
};

const engagementAccepted: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  return {
    title: 'Project accepted 🎉',
    subject: `${l.actor} accepted ${t} 🎉`,
    body: `${l.actor} accepted '${t}' — congratulations to ${l.agency} on the delivery. Balo takes care of the final invoice.`,
    ctaLabel: 'View the project',
    ...projectLink(data),
    state: 'closed',
  };
};

const engagementAutoAccepted: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  const autoDate = text(data, 'autoDate') ?? 'the review deadline';
  return {
    title: 'Project complete 🎉',
    subject: `${t} is complete 🎉`,
    body: `'${t}' closed out as delivered on ${autoDate} after ${possessive(l.client)} review window — congratulations to ${l.agency}. Balo takes care of the final invoice.`,
    ctaLabel: 'View the project',
    ...projectLink(data),
    state: 'closed',
  };
};

const changesRequested: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  const tagged = readMilestoneTitles(data.taggedMilestoneTitles);
  const verb = tagged.length === 1 ? 'is' : 'are';
  const details =
    tagged.length > 0 ? [`They tagged ${joinTitles(tagged)}, which ${verb} back in progress.`] : [];
  return withExtras(
    {
      title: 'Changes requested',
      subject: `${l.actor} requested changes on ${t}`,
      body: `${l.actor} requested changes on '${t}' before accepting, so the project is active again.`,
      ctaLabel: 'Open the project',
      ...projectLink(data),
      state: 'live',
    },
    { details, callout: note('What needs to change', data.note) }
  );
};

const changeOrderRequested: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  return withExtras(
    {
      title: `${l.actor} asked for a change to ${t}`,
      body: `${l.actor} asked for a change to '${t}'. ${l.Agency} can propose a change or answer it from the project page.`,
      ctaLabel: 'Open the project',
      ...projectLink(data),
      state: 'live',
    },
    { callout: note('What they asked for', data.note) }
  );
};

const changeOrderApproved: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  const approvedOn = text(data, 'approvedOn');
  const onClause = approvedOn === undefined ? '' : ` on ${approvedOn}`;
  return {
    title: `${l.actor} approved the change to ${t}`,
    body: `${l.actor} approved the change to '${t}'${onClause}. The project plan is updated.`,
    ctaLabel: 'Open the project',
    ...projectLink(data),
    state: 'live',
  };
};

const changeOrderDeclined: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  return withExtras(
    {
      title: `${l.actor} declined the change to ${t}`,
      body: `${l.actor} declined the change to '${t}'. ${l.Agency} can propose a different change from the project page.`,
      ctaLabel: 'Open the project',
      ...projectLink(data),
      state: 'live',
    },
    { callout: note('Their reason', data.reason) }
  );
};

const caseClosed: ReroutedRow = (data, l) => {
  const t = caseTitle(data);
  const closedDate = text(data, 'closedDate');
  const closedOn = closedDate === undefined ? '' : ` on ${closedDate}`;
  return {
    title: "We've closed this case",
    subject: `We've closed ${t}`,
    body: `'${t}' with ${l.client} has had no consultations, bookings or messages for ${CASE_INACTIVITY_DAYS} days, so we closed it out${closedOn} rather than leave it hanging.`,
    ctaLabel: 'View case',
    ctaPath: casePath(data),
    state: 'closed',
  };
};

const caseOpenedByMessage: ReroutedRow = (data, l) => {
  const person = personWithOrgLabel(
    text(data, 'clientName') ?? 'A client',
    text(data, 'clientCompanyName') ?? null
  );
  const t = text(data, 'caseTitle') ?? 'a new case';
  return withExtras(
    {
      title: `New case from ${person}`,
      body: `${person} opened '${t}' by messaging ${l.expert}.`,
      ctaLabel: 'Open the case',
      ctaPath: casePath(data),
      state: 'live',
    },
    { callout: note('Their message', data.messagePreview) }
  );
};

const expertReassigned: ReroutedRow = (data, l) => {
  const t = text(data, 'title');
  const heading = t ?? 'This work';
  const lead = t === undefined ? heading : `'${t}'`;
  return {
    title: `${heading} needs an expert`,
    body: `${lead} was recently handed to ${l.expert}.`,
    ctaLabel: 'Open the work',
    ctaPath: reassignedPath(data),
    state: 'live',
  };
};

const missedCall: ReroutedRow = (data, l) => {
  const scheduledOn = text(data, 'scheduledOn') ?? 'its booked time';
  const path = casePath(data);
  return {
    title: 'A consultation was recorded as a missed call',
    body: `${possessive(l.Expert)} consultation scheduled for ${scheduledOn} was recorded as a missed call, so no payment applies.`,
    ctaLabel: 'View case',
    ctaPath: path,
    inAppActionUrl: path,
    state: 'closed',
  };
};

const actionItemAssigned: ReroutedRow = (data, l) => {
  const t = projectTitle(data);
  const actor = text(data, 'actorLabel') ?? 'A teammate';
  const item = text(data, 'actionItemBody') ?? 'an action item';
  const dueOn = text(data, 'dueOn');
  const dueClause = dueOn === undefined ? '' : `, noted for ${dueOn}`;
  return {
    title: 'New action item',
    subject: `${actor} added an action item on ${t}`,
    body: `${actor} added an action item for ${l.agency} on '${t}': '${item}'${dueClause}.`,
    ctaLabel: 'Open the project',
    ...projectLink(data),
    state: 'live',
  };
};

const recapReady: ReroutedRow = (data, l) => {
  const items = count(data.actionItemCount);
  const itemClause = items > 0 ? ` ${pluralize(items, 'action item')} came out of it.` : '';
  const meetingId = text(data, 'meetingId');
  const path = meetingId === undefined ? '/dashboard' : `/meetings/${meetingId}?from=notification`;
  const copy: ReroutedCopy = {
    title: 'Session recap ready',
    subject: 'A session recap is ready',
    body: `A session recap is ready for work ${l.agency} is delivering.${itemClause}`,
    ctaLabel: 'View the recap',
    ctaPath: path,
    state: 'live',
  };
  return withExtras(meetingId === undefined ? copy : { ...copy, inAppActionUrl: path }, {
    callout: note('Summary', data.summaryHeadline),
  });
};

const kickoffApproved: ReroutedRow = (data, l) => {
  const t = text(data, 'title') ?? 'a project';
  const approver = personWithOrgLabel(
    text(data, 'clientName') ?? 'The client',
    text(data, 'clientCompanyName') ?? null
  );
  const requestId = text(data, 'projectRequestId');
  return {
    title: 'Kickoff approved',
    subject: `Kickoff approved: ${t}`,
    body: `${approver} approved kickoff for '${t}', which ${l.expert} was set to deliver.`,
    ctaLabel: 'Open the project',
    ctaPath: requestId === undefined ? '/dashboard' : `/projects/${requestId}`,
    state: 'live',
  };
};

const conversationMessage: ReroutedRow = (data, l) => {
  const sender = text(data, 'senderName') ?? 'Someone';
  const preview = text(data, 'preview');
  return {
    title: 'New message',
    body:
      preview === undefined
        ? `${sender} sent ${l.expert} a message.`
        : `${sender} wrote to ${l.expert}: ${preview}`,
    ctaLabel: 'Open the conversation',
    ctaPath: '/dashboard',
    state: 'live',
  };
};

const conversationFile: ReroutedRow = (data, l) => ({
  title: 'New file shared',
  body: `${text(data, 'senderName') ?? 'Someone'} shared ${text(data, 'fileName') ?? 'a file'} with ${l.expert}.`,
  ctaLabel: 'Open the conversation',
  ctaPath: '/dashboard',
  state: 'live',
});

/**
 * Every rerouted template's agency-voiced copy, keyed by the template name it replaces. One
 * table so the whole admin voice reviews in one place. Never put a money figure in a row.
 */
export const REROUTED_NOTICE_COPY: Readonly<Record<string, ReroutedRow>> = {
  'booking-confirmed-expert': bookingConfirmed,
  'booking-rescheduled-expert': bookingRescheduled,
  'booking-cancelled-expert': bookingCancelled,
  'reschedule-proposal-declined': proposalDeclined,
  'engagement-accepted-expert': engagementAccepted,
  'engagement-auto-accepted-expert': engagementAutoAccepted,
  'engagement-changes-requested-expert': changesRequested,
  'change-order-requested-expert': changeOrderRequested,
  'change-order-approved-expert': changeOrderApproved,
  'change-order-declined-expert': changeOrderDeclined,
  'engagement-case-closed-expert': caseClosed,
  'case-opened-by-message-expert': caseOpenedByMessage,
  'engagement-expert-reassigned-expert': expertReassigned,
  'session-missed-call-expert': missedCall,
  'action-item-assigned': actionItemAssigned,
  'recap-ready': recapReady,
  'project-kickoff-approved-expert': kickoffApproved,
  'conversation-message-posted': conversationMessage,
  'conversation-file-shared': conversationFile,
};

/** The row's copy for a rerouted recipient, or `undefined` when the expert's own copy applies. */
export function reroutedCopyFor(
  name: string,
  data: Record<string, unknown>
): { copy: ReroutedCopy; labels: ReroutedLabels } | undefined {
  const row = REROUTED_NOTICE_COPY[name];
  if (row === undefined || !isReroutedToAgency(data)) return undefined;
  const labels = reroutedLabels(data);
  return { copy: row(data, labels), labels };
}

export function renderReroutedInApp(
  name: string,
  data: Record<string, unknown>,
  base: InAppOutput
): InAppOutput | undefined {
  const rerouted = reroutedCopyFor(name, data);
  if (rerouted === undefined) return undefined;
  const { copy, labels } = rerouted;
  return {
    ...base,
    title: copy.title,
    body: `${copy.body} ${inAppSuffix(copy.state, labels)}`,
    actionUrl: copy.inAppActionUrl ?? base.actionUrl,
  };
}
