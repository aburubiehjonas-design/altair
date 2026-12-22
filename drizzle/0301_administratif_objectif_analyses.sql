CREATE TABLE "objective_sendings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"week_on" boolean DEFAULT false NOT NULL,
	"review_on" boolean DEFAULT false NOT NULL,
	"plan_on" boolean DEFAULT false NOT NULL,
	"recipients" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"last_week" date,
	"last_month" date,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "monthly_budgets" DROP CONSTRAINT "monthly_budgets_values_ck";--> statement-breakpoint
ALTER TABLE "monthly_budgets" ADD COLUMN "revenue_ttc" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "objective_sendings" ADD CONSTRAINT "objective_sendings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objective_sendings" ADD CONSTRAINT "objective_sendings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objective_sendings" ADD CONSTRAINT "objective_sendings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "objective_sendings_organization_fkx" ON "objective_sendings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "objective_sendings_updated_by_fkx" ON "objective_sendings" USING btree ("updated_by");--> statement-breakpoint
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_values_ck" CHECK (("monthly_budgets"."revenue_ht" IS NULL OR "monthly_budgets"."revenue_ht" >= 0) AND ("monthly_budgets"."revenue_ttc" IS NULL OR "monthly_budgets"."revenue_ttc" >= 0) AND ("monthly_budgets"."charges_ht" IS NULL OR "monthly_budgets"."charges_ht" >= 0) AND ("monthly_budgets"."covers" IS NULL OR "monthly_budgets"."covers" >= 0)
    AND ("monthly_budgets"."food_cost_pct" IS NULL OR "monthly_budgets"."food_cost_pct" BETWEEN 0 AND 100) AND ("monthly_budgets"."beverage_cost_pct" IS NULL OR "monthly_budgets"."beverage_cost_pct" BETWEEN 0 AND 100) AND ("monthly_budgets"."labor_cost_pct" IS NULL OR "monthly_budgets"."labor_cost_pct" BETWEEN 0 AND 100));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
