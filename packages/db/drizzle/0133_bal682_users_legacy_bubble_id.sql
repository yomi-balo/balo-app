ALTER TABLE "users" ADD COLUMN "legacy_bubble_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "users_legacy_bubble_id_unique" ON "users" USING btree ("legacy_bubble_id");