import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../client';
import { meetingCalendarEvents, meetings } from '../schema';
import type { MeetingCalendarEvent, MeetingParticipantParty } from '../schema';

/**
 * BAL-396 §5, widened by BAL-433 — the record of what ONE PARTY'S calendar entry for one
 * meeting became: a provider event written into a connected calendar, or the ICS fallback
 * condition (ADR-1044 amendment 2026-08-25, Ruling 1).
 *
 * ⚠⚠ THE IDEMPOTENCY KEY IS BALO'S OWN `(meeting_id, party)`, NEVER A DERIVED VENDOR ID.
 * Microsoft answers HTTP 200 to a caller-supplied event `id` and silently substitutes a Graph
 * id (apiroc skill §M1), so a design that keys idempotency on "the id we asked for" passes
 * every Google test and then double-books Microsoft experts in production only. Here the
 * vendor's answer is STORED (`vendorEventId`) and the retry key is the partial unique on
 * `(meeting_id, party)`.
 *
 * ⚠ "A PROVIDER WRITE **OR** AN ICS, NEVER BOTH" IS THE UNIQUE INDEX, NOT A CONVENTION HERE.
 * There is one live row per `(meeting, party)`; `deliveryMode` says which answer it holds,
 * and the biconditional CHECK `meeting_calendar_event_delivery_payload` keeps the four
 * provider columns consistent with it. That is why BOTH writers below must null the columns
 * their mode does not own in the DO UPDATE arm — a `provider_event` → `ics` transition that
 * left stale vendor ids raises **23514**. ⚠ AND IT IS WHY `recordIcsDelivery` REFUSES THAT
 * TRANSITION OUTRIGHT rather than performing it: nulling those columns on a row that names a
 * real vendor event ORPHANS the event on the expert's calendar. See its docblock.
 *
 * ⚠ BAL-475 DELIVERS THE ICS FROM THESE ROWS, BUT NOT FROM THIS FILE. The email channel reads a
 * row's `uid` and `sequence` at send time (`findLiveById`) and the booking / guest-add fan-outs
 * read them via `listLiveByMeeting`. BAL-476 SHIPPED the WITHDRAWAL (`METHOD:CANCEL`) over the
 * same rows, through `findByIdIncludingRetired` — a `REQUEST` may only address LIVE state, a
 * `CANCEL` may address RETIRED state. Nothing in this file talks to a transport either way.
 * ⚠ NEITHER UPSERT ARM EVER SETS `uid` OR `sequence`: a retried write keeps the
 * series identity and its SEQUENCE. The only `sequence` writer is
 * `_shared/calendar-sequence.ts`, inside a reschedule's transaction.
 *
 * ⚠ THIS REPOSITORY NEVER NOTIFIES. Its rows are written from booking and meeting-mutation
 * flows that DO notify — so the publish belongs at the call site, post-commit. Pinned by
 * `invariants/repositories-never-notify.test.ts`.
 */

/**
 * The two sides a calendar entry can belong to — narrower than the reused three-label
 * `meeting_participant_party` enum, and exactly what the CHECK
 * `meeting_calendar_event_party_two_sided` permits. Mirrors `MeetingFileParty` /
 * `MeetingGuestParty`.
 */
export type MeetingCalendarEventParty = Extract<MeetingParticipantParty, 'client' | 'expert'>;

/**
 * A row Balo can actually ADDRESS AT THE VENDOR. The four provider columns are nullable on
 * the table (an `ics` row carries none of them) but NON-NULLABLE here, so a caller that got
 * one of these can call `events.update` / `events.delete` without a `!` anywhere.
 */
export type MeetingCalendarProviderEvent = MeetingCalendarEvent & {
  connectionId: string;
  calendarId: string;
  vendorEventId: string;
  baloBookingId: string;
};

