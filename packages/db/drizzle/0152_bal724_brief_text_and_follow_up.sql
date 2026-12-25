ALTER TABLE "project_brief_parses" DROP CONSTRAINT "project_brief_parses_exactly_one_source";--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD COLUMN "source_text" text;--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD COLUMN "parent_parse_id" uuid;--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD COLUMN "follow_up_answer" text;--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD COLUMN "follow_up" jsonb;--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD CONSTRAINT "project_brief_parses_parent_parse_fk" FOREIGN KEY ("parent_parse_id") REFERENCES "public"."project_brief_parses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_brief_parses_parent_parse_idx" ON "project_brief_parses" USING btree ("parent_parse_id");--> statement-breakpoint
ALTER TABLE "project_brief_parses" ADD CONSTRAINT "project_brief_parses_requester_or_case_source" CHECK (((jsonb_array_length("project_brief_parses"."source_documents") > 0) OR ("project_brief_parses"."source_text" IS NOT NULL)) <> ("project_brief_parses"."source_engagement_id" IS NOT NULL));