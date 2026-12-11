import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { deliveringExpertStanding } from '@balo/shared/authz';
import type { MeetingContextTypeWithHolder } from '@balo/shared/meetings';
import { db } from '../../client';
import {
  agencyMembers,
  engagements,
  meetingContexts,
  meetingContextTypeEnum,
  meetings,
  type MeetingContextType,
} from '../../schema';
import {
  actionItemFactory,
  agencyFactory,
  agencyMemberFactory,
  caseEngagementFactory,
  engagementFactory,
  expertDraftFactory,
  meetingFactory,
  userFactory,
} from '../../test/factories';
import { actionItemsRepository } from '../action-items';
import { casesIndexRepository, type CasesIndexScope } from '../cases-index';
import { expertsRepository } from '../experts';
import { classifyCalendarContextIds, meetingsRepository } from '../meetings';
import { projectEngagementsRepository } from '../project-engagements';
import {
  deliveringExpertStandsInPinnedAgency,
  ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES,
  meetingHasNoDepartedEngagement,
} from './delivering-expert-standing';

/**
 * The SQL twin of `deliveringExpertStanding` (BAL-687, ADR-1046 §2), and the five list reads
 * that share it. The twin is evaluated by Postgres and compared with the pure rule evaluated
 * in JS over the same facts, so a change to either definition fails here.
 *
 * Every "absent" assertion is paired with a control that IS present, so a predicate that
 * filters everything cannot pass vacuously.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

type AgencyRole = 'owner' | 'admin' | 'expert';

/** How the delivering expert relates to the agency the engagement pins. */
type Relation =
  | { kind: 'no_pin' }
  | { kind: 'live'; role: AgencyRole }
  | { kind: 'soft_removed' }
  | { kind: 'never_member' }
  | { kind: 'member_of_another_agency_only' }
  | { kind: 'only_someone_else_is_a_member' };

const RELATIONS: readonly Relation[] = [
  { kind: 'no_pin' },
  { kind: 'live', role: 'expert' },
  { kind: 'live', role: 'admin' },
  { kind: 'live', role: 'owner' },
  { kind: 'soft_removed' },
  { kind: 'never_member' },
  { kind: 'member_of_another_agency_only' },
  { kind: 'only_someone_else_is_a_member' },
];

interface SeededDelivery {
  readonly engagementId: string;
  readonly expertProfileId: string;
  readonly expertUserId: string;
  readonly agencyId: string | null;
  /** The delivering expert's LIVE role in the pin, as the production membership read yields it. */
  readonly liveRole: AgencyRole | null;
}

async function seedCaseDelivery(relation: Relation): Promise<SeededDelivery> {
  const expert = await expertDraftFactory();
  const pinned = relation.kind === 'no_pin' ? null : await agencyFactory();

  let liveRole: AgencyRole | null = null;
  if (pinned !== null) {
    if (relation.kind === 'live') {
      await agencyMemberFactory({
        agencyId: pinned.id,
        userId: expert.userId,
        role: relation.role,
      });
      liveRole = relation.role;
    } else if (relation.kind === 'soft_removed') {
      await agencyMemberFactory({
        agencyId: pinned.id,
        userId: expert.userId,
        deletedAt: new Date(),
      });
    } else if (relation.kind === 'member_of_another_agency_only') {
      const other = await agencyFactory();
      await agencyMemberFactory({ agencyId: other.id, userId: expert.userId });
    } else if (relation.kind === 'only_someone_else_is_a_member') {
      const colleague = await userFactory();
      await agencyMemberFactory({ agencyId: pinned.id, userId: colleague.id, role: 'owner' });
    }
  }

  const { engagement } = await caseEngagementFactory({
    expertProfileId: expert.id,
    values: { deliveringAgencyId: pinned?.id ?? null },
  });
  return {
    engagementId: engagement.id,
    expertProfileId: expert.id,
    expertUserId: expert.userId,
    agencyId: pinned?.id ?? null,
    liveRole,
  };
}

async function sqlStands(engagementId: string): Promise<boolean | undefined> {
  const [row] = await db
    .select({ stands: sql<boolean>`${deliveringExpertStandsInPinnedAgency(engagements)}` })
    .from(engagements)
    .where(eq(engagements.id, engagementId));
  return row?.stands;
}

