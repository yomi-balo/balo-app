import {
  clientPartyRecipientsRepository,
  meetingContextsRepository,
  meetingGuestsRepository,
  resolveMeetingContextOwner,
  type MeetingCalendarDeliveryMode,
} from '@balo/db';
import { guestIsAdmittedForRead, selectPrimaryMeetingContext } from '@balo/shared/meetings';
import {
  deliveringAgencyIdForOwner,
  deliveringContextOwnerForMeeting,
  deliveringExpertStandingIn,
  deliveringExpertUserId,
} from '../meetings/delivering-party.js';
import type {
  CalendarInviteParty,
  CalendarInviteRecipient,
} from '../../notifications/calendar-invite-spec.js';

/**
 * BAL-475 — recipient resolution for the Balo-organised ICS invite (U2 member recipients, U4
 * guest recipients). Part of the counterparty-address invariant's second scan root
 * (`services/calendar-invites/`) — names NO address anywhere in this file; every return value
 * is an id.
 */

/**
 * Does the booker STILL hold `participate` on the company that owns this meeting? A departed
 * booker receives nothing — see `resolveCalendarPartyMemberUserIds`'s docblock.
 */
async function bookerStillParticipates(meetingId: string, bookerUserId: string): Promise<boolean> {
  const contexts = await meetingContextsRepository.listByMeeting(meetingId);
  const primary = selectPrimaryMeetingContext(contexts);
  if (!primary.ok) return false;

  const owner = await resolveMeetingContextOwner(primary.context);
  if (owner === undefined) return false;

  return clientPartyRecipientsRepository.bookerStillParticipatesInCompany(
    owner.companyId,
    bookerUserId
  );
}

/**
 * Is the delivering expert, as the meeting's own context pins them, still a live member of the
 * delivering agency? An engagement-grain context reads the engagement's pin; a request-grain one
 * the profile's current agency (ADR-1046 §2). The standing is `deliveringExpertStandingIn`, never
 * a membership check of this module's own. A meeting whose context or owner cannot be resolved
 * fails closed: no data anomaly may address an invite to a departed expert.
 */
async function deliveringExpertStillStands(
  meetingId: string,
  expertProfileId: string | null,
  expertUserId: string
): Promise<boolean> {
  const owner = await deliveringContextOwnerForMeeting(meetingId);
  if (owner === null) return false;

  const agencyId = await deliveringAgencyIdForOwner({
    expertProfileId,
    deliveringAgency: owner.deliveringAgency,
  });
  return (await deliveringExpertStandingIn(agencyId, expertUserId)) !== 'membership_ended';
}

/**
 * U2 — THE ONE NAMED RESOLVER for member recipients of one (meeting, party). Returns 0 or 1
 * user id.
 *
 *  · client → the BOOKER only: the `meeting.booked` audit row's `actor_user_id`, the same user
 *    every shipped booking notification already resolves `client` to. NOT the company's
 *    members and NOT its admins (the rejected alternatives): members would widen a meeting's
 *    details to people who never joined it; admins is `guest-participation.ts`'s roster-FYI
 *    audience, not attendance. The booker holds the original UID, so updates must reach them.
 *    ⚠ Only while they still hold `participate` on the owning company. A departed booker
 *    receives nothing. A null actor (seeded meetings) ⇒ `[]`.
 *  · expert → the DELIVERING expert only: `deliveringExpertUserId(expertProfileId)`. Agency
 *    owners/admins receive nothing.
 *    ⚠ Only while they still stand in the delivering agency (BAL-687, decision 16). A departed
 *    delivering expert receives NO invite traffic, cancellations included; a stale event on
 *    their calendar is harmless because the join link refuses them. Mirrors the departed
 *    booker above. This one resolver feeds both the publish fan-out and the pre-delivery
 *    recheck.
 *
 * `expertProfileId` is passed by the caller from the LIVE projection, never re-resolved here.
 */
export async function resolveCalendarPartyMemberUserIds(input: {
  readonly meetingId: string;
  readonly party: CalendarInviteParty;
  readonly expertProfileId: string | null;
}): Promise<string[]> {
  if (input.party === 'expert') {
    const userId = await deliveringExpertUserId(input.expertProfileId);
    if (userId === null) return [];

    const stands = await deliveringExpertStillStands(
      input.meetingId,
      input.expertProfileId,
      userId
    );
    return stands ? [userId] : [];
  }

  const bookerUserId = await clientPartyRecipientsRepository.findMeetingBookerUserId(
    input.meetingId
  );
  if (bookerUserId === null) {
    return [];
  }

  const stillParticipates = await bookerStillParticipates(input.meetingId, bookerUserId);
  return stillParticipates ? [bookerUserId] : [];
}

/**
 * U4 — live guests of ONE side holding a SEAT: `meetingGuestsRepository.listLiveByMeeting`
 * (excludes revoked/deleted) filtered by `party` and `guestIsAdmittedForRead(admission)` — the
 * ONE shared "admitted" predicate. `pending` never passes.
 */
export async function listCalendarInviteGuestIds(input: {
  readonly meetingId: string;
  readonly party: CalendarInviteParty;
}): Promise<string[]> {
  const guests = await meetingGuestsRepository.listLiveByMeeting(input.meetingId);
  return guests
    .filter((guest) => guest.party === input.party && guestIsAdmittedForRead(guest.admission))
    .map((guest) => guest.id);
}

/**
 * Composition used by the booking and reschedule fan-outs. The expert MEMBER is included only
 * when the row is `ics` (Ruling 1: never both); guests of that side are included whatever the
 * mode.
 */
export async function resolveCalendarInviteRecipients(input: {
  readonly meetingId: string;
  readonly party: CalendarInviteParty;
  readonly deliveryMode: MeetingCalendarDeliveryMode;
  readonly expertProfileId: string | null;
}): Promise<CalendarInviteRecipient[]> {
  const includeMember = input.party === 'client' || input.deliveryMode === 'ics';

  const [memberUserIds, guestIds] = await Promise.all([
    includeMember
      ? resolveCalendarPartyMemberUserIds({
          meetingId: input.meetingId,
          party: input.party,
          expertProfileId: input.expertProfileId,
        })
      : Promise.resolve([]),
    listCalendarInviteGuestIds({ meetingId: input.meetingId, party: input.party }),
  ]);

  return [
    ...memberUserIds.map((userId): CalendarInviteRecipient => ({ kind: 'user', userId })),
    ...guestIds.map((guestId): CalendarInviteRecipient => ({ kind: 'guest', guestId })),
  ];
}
