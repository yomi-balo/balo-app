import { describe, expect, it } from 'vitest';

/**
 * INVARIANT (integration, real Postgres) — THE DELIVERING EXPERT HOLDS ONLY WHILE A MEMBER.
 *
 * When `engagements.delivering_agency_id` is set, the delivering expert keeps their act rights,
 * expert-side visibility, list presence and notices only while they hold a LIVE `agency_members`
 * row in that agency. The profile's `agency_id` link survives their departure, so every reader
 * has to read the membership, not the link. With no pin the identity rule applies unchanged.
 *
 * One fixture, every reader through its production entry point:
 *
 *   · act: `hasEngagementCapability` for `host_meetings`, `manage_engagement` and `log_time`;
 *   · visibility: `authorizeSessionExpertVisibility`;
 *   · the five lists: cases index (open list and counts), projects portfolio, "your move" action
 *     items, the expert calendar and the settings work-in-flight counts;
 *   · notices: `resolveContext` hydration, then `departedExpertRerouteTargets` run against the
 *     real `notificationRules`, for engagement events and for the missed call, whose engagement
 *     comes from the credit session row;
 *   · Call now: `resolveCallee` for a client caller.
 *
 * The party graph's own case and project are created while the profile is still unlinked, so they
 * carry no pin. They ride in the same fixture as the control: after the departure they must still
 * be held, listed and counted.
 *
 * Only `@balo/db` is real; nothing is mocked.
 */

import { randomUUID } from 'node:crypto';
import {
  actionItemsRepository,
  agencies,
  agencyMembers,
  and,
  caseEngagementsRepository,
  casesIndexRepository,
  creditSessionsRepository,
  creditWallets,
  db,
  eq,
  expertProfiles,
  expertsRepository,
  meetingsRepository,
  projectEngagementsRepository,
  usersRepository,
} from '@balo/db';
import { ENGAGEMENT_CAPABILITIES } from '@balo/shared/authz';
import { seedBookingParties } from '../test/fixtures/booking-graph.js';
import { hasEngagementCapability } from '../services/meetings/authorize-engagement-host.js';
import { resolveContext } from '../notifications/engine/resolver.js';
import { departedExpertRerouteTargets } from '../notifications/engine/dispatcher.js';
import {
  notificationRules,
  type NotificationRule,
  type RuleContext,
} from '../notifications/engine/rules.js';
import { authorizeSessionExpertVisibility } from '../services/credit-session/authorize-session-expert-visibility.js';
import { resolveCallee } from '../services/call-now/resolve-callee.js';

const EXPERT_RATE_MINOR_PER_MINUTE = 500;
const FUNDED_BALANCE_MINOR = 5_000_000;
const ESTIMATED_MINUTES = 15;
const HOUR_MS = 3_600_000;
const LIST_PAGE_SIZE = 50;

type ExpertRole = 'expert' | 'admin';

interface AgencyPeople {
  readonly agencyId: string;
  readonly ownerId: string;
  readonly adminId: string;
}

async function seedUser(label: string): Promise<string> {
  const marker = randomUUID();
  const user = await usersRepository.create({
    workosId: `standing_${label}_${marker}`,
    email: `standing-${label}-${marker}@test.local`,
    firstName: label,
    lastName: 'Person',
  });
  return user.id;
}

async function seedAgency(label: string): Promise<AgencyPeople> {
  const [agency] = await db
    .insert(agencies)
    .values({ name: `Standing agency ${label} ${randomUUID()}` })
    .returning({ id: agencies.id });
  if (agency === undefined) {
    throw new Error('fixture: agency insert returned no row');
  }
  const ownerId = await seedUser(`${label}-owner`);
  const adminId = await seedUser(`${label}-admin`);
  await db.insert(agencyMembers).values([
    { agencyId: agency.id, userId: ownerId, role: 'owner' },
    { agencyId: agency.id, userId: adminId, role: 'admin' },
  ]);
  return { agencyId: agency.id, ownerId, adminId };
}

