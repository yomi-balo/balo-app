import { instant } from '../instant';
import { planAccounts } from '../accounts/plan-accounts';
import type { LandedRecord } from '../contract';
import { toHtml, toPlainText } from '../text';

export const CASE_TYPES = {
  users: 'user',
  companies: '👥profile:clientcompany',
  experts: '👤profile:expert',
  agencies: '👥profile:agency',
  cases: '📂case',
  consultations: '📞consultation',
  meetings: '📞meeting',
} as const;
export type CaseSource = Record<keyof typeof CASE_TYPES, LandedRecord[]>;
type Payload = LandedRecord['payload'];

/** These are in-memory source keys, not target UUIDs. Only summary may leave the planner. */
interface CaseCandidate {
  key: { entity: 'case'; bubbleId: string };
  createdDate: Date;
  companyBubbleId: string;
  expertBubbleId: string;
  agencyBubbleId: string | null;
  title: string;
  description: string;
}
interface MeetingCandidate {
  key: { entity: 'meeting'; bubbleId: string };
  caseBubbleId: string;
  consultationEvidenceId: string;
  scheduledStart: Date;
  scheduledEnd: Date;
}
export interface CasePlan {
  cases: CaseCandidate[];
  meetings: MeetingCandidate[];
  summary: {
    casesRead: number;
    consultationsRead: number;
    meetingsRead: number;
    caseCandidates: number;
    meetingCandidates: number;
    unmatchedConsultations: number;
    unmatchedMeetings: number;
    sweepExposure: ReturnType<typeof sweepExposure> | null;
    issues: Record<string, number>;
  };
}
type Report = (reason: string) => void;
function ref(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function list(value: unknown): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const ids = value.map(ref);
  return ids.every(Boolean) && new Set(ids).size === ids.length ? ids : null;
}
function index(rows: LandedRecord[]): Map<string, Payload> {
  return new Map(rows.map((row) => [row.bubbleId, row.payload]));
}
function references(rows: LandedRecord[], key: string): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = ref(row.payload[key]);
    if (!id) continue;
    const set = groups.get(id) ?? new Set<string>();
    set.add(row.bubbleId);
    groups.set(id, set);
  }
  return groups;
}
function parties(source: CaseSource, excludedEmails: ReadonlySet<string>) {
  const accounts = planAccounts({
    users: source.users,
    companies: source.companies,
    excludedEmails,
  });
  const members = new Map(
    accounts.companies
      .filter((c) => c.entity === 'company')
      .map((c) => [c.bubbleId, new Set(c.members.map((m) => m.userBubbleId))])
  );
  const owners = new Map(accounts.users.map((u) => [u.bubbleId, u]));
  const experts = index(source.experts);
  const agencies = index(source.agencies);
  const byUser = references(source.experts, 'User');
  const consultations = references(source.consultations, 'Case');
  return {
    members,
    owners,
    experts,
    agencies,
    byUser,
    consultations,
    rawUsers: index(source.users),
  };
}

function caseCandidate(
  row: LandedRecord,
  links: ReturnType<typeof parties>,
  issue: Report
): CaseCandidate | null {
  const { bubbleId, payload: p } = row;
  const company = ref(p['Client company']);
  const client = ref(p['Client user']);
  if (!links.members.get(company)?.has(client)) {
    issue('case_client_membership_unresolved');
    return null;
  }
  const expertIds = list(p['Expert Profiles']);
  const expertId = expertIds?.[0];
  if (!expertId || expertIds?.length !== 1) {
    issue('case_requires_one_expert');
    return null;
  }
  const expert = links.experts.get(expertId);
  const owner = ref(expert?.User);
  const reverseOwner = links.rawUsers.get(owner)?.['Profile: Expert'];
  if (
    !expert ||
    !links.owners.has(owner) ||
    (reverseOwner && reverseOwner !== expertId) ||
    links.byUser.get(owner)?.size !== 1 ||
    ref(expert['Application: Status']).toLowerCase() !== 'approved'
  ) {
    issue('case_expert_unresolved');
    return null;
  }
  const agencyId = ref(expert.Agency);
  const agencies = list(p.Agencies);
  if (
    !agencies ||
    ref(expert['Expert type']).toLowerCase() !== (agencyId ? 'agency' : 'freelancer') ||
    agencies.length > 1 ||
    (agencies[0] ?? '') !== agencyId ||
    (agencyId && !links.agencies.has(agencyId))
  ) {
    issue('case_agency_pin_unresolved');
    return null;
  }
  const listed = list(p.Consultations);
  const reverse = links.consultations.get(bubbleId) ?? new Set<string>();
  if (listed?.length !== reverse.size || !listed.every((id) => reverse.has(id))) {
    issue('case_consultations_disagree');
    return null;
  }
  const title = toPlainText(ref(p.Title)).text;
  const description = toHtml(ref(p.Description), 'project');
  if (!title || !description.textLength) {
    issue('case_text_missing');
    return null;
  }
  if (description.warnings.length || description.images.length) issue('case_text_review');
  if (p.Support || list(p.Products)?.length !== 0) issue('case_taxonomy_unmapped');
  if (list(p['Guests (Internal)'])?.length !== 0) issue('case_guests_deferred');
  issue(ref(p.Status) ? 'case_status_unmapped' : 'case_status_missing');
  return {
    key: { entity: 'case', bubbleId },
    createdDate: row.createdDate,
    expertBubbleId: expertId,
    companyBubbleId: company,
    agencyBubbleId: agencyId || null,
    title,
    description: description.html,
  };
}

