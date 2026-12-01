CREATE TABLE "payroll_bonuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"label" text NOT NULL,
	"amount_gross" numeric(19, 4) NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_bonuses_amount_ck" CHECK ("payroll_bonuses"."amount_gross" > 0)
);
--> statement-breakpoint
CREATE TABLE "planning_day_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"date" date NOT NULL,
	"sales_ht" numeric(19, 4) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_day_budgets_ck" CHECK ("planning_day_budgets"."sales_ht" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD COLUMN "min_productivity_ht" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD COLUMN "meal_value" numeric(8, 4);--> statement-breakpoint
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_day_budgets" ADD CONSTRAINT "planning_day_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_day_budgets" ADD CONSTRAINT "planning_day_budgets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_day_budgets" ADD CONSTRAINT "planning_day_budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_bonuses_est_date_idx" ON "payroll_bonuses" USING btree ("establishment_id","date");--> statement-breakpoint
CREATE INDEX "payroll_bonuses_org_idx" ON "payroll_bonuses" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "planning_day_budgets_uq" ON "planning_day_budgets" USING btree ("establishment_id","date");--> statement-breakpoint
CREATE INDEX "planning_day_budgets_org_idx" ON "planning_day_budgets" USING btree ("organization_id","date");--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_prod_ck" CHECK ("payroll_parameters"."min_productivity_ht" IS NULL OR "payroll_parameters"."min_productivity_ht" > 0);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_meal_ck" CHECK ("payroll_parameters"."meal_value" IS NULL OR "payroll_parameters"."meal_value" >= 0);