export interface RecordProviderEventInput {
  meetingId: string;
  /**
   * ⚠ STRUCTURAL, NEVER A REQUEST FIELD. Every provider event is the EXPERT's:
   * `endUserAccountId` comes off a `calendar_connections` row and that table is keyed on
   * `expert_profile_id`. Typed rather than hardcoded so the column stays honest about its
   * grain.
   *
   * ⚠ NARROWED TO `'expert'` BY BAL-475, MATCHING A CONSTRAINT. "provider_event ⇒ expert" is
   * now the CHECK `meeting_calendar_event_provider_event_is_expert`, so a client-party provider
   * row raises 23514 — this type makes that call unrepresentable instead. Relaxing both (a
   * client calendar connection) is a CHECK drop plus this line. Reads that need the expert's
   * row still SAY `party = 'expert'` (`findLiveExpertProviderEvent`) — the filter costs nothing
   * and does not depend on the CHECK.
   */
  party: Extract<MeetingCalendarEventParty, 'expert'>;
  connectionId: string;
  /**
   * The calendar actually written to, AT WRITE TIME — not
   * `calendar_connections.target_calendar_id`, which the expert may change afterwards. The
   * delete/patch call needs the original.
   */
  calendarId: string;
  /** ⚠ THE VALUE THE VENDOR RETURNED. Never the id the caller asked for — see above. */
  vendorEventId: string;
  /** Exactly what was written to `privateExtendedProperties.baloBookingId`. */
  baloBookingId: string;
  /**
   * BAL-656 — the window the vendor event holds after this write: what Balo sent on a create,
   * or what the adopted event already holds. The drift check compares the event it reads back
   * against this pair. Required, so no new provider row is written without one.
   */
  projectedStart: Date;
  projectedEnd: Date;
}

export interface StampProjectedWindowInput {
  readonly id: string;
  readonly meetingId: string;
  readonly projectedStart: Date;
  readonly projectedEnd: Date;
  /**
   * Compare-and-set guard. When both are given the stamp lands only if the row's projected
   * window still equals them, so a concurrent amend's newer window is never overwritten.
   */
  readonly expectedProjectedStart?: Date;
  readonly expectedProjectedEnd?: Date;
}

/**
 * BAL-656 — one live expert provider row the drift check should read back, with its meeting's
 * CURRENT window. The caller compares that window with `row.projectedStart/End`: a mismatch
 * means an amend owns the row (`amend_pending`), and a NULL projected window means a build
 * older than BAL-656 wrote it (`unprojected`).
 */
export interface DriftCheckCandidate {
  row: MeetingCalendarProviderEvent;
  scheduledStart: Date;
  scheduledEnd: Date;
}

export interface RecordIcsDeliveryInput {
  meetingId: string;
  party: MeetingCalendarEventParty;
}

/**
 * Does this row name a vendor event Balo can address? Impossible to fail under the
 * biconditional CHECK — kept as a TYPE GUARD (never a `!`, never an `as`) so the narrowed
 * row type is earned rather than asserted.
 */
function isProviderEvent(row: MeetingCalendarEvent): row is MeetingCalendarProviderEvent {
  return (
    row.connectionId !== null &&
    row.calendarId !== null &&
    row.vendorEventId !== null &&
    row.baloBookingId !== null
  );
}