function meetingLinks(source: CaseSource, cases: CaseCandidate[]) {
  return {
    byCase: new Map(cases.map((c) => [c.key.bubbleId, c])),
    rawCases: index(source.cases),
    meetings: index(source.meetings),
    byConsultation: references(source.meetings, '🆕 Consultation'),
    byMeeting: references(source.consultations, '🆕 Meeting'),
  };
}

function checkLifecycleEvidence(p: Payload, meeting: Payload, issue: Report): void {
  // Surface inconsistent evidence without deriving completion or a case activity anchor.
  const actual = meeting['Date: End (Actual)'];
  const legacyActual = p['Date: End (Actual)'];
  const end = instant(actual);
  const legacyEnd = instant(legacyActual);
  if ((actual != null && !end) || (legacyActual != null && !legacyEnd)) {
    issue('invalid_actual_end');
  } else if (end && legacyEnd && end.getTime() !== legacyEnd.getTime()) {
    issue('actual_end_conflict');
  }
  if (!ref(meeting.Status) || !ref(p.Status)) issue('meeting_status_missing');
  else if (meeting.Status !== p.Status) issue('meeting_status_conflict');
  else issue('meeting_status_outcome_unmapped');
  if (!ref(meeting.Type)) issue('meeting_type_missing');
  else issue('meeting_type_unmapped');
}

function meetingCandidate(
  row: LandedRecord,
  links: ReturnType<typeof meetingLinks>,
  issue: Report
): MeetingCandidate | null {
  const p = row.payload;
  const caseId = ref(p.Case);
  const parent = links.byCase.get(caseId);
  if (!parent) {
    issue('consultation_case_unresolved');
    return null;
  }
  const id = ref(p['🆕 Meeting']);
  const meeting = links.meetings.get(id);
  if (!meeting) {
    issue(id ? 'meeting_missing' : 'legacy_consultation_without_meeting');
    return null;
  }
  if (
    links.byMeeting.get(id)?.size !== 1 ||
    links.byConsultation.get(row.bubbleId)?.size !== 1 ||
    meeting['🆕 Consultation'] !== row.bubbleId
  ) {
    issue('meeting_link_ambiguous');
    return null;
  }
  if (
    meeting['🆕 Project Meeting'] ||
    meeting['🗑️ Project'] ||
    meeting['🗑️ Project Request'] ||
    meeting['🗑️ EoI'] ||
    p['🗑️ Project']
  ) {
    issue('mixed_project_context');
    return null;
  }
  if (
    p['Profile: Expert'] !== parent.expertBubbleId ||
    meeting['Profile Expert'] !== parent.expertBubbleId ||
    p['Client company'] !== parent.companyBubbleId ||
    meeting['Client Company'] !== parent.companyBubbleId ||
    p['Client user'] !== links.rawCases.get(caseId)?.['Client user'] ||
    (ref(p.Agency) || null) !== parent.agencyBubbleId ||
    (ref(meeting.Agency) || null) !== parent.agencyBubbleId
  ) {
    issue('meeting_party_mismatch');
    return null;
  }
  const scheduledStart = instant(meeting['Date: Start (Booked)']);
  const scheduledEnd = instant(meeting['Date: End (Booked)']);
  if (!scheduledStart || !scheduledEnd || scheduledStart >= scheduledEnd) {
    issue('invalid_booked_window');
    return null;
  }
  if (
    (p['🗑️ Date: Start (Booked)'] &&
      instant(p['🗑️ Date: Start (Booked)'])?.getTime() !== scheduledStart.getTime()) ||
    (p['🗑️ Date: End (Booked)'] &&
      instant(p['🗑️ Date: End (Booked)'])?.getTime() !== scheduledEnd.getTime())
  ) {
    issue('legacy_window_conflict');
    return null;
  }
  checkLifecycleEvidence(p, meeting, issue);
  return {
    key: { entity: 'meeting', bubbleId: id },
    caseBubbleId: caseId,
    consultationEvidenceId: row.bubbleId,
    scheduledStart,
    scheduledEnd,
  };
}

