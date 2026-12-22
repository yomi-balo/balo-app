import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from '../client';
import {
  agencies,
  calendarConnections,
  caseEngagements,
  companies,
  companyMembers,
  conversationContexts,
  conversationMessages,
  engagements,
  expertProfiles,
  meetingContexts,
  meetingRings,
  meetings,
  users,
} from '../schema';
import { senderIsClientSide, senderIsExpertSide } from './_shared/case-thread-sides';
import { expertProfileIsPublic } from './_shared/expert-profile-public';

/**
 * Missed Call now calls on cases (BAL-707): the one SQL definition of an "open missed call"
 * and the reads built on it. Read-only; nothing here notifies.
 *
 * ⚠ AN OPEN MISSED CALL IS ONE PREDICATE, SHARED BY EVERY CONSUMER (the case nudge, the admin
 * alert and the bookable notice's `missed_call` reason). R is the latest live ring on the
 * engagement with `caller_side = 'client'` and `status = 'unanswered'`, on a live open case. It
 * stays open until one of these appears with `created_at > R.created_at`:
 *   (a) a written message from the expert side,
 *   (b) a `connected` ring on the engagement,
 *   (c) a live, non-cancelled meeting on the case that has no `new_meeting` ring (a booking;
 *       a Call now meeting is the ring's own meeting, never a booking).
 */

/** The open missed call on one case. */
export interface OpenMissedCallRow {
  engagementId: string;
  ringId: string;
  attemptId: string | null;
  ringCreatedAt: Date;
  callerUserId: string;
  callerFirstName: string | null;
  callerLastName: string | null;
  companyName: string;
  companyIsPersonal: boolean;
}

/** An open missed call plus the facts the admin alert tags on. */
export interface OpenMissedCallAlertRow extends OpenMissedCallRow {
  caseTitle: string;
  expertFirstName: string | null;
  expertLastName: string | null;
  /** The delivering agency, or null for an independent expert. */
  agencyName: string | null;
  expertLegacyBubbleId: string | null;
  expertLastActiveAt: Date | null;
  expertPhoneVerified: boolean;
  expertHasActiveCalendar: boolean;
  /** A client-side written message exists after the ring. */
  clientLeftMessage: boolean;
}

export type BookableNoticeReason = 'missed_call' | 'opened_by_message';

export interface BookableNoticeCandidate {
  engagementId: string;
  caseTitle: string;
  recipientUserId: string;
  reason: BookableNoticeReason;
}

export interface BookableNoticeCandidates {
  expertFirstName: string | null;
  candidates: BookableNoticeCandidate[];
}

/** What a client-facing missed-call email needs to know about how the expert can be reached. */
export interface ExpertReachFacts {
  expertFirstName: string | null;
  expertLastName: string | null;
  agencyName: string | null;
  legacyBubbleId: string | null;
  lastActiveAt: Date | null;
  phoneVerified: boolean;
  hasActiveCalendar: boolean;
  /** `expert_profiles.bookable` on a profile that has a public page (as `findBookable`). */
  bookable: boolean;
}

/**
 * Decision 3's predicate. `latest` is R per engagement (optionally one engagement); `open` is the
 * WHERE clause to apply over `engagements` joined to `case_engagements` and `latest`.
 */