interface Scenario {
  readonly agency: AgencyPeople;
  readonly companyId: string;
  readonly clientUserId: string;
  readonly expertProfileId: string;
  readonly expertUserId: string;
  /** Pinned to the agency while the expert is a member of it. */
  readonly pinnedCaseId: string;
  readonly pinnedProjectId: string;
  readonly pinnedMeetingId: string;
  readonly sessionId: string;
  /** Created while the profile was unlinked: no pin. */
  readonly controlCaseId: string;
  readonly controlProjectId: string;
  readonly controlMeetingId: string;
}

/** One scheduled meeting on a case; the repository writes the expert's consultation with it. */
async function seedCaseMeeting(caseId: string, offsetHours: number): Promise<string> {
  const start = new Date(Date.now() + offsetHours * HOUR_MS);
  const end = new Date(start.getTime() + HOUR_MS);
  const { meeting } = await meetingsRepository.create({
    scheduledStart: start,
    scheduledEnd: end,
    contexts: [{ contextType: 'case', contextId: caseId }],
  });
  return meeting.id;
}

async function seedExpertAction(
  engagementId: string,
  createdByUserId: string,
  body: string
): Promise<void> {
  await actionItemsRepository.createManual({
    engagementId,
    userId: createdByUserId,
    body,
    assigneeParty: 'expert',
  });
}

/**
 * An expert who is a live member of agency A (as `expertRole`), with work pinned to A and a
 * NULL-pin control, all on one profile. `depart` removes the membership and leaves the link.
 */
async function seedDeliveringExpert(expertRole: ExpertRole): Promise<Scenario> {
  const parties = await seedBookingParties();
  const agency = await seedAgency('a');
  const profile = await expertsRepository.findProfileById(parties.expertProfileId);
  if (profile === undefined) {
    throw new Error('fixture: the booking graph has no expert profile');
  }

  await db
    .update(expertProfiles)
    .set({ rateCents: EXPERT_RATE_MINOR_PER_MINUTE })
    .where(eq(expertProfiles.id, parties.expertProfileId));

  const controlMeetingId = await seedCaseMeeting(parties.caseEngagementId, 3);
  await seedExpertAction(parties.projectEngagementId, parties.memberUserId, 'Control item');

  await db
    .insert(agencyMembers)
    .values({ agencyId: agency.agencyId, userId: profile.userId, role: expertRole });
  await expertsRepository.linkAgency(parties.expertProfileId, agency.agencyId);

  const caseRow = await caseEngagementsRepository.create({
    companyId: parties.companyId,
    expertProfileId: parties.expertProfileId,
    title: 'Pinned case',
    description: '<p>Pinned to the agency.</p>',
  });
  const project = await projectEngagementsRepository.create({
    companyId: parties.companyId,
    expertProfileId: parties.expertProfileId,
    pricingMethod: 'fixed',
    priceCents: 500_000,
  });
  if (caseRow.deliveringAgencyId !== agency.agencyId) {
    throw new Error('fixture: the case was not pinned to the agency');
  }
  await seedExpertAction(project.id, parties.memberUserId, 'Pinned item');
  const pinnedMeetingId = await seedCaseMeeting(caseRow.id, 2);

  const [wallet] = await db
    .insert(creditWallets)
    .values({ companyId: parties.companyId, balanceMinor: FUNDED_BALANCE_MINOR })
    .returning({ id: creditWallets.id });
  if (wallet === undefined) {
    throw new Error('fixture: wallet insert returned no row');
  }
  const opened = await creditSessionsRepository.open({
    walletId: wallet.id,
    companyId: parties.companyId,
    expertProfileId: parties.expertProfileId,
    initiatingMemberId: parties.memberUserId,
    estimatedMinutes: ESTIMATED_MINUTES,
    engagementId: caseRow.id,
  });
  if (!opened.ok) {
    throw new Error(`fixture: session open refused (${opened.code})`);
  }

  return {
    agency,
    companyId: parties.companyId,
    clientUserId: parties.memberUserId,
    expertProfileId: parties.expertProfileId,
    expertUserId: profile.userId,
    pinnedCaseId: caseRow.id,
    pinnedProjectId: project.id,
    pinnedMeetingId,
    sessionId: opened.session.id,
    controlCaseId: parties.caseEngagementId,
    controlProjectId: parties.projectEngagementId,
    controlMeetingId,
  };
}