// Offline age filters only. Keep the two 24h boundaries independent (different clocks
// and different inequalities). Never import the worker or use this as a release gate.
const DAY_MS = 86_400_000;
const CASE_AGE_MS = 30 * DAY_MS; // shared/engagements CASE_INACTIVITY_DAYS
const LOOKBACK_MS = DAY_MS; // shared/meetings/timers LIFECYCLE_LOOKBACK_MS
const JOIN_GRACE_MS = DAY_MS; // api/services/meetings/meeting-liveness MEETING_TOKEN_TTL_AFTER_END_MS

function sweepExposure(cases: CaseCandidate[], meetings: MeetingCandidate[], asOf: Date) {
  const now = asOf.getTime();
  if (!Number.isFinite(now)) throw new Error('invalid_as_of');
  const linked = new Set<string>();
  const possibleLiveGuard = new Set<string>();
  let strandedIfNonterminal = 0;
  for (const m of meetings) {
    linked.add(m.caseBubbleId);
    if (m.scheduledStart.getTime() < now - LOOKBACK_MS) strandedIfNonterminal++;
    if (m.scheduledEnd.getTime() > now - JOIN_GRACE_MS) possibleLiveGuard.add(m.caseBubbleId);
  }

  // Assume original creation on the parent for this screen only. Source status and
  // activity are unresolved, even for a case with no linked meeting candidates.
  let ageEligibleIfOpen = 0;
  let ageUnassessed = 0;
  let ageEligibleWithoutMeetingCandidate = 0;
  let ageEligibleWithPossibleLiveGuard = 0;
  for (const c of cases) {
    const created = c.createdDate.getTime();
    if (!Number.isFinite(created) || created > now) {
      ageUnassessed++;
      continue;
    }
    if (created > now - CASE_AGE_MS) continue;
    ageEligibleIfOpen++;
    if (!linked.has(c.key.bubbleId)) ageEligibleWithoutMeetingCandidate++;
    if (possibleLiveGuard.has(c.key.bubbleId)) ageEligibleWithPossibleLiveGuard++;
  }
  return {
    ageEligibleIfOpen,
    ageUnassessed,
    ageEligibleWithoutMeetingCandidate,
    ageEligibleWithPossibleLiveGuard,
    strandedIfNonterminal,
    inWindowIfNonterminal: meetings.length - strandedIfNonterminal,
  };
}

/** BAL-428: one candidate per linked meeting, never one insert per consultation.
 * A candidate is a reconciled source link only. No historical writer or status mapping is assumed. */
export function planCases(
  source: CaseSource,
  excludedEmails: ReadonlySet<string>,
  asOf?: Date
): CasePlan {
  const issues = new Map<string, number>();
  const report: Report = (reason) => {
    issues.set(reason, (issues.get(reason) ?? 0) + 1);
  };
  const links = parties(source, excludedEmails);
  const cases = source.cases.flatMap((row) => caseCandidate(row, links, report) ?? []);
  const graph = meetingLinks(source, cases);
  const meetings = source.consultations.flatMap(
    (row) => meetingCandidate(row, graph, report) ?? []
  );
  const matched = new Set(meetings.map((m) => m.key.bubbleId));
  for (const { bubbleId, payload } of source.meetings) {
    if (matched.has(bubbleId)) continue;
    if (
      payload['🆕 Project Meeting'] &&
      !payload['🆕 Consultation'] &&
      !graph.byMeeting.has(bubbleId)
    )
      report('project_meeting_out_of_scope');
    else report('meeting_unmatched');
  }
  const summary = {
    casesRead: source.cases.length,
    consultationsRead: source.consultations.length,
    meetingsRead: source.meetings.length,
    caseCandidates: cases.length,
    meetingCandidates: meetings.length,
    unmatchedConsultations: source.consultations.length - meetings.length,
    unmatchedMeetings: source.meetings.length - matched.size,
    sweepExposure: asOf ? sweepExposure(cases, meetings, asOf) : null,
    issues: Object.fromEntries(issues),
  };
  return { cases, meetings, summary };
}
