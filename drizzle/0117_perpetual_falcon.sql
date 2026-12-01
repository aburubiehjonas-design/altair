CREATE TABLE "establishment_fee_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"rate_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"basis" text DEFAULT 'ttc' NOT NULL,
	"match_channel" text,
	"match_payment" text,
	"fixed_monthly_ht" numeric(19, 4),
	"valid_from" date NOT NULL,
	"valid_to" date,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "establishment_fee_rules_kind_ck" CHECK ("establishment_fee_rules"."kind" IN ('plateforme', 'franchise')),
	CONSTRAINT "establishment_fee_rules_basis_ck" CHECK ("establishment_fee_rules"."basis" IN ('ttc', 'ht')),
	CONSTRAINT "establishment_fee_rules_rate_ck" CHECK ("establishment_fee_rules"."rate_pct" >= 0 AND "establishment_fee_rules"."rate_pct" < 100),
	CONSTRAINT "establishment_fee_rules_fixed_ck" CHECK ("establishment_fee_rules"."fixed_monthly_ht" IS NULL OR "establishment_fee_rules"."fixed_monthly_ht" >= 0),
	CONSTRAINT "establishment_fee_rules_channel_ck" CHECK ("establishment_fee_rules"."match_channel" IS NULL OR "establishment_fee_rules"."match_channel" IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')),
	CONSTRAINT "establishment_fee_rules_dates_ck" CHECK ("establishment_fee_rules"."valid_to" IS NULL OR "establishment_fee_rules"."valid_to" >= "establishment_fee_rules"."valid_from"),
	CONSTRAINT "establishment_fee_rules_label_ck" CHECK (char_length("establishment_fee_rules"."label") BETWEEN 1 AND 80)
);
--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "establishment_fee_rules_est_idx" ON "establishment_fee_rules" USING btree ("organization_id","establishment_id");