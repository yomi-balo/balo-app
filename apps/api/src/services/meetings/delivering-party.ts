/**
 * BAL-134 — **WHO IS ACTUALLY DELIVERING THIS MEETING**, in one place.
 *
 * ⚠⚠ THIS IS NOT AN AUTHORIZATION SEAM AND MUST NEVER BE USED AS ONE. It answers a question of
 * FACT — "which human is the consultant on this booking, and what party do they trade as" — and
 * it applies no tenancy check of any kind. `resolveHostContext`'s header block calls the same
 * shape an IDENTITY ORACLE, and the warning carries over verbatim: `meeting_contexts.context_id`
 * has no FK and no RLS, so a caller holding an unvetted `meetingId` gets a truthful answer about
 * somebody else's expert. Every caller here already holds a meeting row it resolved itself.
 *
 * ── WHY THE DELIVERY IDENTITY IS A SEPARATE QUESTION FROM THE PARTICIPATION GATE ─────────
 *
 * `authorizeMeetingParticipation` answers "which SIDE is this actor on", and its expert arm is
 * `MANAGE_ENGAGEMENT` — the delivering expert **plus their agency `owner`/`admin`**. That is the
 * correct ACT set (ADR-1046 §7) and the wrong BILLING set, in both directions:
 *
 *   · TOO WIDE — an agency owner who is not the consultant would be written `party: 'expert'`,
 *     which anchors `expertPresentMs`, disarms the missed-call rule and starts `billableMs`
 *     without the assigned expert ever delivering. BAL-134's AC says in as many words that "an
 *     expert-side guest **or agency colleague** joining does not" start billing, and
 *     `presencePartyForGuest` already enforces exactly that for the GUEST identity kind — so the
 *     authenticated path disagreeing with the guest path was the two identity kinds giving
 *     different answers to one money question.
 *   · TOO NARROW — `relationshipDeniesHosting` strips BOTH engagement tokens from the delivering
 *     expert of a DECLINED request-grain relationship. That expert can still be physically in a
 *     `project_discovery` / `request_interaction` call booked before the decline, and recording
 *     them `observer` leaves `expertEverPresent` false, fires the missed-call rule at
 *     `scheduledStart + 10min`, and DELETES THE DAILY ROOM WHILE BOTH PARTIES ARE TALKING.
 *
 * So `party` is resolved from DELIVERY IDENTITY, and the participation gate is consulted only
 * for the client side. Both readings stay correct because they are now two different questions
 * asked of two different seams.
 *
 * ⚠ `findDisplayProfileById`, NOT `findProfileById`. The display read projects eight columns and
 * structurally cannot carry `rateCents` (the un-marked-up consultant rate) or `stripeConnectId`.
 * Nothing here renders, but the narrow read is free and keeps those columns off a code path that
 * touches a notification payload.
 */
import {
  agenciesRepository,
  engagementsRepository,
  expertsRepository,
  meetingContextsRepository,
  partyMembershipsRepository,
  resolveMeetingContextOwner,
  usersRepository,
} from '@balo/db';
import { deliveringExpertStanding, type DeliveringExpertStanding } from '@balo/shared/authz';
import { createLogger } from '@balo/shared/logging';
import { selectPrimaryMeetingContext, type MeetingContextOwner } from '@balo/shared/meetings';
import { deliveringAgencyIdFor } from '@balo/shared/parties';

const log = createLogger('meeting-delivering-party');

/**
 * The `users.id` of the consultant a booking names — `expert_profiles.userId` for the profile
 * the meeting's context resolves to.
 *
 * `null` for: no expert profile on the context (a `match`-routed `project_discovery` or an
 * `admin` meeting name nobody), or a profile row that is gone. Both are real answers, and both
 * mean "this meeting has no delivering identity", never "look somewhere else".
 */
export async function deliveringExpertUserId(
  expertProfileId: string | null
): Promise<string | null> {
  if (expertProfileId === null) {
    return null;
  }
  const profile = await expertsRepository.findDisplayProfileById(expertProfileId);
  if (profile === undefined) {
    // An integrity signal, not a routine deny: a context named a profile that does not exist.
    log.warn({ expertProfileId }, 'Meeting context names an expert profile that is not there');
    return null;
  }
  return profile.userId;
}

/**
 * The owning party of the MEETING, through its own primary context.
 *
 * ⚠ SAME PRECEDENCE RULE AS EVERY OTHER READER (`selectPrimaryMeetingContext`), so a meeting
 * carrying two context rows resolves to the same one here as it does at the participation gate.
 * A second precedence rule would be a second answer to "what is this meeting about".
 *
 * `null` when the meeting has no resolvable primary context or its owner cannot be resolved.
 */
export async function deliveringContextOwnerForMeeting(
  meetingId: string
): Promise<MeetingContextOwner | null> {
  const primary = selectPrimaryMeetingContext(
    await meetingContextsRepository.listByMeeting(meetingId)
  );
  if (!primary.ok) {
    return null;
  }
  return (await resolveMeetingContextOwner(primary.context)) ?? null;
}

