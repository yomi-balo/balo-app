ALTER TABLE "project_requests" ADD COLUMN "billing_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_label" text;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_note" text;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_country_code" char(2);--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_preview_differed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "tax_preview_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "delivered_to_australia" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "delivered_to_australia_set_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_requests" ADD COLUMN "delivered_to_australia_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD COLUMN "billing_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD COLUMN "tax_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD COLUMN "tax_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD COLUMN "tax_label" text;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD COLUMN "tax_note" text;--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_tax_rule_id_tax_rules_id_fk" FOREIGN KEY ("tax_rule_id") REFERENCES "public"."tax_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_delivered_to_australia_set_by_user_id_users_id_fk" FOREIGN KEY ("delivered_to_australia_set_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD CONSTRAINT "project_engagements_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_engagements" ADD CONSTRAINT "project_engagements_tax_rule_id_tax_rules_id_fk" FOREIGN KEY ("tax_rule_id") REFERENCES "public"."tax_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_requests_billing_entity_idx" ON "project_requests" USING btree ("billing_entity_id");--> statement-breakpoint
CREATE INDEX "project_requests_tax_rule_idx" ON "project_requests" USING btree ("tax_rule_id");--> statement-breakpoint
CREATE INDEX "project_requests_delivered_to_australia_set_by_idx" ON "project_requests" USING btree ("delivered_to_australia_set_by_user_id");--> statement-breakpoint
CREATE INDEX "project_requests_tax_lock_pending_idx" ON "project_requests" USING btree ("status","client_billing_confirmed_at") WHERE "project_requests"."client_billing_confirmed_at" IS NOT NULL AND "project_requests"."tax_locked_at" IS NULL AND "project_requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "project_engagement_billing_entity_idx" ON "project_engagements" USING btree ("billing_entity_id");--> statement-breakpoint
CREATE INDEX "project_engagement_tax_rule_idx" ON "project_engagements" USING btree ("tax_rule_id");--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_tax_lock_complete" CHECK (("project_requests"."billing_entity_id" IS NULL AND "project_requests"."tax_rule_id" IS NULL
            AND "project_requests"."tax_rate_bps" IS NULL AND "project_requests"."tax_label" IS NULL
            AND "project_requests"."tax_country_code" IS NULL AND "project_requests"."tax_locked_at" IS NULL
            AND "project_requests"."tax_note" IS NULL AND "project_requests"."tax_preview_rate_bps" IS NULL
            AND "project_requests"."tax_preview_differed" = false)
          OR ("project_requests"."billing_entity_id" IS NOT NULL AND "project_requests"."tax_rule_id" IS NOT NULL
            AND "project_requests"."tax_rate_bps" IS NOT NULL AND "project_requests"."tax_label" IS NOT NULL
            AND "project_requests"."tax_country_code" IS NOT NULL AND "project_requests"."tax_locked_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_tax_rate_range" CHECK (("project_requests"."tax_rate_bps" IS NULL OR "project_requests"."tax_rate_bps" BETWEEN 0 AND 10000)
          AND ("project_requests"."tax_preview_rate_bps" IS NULL OR "project_requests"."tax_preview_rate_bps" BETWEEN 0 AND 10000));--> statement-breakpoint
ALTER TABLE "project_requests" ADD CONSTRAINT "project_requests_delivered_to_australia_set_pair" CHECK (("project_requests"."delivered_to_australia_set_by_user_id" IS NULL) = ("project_requests"."delivered_to_australia_set_at" IS NULL));--> statement-breakpoint
ALTER TABLE "project_engagements" ADD CONSTRAINT "project_engagement_tax_lock_complete" CHECK (("project_engagements"."billing_entity_id" IS NULL) = ("project_engagements"."tax_rule_id" IS NULL)
          AND ("project_engagements"."billing_entity_id" IS NULL) = ("project_engagements"."tax_rate_bps" IS NULL)
          AND ("project_engagements"."billing_entity_id" IS NULL) = ("project_engagements"."tax_label" IS NULL));--> statement-breakpoint
ALTER TABLE "project_engagements" ADD CONSTRAINT "project_engagement_tax_rate_range" CHECK ("project_engagements"."tax_rate_bps" IS NULL OR "project_engagements"."tax_rate_bps" BETWEEN 0 AND 10000);