/** The pure rule, fed the same facts, for the delivering expert themself. */
function ruleStands(delivery: SeededDelivery): boolean {
  return (
    deliveringExpertStanding({
      deliveringUserId: delivery.expertUserId,
      actorUserId: delivery.expertUserId,
      agencyId: delivery.agencyId,
      actorAgencyRole: delivery.liveRole,
    }) !== 'membership_ended'
  );
}

/** Soft-deletes the delivering expert's membership and leaves the profile link in place. */
async function depart(delivery: SeededDelivery): Promise<void> {
  if (delivery.agencyId === null) throw new Error('depart() needs a pinned delivery');
  const departed = await db
    .update(agencyMembers)
    .set({ deletedAt: new Date() })
    .where(eq(agencyMembers.userId, delivery.expertUserId))
    .returning({ id: agencyMembers.id });
  expect(departed).toHaveLength(1);
}

describe('deliveringExpertStandsInPinnedAgency — parity with deliveringExpertStanding', () => {
  it('covers both outcomes across the relations', () => {
    expect(RELATIONS).toHaveLength(8);
  });

  it.each(RELATIONS)('%o: SQL agrees with the pure rule', async (relation) => {
    const delivery = await seedCaseDelivery(relation);

    const fromSql = await sqlStands(delivery.engagementId);

    expect(fromSql).toBe(ruleStands(delivery));
  });

  it('is true for no pin and for a live member of any role, false for every other relation', async () => {
    const outcomes = await Promise.all(
      RELATIONS.map(async (relation) => {
        const delivery = await seedCaseDelivery(relation);
        return [relation.kind, await sqlStands(delivery.engagementId)] as const;
      })
    );

    expect(outcomes.filter(([, stands]) => stands === true).map(([kind]) => kind)).toEqual([
      'no_pin',
      'live',
      'live',
      'live',
    ]);
    expect(outcomes.filter(([, stands]) => stands === false)).toHaveLength(4);
  });

  it("keys on the engagement's pin, not the profile's current agency link", async () => {
    const pinned = await agencyFactory();
    const current = await agencyFactory();
    const expert = await expertDraftFactory();
    await agencyMemberFactory({ agencyId: current.id, userId: expert.userId });
    await expertsRepository.linkAgency(expert.id, current.id);
    const { engagement } = await caseEngagementFactory({
      expertProfileId: expert.id,
      values: { deliveringAgencyId: pinned.id },
    });

    expect(await sqlStands(engagement.id)).toBe(false);
  });
});

/** One meeting carrying exactly the given context rows. */
async function seedMeeting(
  contexts: readonly { contextType: MeetingContextType; contextId: string | null }[]
): Promise<string> {
  const { meeting } = await meetingFactory({ contexts: [...contexts] });
  return meeting.id;
}

async function sqlMeetingClear(meetingId: string): Promise<boolean | undefined> {
  const [row] = await db
    .select({ clear: sql<boolean>`${meetingHasNoDepartedEngagement(meetings.id)}` })
    .from(meetings)
    .where(eq(meetings.id, meetingId));
  return row?.clear;
}

