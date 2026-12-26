CREATE TYPE "public"."request_starter_origin" AS ENUM('seed', 'admin', 'ai');--> statement-breakpoint
CREATE TYPE "public"."request_starter_status" AS ENUM('suggested', 'live', 'hidden', 'merged');--> statement-breakpoint
CREATE TABLE "request_starter_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_request_id" uuid NOT NULL,
	"starter_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "request_starters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vertical_id" uuid NOT NULL,
	"label" text NOT NULL,
	"starter_text" text NOT NULL,
	"status" "request_starter_status" DEFAULT 'suggested' NOT NULL,
	"origin" "request_starter_origin" NOT NULL,
	"merged_into_id" uuid,
	"closest_starter_id" uuid,
	"previous_status" "request_starter_status",
	"sort_order" integer DEFAULT 0 NOT NULL,
	"pin_start_date" date,
	"pin_end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "request_starters_label_length" CHECK (char_length(btrim("request_starters"."label")) BETWEEN 1 AND 40),
	CONSTRAINT "request_starters_text_length" CHECK (char_length(btrim("request_starters"."starter_text")) BETWEEN 1 AND 300),
	CONSTRAINT "request_starters_merged_has_target" CHECK (("request_starters"."status" = 'merged') = ("request_starters"."merged_into_id" IS NOT NULL)),
	CONSTRAINT "request_starters_not_merged_into_self" CHECK ("request_starters"."merged_into_id" IS NULL OR "request_starters"."merged_into_id" <> "request_starters"."id"),
	CONSTRAINT "request_starters_retired_has_previous_status" CHECK (("request_starters"."status" IN ('hidden', 'merged')) = ("request_starters"."previous_status" IS NOT NULL)),
	CONSTRAINT "request_starters_previous_status_restorable" CHECK ("request_starters"."previous_status" IS NULL OR "request_starters"."previous_status" IN ('suggested', 'live')),
	CONSTRAINT "request_starters_pin_paired" CHECK (("request_starters"."pin_start_date" IS NULL) = ("request_starters"."pin_end_date" IS NULL)),
	CONSTRAINT "request_starters_pin_ordered" CHECK ("request_starters"."pin_start_date" IS NULL OR "request_starters"."pin_start_date" <= "request_starters"."pin_end_date"),
	CONSTRAINT "request_starters_pin_only_when_live" CHECK ("request_starters"."pin_start_date" IS NULL OR "request_starters"."status" = 'live')
);
--> statement-breakpoint
ALTER TABLE "request_starter_matches" ADD CONSTRAINT "request_starter_matches_starter_id_request_starters_id_fk" FOREIGN KEY ("starter_id") REFERENCES "public"."request_starters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_starter_matches" ADD CONSTRAINT "request_starter_matches_project_request_fk" FOREIGN KEY ("project_request_id") REFERENCES "public"."project_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_starters" ADD CONSTRAINT "request_starters_vertical_id_verticals_id_fk" FOREIGN KEY ("vertical_id") REFERENCES "public"."verticals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_starters" ADD CONSTRAINT "request_starters_merged_into_id_request_starters_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."request_starters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_starters" ADD CONSTRAINT "request_starters_closest_starter_id_request_starters_id_fk" FOREIGN KEY ("closest_starter_id") REFERENCES "public"."request_starters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "request_starter_matches_project_request_id_uidx" ON "request_starter_matches" USING btree ("project_request_id");--> statement-breakpoint
CREATE INDEX "request_starter_matches_starter_id_created_at_idx" ON "request_starter_matches" USING btree ("starter_id","created_at");--> statement-breakpoint
CREATE INDEX "request_starters_vertical_status_idx" ON "request_starters" USING btree ("vertical_id","status");--> statement-breakpoint
CREATE INDEX "request_starters_merged_into_id_idx" ON "request_starters" USING btree ("merged_into_id");--> statement-breakpoint
CREATE INDEX "request_starters_closest_starter_id_idx" ON "request_starters" USING btree ("closest_starter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "request_starters_vertical_label_live_uidx" ON "request_starters" USING btree ("vertical_id",lower(btrim("label"))) WHERE "request_starters"."deleted_at" IS NULL;--> statement-breakpoint
-- BAL-726 SEED
-- Hand-appended after the generated DDL: the four Salesforce starters ship live, so the Describe
-- step shows real rows from the first deploy. The previous build never reads this table, so the
-- seed is safe while it is live. Both enum types come from a `CREATE TYPE` above, so their labels
-- are usable at once (only an `ADD VALUE` label is not, 55P04). On a database with no Salesforce
-- vertical (CI's empty one) this inserts nothing, and `seedReference` seeds the same four later.
-- `invariants/request-starters-seed-parity.test.ts` pins these rows to
-- `SALESFORCE_SEED_REQUEST_STARTERS`.
INSERT INTO "request_starters" ("vertical_id", "label", "starter_text", "status", "origin", "sort_order")
SELECT v."id", s."label", s."starter_text", 'live'::"request_starter_status", 'seed'::"request_starter_origin", s."sort_order"
FROM (
  VALUES
    ('Move from HubSpot', 'We''re moving off HubSpot and onto Salesforce. The data we need to bring across is', 0),
    ('Fix or tidy our org', 'Our Salesforce org has become hard to use. The main problems are', 1),
    ('Connect another system', 'We need Salesforce to share data with', 2),
    ('Automate manual work', 'We''re still doing this by hand and want Salesforce to handle', 3)
) AS s("label", "starter_text", "sort_order")
JOIN "verticals" v ON v."slug" = 'salesforce';
