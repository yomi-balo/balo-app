-- BAL-656: the projected window on `meeting_calendar_events` — the start and end Balo last wrote
-- to the vendor event, which the calendar drift check compares the event it reads back against.
-- Expand only: both columns are nullable, and the build this replaces still inserts provider rows
-- without them.
--
-- THE GENERATED DDL: the two `ADD COLUMN`s, the new `meeting_calendar_event_projected_window`
-- CHECK (both-or-neither, start before end), and `meeting_calendar_event_delivery_payload`
-- re-created so its `ics` arm also requires both columns NULL. The DROP CONSTRAINT is that
-- redefinition, deliberate, not a lost constraint. The `provider_event` arm is unchanged.
--
-- HAND-ADDED: the backfill UPDATE between the columns and the CHECKs. Every live `provider_event`
-- row takes its meeting's current window, the best record of what Balo last wrote: every write
-- path (create, adopt, amend) sends the meeting's window. A row whose amend failed every retry is
-- the one exception, and the drift check skips it either way as `amend_pending`. `ics` and
-- soft-deleted rows stay NULL. `updated_at` is deliberately not bumped. Meetings already satisfy
-- `scheduled_start < scheduled_end` (`meeting_scheduled_start_before_end`), so every backfilled
-- row passes the new CHECK. The integration harness migrates an empty database, so this touches
-- 0 rows there.
ALTER TABLE "meeting_calendar_events" DROP CONSTRAINT "meeting_calendar_event_delivery_payload";--> statement-breakpoint
ALTER TABLE "meeting_calendar_events" ADD COLUMN "projected_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_calendar_events" ADD COLUMN "projected_end" timestamp with time zone;--> statement-breakpoint
UPDATE "meeting_calendar_events" AS "mce" SET "projected_start" = "m"."scheduled_start", "projected_end" = "m"."scheduled_end" FROM "meetings" AS "m" WHERE "m"."id" = "mce"."meeting_id" AND "mce"."delivery_mode" = 'provider_event' AND "mce"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "meeting_calendar_events" ADD CONSTRAINT "meeting_calendar_event_projected_window" CHECK (("meeting_calendar_events"."projected_start" IS NULL) = ("meeting_calendar_events"."projected_end" IS NULL) AND ("meeting_calendar_events"."projected_start" IS NULL OR "meeting_calendar_events"."projected_start" < "meeting_calendar_events"."projected_end"));--> statement-breakpoint
ALTER TABLE "meeting_calendar_events" ADD CONSTRAINT "meeting_calendar_event_delivery_payload" CHECK (("meeting_calendar_events"."delivery_mode" = 'provider_event' AND "meeting_calendar_events"."connection_id" IS NOT NULL AND "meeting_calendar_events"."calendar_id" IS NOT NULL AND "meeting_calendar_events"."vendor_event_id" IS NOT NULL AND "meeting_calendar_events"."balo_booking_id" IS NOT NULL) OR ("meeting_calendar_events"."delivery_mode" = 'ics' AND "meeting_calendar_events"."connection_id" IS NULL AND "meeting_calendar_events"."calendar_id" IS NULL AND "meeting_calendar_events"."vendor_event_id" IS NULL AND "meeting_calendar_events"."balo_booking_id" IS NULL AND "meeting_calendar_events"."projected_start" IS NULL AND "meeting_calendar_events"."projected_end" IS NULL));