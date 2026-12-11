-- BAL-688: payout details and the payee move from the expert profile to the agency (ADR-1034).
-- Expand only: the build this replaces still reads and upserts by `expert_profile_id`.
--
-- THE GENERATED DDL:
--  - `expert_payout_details.expert_profile_id` loses NOT NULL, and its FK is re-created with
--    ON DELETE SET NULL instead of CASCADE (the DROP CONSTRAINT / ADD CONSTRAINT pair), so
--    deleting a profile never deletes an agency's bank details. Its plain UNIQUE is kept: the
--    old build upserts ON CONFLICT ("expert_profile_id"), and Postgres allows many NULLs under it.
--  - `agency_id` (nullable, FK agencies ON DELETE RESTRICT) on both payout tables, a partial
--    unique on live stamped details rows, and an index on the records column.
--
-- THIS FILE WAS HAND-EDITED after `drizzle-kit generate`: this header and exactly FOUR backfill
-- UPDATEs were added after the two ADD COLUMNs. Nothing generated was reordered or removed.
--
-- THE BACKFILL, in order:
--  1. Losers. Per agency, the candidates are its live stamped details row (if any) and every
--     live unstamped row whose profile links that agency. They rank: a stamped row first, then
--     a row whose profile's user is not soft-deleted, then the row of the profile whose user is
--     the agency's live owner, then the latest coalesce(verified_at, beneficiary_registered_at)
--     with rows that have neither last (so an unverified recent row never beats a verified old
--     one), then the latest created_at, then id. Every unstamped row ranked below first is
--     soft-deleted (never hard-deleted) and keeps `agency_id` NULL. `pickPayoutDetailsWinner` in
--     the payouts repository shares the owner and recency keys but not the first two: the
--     backfill script only adopts rows of live users, and there the agency's stamped row is the
--     one being challenged, so it cannot rank first by being stamped.
--  2. Winners. Each remaining live unstamped row takes its profile's agency, unless that agency
--     already has a live stamped row.
--  3. Records from the pin. A payout record whose session has an engagement takes that
--     engagement's `delivering_agency_id` when the pin is set.
--  4. Records from the profile. A payout record whose session has NO engagement takes the
--     delivering profile's `agency_id`. A NULL engagement pin is never filled from the profile.
--
-- Every statement writes only live unstamped details rows or records whose `agency_id` IS NULL,
-- so a second run changes nothing. Re-run 1-4 to stamp rows the old build writes between this
-- migration and the new build going live. No statement touches `updated_at` or any
-- `airwallex_*` / `beneficiary_*` column, and nothing enqueues work, so no Airwallex beneficiary
-- is registered again. Soft-deleted payout records are backfilled too: payee history is kept.
--
-- The integration harness migrates an EMPTY database, so the backfill touches 0 rows there;
-- `payouts-agency-backfill.integration.test.ts` lifts each statement by its tag and runs it.
ALTER TABLE "expert_payout_details" DROP CONSTRAINT "expert_payout_details_expert_profile_id_expert_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "expert_payout_details" ALTER COLUMN "expert_profile_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "expert_payout_details" ADD COLUMN "agency_id" uuid;--> statement-breakpoint
ALTER TABLE "expert_payout_records" ADD COLUMN "agency_id" uuid;--> statement-breakpoint
-- [0135 backfill 1: details losers]
WITH "candidates" AS (
  SELECT
    d."id",
    coalesce(d."agency_id", ep."agency_id") AS "payee_agency_id",
    d."agency_id" IS NOT NULL AS "stamped",
    NOT EXISTS (
      SELECT 1
      FROM "users" AS u
      WHERE u."id" = ep."user_id"
        AND u."deleted_at" IS NOT NULL
    ) AS "live_user",
    EXISTS (
      SELECT 1
      FROM "agency_members" AS am
      WHERE am."agency_id" = coalesce(d."agency_id", ep."agency_id")
        AND am."user_id" = ep."user_id"
        AND am."role" = 'owner'
        AND am."deleted_at" IS NULL
    ) AS "owner_row",
    coalesce(d."verified_at", d."beneficiary_registered_at") AS "verified_recency",
    d."created_at"
  FROM "expert_payout_details" AS d
  LEFT JOIN "expert_profiles" AS ep ON ep."id" = d."expert_profile_id"
  WHERE d."deleted_at" IS NULL
    AND coalesce(d."agency_id", ep."agency_id") IS NOT NULL
),
"ranked" AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "payee_agency_id"
      ORDER BY "stamped" DESC, "live_user" DESC, "owner_row" DESC,
        "verified_recency" DESC NULLS LAST, "created_at" DESC, "id"
    ) AS "rank"
  FROM "candidates"
)
UPDATE "expert_payout_details" AS d
SET "deleted_at" = now()
FROM "ranked" AS r
WHERE r."id" = d."id"
  AND r."rank" > 1
  AND d."agency_id" IS NULL
  AND d."deleted_at" IS NULL;--> statement-breakpoint
-- [0135 backfill 2: details winners]
UPDATE "expert_payout_details" AS d
SET "agency_id" = ep."agency_id"
FROM "expert_profiles" AS ep
WHERE ep."id" = d."expert_profile_id"
  AND d."agency_id" IS NULL
  AND d."deleted_at" IS NULL
  AND ep."agency_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "expert_payout_details" AS stamped
    WHERE stamped."agency_id" = ep."agency_id"
      AND stamped."deleted_at" IS NULL
  );--> statement-breakpoint
-- [0135 backfill 3: records from the engagement pin]
UPDATE "expert_payout_records" AS r
SET "agency_id" = e."delivering_agency_id"
FROM "credit_sessions" AS cs
JOIN "engagements" AS e ON e."id" = cs."engagement_id"
WHERE cs."id" = r."session_id"
  AND r."agency_id" IS NULL
  AND e."delivering_agency_id" IS NOT NULL;--> statement-breakpoint
-- [0135 backfill 4: records from the delivering profile]
UPDATE "expert_payout_records" AS r
SET "agency_id" = ep."agency_id"
FROM "credit_sessions" AS cs, "expert_profiles" AS ep
WHERE cs."id" = r."session_id"
  AND cs."engagement_id" IS NULL
  AND ep."id" = r."expert_profile_id"
  AND r."agency_id" IS NULL
  AND ep."agency_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "expert_payout_details" ADD CONSTRAINT "expert_payout_details_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expert_payout_details" ADD CONSTRAINT "expert_payout_details_expert_profile_id_expert_profiles_id_fk" FOREIGN KEY ("expert_profile_id") REFERENCES "public"."expert_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expert_payout_records" ADD CONSTRAINT "expert_payout_records_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "expert_payout_details_agency_live_uq" ON "expert_payout_details" USING btree ("agency_id") WHERE "expert_payout_details"."deleted_at" IS NULL AND "expert_payout_details"."agency_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "expert_payout_records_agency_idx" ON "expert_payout_records" USING btree ("agency_id");