function openMissedCallScope(engagementId?: string): {
  latest: ReturnType<typeof latestMissedRing>;
  open: SQL;
} {
  const latest = latestMissedRing(engagementId === undefined ? undefined : [engagementId]);

  const expertMessageAfter = sql`exists (
    select 1 from ${conversationMessages}
    inner join ${conversationContexts}
      on ${conversationContexts.conversationId} = ${conversationMessages.conversationId}
    where ${conversationContexts.contextType} = 'engagement'
      and ${conversationContexts.contextId} = ${engagements.id}
      and ${conversationContexts.deletedAt} is null
      and ${conversationMessages.deletedAt} is null
      and ${conversationMessages.requestSharedFileId} is null
      and ${conversationMessages.body} <> ''
      and ${conversationMessages.createdAt} > ${latest.ringCreatedAt}
      and ${senderIsExpertSide}
  )`;

  const connectedRingAfter = db
    .select({ one: sql`1` })
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.engagementId, engagements.id),
        eq(meetingRings.status, 'connected'),
        isNull(meetingRings.deletedAt),
        gt(meetingRings.createdAt, latest.ringCreatedAt)
      )
    );

  const bookingAfter = bookedOrHeldAfter(engagements.id, latest.ringCreatedAt);

  const open = and(
    liveOpenCase(),
    sql`not ${expertMessageAfter}`,
    notExists(connectedRingAfter),
    notExists(bookingAfter)
  );
  if (open === undefined) {
    throw new Error('openMissedCallScope produced no clause');
  }
  return { latest, open };
}

/**
 * Meetings on the case, other than Call now meetings, that show the two sides got together after
 * a ring: a booking created after `ringCreatedAt` that is not cancelled, or a call HELD after it
 * (`started_at` after the ring, and the meeting `in_progress` or `ended` with outcome
 * `completed`), whenever it was booked. The single definition behind both the open-missed-call
 * scope and the bookable notice's `missed_call` reason.
 */
function bookedOrHeldAfter(engagementIdColumn: AnyPgColumn, ringCreatedAt: AnyPgColumn) {
  return db
    .select({ one: sql`1` })
    .from(meetings)
    .innerJoin(meetingContexts, eq(meetingContexts.meetingId, meetings.id))
    .where(
      and(
        eq(meetingContexts.contextType, 'case'),
        eq(meetingContexts.contextId, engagementIdColumn),
        isNull(meetingContexts.deletedAt),
        isNull(meetings.deletedAt),
        notExists(newMeetingRingOn(meetings.id)),
        or(
          and(ne(meetings.status, 'cancelled'), gt(meetings.createdAt, ringCreatedAt)),
          and(
            isNotNull(meetings.startedAt),
            gt(meetings.startedAt, ringCreatedAt),
            or(
              eq(meetings.status, 'in_progress'),
              and(eq(meetings.status, 'ended'), eq(meetings.outcome, 'completed'))
            )
          )
        )
      )
    );
}

/** The latest live unanswered client ring per engagement, newest first within each. */
function latestMissedRing(engagementIds?: readonly string[]) {
  return db
    .selectDistinctOn([meetingRings.engagementId], {
      engagementId: meetingRings.engagementId,
      ringId: meetingRings.id,
      attemptId: meetingRings.attemptId,
      ringCreatedAt: meetingRings.createdAt,
      callerUserId: meetingRings.callerUserId,
    })
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.callerSide, 'client'),
        eq(meetingRings.status, 'unanswered'),
        isNull(meetingRings.deletedAt),
        engagementIds === undefined
          ? undefined
          : inArray(meetingRings.engagementId, [...engagementIds])
      )
    )
    .orderBy(asc(meetingRings.engagementId), desc(meetingRings.createdAt), desc(meetingRings.id))
    .as('latest_missed_ring');
}

/** A live `new_meeting` ring on the meeting: the meeting is a Call now meeting, not a booking. */
function newMeetingRingOn(meetingIdColumn: typeof meetings.id) {
  return db
    .select({ one: sql`1` })
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.meetingId, meetingIdColumn),
        eq(meetingRings.placement, 'new_meeting'),
        isNull(meetingRings.deletedAt)
      )
    );
}

/** A live open case: active, not deleted, not closed. */
function liveOpenCase(): SQL {
  const clause = and(
    eq(engagements.engagementType, 'case'),
    eq(engagements.status, 'active'),
    isNull(engagements.deletedAt),
    isNull(caseEngagements.closedAt),
    isNull(caseEngagements.deletedAt)
  );
  if (clause === undefined) {
    throw new Error('liveOpenCase produced no clause');
  }
  return clause;
}

/** Meeting statuses that count as a live booking when the meeting is not a Call now meeting. */
const ONGOING_STATUSES = ['scheduled', 'waiting_for_participants', 'in_progress'] as const;

