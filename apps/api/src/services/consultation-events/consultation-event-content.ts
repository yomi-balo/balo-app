import type { FastifyBaseLogger } from 'fastify';
import type { CalendarProjectedContextType } from './calendar-context-registry.js';
import { resolveExpertCalendarFacts, type ExpertCalendarFacts } from './resolve-calendar-facts.js';
import {
  resolveMeetingCalendarSubject,
  type MeetingCalendarSubject,
} from './resolve-meeting-calendar-subject.js';
import { memberCallUrl } from './member-call-url.js';

/** The web origin the "manage this call" link is built on. */
const WEB_BASE_URL = process.env.APP_URL ?? 'https://balo.expert';

/** What `managePathFor` reads: the booking context, plus the two ids that two contexts need. */
export interface ManagePathSubject {
  readonly contextType: CalendarProjectedContextType;
  readonly contextId: string;
  readonly meetingId: string;
  /** The request a `request_interaction` relationship belongs to. */
  readonly relationshipRequestId: string | null;
}

/**
 * The in-app path where the expert manages one call, by booking context.
 *
 * `package_session` links to the meeting itself: `/engagements/[id]` answers 404 for an
 * engagement that is not a project. A `request_interaction` whose relationship cannot be read
 * falls back to the meeting too, so a link is never built from a missing id.
 */
export function managePathFor(subject: ManagePathSubject): string {
  const { contextType, contextId, meetingId, relationshipRequestId } = subject;
  switch (contextType) {
    case 'case':
      return `/cases/${contextId}`;
    case 'project_kickoff':
    case 'project_call':
      return `/engagements/${contextId}`;
    case 'project_discovery':
      return `/projects/${contextId}`;
    case 'request_interaction':
      return relationshipRequestId === null
        ? `/meetings/${meetingId}`
        : `/projects/${relationshipRequestId}`;
    case 'package_session':
      return `/meetings/${meetingId}`;
  }
}

/** An absolute "manage this call" URL for a path from {@link managePathFor}. */
export function manageCallUrl(path: string): string {
  return `${WEB_BASE_URL}${path}`;
}

/**
 * The event body: the subject (when there is one), the join link, then the manage link (when
 * there is one), as paragraphs. With neither optional part it is exactly the join link.
 */
export function buildConsultationDescription(input: {
  readonly caseTitle?: string;
  readonly joinUrl: string;
  readonly manageUrl?: string;
}): string {
  const lines = [
    ...(input.caseTitle === undefined ? [] : [input.caseTitle]),
    input.joinUrl,
    ...(input.manageUrl === undefined ? [] : [`Manage this call in Balo: ${input.manageUrl}`]),
  ];
  return lines.join('\n\n');
}

export interface ResolvedConsultationEventContent {
  readonly facts: ExpertCalendarFacts;
  readonly subject: MeetingCalendarSubject;
  readonly description: string;
}

/**
 * Everything a calendar event for one meeting says about the meeting, resolved fresh from the
 * database. `undefined` when the booking context or its display facts cannot be resolved.
 */
export async function resolveConsultationEventContent(
  meetingId: string,
  log: Pick<FastifyBaseLogger, 'info' | 'error'>
): Promise<ResolvedConsultationEventContent | undefined> {
  const subject = await resolveMeetingCalendarSubject(meetingId);
  if (subject === null) return undefined;

  const facts = await resolveExpertCalendarFacts({ meetingId, ...subject }, log);
  if (facts === undefined) return undefined;

  return {
    facts,
    subject,
    description: buildConsultationDescription({
      caseTitle: facts.title,
      joinUrl: memberCallUrl(meetingId),
      manageUrl: manageCallUrl(facts.managePath),
    }),
  };
}