export const meetingCalendarEventsRepository = {
  /**
   * Record (or re-record) the live PROVIDER EVENT for one (meeting, party).
   *
   * ⚠⚠ THE ARBITER MUST RESTATE `targetWhere`. `meeting_calendar_event_meeting_party_uq` is
   * PARTIAL on `deleted_at IS NULL`, and Postgres only selects a partial index as an
   * ON CONFLICT arbiter when the statement REPEATS its predicate. Omit it and EVERY call
   * raises **42P10** at PLAN time — the first one, on an empty table, with `tsc` and any
   * mocked unit test green. Same trap, same shape as
   * `calendarRepository.upsertApirocConnection`.
   *
   * ⚠ A RETRIED WRITE UPDATES; A REBOOK INSERTS. If a live row exists for this
   * (meeting, party) the DO UPDATE arm overwrites it (the retry case — the vendor may have
   * answered with a different id on the second attempt). A soft-deleted row is invisible to
   * the partial index, so a cancelled-then-rebooked meeting INSERTs a second row and the old
   * one stays as history. `deletedAt` is deliberately NOT reset in the update arm: the only
   * row this arm can reach is already live, so resetting it would only ever mask a mistake.
   *
   * ⚠ BAL-475 — THE UPDATE ARM NEVER SETS `uid` OR `sequence`. An `ics` row upgraded to a
   * provider write keeps its series identity and SEQUENCE.
   *
   * BAL-656 — one of the two writers of the projected window (with `stampProjectedWindow`).
   * Both arms write it: a retried create records the window the vendor now holds.
   */
  async recordProviderEvent(input: RecordProviderEventInput): Promise<MeetingCalendarEvent> {
    const [result] = await db
      .insert(meetingCalendarEvents)
      .values({
        meetingId: input.meetingId,
        party: input.party,
        deliveryMode: 'provider_event',
        connectionId: input.connectionId,
        calendarId: input.calendarId,
        vendorEventId: input.vendorEventId,
        baloBookingId: input.baloBookingId,
        projectedStart: input.projectedStart,
        projectedEnd: input.projectedEnd,
      })
      .onConflictDoUpdate({
        target: [meetingCalendarEvents.meetingId, meetingCalendarEvents.party],
        // ⚠⚠ See the warning above. Removing this line breaks EVERY write with 42P10.
        targetWhere: isNull(meetingCalendarEvents.deletedAt),
        set: {
          // The FULL discriminated payload — an `ics` row upgrading to a provider write must
          // end up holding every provider column, or the biconditional CHECK rejects it.
          deliveryMode: 'provider_event',
          connectionId: input.connectionId,
          calendarId: input.calendarId,
          vendorEventId: input.vendorEventId,
          baloBookingId: input.baloBookingId,
          projectedStart: input.projectedStart,
          projectedEnd: input.projectedEnd,
          updatedAt: new Date(),
        },
      })
      .returning();

    if (result === undefined) {
      throw new Error('Failed to record the provider calendar event');
    }
    return result;
  },

  /**
   * BAL-656 — record the window the vendor event now holds, after a vendor UPDATE succeeded
   * (the amend job, or a drift restore). The other writer of the projected window is
   * `recordProviderEvent`.
   *
   * ⚠ CALL IT ONLY AFTER THE VENDOR ANSWERED SUCCESS. A failed vendor call must leave the old
   * window in place, so the column keeps describing what is actually at the vendor.
   *
   * ⚠ F24 SCOPE — the WHERE binds `id` to its `meetingId`, the EXPERT party, a
   * `provider_event` row and `deleted_at IS NULL`, so a stale or mismatched id stamps nothing.
   * Returns `true` when a row was stamped; `false` means the row was retired (a cancel, a
   * vendor 404) or never matched, which the caller treats as "nothing to record".
   *
   * ⚠ COMPARE-AND-SET. With `expectedProjectedStart`/`expectedProjectedEnd` the WHERE also
   * requires the stored window to equal them; `false` then also means another writer moved
   * the window first.
   */
  async stampProjectedWindow(input: StampProjectedWindowInput): Promise<boolean> {
    const stamped = await db
      .update(meetingCalendarEvents)
      .set({
        projectedStart: input.projectedStart,
        projectedEnd: input.projectedEnd,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(meetingCalendarEvents.id, input.id),
          eq(meetingCalendarEvents.meetingId, input.meetingId),
          eq(meetingCalendarEvents.party, 'expert'),
          eq(meetingCalendarEvents.deliveryMode, 'provider_event'),
          isNull(meetingCalendarEvents.deletedAt),
          ...(input.expectedProjectedStart === undefined
            ? []
            : [eq(meetingCalendarEvents.projectedStart, input.expectedProjectedStart)]),
          ...(input.expectedProjectedEnd === undefined
            ? []
            : [eq(meetingCalendarEvents.projectedEnd, input.expectedProjectedEnd)])
        )
      )
      .returning({ id: meetingCalendarEvents.id });
    return stamped.length > 0;
  },

  /**
   * Record the ICS-FALLBACK CONDITION for one (meeting, party) — ADR-1044 Ruling 1.
   *
   * ⚠ THIS SENDS NOTHING. It persists the fact that this party is delivered by ICS, so the
   * BAL-475 delivery path has a durable row (with its `uid` and `sequence`) to send from
   * instead of re-deriving the condition off `calendar_connections`. Per-recipient send state
   * lives in `meeting_calendar_deliveries`, not here — this row has no recipient grain.
   *
   * ⚠ BAL-475 — THE UPDATE ARM NEVER SETS `uid` OR `sequence`: a retried fallback keeps both.
   *
   * ⚠⚠ IT REFUSES TO OVERWRITE A LIVE `provider_event` ROW, AND THAT REFUSAL IS THE POINT OF
   * `setWhere`. The DO UPDATE arm nulls all four provider columns — it MUST, because a row
   * transitioning to `ics` while keeping a stale `vendor_event_id` violates
   * `meeting_calendar_event_delivery_payload` (**23514**). But nulling them on a row that
   * names a REAL vendor event destroys the only way Balo can address it (`connection_id` +
   * `calendar_id` + `vendor_event_id`) WITHOUT deleting anything at the provider: the event
   * stays on the expert's external calendar for good, blocking a window Balo no longer
   * believes in, and Balo can no longer reach it. So the update is gated on the existing row
   * already being `ics`; a live `provider_event` row updates nothing, returns nothing, and
   * this method THROWS.
   *
   * ⚠ STILL NEVER EXERCISED AGAINST A LIVE PROVIDER ROW, DELIBERATELY GUARDED ANYWAY. Since
   * BAL-475 this is called for the CLIENT party on every fresh booking, and for the EXPERT
   * party both when there is no writable connection and after a FAILED vendor create (decision
   * U3) — in every case before any provider row for that (meeting, party) can exist. The
   * refusal bites the moment BAL-476, a disconnect sweep, or any repair path records an ICS
   * fallback for a meeting that already HAS a provider event.
   *
   * ⚠ THE SANCTIONED ORDER FOR THAT TRANSITION, when it is genuinely wanted: delete the event
   * at the vendor, `softDeleteByMeetingAndParty(meetingId, party)`, THEN record the ICS. The
   * partial unique ignores the soft-deleted row, so this INSERTs beside it — which is why the
   * refusal costs a caller nothing except the vendor delete it owed anyway.
   *
   * ⚠ `targetWhere` — same partial index, same 42P10, see `recordProviderEvent`.
   */
  async recordIcsDelivery(input: RecordIcsDeliveryInput): Promise<MeetingCalendarEvent> {
    const [result] = await db
      .insert(meetingCalendarEvents)
      .values({
        meetingId: input.meetingId,
        party: input.party,
        deliveryMode: 'ics',
      })
      .onConflictDoUpdate({
        target: [meetingCalendarEvents.meetingId, meetingCalendarEvents.party],
        // ⚠⚠ See the warning above. Removing this line breaks EVERY write with 42P10.
        targetWhere: isNull(meetingCalendarEvents.deletedAt),
        set: {
          deliveryMode: 'ics',
          connectionId: null,
          calendarId: null,
          vendorEventId: null,
          baloBookingId: null,
          updatedAt: new Date(),
        },
        /**
         * ⚠⚠ THE ORPHAN GUARD. Unqualified in the DO UPDATE `WHERE`, this reads the EXISTING
         * row (Postgres names the target table there; `excluded` would be the proposed one).
         * An already-`ics` row updates — so a retried fallback stays idempotent — and a live
         * `provider_event` row matches nothing, so the statement affects zero rows and the
         * throw below fires. Removing this line restores a SILENT vendor-event orphan.
         */
        setWhere: eq(meetingCalendarEvents.deliveryMode, 'ics'),
      })
      .returning();

    if (result === undefined) {
      // The ONLY way to get here: the insert conflicted and `setWhere` refused the update, i.e.
      // a live `provider_event` row holds this (meeting, party). Loud beats an orphaned event.
      throw new Error(
        'Refused the ICS calendar delivery: a live provider_event row holds this (meeting, party). ' +
          'Delete the vendor event and soft-delete the row first (BAL-475/476).'
      );
    }
    return result;
  },

  /**
   * The live EXPERT-PARTY PROVIDER EVENT for one meeting, if Balo wrote one.
   *
   * ⚠⚠ THE NARROWING IS THE POINT, AND IT REPLACED A WHOLE-MEETING READ. Since BAL-433 a
   * meeting can hold a row per party, and a row can be an ICS FALLBACK carrying no vendor
   * event at all. Three callers turn this read into a `hasVendorEvent` boolean that feeds the
   * availability exclusion, so an ICS row answering "yes" would drop a real busy block and
   * let the expert be DOUBLE-BOOKED — typecheck-clean, every mocked test green. Only a
   * `provider_event` row counts, and only the expert's.
   *
   * `undefined` genuinely means "no live vendor event for this meeting" — never written (no
   * connection, an ICS fallback, or a failed write), or already cancelled. A caller deleting
   * or amending a vendor event must treat it as "nothing to address", never as an error.
   */
  async findLiveExpertProviderEvent(
    meetingId: string
  ): Promise<MeetingCalendarProviderEvent | undefined> {
    const row = await db.query.meetingCalendarEvents.findFirst({
      where: and(
        eq(meetingCalendarEvents.meetingId, meetingId),
        eq(meetingCalendarEvents.party, 'expert'),
        eq(meetingCalendarEvents.deliveryMode, 'provider_event'),
        isNull(meetingCalendarEvents.deletedAt)
      ),
    });

    // Unreachable under the biconditional CHECK. Answering `undefined` rather than throwing
    // is defence in depth: every caller already reads it as "nothing to address".
    if (row === undefined || !isProviderEvent(row)) {
      return undefined;
    }
    return row;
  },

  /**
   * BAL-475 — the LIVE row with this id, SCOPED to the caller's own (meetingId, party), or
   * `undefined` (soft-deleted, or a mismatch on either scope, ⇒ `undefined`).
   *
   * The send-time guard for a calendar invite: the email channel reads the row's `uid` and
   * CURRENT `sequence` here, BEFORE it reads the meeting window, so a row retired between
   * publish and send (a cancel, a rebook) is never sent against, and a SEQUENCE read before the
   * window is never newer than the window (the bump and the move commit together).
   *
   * ⚠ F24 (fix round 1, S4) — ALL THREE FIELDS ARE IN THE WHERE, not just `id`. A bare
   * `findById` on a table scoped by (meeting, party) is a house-rule deviation (`secure.md` §2:
   * "a bare `findById` on a scoped table is an IDOR-containment finding") even when every
   * caller re-checks the scope itself afterwards, as this one did — a future SECOND caller can
   * forget to. A mismatch on either scope now collapses to `undefined` STRUCTURALLY.
   */
  async findLiveById(input: {
    readonly id: string;
    readonly meetingId: string;
    readonly party: MeetingCalendarEventParty;
  }): Promise<MeetingCalendarEvent | undefined> {
    return db.query.meetingCalendarEvents.findFirst({
      where: and(
        eq(meetingCalendarEvents.id, input.id),
        eq(meetingCalendarEvents.meetingId, input.meetingId),
        eq(meetingCalendarEvents.party, input.party),
        isNull(meetingCalendarEvents.deletedAt)
      ),
    });
  },

  /**
   * BAL-476 — the row with this id, scoped to `(meetingId, party)`, LIVE **OR RETIRED**.
   *
   * ⚠⚠ THE WITHDRAWAL READ, AND NOTHING ELSE MAY CALL IT. {@link findLiveById} deliberately
   * hides a soft-deleted row so a retired series is never RE-ISSUED. A withdrawal is the
   * OPPOSITE act: a `METHOD:CANCEL` must be able to address the very series it is retiring —
   * including on a BullMQ retry that runs after `softDeleteByMeetingAndParty` has already
   * marked the row. The delivery path branches on the iTIP method and on NOTHING else: a
   * `REQUEST` may only address LIVE state, a `CANCEL` may address RETIRED state.
   *
   * ⚠ IT RESURRECTS NOTHING. The caller reads `uid` and `sequence` off the row and writes
   * nothing back; `deleted_at` is not touched here, so the row stays retired and no later
   * `REQUEST` can be issued against it.
   *
   * ⚠ ALL THREE FIELDS ARE IN THE WHERE, exactly as in {@link findLiveById}, and for the same
   * F24 reason. `id` is the PRIMARY KEY, so at most one row can ever match — there is nothing
   * to order or disambiguate — and `(meetingId, party)` is the tenancy scope a bare `findById`
   * would forfeit (`secure.md` §2). A mismatch on either collapses to `undefined`
   * STRUCTURALLY rather than relying on the caller to re-check.
   */
  async findByIdIncludingRetired(input: {
    readonly id: string;
    readonly meetingId: string;
    readonly party: MeetingCalendarEventParty;
  }): Promise<MeetingCalendarEvent | undefined> {
    return db.query.meetingCalendarEvents.findFirst({
      where: and(
        eq(meetingCalendarEvents.id, input.id),
        eq(meetingCalendarEvents.meetingId, input.meetingId),
        eq(meetingCalendarEvents.party, input.party)
      ),
    });
  },

  /**
   * BAL-475 — every LIVE row for one meeting (at most one per party), oldest first with `id`
   * as the tie-break (`created_at` alone is not a total order inside one transaction).
   *
   * The booking and guest-add invite fan-outs read `uid` / `sequence` / `delivery_mode` from
   * here. Soft-deleted rows are excluded: a retired series is never re-sent.
   */
  async listLiveByMeeting(meetingId: string): Promise<MeetingCalendarEvent[]> {
    return db.query.meetingCalendarEvents.findMany({
      where: and(
        eq(meetingCalendarEvents.meetingId, meetingId),
        isNull(meetingCalendarEvents.deletedAt)
      ),
      orderBy: [asc(meetingCalendarEvents.createdAt), asc(meetingCalendarEvents.id)],
    });
  },

  /**
   * Every live vendor event written through ONE connection, oldest first.
   *
   * The disconnect path's sweep list: when an expert disconnects a provider, the events Balo
   * put in THAT calendar are the ones it may still address (a different connection's events
   * live in a different vendor account and are unreachable with this pointer). An ICS row
   * carries no `connection_id`, so it cannot appear here by construction.
   */
  async listLiveByConnectionId(connectionId: string): Promise<MeetingCalendarEvent[]> {
    return db.query.meetingCalendarEvents.findMany({
      where: and(
        eq(meetingCalendarEvents.connectionId, connectionId),
        isNull(meetingCalendarEvents.deletedAt)
      ),
      orderBy: [asc(meetingCalendarEvents.createdAt), asc(meetingCalendarEvents.id)],
    });
  },

  /**
   * BAL-656 — the drift check's read list for ONE connection: every live EXPERT
   * `provider_event` row written through it whose meeting is still `scheduled`, not
   * soft-deleted, and starts after `now`. Soonest meeting first, `id` as the tie-break.
   *
   * Each candidate carries its meeting's current window beside the row, so the caller can
   * skip a row an amend still owns (window ≠ projected window) without a second read.
   * Cancelled, past and soft-deleted meetings drop out here: Balo never restores an event for
   * a call that is no longer on. An `ics` row carries no `connection_id`, so it cannot appear.
   */
  async listDriftCheckCandidatesByConnectionId(
    connectionId: string,
    now: Date
  ): Promise<DriftCheckCandidate[]> {
    const rows = await db
      .select({
        row: meetingCalendarEvents,
        scheduledStart: meetings.scheduledStart,
        scheduledEnd: meetings.scheduledEnd,
      })
      .from(meetingCalendarEvents)
      .innerJoin(meetings, eq(meetings.id, meetingCalendarEvents.meetingId))
      .where(
        and(
          eq(meetingCalendarEvents.connectionId, connectionId),
          eq(meetingCalendarEvents.party, 'expert'),
          eq(meetingCalendarEvents.deliveryMode, 'provider_event'),
          isNull(meetingCalendarEvents.deletedAt),
          eq(meetings.status, 'scheduled'),
          gt(meetings.scheduledStart, now),
          isNull(meetings.deletedAt)
        )
      )
      .orderBy(asc(meetings.scheduledStart), asc(meetingCalendarEvents.id));

    // The narrowing is unreachable under the payload CHECK; it earns the row type without a `!`.
    return rows.flatMap(({ row, scheduledStart, scheduledEnd }) =>
      isProviderEvent(row) ? [{ row, scheduledStart, scheduledEnd }] : []
    );
  },

  /**
   * Soft-delete the live record for one (meeting, PARTY) — the cancel/reschedule path.
   *
   * ⚠ PARTY-SCOPED SINCE BAL-433, AND THAT IS THE WHOLE RENAME. Both callers are expert-side
   * operations (a vendor 404 on the expert's event; the cancel path's delete). A
   * whole-meeting version would soft-delete the CLIENT's row as collateral for a failure that
   * happened on the expert's calendar.
   *
   * ⚠ SOFT DELETE ONLY, and that is what makes rebooking work: the partial unique ignores
   * this row, so the next write for the same (meeting, party) INSERTs beside it instead of
   * failing 23505 against a row the application cannot see
   * (`reference_softdelete_nonpartial_unique_recreate`).
   *
   * ⚠ THIS DOES NOT TOUCH THE VENDOR. Deleting the calendar event at the provider is the
   * caller's separate obligation; this only stops Balo claiming a live event it no longer
   * owns. Marking first and deleting after is the right order — an orphaned vendor event is
   * recoverable via `balo_booking_id`, a lost row is not.
   */
  async softDeleteByMeetingAndParty(
    meetingId: string,
    party: MeetingCalendarEventParty
  ): Promise<void> {
    await db
      .update(meetingCalendarEvents)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(meetingCalendarEvents.meetingId, meetingId),
          eq(meetingCalendarEvents.party, party),
          isNull(meetingCalendarEvents.deletedAt)
        )
      );
  },
};