describe('meetingHasNoDepartedEngagement', () => {
  it('names exactly the engagement-grain labels that classifyCalendarContextIds does', () => {
    const labelsWithHolder = meetingContextTypeEnum.enumValues.filter(
      (label): label is MeetingContextTypeWithHolder => label !== 'admin'
    );
    const classifiedAsEngagement = labelsWithHolder.filter(
      (contextType) =>
        classifyCalendarContextIds([
          {
            meetingId: 'm',
            scheduledStart: new Date(0),
            scheduledEnd: new Date(0),
            status: 'scheduled',
            contextType,
            contextId: 'c',
            roomReady: false,
          },
        ]).engagementIds.size === 1
    );

    expect(labelsWithHolder).toHaveLength(7);
    expect([...classifiedAsEngagement].sort()).toEqual(
      [...ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES].sort()
    );
  });

  it.each(ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES)(
    'drops a %s meeting whose engagement departed, and keeps it while the expert stands',
    async (contextType) => {
      const standing = await seedCaseDelivery({ kind: 'live', role: 'expert' });
      const departed = await seedCaseDelivery({ kind: 'soft_removed' });

      const standingMeeting = await seedMeeting([
        { contextType, contextId: standing.engagementId },
      ]);
      const departedMeeting = await seedMeeting([
        { contextType, contextId: departed.engagementId },
      ]);

      expect(await sqlMeetingClear(standingMeeting)).toBe(true);
      expect(await sqlMeetingClear(departedMeeting)).toBe(false);
    }
  );

  it('keeps a meeting with no engagement-grain context: request-grain and admin', async () => {
    const departed = await seedCaseDelivery({ kind: 'soft_removed' });

    // `request_interaction` is keyed on the LABEL: even a context id that happens to name a
    // departed engagement is left alone, because the label says it is not an engagement.
    const requestGrain = await seedMeeting([
      { contextType: 'request_interaction', contextId: departed.engagementId },
    ]);
    const discovery = await seedMeeting([
      { contextType: 'project_discovery', contextId: departed.engagementId },
    ]);
    const adminOnly = await seedMeeting([{ contextType: 'admin', contextId: null }]);
    const unknownEngagement = await seedMeeting([{ contextType: 'case', contextId: randomUUID() }]);

    expect(await sqlMeetingClear(requestGrain)).toBe(true);
    expect(await sqlMeetingClear(discovery)).toBe(true);
    expect(await sqlMeetingClear(adminOnly)).toBe(true);
    expect(await sqlMeetingClear(unknownEngagement)).toBe(true);
  });

  it('drops the whole meeting when ANY of its engagement contexts departed', async () => {
    const standing = await seedCaseDelivery({ kind: 'live', role: 'expert' });
    const departed = await seedCaseDelivery({ kind: 'soft_removed' });

    const mixed = await seedMeeting([
      { contextType: 'case', contextId: standing.engagementId },
      { contextType: 'project_kickoff', contextId: departed.engagementId },
    ]);

    expect(await sqlMeetingClear(mixed)).toBe(false);
  });

  it('ignores a soft-deleted context row and a soft-deleted engagement', async () => {
    const departed = await seedCaseDelivery({ kind: 'soft_removed' });
    const contextDeleted = await seedMeeting([
      { contextType: 'case', contextId: departed.engagementId },
    ]);
    await db
      .update(meetingContexts)
      .set({ deletedAt: new Date() })
      .where(eq(meetingContexts.meetingId, contextDeleted));

    const engagementDeleted = await seedCaseDelivery({ kind: 'soft_removed' });
    const meetingOnDeletedEngagement = await seedMeeting([
      { contextType: 'case', contextId: engagementDeleted.engagementId },
    ]);
    await db
      .update(engagements)
      .set({ deletedAt: new Date() })
      .where(eq(engagements.id, engagementDeleted.engagementId));

    const control = await seedMeeting([{ contextType: 'case', contextId: departed.engagementId }]);

    expect(await sqlMeetingClear(contextDeleted)).toBe(true);
    expect(await sqlMeetingClear(meetingOnDeletedEngagement)).toBe(true);
    expect(await sqlMeetingClear(control)).toBe(false);
  });

  it('is true for a meeting with no context rows at all', async () => {
    const { meeting } = await meetingFactory({ contexts: [] });

    expect(await sqlMeetingClear(meeting.id)).toBe(true);
  });
});

/**
 * The five reads. One expert is pinned to agency A through a case, a project, an open action
 * item and a confirmed case meeting; a control expert with NO pin has the same set. Before the
 * departure every read lists the pinned work; after it, none does, while the no-pin control
 * is unchanged.
 */
interface WorkSet {
  readonly delivery: SeededDelivery;
  readonly caseId: string;
  readonly projectId: string;
  readonly actionItemId: string;
  readonly meetingId: string;
}

async function seedWorkSet(relation: Relation): Promise<WorkSet> {
  const delivery = await seedCaseDelivery(relation);
  const { engagement: project } = await engagementFactory({
    expertProfileId: delivery.expertProfileId,
    values: { deliveringAgencyId: delivery.agencyId },
  });
  const { actionItem } = await actionItemFactory({
    engagementId: delivery.engagementId,
    values: { assigneeParty: 'expert' },
  });
  const start = Date.now() + 2 * HOUR_MS;
  const { meeting } = await meetingsRepository.create({
    scheduledStart: new Date(start),
    scheduledEnd: new Date(start + HOUR_MS),
    contexts: [{ contextType: 'case', contextId: delivery.engagementId }],
  });
  return {
    delivery,
    caseId: delivery.engagementId,
    projectId: project.id,
    actionItemId: actionItem.id,
    meetingId: meeting.id,
  };
}

interface ReadResults {
  readonly openCaseIds: string[];
  readonly caseCounts: { open: number; resolved: number };
  readonly portfolioIds: string[];
  readonly actionItemIds: string[];
  readonly calendarMeetingIds: string[];
  readonly workInFlight: { upcomingConsultations: number; activeProjects: number };
}

