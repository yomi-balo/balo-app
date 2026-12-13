CREATE TYPE "public"."inbound_email_attachment_status" AS ENUM('pending', 'stored', 'failed');--> statement-breakpoint
CREATE TYPE "public"."inbound_email_reply_status" AS ENUM('filed', 'held');--> statement-breakpoint
CREATE TYPE "public"."inbound_email_sender_class" AS ENUM('contact', 'member', 'domain', 'outside');--> statement-breakpoint
CREATE TABLE "email_reply_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_request_id" uuid NOT NULL,
	"proposal_share_link_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "inbound_email_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inbound_email_reply_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"declared_size_bytes" integer NOT NULL,
	"size_bytes" integer,
	"status" "inbound_email_attachment_status" DEFAULT 'pending' NOT NULL,
	"provider_download_token" text,
	"r2_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "inbound_email_attachments_r2_key_iff_stored" CHECK (("inbound_email_attachments"."status" = 'stored') = ("inbound_email_attachments"."r2_key" IS NOT NULL)),
	CONSTRAINT "inbound_email_attachments_token_only_pending" CHECK ("inbound_email_attachments"."status" = 'pending' OR "inbound_email_attachments"."provider_download_token" IS NULL),
	CONSTRAINT "inbound_email_attachments_declared_size_nonneg" CHECK ("inbound_email_attachments"."declared_size_bytes" >= 0),
	CONSTRAINT "inbound_email_attachments_size_nonneg" CHECK ("inbound_email_attachments"."size_bytes" IS NULL OR "inbound_email_attachments"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inbound_email_replies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_reply_route_id" uuid,
	"project_request_id" uuid NOT NULL,
	"provider_message_id" text NOT NULL,
	"sender_address" text NOT NULL,
	"sender_name" text,
	"sender_class" "inbound_email_sender_class" NOT NULL,
	"status" "inbound_email_reply_status" NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"spam_score" real,
	"sent_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "email_reply_routes" ADD CONSTRAINT "email_reply_routes_project_request_id_project_requests_id_fk" FOREIGN KEY ("project_request_id") REFERENCES "public"."project_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_routes" ADD CONSTRAINT "email_reply_routes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_routes" ADD CONSTRAINT "email_reply_routes_proposal_share_link_fk" FOREIGN KEY ("proposal_share_link_id") REFERENCES "public"."proposal_share_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_email_attachments" ADD CONSTRAINT "inbound_email_attachments_reply_fk" FOREIGN KEY ("inbound_email_reply_id") REFERENCES "public"."inbound_email_replies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_email_replies" ADD CONSTRAINT "inbound_email_replies_route_fk" FOREIGN KEY ("email_reply_route_id") REFERENCES "public"."email_reply_routes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_email_replies" ADD CONSTRAINT "inbound_email_replies_project_request_fk" FOREIGN KEY ("project_request_id") REFERENCES "public"."project_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_reply_routes_token_hash_idx" ON "email_reply_routes" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "email_reply_routes_project_request_idx" ON "email_reply_routes" USING btree ("project_request_id");--> statement-breakpoint
CREATE INDEX "email_reply_routes_proposal_share_link_idx" ON "email_reply_routes" USING btree ("proposal_share_link_id");--> statement-breakpoint
CREATE INDEX "email_reply_routes_created_by_idx" ON "email_reply_routes" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "inbound_email_attachments_reply_idx" ON "inbound_email_attachments" USING btree ("inbound_email_reply_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_email_attachments_r2_key_idx" ON "inbound_email_attachments" USING btree ("r2_key");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_email_replies_message_route_idx" ON "inbound_email_replies" USING btree ("provider_message_id","email_reply_route_id");--> statement-breakpoint
CREATE INDEX "inbound_email_replies_request_received_idx" ON "inbound_email_replies" USING btree ("project_request_id","received_at");--> statement-breakpoint
CREATE INDEX "inbound_email_replies_route_idx" ON "inbound_email_replies" USING btree ("email_reply_route_id");