/** Soft-deletes the expert's membership. The profile's `agency_id` link stays in place. */
async function depart(s: Scenario): Promise<void> {
  const ended = await db
    .update(agencyMembers)
    .set({ deletedAt: new Date() })
    .where(
      and(eq(agencyMembers.agencyId, s.agency.agencyId), eq(agencyMembers.userId, s.expertUserId))
    )
    .returning({ id: agencyMembers.id });
  if (ended.length !== 1) {
    throw new Error('fixture: the expert had no live membership to end');
  }
  const profile = await expertsRepository.findProfileById(s.expertProfileId);
  if (profile?.agencyId !== s.agency.agencyId) {
    throw new Error('fixture: the departure must leave the profile linked to the agency');
  }
}

interface Grants {
  readonly host: boolean;
  readonly manage: boolean;
  readonly logTime: boolean;
}

const ALL_GRANTED: Grants = { host: true, manage: true, logTime: true };
const NONE_GRANTED: Grants = { host: false, manage: false, logTime: false };
const OVERSIGHT_ONLY: Grants = { host: true, manage: true, logTime: false };

type ActSubject =
  | { readonly contextType: 'case'; readonly contextId: string }
  | { readonly contextType: 'project_kickoff'; readonly contextId: string };

async function grantsFor(userId: string, subject: ActSubject): Promise<Grants> {
  const actor = { id: userId };
  const host = await hasEngagementCapability(actor, ENGAGEMENT_CAPABILITIES.HOST_MEETINGS, subject);
  const manage = await hasEngagementCapability(
    actor,
    ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT,
    subject
  );
  const logTime = await hasEngagementCapability(actor, ENGAGEMENT_CAPABILITIES.LOG_TIME, subject);
  return { host, manage, logTime };
}

const pinnedCase = (s: Scenario): ActSubject => ({
  contextType: 'case',
  contextId: s.pinnedCaseId,
});
const pinnedProject = (s: Scenario): ActSubject => ({
  contextType: 'project_kickoff',
  contextId: s.pinnedProjectId,
});
const controlCase = (s: Scenario): ActSubject => ({
  contextType: 'case',
  contextId: s.controlCaseId,
});
const controlProject = (s: Scenario): ActSubject => ({
  contextType: 'project_kickoff',
  contextId: s.controlProjectId,
});

async function sessionVisibility(
  s: Scenario,
  userId: string
): Promise<{ ok: true } | { ok: false; code: string }> {
  const result = await authorizeSessionExpertVisibility({ sessionId: s.sessionId, userId });
  return result.ok ? { ok: true } : { ok: false, code: result.code };
}

interface ListedState {
  readonly openCaseIds: string[];
  readonly caseCounts: { open: number; resolved: number };
  readonly projectIds: string[];
  readonly actionItemEngagementIds: string[];
  readonly calendarMeetingIds: string[];
  readonly workInFlight: { upcomingConsultations: number; activeProjects: number };
}