async function readAll(work: WorkSet): Promise<ReadResults> {
  const { expertProfileId, expertUserId } = work.delivery;
  const scope: CasesIndexScope = { side: 'expert', expertProfileId, viewerUserId: expertUserId };
  const [open, caseCounts, portfolio, items, calendar, workInFlight] = await Promise.all([
    casesIndexRepository.listOpenCases(scope, { limit: 50 }),
    casesIndexRepository.countCasesForScope(scope),
    projectEngagementsRepository.listPortfolio({ expertProfileId }),
    actionItemsRepository.listOpenAssignedToExpert(expertProfileId),
    meetingsRepository.listCalendarForExpert({
      expertProfileId,
      rangeStart: new Date(Date.now() - HOUR_MS),
      rangeEnd: new Date(Date.now() + 7 * DAY_MS),
    }),
    expertsRepository.countWorkInFlight(expertProfileId, new Date()),
  ]);
  return {
    openCaseIds: open.rows.map((row) => row.engagementId),
    caseCounts: { open: caseCounts.open, resolved: caseCounts.resolved },
    portfolioIds: portfolio.map((row) => row.id),
    actionItemIds: items.map((row) => row.actionItemId),
    calendarMeetingIds: calendar.map((row) => row.meetingId),
    workInFlight,
  };
}

describe('the five expert-side list reads apply the standing rule', () => {
  it('lists the delivering expert’s work while they are a live member of the pinned agency', async () => {
    const work = await seedWorkSet({ kind: 'live', role: 'expert' });

    const results = await readAll(work);

    expect(results.openCaseIds).toEqual([work.caseId]);
    expect(results.caseCounts).toEqual({ open: 1, resolved: 0 });
    expect(results.portfolioIds).toEqual([work.projectId]);
    expect(results.actionItemIds).toEqual([work.actionItemId]);
    expect(results.calendarMeetingIds).toEqual([work.meetingId]);
    expect(results.workInFlight).toEqual({ upcomingConsultations: 1, activeProjects: 1 });
  });

  it('drops every pinned item from all five reads once the membership ends', async () => {
    const work = await seedWorkSet({ kind: 'live', role: 'expert' });
    expect((await readAll(work)).openCaseIds).toEqual([work.caseId]);

    await depart(work.delivery);
    const results = await readAll(work);

    expect(results.openCaseIds).toEqual([]);
    expect(results.caseCounts).toEqual({ open: 0, resolved: 0 });
    expect(results.portfolioIds).toEqual([]);
    expect(results.actionItemIds).toEqual([]);
    expect(results.calendarMeetingIds).toEqual([]);
    expect(results.workInFlight).toEqual({ upcomingConsultations: 0, activeProjects: 0 });
  });

  it('keeps an owner or admin delivering expert listed while their membership is live', async () => {
    const owner = await seedWorkSet({ kind: 'live', role: 'owner' });
    const admin = await seedWorkSet({ kind: 'live', role: 'admin' });

    expect((await readAll(owner)).openCaseIds).toEqual([owner.caseId]);
    expect((await readAll(admin)).calendarMeetingIds).toEqual([admin.meetingId]);
  });

  it('leaves a no-pin expert unaffected: every read still lists the work', async () => {
    const work = await seedWorkSet({ kind: 'no_pin' });

    const results = await readAll(work);

    expect(results.openCaseIds).toEqual([work.caseId]);
    expect(results.caseCounts).toEqual({ open: 1, resolved: 0 });
    expect(results.portfolioIds).toEqual([work.projectId]);
    expect(results.actionItemIds).toEqual([work.actionItemId]);
    expect(results.calendarMeetingIds).toEqual([work.meetingId]);
    expect(results.workInFlight).toEqual({ upcomingConsultations: 1, activeProjects: 1 });
  });

  it('hides only the departed pin, not the same expert’s no-pin work', async () => {
    const work = await seedWorkSet({ kind: 'live', role: 'expert' });
    const { engagement: unpinnedCase } = await caseEngagementFactory({
      expertProfileId: work.delivery.expertProfileId,
      values: { deliveringAgencyId: null },
    });

    await depart(work.delivery);
    const results = await readAll(work);

    expect(results.openCaseIds).toEqual([unpinnedCase.id]);
    expect(results.caseCounts).toEqual({ open: 1, resolved: 0 });
  });
});
