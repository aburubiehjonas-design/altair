CREATE TABLE "investment_scenarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'etude' NOT NULL,
	"price" numeric(19, 4) DEFAULT '0' NOT NULL,
	"fees" numeric(19, 4) DEFAULT '0' NOT NULL,
	"works" numeric(19, 4) DEFAULT '0' NOT NULL,
	"working_capital" numeric(19, 4) DEFAULT '0' NOT NULL,
	"equity" numeric(19, 4) DEFAULT '0' NOT NULL,
	"loan_rate_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"loan_years" integer DEFAULT 7 NOT NULL,
	"revenue_ht" numeric(19, 4),
	"ebe" numeric(19, 4),
	"adjustments" numeric(19, 4) DEFAULT '0' NOT NULL,
	"owner_pay" numeric(19, 4) DEFAULT '0' NOT NULL,
	"maintenance_capex" numeric(19, 4) DEFAULT '0' NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investment_scenarios_kind_ck" CHECK ("investment_scenarios"."kind" IN ('rachat_fonds', 'rachat_parts', 'travaux', 'equipement', 'ouverture', 'autre')),
	CONSTRAINT "investment_scenarios_status_ck" CHECK ("investment_scenarios"."status" IN ('etude', 'retenu', 'abandonne', 'realise')),
	CONSTRAINT "investment_scenarios_years_ck" CHECK ("investment_scenarios"."loan_years" BETWEEN 1 AND 30),
	CONSTRAINT "investment_scenarios_rate_ck" CHECK ("investment_scenarios"."loan_rate_pct" >= 0 AND "investment_scenarios"."loan_rate_pct" <= 20),
	CONSTRAINT "investment_scenarios_amounts_ck" CHECK ("investment_scenarios"."price" >= 0 AND "investment_scenarios"."fees" >= 0 AND "investment_scenarios"."works" >= 0 AND "investment_scenarios"."working_capital" >= 0 AND "investment_scenarios"."equity" >= 0 AND "investment_scenarios"."owner_pay" >= 0 AND "investment_scenarios"."maintenance_capex" >= 0)
);
--> statement-breakpoint
ALTER TABLE "investment_scenarios" ADD CONSTRAINT "investment_scenarios_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_scenarios" ADD CONSTRAINT "investment_scenarios_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_scenarios" ADD CONSTRAINT "investment_scenarios_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_scenarios" ADD CONSTRAINT "investment_scenarios_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investment_scenarios_org_idx" ON "investment_scenarios" USING btree ("organization_id","updated_at");