CREATE TABLE "monthly_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"month" date NOT NULL,
	"revenue_ht" numeric(19, 4),
	"covers" integer,
	"charges_ht" numeric(19, 4),
	"food_cost_pct" numeric(5, 2),
	"beverage_cost_pct" numeric(5, 2),
	"labor_cost_pct" numeric(5, 2),
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_budgets_month_ck" CHECK (extract(day from "monthly_budgets"."month") = 1),
	CONSTRAINT "monthly_budgets_values_ck" CHECK (("monthly_budgets"."revenue_ht" IS NULL OR "monthly_budgets"."revenue_ht" >= 0) AND ("monthly_budgets"."charges_ht" IS NULL OR "monthly_budgets"."charges_ht" >= 0) AND ("monthly_budgets"."covers" IS NULL OR "monthly_budgets"."covers" >= 0)
    AND ("monthly_budgets"."food_cost_pct" IS NULL OR "monthly_budgets"."food_cost_pct" BETWEEN 0 AND 100) AND ("monthly_budgets"."beverage_cost_pct" IS NULL OR "monthly_budgets"."beverage_cost_pct" BETWEEN 0 AND 100) AND ("monthly_budgets"."labor_cost_pct" IS NULL OR "monthly_budgets"."labor_cost_pct" BETWEEN 0 AND 100))
);
--> statement-breakpoint
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_budgets_est_month_uq" ON "monthly_budgets" USING btree ("establishment_id","month");--> statement-breakpoint
CREATE INDEX "monthly_budgets_org_idx" ON "monthly_budgets" USING btree ("organization_id","month");