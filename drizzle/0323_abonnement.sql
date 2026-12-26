CREATE TABLE "billing_accounts" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"offer" text NOT NULL,
	"free_until" timestamp with time zone NOT NULL,
	"missing_since" timestamp with time zone,
	"alert" text,
	"reminders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_accounts_offer_ck" CHECK ("billing_accounts"."offer" IN ('lancement', 'essai'))
);
--> statement-breakpoint
CREATE TABLE "billing_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"collect_on" date NOT NULL,
	"count" integer NOT NULL,
	"total_cents" bigint NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_batches_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "billing_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid,
	"account_ref" uuid NOT NULL,
	"subscription_id" uuid,
	"mandate_id" uuid,
	"number" text NOT NULL,
	"kind" text DEFAULT 'facture' NOT NULL,
	"cancels_id" uuid,
	"place" text NOT NULL,
	"buyer" jsonb NOT NULL,
	"lines" jsonb NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"ht_cents" integer NOT NULL,
	"vat_cents" integer NOT NULL,
	"ttc_cents" integer NOT NULL,
	"status" text NOT NULL,
	"batch_id" uuid,
	"blocks_from" timestamp with time zone,
	"refusal" text,
	"declared_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"paid_by" text,
	"mailed_at" timestamp with time zone,
	"pennylane_id" bigint,
	"einvoice_status" text,
	"einvoice_sent_at" timestamp with time zone,
	"einvoice_error" text,
	"einvoice_attempts" integer DEFAULT 0 NOT NULL,
	"einvoice_next_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "billing_invoices_status_ck" CHECK ("billing_invoices"."status" IN ('a-prelever', 'en-banque', 'a-regler', 'payee', 'annulee')),
	CONSTRAINT "billing_invoices_kind_ck" CHECK ("billing_invoices"."kind" IN ('facture', 'avoir')),
	CONSTRAINT "billing_invoices_total_ck" CHECK ("billing_invoices"."ht_cents" + "billing_invoices"."vat_cents" = "billing_invoices"."ttc_cents")
);
--> statement-breakpoint
CREATE TABLE "billing_mandates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid,
	"company_id" uuid NOT NULL,
	"rum" text NOT NULL,
	"debtor_name" text NOT NULL,
	"siren" text NOT NULL,
	"address" text NOT NULL,
	"postal_code" text NOT NULL,
	"city" text NOT NULL,
	"email" text NOT NULL,
	"iban_enc" text NOT NULL,
	"iban_last4" text NOT NULL,
	"creditor_id" text NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"signer_name" text NOT NULL,
	"signer_user_id" uuid,
	"ip" text,
	"user_agent" text,
	"signed_text_enc" text NOT NULL,
	"signed_hash" text NOT NULL,
	"refusals" integer DEFAULT 0 NOT NULL,
	"mailed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_mandates_rum_unique" UNIQUE("rum")
);
--> statement-breakpoint
CREATE TABLE "billing_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"creditor_id" text NOT NULL,
	"iban_enc" text NOT NULL,
	"iban_last4" text NOT NULL,
	"file_version" text DEFAULT '08' NOT NULL,
	"pennylane_token_enc" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_settings_single_ck" CHECK ("billing_settings"."id" = 1),
	CONSTRAINT "billing_settings_version_ck" CHECK ("billing_settings"."file_version" IN ('08', '02'))
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"place" text NOT NULL,
	"price_cents" integer NOT NULL,
	"starts_on" date NOT NULL,
	"engaged_until" date NOT NULL,
	"invoiced_until" date,
	"ends_on" date,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_trials" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"account_ref" uuid NOT NULL,
	"free_until" timestamp with time zone NOT NULL,
	"debts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"debt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "service_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_batch_id_billing_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."billing_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_mandates" ADD CONSTRAINT "billing_mandates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_invoices_org_idx" ON "billing_invoices" USING btree ("organization_id","issued_on");--> statement-breakpoint
CREATE INDEX "billing_invoices_account_idx" ON "billing_invoices" USING btree ("account_ref");--> statement-breakpoint
CREATE INDEX "billing_invoices_status_idx" ON "billing_invoices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "billing_invoices_batch_idx" ON "billing_invoices" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_period_uq" ON "billing_invoices" USING btree ("subscription_id","period_start") WHERE "billing_invoices"."kind" = 'facture' AND "billing_invoices"."status" <> 'annulee';--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_cancels_uq" ON "billing_invoices" USING btree ("cancels_id") WHERE "billing_invoices"."cancels_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "billing_mandates_org_idx" ON "billing_mandates" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_mandates_active_uq" ON "billing_mandates" USING btree ("organization_id","company_id") WHERE "billing_mandates"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "billing_subscriptions_org_idx" ON "billing_subscriptions" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_subscriptions_live_uq" ON "billing_subscriptions" USING btree ("establishment_id") WHERE "billing_subscriptions"."ended_at" IS NULL;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