async function listedState(s: Scenario): Promise<ListedState> {
  const scope = {
    side: 'expert',
    expertProfileId: s.expertProfileId,
    viewerUserId: s.expertUserId,
  } as const;
  const openCases = await casesIndexRepository.listOpenCases(scope, { limit: LIST_PAGE_SIZE });
  const caseCounts = await casesIndexRepository.countCasesForScope(scope);
  const portfolio = await projectEngagementsRepository.listPortfolio({
    expertProfileId: s.expertProfileId,
  });
  const actionItemRows = await actionItemsRepository.listOpenAssignedToExpert(s.expertProfileId);
  const calendar = await meetingsRepository.listCalendarForExpert({
    expertProfileId: s.expertProfileId,
    rangeStart: new Date(Date.now() - HOUR_MS),
    rangeEnd: new Date(Date.now() + 7 * 24 * HOUR_MS),
  });
  const workInFlight = await expertsRepository.countWorkInFlight(s.expertProfileId, new Date());
  return {
    openCaseIds: openCases.rows.map((row) => row.engagementId),
    caseCounts: { open: caseCounts.open, resolved: caseCounts.resolved },
    projectIds: portfolio.map((row) => row.id),
    actionItemEngagementIds: actionItemRows.map((row) => row.engagementId),
    calendarMeetingIds: calendar.map((row) => row.meetingId),
    workInFlight,
  };
}

function sorted(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => a.localeCompare(b));
}

/** Everything the expert would see while they stand as the delivering expert. */
function expectListedEverywhere(s: Scenario, state: ListedState): void {
  expect(sorted(state.openCaseIds)).toEqual(sorted([s.pinnedCaseId, s.controlCaseId]));
  expect(state.caseCounts).toEqual({ open: 2, resolved: 0 });
  expect(sorted(state.projectIds)).toEqual(sorted([s.pinnedProjectId, s.controlProjectId]));
  expect(sorted(state.actionItemEngagementIds)).toEqual(
    sorted([s.pinnedProjectId, s.controlProjectId])
  );
  expect(sorted(state.calendarMeetingIds)).toEqual(sorted([s.pinnedMeetingId, s.controlMeetingId]));
  expect(state.workInFlight).toEqual({ upcomingConsultations: 2, activeProjects: 2 });
}

/** After the departure only the NULL-pin control remains in each of the five lists. */
function expectOnlyControlListed(s: Scenario, state: ListedState): void {
  expect(state.openCaseIds).toEqual([s.controlCaseId]);
  expect(state.caseCounts).toEqual({ open: 1, resolved: 0 });
  expect(state.projectIds).toEqual([s.controlProjectId]);
  expect(state.actionItemEngagementIds).toEqual([s.controlProjectId]);
  expect(state.calendarMeetingIds).toEqual([s.controlMeetingId]);
  expect(state.workInFlight).toEqual({ upcomingConsultations: 1, activeProjects: 1 });
}

function expertRules(event: string): NotificationRule[] {
  return (notificationRules[event] ?? []).filter((rule) => rule.recipient === 'expert');
}

async function noticeContext(s: Scenario, event: string): Promise<RuleContext> {
  return resolveContext(event, {
    correlationId: `${s.pinnedProjectId}:${event}`,
    engagementId: s.pinnedProjectId,
    expertProfileId: s.expertProfileId,
  });
}

const NOTICE_EVENTS = ['engagement.accepted', 'engagement.cancelled'] as const;