export const caseMissedCallsRepository = {
  /** The open missed call on one case, or `undefined` when there is none. */
  async findOpenForCase(engagementId: string): Promise<OpenMissedCallRow | undefined> {
    const { latest, open } = openMissedCallScope(engagementId);
    const caller = alias(users, 'missed_call_caller');
    const [row] = await db
      .select({
        engagementId: engagements.id,
        ringId: latest.ringId,
        attemptId: latest.attemptId,
        ringCreatedAt: latest.ringCreatedAt,
        callerUserId: latest.callerUserId,
        callerFirstName: caller.firstName,
        callerLastName: caller.lastName,
        companyName: companies.name,
        companyIsPersonal: companies.isPersonal,
      })
      .from(engagements)
      .innerJoin(caseEngagements, eq(caseEngagements.engagementId, engagements.id))
      .innerJoin(latest, eq(latest.engagementId, engagements.id))
      .innerJoin(caller, eq(caller.id, latest.callerUserId))
      .innerJoin(companies, eq(companies.id, engagements.companyId))
      .where(and(eq(engagements.id, engagementId), open))
      .limit(1);
    return row;
  },

  /** Every open missed call, oldest ring first, with the facts the admin alert tags on. */
  async listOpenForAlerts(limit: number): Promise<OpenMissedCallAlertRow[]> {
    const { latest, open } = openMissedCallScope();
    const caller = alias(users, 'missed_call_caller');
    const expertUser = alias(users, 'missed_call_expert');
    return db
      .select({
        engagementId: engagements.id,
        ringId: latest.ringId,
        attemptId: latest.attemptId,
        ringCreatedAt: latest.ringCreatedAt,
        callerUserId: latest.callerUserId,
        callerFirstName: caller.firstName,
        callerLastName: caller.lastName,
        companyName: companies.name,
        companyIsPersonal: companies.isPersonal,
        caseTitle: caseEngagements.title,
        expertFirstName: expertUser.firstName,
        expertLastName: expertUser.lastName,
        agencyName: agencies.name,
        expertLegacyBubbleId: expertUser.legacyBubbleId,
        expertLastActiveAt: expertUser.lastActiveAt,
        expertPhoneVerified: sql<boolean>`(${expertUser.phoneVerifiedAt} is not null)`,
        expertHasActiveCalendar: sql<boolean>`exists (
          select 1 from ${calendarConnections}
          where ${calendarConnections.expertProfileId} = ${engagements.expertProfileId}
            and ${calendarConnections.deletedAt} is null
            and ${calendarConnections.credentialStatus} = 'ACTIVE'
        )`,
        clientLeftMessage: sql<boolean>`exists (
          select 1 from ${conversationMessages}
          inner join ${conversationContexts}
            on ${conversationContexts.conversationId} = ${conversationMessages.conversationId}
          where ${conversationContexts.contextType} = 'engagement'
            and ${conversationContexts.contextId} = ${engagements.id}
            and ${conversationContexts.deletedAt} is null
            and ${conversationMessages.deletedAt} is null
            and ${conversationMessages.requestSharedFileId} is null
            and ${conversationMessages.body} <> ''
            and ${conversationMessages.createdAt} > ${latest.ringCreatedAt}
            and ${senderIsClientSide}
        )`,
      })
      .from(engagements)
      .innerJoin(caseEngagements, eq(caseEngagements.engagementId, engagements.id))
      .innerJoin(latest, eq(latest.engagementId, engagements.id))
      .innerJoin(caller, eq(caller.id, latest.callerUserId))
      .innerJoin(companies, eq(companies.id, engagements.companyId))
      .innerJoin(expertProfiles, eq(expertProfiles.id, engagements.expertProfileId))
      .innerJoin(expertUser, eq(expertUser.id, expertProfiles.userId))
      .leftJoin(agencies, eq(agencies.id, engagements.deliveringAgencyId))
      .where(open)
      .orderBy(asc(latest.ringCreatedAt), asc(engagements.id))
      .limit(limit);
  },

  /**
   * The waiting clients to tell that an expert can now be booked: one candidate per live open
   * case of the expert that is not already booked. `missed_call` (an unanswered client ring with
   * no `connected` ring after it; the recipient is the caller) wins over `opened_by_message` (no
   * meeting context at all and a client-side message; the recipient is the first client-side
   * sender). The recipient must still hold a live `company_members` row on the case's company.
   */
  async listBookableNoticeCandidates(expertProfileId: string): Promise<BookableNoticeCandidates> {
    const [expert] = await db
      .select({ firstName: users.firstName })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    if (expert === undefined) {
      return { expertFirstName: null, candidates: [] };
    }

    const ongoingNonCallNowMeeting = db
      .select({ one: sql`1` })
      .from(meetings)
      .innerJoin(meetingContexts, eq(meetingContexts.meetingId, meetings.id))
      .where(
        and(
          eq(meetingContexts.contextType, 'case'),
          eq(meetingContexts.contextId, engagements.id),
          isNull(meetingContexts.deletedAt),
          isNull(meetings.deletedAt),
          inArray(meetings.status, [...ONGOING_STATUSES]),
          notExists(newMeetingRingOn(meetings.id))
        )
      );

    const cases = await db
      .select({
        engagementId: engagements.id,
        companyId: engagements.companyId,
        caseTitle: caseEngagements.title,
      })
      .from(engagements)
      .innerJoin(caseEngagements, eq(caseEngagements.engagementId, engagements.id))
      .where(
        and(
          eq(engagements.expertProfileId, expertProfileId),
          liveOpenCase(),
          notExists(ongoingNonCallNowMeeting)
        )
      )
      .orderBy(asc(engagements.createdAt), asc(engagements.id));
    if (cases.length === 0) {
      return { expertFirstName: expert.firstName, candidates: [] };
    }
    const engagementIds = cases.map((c) => c.engagementId);

    const latest = latestMissedRing(engagementIds);
    const missedCallRows = await db
      .select({ engagementId: latest.engagementId, callerUserId: latest.callerUserId })
      .from(latest)
      .where(
        and(
          inArray(latest.engagementId, engagementIds),
          notExists(
            db
              .select({ one: sql`1` })
              .from(meetingRings)
              .where(
                and(
                  eq(meetingRings.engagementId, latest.engagementId),
                  eq(meetingRings.status, 'connected'),
                  isNull(meetingRings.deletedAt),
                  gt(meetingRings.createdAt, latest.ringCreatedAt)
                )
              )
          ),
          notExists(bookedOrHeldAfter(latest.engagementId, latest.ringCreatedAt))
        )
      );
    const missedCallRecipient = new Map(
      missedCallRows.map((r) => [r.engagementId, r.callerUserId])
    );

    const messageCandidateIds = engagementIds.filter((id) => !missedCallRecipient.has(id));
    const messageRecipient = new Map<string, string>();
    if (messageCandidateIds.length > 0) {
      const withContext = await db
        .selectDistinct({ engagementId: meetingContexts.contextId })
        .from(meetingContexts)
        .where(
          and(
            eq(meetingContexts.contextType, 'case'),
            inArray(meetingContexts.contextId, messageCandidateIds),
            isNull(meetingContexts.deletedAt)
          )
        );
      const hasContext = new Set(withContext.map((r) => r.engagementId));
      const noContextIds = messageCandidateIds.filter((id) => !hasContext.has(id));
      if (noContextIds.length > 0) {
        const firstSenders = await db
          .selectDistinctOn([conversationContexts.contextId], {
            engagementId: conversationContexts.contextId,
            senderUserId: conversationMessages.senderUserId,
          })
          .from(conversationContexts)
          .innerJoin(
            conversationMessages,
            eq(conversationMessages.conversationId, conversationContexts.conversationId)
          )
          .innerJoin(engagements, eq(engagements.id, conversationContexts.contextId))
          .where(
            and(
              eq(conversationContexts.contextType, 'engagement'),
              inArray(conversationContexts.contextId, noContextIds),
              isNull(conversationContexts.deletedAt),
              isNull(conversationMessages.deletedAt),
              isNull(conversationMessages.requestSharedFileId),
              sql`${conversationMessages.body} <> ''`,
              senderIsClientSide
            )
          )
          .orderBy(
            asc(conversationContexts.contextId),
            asc(conversationMessages.createdAt),
            asc(conversationMessages.id)
          );
        for (const sender of firstSenders) {
          messageRecipient.set(sender.engagementId, sender.senderUserId);
        }
      }
    }

    const picked = cases.flatMap((c): (BookableNoticeCandidate & { companyId: string })[] => {
      const missedCallUser = missedCallRecipient.get(c.engagementId);
      if (missedCallUser !== undefined) {
        return [{ ...c, recipientUserId: missedCallUser, reason: 'missed_call' }];
      }
      const messageUser = messageRecipient.get(c.engagementId);
      if (messageUser !== undefined) {
        return [{ ...c, recipientUserId: messageUser, reason: 'opened_by_message' }];
      }
      return [];
    });
    if (picked.length === 0) {
      return { expertFirstName: expert.firstName, candidates: [] };
    }

    const members = await db
      .select({ companyId: companyMembers.companyId, userId: companyMembers.userId })
      .from(companyMembers)
      .where(
        and(
          inArray(companyMembers.companyId, [...new Set(picked.map((p) => p.companyId))]),
          inArray(companyMembers.userId, [...new Set(picked.map((p) => p.recipientUserId))]),
          isNull(companyMembers.deletedAt)
        )
      );
    const liveMembers = new Set(members.map((m) => `${m.companyId}:${m.userId}`));

    return {
      expertFirstName: expert.firstName,
      candidates: picked
        .filter((p) => liveMembers.has(`${p.companyId}:${p.recipientUserId}`))
        .map(({ engagementId, caseTitle, recipientUserId, reason }) => ({
          engagementId,
          caseTitle,
          recipientUserId,
          reason,
        })),
    };
  },

  /** How the case's delivering expert can be reached, or `undefined` for an unknown case. */
  async findExpertReachFacts(engagementId: string): Promise<ExpertReachFacts | undefined> {
    const [row] = await db
      .select({
        expertFirstName: users.firstName,
        expertLastName: users.lastName,
        agencyName: agencies.name,
        legacyBubbleId: users.legacyBubbleId,
        lastActiveAt: users.lastActiveAt,
        phoneVerified: sql<boolean>`(${users.phoneVerifiedAt} is not null)`,
        hasActiveCalendar: sql<boolean>`exists (
          select 1 from ${calendarConnections}
          where ${calendarConnections.expertProfileId} = ${engagements.expertProfileId}
            and ${calendarConnections.deletedAt} is null
            and ${calendarConnections.credentialStatus} = 'ACTIVE'
        )`,
        bookable: sql<boolean>`(${expertProfiles.bookable} and ${expertProfileIsPublic})`,
      })
      .from(engagements)
      .innerJoin(expertProfiles, eq(expertProfiles.id, engagements.expertProfileId))
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .leftJoin(agencies, eq(agencies.id, engagements.deliveringAgencyId))
      .where(and(eq(engagements.id, engagementId), eq(engagements.engagementType, 'case')))
      .limit(1);
    return row;
  },

  /** Whether `senderUserId` posted a live message in the conversation after `since`. */
  async hasMessageFromSenderSince(input: {
    conversationId: string;
    senderUserId: string;
    since: Date;
  }): Promise<boolean> {
    const [row] = await db
      .select({ one: sql<number>`1` })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, input.conversationId),
          eq(conversationMessages.senderUserId, input.senderUserId),
          isNull(conversationMessages.deletedAt),
          gt(conversationMessages.createdAt, input.since)
        )
      )
      .limit(1);
    return row !== undefined;
  },
};
