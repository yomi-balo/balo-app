ALTER TABLE "companies" ADD COLUMN "delivered_to_australia" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "delivered_to_australia_set_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "delivered_to_australia_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_delivered_to_australia_set_by_user_id_users_id_fk" FOREIGN KEY ("delivered_to_australia_set_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "companies_delivered_to_australia_set_by_user_id_idx" ON "companies" USING btree ("delivered_to_australia_set_by_user_id");