/** The expert profile the MEETING resolves to, through its own primary context. */
export async function deliveringExpertProfileIdForMeeting(
  meetingId: string
): Promise<string | null> {
  const owner = await deliveringContextOwnerForMeeting(meetingId);
  return owner?.expertProfileId ?? null;
}

/**
 * BAL-687 — whether `expertUserId` still stands as the delivering expert of an engagement
 * pinned to `agencyId`, as a FACT for recipient resolution (who a notice or a ring goes to).
 * It is NOT an authorization verdict: the act and visibility seams answer that.
 *
 * A null pin returns `holds` with no I/O (an independent expert keeps the identity rule).
 * Otherwise the one live-membership read feeds `deliveringExpertStanding`, the single
 * definition; the rule is never re-derived here.
 */
export async function deliveringExpertStandingIn(
  agencyId: string | null,
  expertUserId: string
): Promise<DeliveringExpertStanding> {
  if (agencyId === null) {
    return 'holds';
  }
  const role = await partyMembershipsRepository.getMemberRole('agency', agencyId, expertUserId);
  return deliveringExpertStanding({
    deliveringUserId: expertUserId,
    actorUserId: expertUserId,
    agencyId,
    actorAgencyRole: role ?? null,
  });
}

/** What `readDeliveringExpertStanding` answers for one engagement and one recipient. */
export interface DeliveringExpertStandingRead {
  readonly deliveringAgencyId: string | null;
  readonly deliveringExpertUserId: string | null;
  readonly standing: DeliveringExpertStanding;
}

/**
 * BAL-687 — the delivering-expert standing of `recipientUserId` on an engagement, with the
 * facts it was derived from. `undefined` when the engagement does not exist.
 *
 * A null recipient, or one who is not the engagement profile's user, is
 * `not_delivering_expert` with NO membership read. A profile row that is gone leaves no
 * delivering user, which is the same answer. Recipient facts only, never an authz seam.
 */
export async function readDeliveringExpertStanding(
  engagementId: string,
  recipientUserId: string | null
): Promise<DeliveringExpertStandingRead | undefined> {
  const engagement = await engagementsRepository.findById(engagementId);
  if (engagement === undefined) {
    return undefined;
  }
  const deliveringAgencyId = engagement.deliveringAgencyId ?? null;
  const profile = await expertsRepository.findDisplayProfileById(engagement.expertProfileId);
  const deliveringExpertUserId = profile?.userId ?? null;
  if (recipientUserId === null || recipientUserId !== deliveringExpertUserId) {
    return { deliveringAgencyId, deliveringExpertUserId, standing: 'not_delivering_expert' };
  }
  return {
    deliveringAgencyId,
    deliveringExpertUserId,
    standing: await deliveringExpertStandingIn(deliveringAgencyId, recipientUserId),
  };
}

type DeliveringOwner = Pick<MeetingContextOwner, 'expertProfileId' | 'deliveringAgency'>;

/**
 * The agency the meeting is delivered under. An engagement-grain context carries the
 * engagement's pin and reads no profile; a request-grain context has no pin yet, so it reads
 * the expert profile's current agency. `null` for no agency (including a NULL pin, which never
 * falls back to the profile).
 */
export async function deliveringAgencyIdForOwner(owner: DeliveringOwner): Promise<string | null> {
  if (owner.deliveringAgency.from === 'engagement') {
    return deliveringAgencyIdFor(owner.deliveringAgency, null);
  }
  if (owner.expertProfileId === null) {
    return null;
  }
  const profile = await expertsRepository.findDisplayProfileById(owner.expertProfileId);
  return deliveringAgencyIdFor(owner.deliveringAgency, profile?.agencyId ?? null);
}

/**
 * The PARTY a client should be told is waiting for them — the delivering AGENCY, or an
 * independent expert's own name.
 *
 * ⚠ CLAUDE.md'S PROSPECTIVE-ATTRIBUTION RULE, APPLIED LITERALLY. Copy about who is waiting is
 * prospective, so it names the PARTY: "CloudPeak is in the room", never "Sam is in the room" for
 * an agency-based expert. An expert with no delivering agency is their own party and keeps
 * their own name.
 *
 * ⚠ `null` IS A FIRST-CLASS ANSWER AND THE TEMPLATES RENDER PARTY-NEUTRAL COPY FOR IT. Inventing
 * a name on a delivery surface would be a lie; "Your expert is in the room" is true regardless.
 */
export async function deliveringPartyName(owner: DeliveringOwner | null): Promise<string | null> {
  const expertProfileId = owner?.expertProfileId ?? null;
  if (owner === null || expertProfileId === null) {
    return null;
  }
  const profile = await expertsRepository.findDisplayProfileById(expertProfileId);
  if (profile === undefined) {
    return null;
  }

  const agencyId = deliveringAgencyIdFor(owner.deliveringAgency, profile.agencyId);
  if (agencyId !== null) {
    const agency = await agenciesRepository.getSummaryById(agencyId);
    return nonEmpty(agency?.name);
  }

  const user = await usersRepository.findById(profile.userId);
  if (user === undefined) {
    return null;
  }
  return nonEmpty([user.firstName, user.lastName].filter(Boolean).join(' '));
}

/** A blank name is the same as no name — never a rendered empty string. */
function nonEmpty(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
