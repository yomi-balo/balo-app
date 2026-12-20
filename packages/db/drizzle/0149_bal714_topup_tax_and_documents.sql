CREATE TYPE "public"."tax_document_kind" AS ENUM('tax_invoice', 'adjustment_note');--> statement-breakpoint
ALTER TYPE "public"."credit_ledger_reason" ADD VALUE 'topup_refund';--> statement-breakpoint
CREATE TABLE "topup_tax_pins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"credit_minor" integer NOT NULL,
	"tax_minor" integer NOT NULL,
	"tax_rate_bps" integer,
	"tax_label" text,
	"tax_rule_id" uuid,
	"billing_entity_id" uuid,
	"billing_entity_code" "billing_entity_code",
	"no_rule_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topup_tax_pins_credit_positive" CHECK ("topup_tax_pins"."credit_minor" > 0),
	CONSTRAINT "topup_tax_pins_tax_nonneg" CHECK ("topup_tax_pins"."tax_minor" >= 0),
	CONSTRAINT "topup_tax_pins_rate_bps_range" CHECK ("topup_tax_pins"."tax_rate_bps" IS NULL OR "topup_tax_pins"."tax_rate_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "topup_tax_pins_rule_xor_reason" CHECK (("topup_tax_pins"."tax_rule_id" IS NULL) = ("topup_tax_pins"."no_rule_reason" IS NOT NULL)),
	CONSTRAINT "topup_tax_pins_rule_fields_together" CHECK (("topup_tax_pins"."tax_rule_id" IS NULL) = ("topup_tax_pins"."billing_entity_id" IS NULL) AND ("topup_tax_pins"."tax_rule_id" IS NULL) = ("topup_tax_pins"."tax_rate_bps" IS NULL) AND ("topup_tax_pins"."tax_rule_id" IS NULL) = ("topup_tax_pins"."tax_label" IS NULL)),
	CONSTRAINT "topup_tax_pins_rule_has_entity_code" CHECK ("topup_tax_pins"."tax_rule_id" IS NULL OR "topup_tax_pins"."billing_entity_code" IS NOT NULL),
	CONSTRAINT "topup_tax_pins_no_rule_untaxed" CHECK ("topup_tax_pins"."tax_rule_id" IS NOT NULL OR "topup_tax_pins"."tax_minor" = 0)
);
--> statement-breakpoint
CREATE TABLE "tax_document_sequences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"billing_entity_id" uuid NOT NULL,
	"kind" "tax_document_kind" NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_document_sequences_last_number_nonneg" CHECK ("tax_document_sequences"."last_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tax_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"billing_entity_id" uuid NOT NULL,
	"kind" "tax_document_kind" NOT NULL,
	"number" text,
	"company_id" uuid NOT NULL,
	"credit_ledger_id" uuid NOT NULL,
	"original_tax_document_id" uuid,
	"stripe_refund_id" text,
	"amount_ex_tax_minor" integer NOT NULL,
	"tax_minor" integer NOT NULL,
	"total_minor" integer NOT NULL,
	"currency" char(3) DEFAULT 'AUD' NOT NULL,
	"tax_label" text NOT NULL,
	"tax_rate_bps" integer NOT NULL,
	"description" text NOT NULL,
	"issued_at" timestamp with time zone,
	"seller_snapshot" jsonb,
	"buyer_snapshot" jsonb,
	"pdf_storage_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_documents_number_iff_issued" CHECK (("tax_documents"."number" IS NULL) = ("tax_documents"."issued_at" IS NULL)),
	CONSTRAINT "tax_documents_snapshots_iff_issued" CHECK (("tax_documents"."issued_at" IS NULL) = ("tax_documents"."seller_snapshot" IS NULL) AND ("tax_documents"."issued_at" IS NULL) = ("tax_documents"."buyer_snapshot" IS NULL)),
	CONSTRAINT "tax_documents_note_has_original" CHECK (("tax_documents"."kind" = 'adjustment_note') = ("tax_documents"."original_tax_document_id" IS NOT NULL)),
	CONSTRAINT "tax_documents_note_has_refund" CHECK (("tax_documents"."kind" = 'adjustment_note') = ("tax_documents"."stripe_refund_id" IS NOT NULL)),
	CONSTRAINT "tax_documents_amounts_nonneg" CHECK ("tax_documents"."amount_ex_tax_minor" >= 0 AND "tax_documents"."tax_minor" >= 0 AND "tax_documents"."total_minor" > 0),
	CONSTRAINT "tax_documents_total_is_sum" CHECK ("tax_documents"."total_minor" = "tax_documents"."amount_ex_tax_minor" + "tax_documents"."tax_minor"),
	CONSTRAINT "tax_documents_invoice_is_taxed" CHECK ("tax_documents"."kind" <> 'tax_invoice' OR "tax_documents"."tax_minor" > 0),
	CONSTRAINT "tax_documents_rate_bps_range" CHECK ("tax_documents"."tax_rate_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "tax_documents_currency_allowed" CHECK ("tax_documents"."currency" IN ('AUD', 'EUR'))
);
--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "tax_minor" integer;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "tax_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "billing_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "topup_tax_pins" ADD CONSTRAINT "topup_tax_pins_wallet_id_credit_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."credit_wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topup_tax_pins" ADD CONSTRAINT "topup_tax_pins_tax_rule_id_tax_rules_id_fk" FOREIGN KEY ("tax_rule_id") REFERENCES "public"."tax_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topup_tax_pins" ADD CONSTRAINT "topup_tax_pins_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_document_sequences" ADD CONSTRAINT "tax_document_sequences_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_documents" ADD CONSTRAINT "tax_documents_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_documents" ADD CONSTRAINT "tax_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_documents" ADD CONSTRAINT "tax_documents_credit_ledger_id_credit_ledger_id_fk" FOREIGN KEY ("credit_ledger_id") REFERENCES "public"."credit_ledger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_documents" ADD CONSTRAINT "tax_documents_original_tax_document_id_tax_documents_id_fk" FOREIGN KEY ("original_tax_document_id") REFERENCES "public"."tax_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topup_tax_pins_idempotency_key_uidx" ON "topup_tax_pins" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "topup_tax_pins_wallet_id_idx" ON "topup_tax_pins" USING btree ("wallet_id");--> statement-breakpoint
CREATE INDEX "topup_tax_pins_tax_rule_id_idx" ON "topup_tax_pins" USING btree ("tax_rule_id");--> statement-breakpoint
CREATE INDEX "topup_tax_pins_billing_entity_id_idx" ON "topup_tax_pins" USING btree ("billing_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_document_sequences_entity_kind_uidx" ON "tax_document_sequences" USING btree ("billing_entity_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_documents_entity_number_uidx" ON "tax_documents" USING btree ("billing_entity_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_documents_invoice_per_ledger_uidx" ON "tax_documents" USING btree ("credit_ledger_id") WHERE "tax_documents"."kind" = 'tax_invoice';--> statement-breakpoint
CREATE UNIQUE INDEX "tax_documents_stripe_refund_uidx" ON "tax_documents" USING btree ("stripe_refund_id") WHERE "tax_documents"."stripe_refund_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "tax_documents_credit_ledger_id_idx" ON "tax_documents" USING btree ("credit_ledger_id");--> statement-breakpoint
CREATE INDEX "tax_documents_company_created_idx" ON "tax_documents" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tax_documents_entity_issued_idx" ON "tax_documents" USING btree ("billing_entity_id","issued_at");--> statement-breakpoint
CREATE INDEX "tax_documents_original_idx" ON "tax_documents" USING btree ("original_tax_document_id");--> statement-breakpoint
CREATE INDEX "tax_documents_pending_idx" ON "tax_documents" USING btree ("created_at") WHERE "tax_documents"."issued_at" IS NULL;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_tax_rule_id_tax_rules_id_fk" FOREIGN KEY ("tax_rule_id") REFERENCES "public"."tax_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_billing_entity_id_billing_entities_id_fk" FOREIGN KEY ("billing_entity_id") REFERENCES "public"."billing_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_ledger_tax_rule_id_idx" ON "credit_ledger" USING btree ("tax_rule_id");--> statement-breakpoint
CREATE INDEX "credit_ledger_billing_entity_id_idx" ON "credit_ledger" USING btree ("billing_entity_id");--> statement-breakpoint
CREATE INDEX "credit_ledger_stripe_charge_idx" ON "credit_ledger" USING btree ("stripe_charge_id") WHERE "credit_ledger"."stripe_charge_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_tax_triplet" CHECK (("credit_ledger"."tax_minor" IS NULL) = ("credit_ledger"."tax_rule_id" IS NULL) AND ("credit_ledger"."tax_rule_id" IS NULL) = ("credit_ledger"."billing_entity_id" IS NULL));--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_tax_minor_nonneg" CHECK ("credit_ledger"."tax_minor" IS NULL OR "credit_ledger"."tax_minor" >= 0);