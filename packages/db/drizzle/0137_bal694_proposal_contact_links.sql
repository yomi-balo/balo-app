ALTER TABLE "proposal_share_links" ADD COLUMN "is_contact_link" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "proposal_share_links" ADD COLUMN "pdf_attached" boolean;--> statement-breakpoint
ALTER TABLE "proposal_share_links" ADD COLUMN "note_html" text;--> statement-breakpoint
ALTER TABLE "proposal_share_links" ADD COLUMN "recipient_first_name" text;--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_share_link_contact_live_idx" ON "proposal_share_links" USING btree ("relationship_id") WHERE "proposal_share_links"."is_contact_link" AND "proposal_share_links"."deleted_at" IS NULL AND "proposal_share_links"."revoked_at" IS NULL;