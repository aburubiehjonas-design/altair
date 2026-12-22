CREATE TABLE "billing_accounts" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"offer" text NOT NULL,
	"free_until" timestamp with time zone NOT NULL,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"checkout_session_id" text,
	"status" text,
	"packs" jsonb,
	"establishments" integer,
	"commitment_started_at" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"paid_packs" jsonb,
	"paid_establishments" integer,
	"unit_cents" integer,
	"cancel_at" timestamp with time zone,
	"past_due_since" timestamp with time zone,
	"disputes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"collection_paused" boolean DEFAULT false NOT NULL,
	"checked_at" timestamp with time zone,
	"alert" text,
	"reminders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_accounts_stripe_customer_id_unique" UNIQUE("stripe_customer_id"),
	CONSTRAINT "billing_accounts_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id"),
	CONSTRAINT "billing_accounts_offer_ck" CHECK ("billing_accounts"."offer" IN ('lancement', 'essai'))
);
--> statement-breakpoint
CREATE TABLE "billing_trials" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"account_ref" uuid NOT NULL,
	"free_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "service_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
