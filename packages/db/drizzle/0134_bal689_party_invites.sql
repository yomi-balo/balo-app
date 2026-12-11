CREATE TABLE "party_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"party_type" "party_type" NOT NULL,
	"party_id" uuid NOT NULL,
	"email" text NOT NULL,
	"invited_by_user_id" uuid NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"send_count" integer DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "party_invites" ADD CONSTRAINT "party_invites_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_invites" ADD CONSTRAINT "party_invites_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "party_invites_live_unique_idx" ON "party_invites" USING btree ("party_type","party_id","email") WHERE "party_invites"."deleted_at" IS NULL AND "party_invites"."accepted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "party_invites_party_idx" ON "party_invites" USING btree ("party_type","party_id");--> statement-breakpoint
CREATE INDEX "party_invites_email_idx" ON "party_invites" USING btree ("email");--> statement-breakpoint
CREATE INDEX "party_invites_invited_by_idx" ON "party_invites" USING btree ("invited_by_user_id");--> statement-breakpoint
CREATE INDEX "party_invites_accepted_by_idx" ON "party_invites" USING btree ("accepted_by_user_id");