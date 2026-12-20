CREATE TYPE "public"."billing_entity_code" AS ENUM('AU', 'IE');--> statement-breakpoint
CREATE TYPE "public"."billing_entity_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TYPE "public"."billing_region" AS ENUM('AU', 'EU', 'EUROPE_OTHER', 'ROW');--> statement-breakpoint
CREATE TYPE "public"."tax_client_scope" AS ENUM('domestic', 'eu_other', 'foreign');--> statement-breakpoint
CREATE TYPE "public"."tax_id_condition" AS ENUM('any', 'valid', 'invalid_or_missing');--> statement-breakpoint
CREATE TABLE "billing_entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" "billing_entity_code" NOT NULL,
	"display_name" text NOT NULL,
	"legal_name" text,
	"tax_number" text,
	"address" text,
	"country_code" char(2) NOT NULL,
	"invoice_currency" char(3) NOT NULL,
	"xero_tenant_id" text,
	"status" "billing_entity_status" DEFAULT 'inactive' NOT NULL,
	"activated_at" timestamp with time zone,
	"activated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "billing_entities_active_has_activated_at" CHECK ("billing_entities"."status" = 'inactive' OR "billing_entities"."activated_at" IS NOT NULL),
	CONSTRAINT "billing_entities_invoice_currency_allowed" CHECK ("billing_entities"."invoice_currency" IN ('AUD', 'EUR')),
	CONSTRAINT "billing_entities_legal_name_not_blank" CHECK ("billing_entities"."legal_name" IS NULL OR btrim("billing_entities"."legal_name") <> ''),
	CONSTRAINT "billing_entities_tax_number_not_blank" CHECK ("billing_entities"."tax_number" IS NULL OR btrim("billing_entities"."tax_number") <> ''),
	CONSTRAINT "billing_entities_address_not_blank" CHECK ("billing_entities"."address" IS NULL OR btrim("billing_entities"."address") <> '')
);
--> statement-breakpoint
CREATE TABLE "billing_entity_routing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"region" "billing_region" NOT NULL,
	"billing_entity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tax_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"billing_entity_id" uuid NOT NULL,
	"client_scope" "tax_client_scope" NOT NULL,
	"tax_id_condition" "tax_id_condition" NOT NULL,
	"tax_label" text NOT NULL,
	"rate_bps" integer,
	"invoice_note" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "tax_rules_rate_bps_range" CHECK ("tax_rules"."rate_bps" IS NULL OR "tax_rules"."rate_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "tax_rules_positive_rate_has_label" CHECK ("tax_rules"."rate_bps" IS NULL OR "tax_rules"."rate_bps" = 0 OR btrim("tax_rules"."tax_label") <> '')
);
--> statement-breakpoint
ALTER TABLE "billing_entities" ADD CONSTRAINT "billing_entities_activated_by_user_id_users_id_fk" FOREIGN KEY ("activated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_entity_routing" ADD CONSTRAINT "billing_entity_routing_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rules" ADD CONSTRAINT "tax_rules_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_entities_code_live_uidx" ON "billing_entities" USING btree ("code") WHERE "billing_entities"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "billing_entities_activated_by_user_id_idx" ON "billing_entities" USING btree ("activated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_entity_routing_region_live_uidx" ON "billing_entity_routing" USING btree ("region") WHERE "billing_entity_routing"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "billing_entity_routing_billing_entity_id_idx" ON "billing_entity_routing" USING btree ("billing_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rules_entity_scope_condition_live_uidx" ON "tax_rules" USING btree ("billing_entity_id","client_scope","tax_id_condition") WHERE "tax_rules"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "tax_rules_billing_entity_id_idx" ON "tax_rules" USING btree ("billing_entity_id");--> statement-breakpoint
-- BAL-711 SEED (ADR-1066)
-- Hand-appended after the generated DDL: the billing companies, routing and tax rules ship
-- pre-filled, because tax fails closed and an empty table would resolve every client to "no
-- rule". The previous build never reads these tables, so the seed is safe while it is live.
-- Every enum label used here comes from a `CREATE TYPE` above, which is usable at once (only an
-- `ADD VALUE` label is not, 55P04).
--
-- (a) Balo AU is live from the start; Balo IE is switched off. Legal details are NULL ("not
-- set") for both, and staff fill them in on /admin/config/tax. Balo AU's `activated_by_user_id`
-- is NULL: a system migration has no actor, and no audit row is written.
INSERT INTO "billing_entities" ("code", "display_name", "country_code", "invoice_currency", "status", "activated_at")
VALUES
  ('AU', 'Balo AU', 'AU', 'AUD', 'active', now()),
  ('IE', 'Balo IE', 'IE', 'EUR', 'inactive', NULL);--> statement-breakpoint
-- (b) Every region routes to Balo AU.
INSERT INTO "billing_entity_routing" ("region", "billing_entity_id")
SELECT r."region"::"billing_region", be."id"
FROM (VALUES ('AU'), ('EU'), ('EUROPE_OTHER'), ('ROW')) AS r("region")
CROSS JOIN "billing_entities" be
WHERE be."code" = 'AU' AND be."deleted_at" IS NULL;--> statement-breakpoint
-- (c) The six tax rules. A NULL `rate_bps` is "rate not set": Balo IE's VAT rows stay blank
-- until staff enter the rate, and Balo IE cannot be switched on before then.
INSERT INTO "tax_rules" ("billing_entity_id", "client_scope", "tax_id_condition", "tax_label", "rate_bps", "invoice_note")
SELECT be."id", r."client_scope"::"tax_client_scope", r."tax_id_condition"::"tax_id_condition", r."tax_label", r."rate_bps", r."invoice_note"
FROM (
  VALUES
    ('AU', 'domestic', 'any', 'GST', 1000, NULL),
    ('AU', 'foreign', 'any', 'None', 0, 'GST-free: export of services'),
    ('IE', 'domestic', 'any', 'VAT', NULL, NULL),
    ('IE', 'eu_other', 'valid', 'None', 0, 'Reverse charge: customer accounts for VAT'),
    ('IE', 'eu_other', 'invalid_or_missing', 'VAT', NULL, NULL),
    ('IE', 'foreign', 'any', 'None', 0, 'Outside the scope of EU VAT')
) AS r("code", "client_scope", "tax_id_condition", "tax_label", "rate_bps", "invoice_note")
JOIN "billing_entities" be ON be."code" = r."code"::"billing_entity_code" AND be."deleted_at" IS NULL;