describe('the delivering expert holds only while a member', () => {
  describe('case 1: a member, before any departure', () => {
    it('holds all three tokens, is visible, is listed everywhere and is not rerouted', async () => {
      const s = await seedDeliveringExpert('expert');

      expect(await grantsFor(s.expertUserId, pinnedCase(s))).toEqual(ALL_GRANTED);
      expect(await grantsFor(s.expertUserId, pinnedProject(s))).toEqual(ALL_GRANTED);
      expect(await sessionVisibility(s, s.expertUserId)).toEqual({ ok: true });
      expectListedEverywhere(s, await listedState(s));

      for (const event of NOTICE_EVENTS) {
        const context = await noticeContext(s, event);
        expect(context.data.deliveringExpertDeparted).toBeUndefined();
        for (const rule of expertRules(event)) {
          expect(departedExpertRerouteTargets(rule, context)).toBeNull();
        }
      }
    });

    it('rings the delivering expert for a client caller (Call now)', async () => {
      const s = await seedDeliveringExpert('expert');
      const caseRow = await caseEngagementsRepository.findByEngagementId(s.pinnedCaseId);
      if (caseRow === undefined) {
        throw new Error('fixture: the pinned case is missing');
      }

      const callee = await resolveCallee({
        side: 'client',
        caseRow,
        callerUserId: s.clientUserId,
        expertSettings: { userId: s.expertUserId, timezone: 'UTC' },
      });

      expect(callee).toEqual({ ok: true, userId: s.expertUserId, timeZone: 'UTC' });
    });
  });

  describe('case 2: after the membership ends', () => {
    it.each<ExpertRole>(['expert', 'admin'])(
      'refuses all three tokens, denies visibility and drops every list for a former %s',
      async (expertRole) => {
        const s = await seedDeliveringExpert(expertRole);
        await depart(s);

        expect(await grantsFor(s.expertUserId, pinnedCase(s))).toEqual(NONE_GRANTED);
        expect(await grantsFor(s.expertUserId, pinnedProject(s))).toEqual(NONE_GRANTED);
        expect(await sessionVisibility(s, s.expertUserId)).toEqual({
          ok: false,
          code: 'forbidden',
        });
        expectOnlyControlListed(s, await listedState(s));
      }
    );

    it('rings no one for a client caller, and does not fall back to the agency admins', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);
      const caseRow = await caseEngagementsRepository.findByEngagementId(s.pinnedCaseId);
      if (caseRow === undefined) {
        throw new Error('fixture: the pinned case is missing');
      }

      const callee = await resolveCallee({
        side: 'client',
        caseRow,
        callerUserId: s.clientUserId,
        expertSettings: { userId: s.expertUserId, timezone: 'UTC' },
      });

      expect(callee).toEqual({ ok: false, reason: 'departed' });
    });
  });

  describe('case 3: after the membership ends, notices', () => {
    it('sends the expert email of engagement.accepted to exactly the owner and the admin', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);

      const context = await noticeContext(s, 'engagement.accepted');
      expect(context.data.deliveringExpertDeparted).toBe(true);

      const rule = expertRules('engagement.accepted').find(
        (candidate) =>
          candidate.channel === 'email' && candidate.template === 'engagement-accepted-expert'
      );
      if (rule === undefined) {
        throw new Error('the engagement.accepted expert email rule is missing');
      }
      const targets = departedExpertRerouteTargets(rule, context);
      expect(targets === null ? null : sorted(targets)).toEqual(
        sorted([s.agency.ownerId, s.agency.adminId])
      );
    });

    it('reroutes every expert rule of engagement.accepted, never to the departed expert', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);
      const context = await noticeContext(s, 'engagement.accepted');

      const rules = expertRules('engagement.accepted');
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) {
        const targets = departedExpertRerouteTargets(rule, context);
        expect(targets === null ? null : sorted(targets)).toEqual(
          sorted([s.agency.ownerId, s.agency.adminId])
        );
      }
    });

    it('does not double-notify on engagement.cancelled: the expert rules drop out and the agency rule covers both', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);

      const context = await noticeContext(s, 'engagement.cancelled');

      expect(context.data.deliveringExpertDeparted).toBe(true);
      expect(sorted(context.data.deliveringAgencyAdminUserIds as string[])).toEqual(
        sorted([s.agency.ownerId, s.agency.adminId])
      );
      const rules = expertRules('engagement.cancelled');
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(departedExpertRerouteTargets(rule, context)).toEqual([]);
      }
    });
  });

  describe('case 3b: after the membership ends, a missed call', () => {
    it('reroutes the expert rules of session.missed_call through the engagement the session carries', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);
      const session = await creditSessionsRepository.findById(s.sessionId);
      if (session?.engagementId !== s.pinnedCaseId) {
        throw new Error('fixture: the session must carry the pinned case');
      }

      const context = await resolveContext('session.missed_call', {
        correlationId: `${s.sessionId}:missed_call`,
        sessionId: s.sessionId,
        meetingId: s.pinnedMeetingId,
        companyId: s.companyId,
        expertProfileId: s.expertProfileId,
        engagementId: session.engagementId,
      });

      expect(context.data.deliveringExpertDeparted).toBe(true);
      const rules = expertRules('session.missed_call');
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) {
        const targets = departedExpertRerouteTargets(rule, context);
        expect(targets === null ? null : sorted(targets)).toEqual(
          sorted([s.agency.ownerId, s.agency.adminId])
        );
      }
    });
  });

  describe('case 4: the agency owner and admin', () => {
    it('keep host_meetings and manage_engagement before and after, and nobody holds log_time once the expert has left', async () => {
      const s = await seedDeliveringExpert('expert');

      for (const userId of [s.agency.ownerId, s.agency.adminId]) {
        expect(await grantsFor(userId, pinnedCase(s))).toEqual(OVERSIGHT_ONLY);
        expect(await grantsFor(userId, pinnedProject(s))).toEqual(OVERSIGHT_ONLY);
        expect(await sessionVisibility(s, userId)).toEqual({ ok: true });
      }

      await depart(s);

      for (const userId of [s.agency.ownerId, s.agency.adminId]) {
        expect(await grantsFor(userId, pinnedCase(s))).toEqual(OVERSIGHT_ONLY);
        expect(await grantsFor(userId, pinnedProject(s))).toEqual(OVERSIGHT_ONLY);
        expect(await sessionVisibility(s, userId)).toEqual({ ok: true });
      }
      for (const userId of [s.expertUserId, s.agency.ownerId, s.agency.adminId, s.clientUserId]) {
        expect((await grantsFor(userId, pinnedCase(s))).logTime).toBe(false);
        expect((await grantsFor(userId, pinnedProject(s))).logTime).toBe(false);
      }
    });
  });

  describe('case 5: an agency admin who is the delivering expert, no departure', () => {
    it('is unaffected: holds all three tokens, is visible and is listed everywhere', async () => {
      const s = await seedDeliveringExpert('admin');

      expect(await grantsFor(s.expertUserId, pinnedCase(s))).toEqual(ALL_GRANTED);
      expect(await grantsFor(s.expertUserId, pinnedProject(s))).toEqual(ALL_GRANTED);
      expect(await sessionVisibility(s, s.expertUserId)).toEqual({ ok: true });
      expectListedEverywhere(s, await listedState(s));
    });
  });

  describe('case 6: the NULL-pin control, after the departure', () => {
    it('still holds all three tokens and is still listed in the cases index', async () => {
      const s = await seedDeliveringExpert('expert');
      const control = await caseEngagementsRepository.findByEngagementId(s.controlCaseId);
      expect(control?.deliveringAgencyId).toBeNull();

      await depart(s);

      expect(await grantsFor(s.expertUserId, controlCase(s))).toEqual(ALL_GRANTED);
      expect(await grantsFor(s.expertUserId, controlProject(s))).toEqual(ALL_GRANTED);
      const state = await listedState(s);
      expect(state.openCaseIds).toContain(s.controlCaseId);
      expect(state.caseCounts.open).toBe(1);
    });

    it('does not reroute the notices of an unpinned engagement', async () => {
      const s = await seedDeliveringExpert('expert');
      await depart(s);

      const context = await resolveContext('engagement.accepted', {
        correlationId: `${s.controlProjectId}:accepted`,
        engagementId: s.controlProjectId,
        expertProfileId: s.expertProfileId,
      });

      expect(context.data.deliveringExpertDeparted).toBeUndefined();
      for (const rule of expertRules('engagement.accepted')) {
        expect(departedExpertRerouteTargets(rule, context)).toBeNull();
      }
    });
  });
});
