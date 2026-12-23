CREATE TABLE "billing_accounts" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"offer" text NOT NULL,
	"free_until" timestamp with time zone NOT NULL,
	"status" text,
	"packs" jsonb,
	"establishments" integer,
	"current_period_end" timestamp with time zone,
	"paid_packs" jsonb,
	"unit_cents" integer,
	"cancel_at" timestamp with time zone,
	"past_due_since" timestamp with time zone,
	"missing_since" timestamp with time zone,
	"disputes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"collection_paused" boolean DEFAULT false NOT NULL,
	"checked_at" timestamp with time zone,
	"alert" text,
	"reminders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_accounts_offer_ck" CHECK ("billing_accounts"."offer" IN ('lancement', 'essai'))
);
--> statement-breakpoint
CREATE TABLE "billing_einvoices" (
	"stripe_invoice_id" text PRIMARY KEY NOT NULL,
	"organization_id" uuid,
	"stripe_customer_id" text NOT NULL,
	"number" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"pennylane_customer_id" bigint,
	"pennylane_id" bigint,
	"platform_status" text,
	"reason" text,
	"sent_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"next_try_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_payers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"checkout_session_id" text,
	"method" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_payers_stripe_customer_id_unique" UNIQUE("stripe_customer_id")
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"stripe_subscription_id" text PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"payer_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"status" text NOT NULL,
	"packs" jsonb NOT NULL,
	"paid_packs" jsonb,
	"chosen_at" timestamp with time zone NOT NULL,
	"unit_cents" integer,
	"discounted" boolean DEFAULT false NOT NULL,
	"current_period_end" timestamp with time zone,
	"cancel_at" timestamp with time zone,
	"resigned" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
ALTER TABLE "billing_einvoices" ADD CONSTRAINT "billing_einvoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payers" ADD CONSTRAINT "billing_payers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_payer_id_billing_payers_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."billing_payers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_einvoices_org_idx" ON "billing_einvoices" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "billing_einvoices_next_idx" ON "billing_einvoices" USING btree ("next_try_at");--> statement-breakpoint
CREATE INDEX "billing_einvoices_customer_idx" ON "billing_einvoices" USING btree ("stripe_customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payers_company_uq" ON "billing_payers" USING btree ("organization_id","company_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_org_idx" ON "billing_subscriptions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_payer_idx" ON "billing_subscriptions" USING btree ("payer_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
