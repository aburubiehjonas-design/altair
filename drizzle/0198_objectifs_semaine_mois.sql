ALTER TABLE "payroll_parameters" ADD COLUMN "max_weekly_cost" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD COLUMN "max_monthly_hours" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD COLUMN "max_monthly_cost" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD COLUMN "objective_period" text;--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_max_cost_ck" CHECK ("payroll_parameters"."max_weekly_cost" IS NULL OR "payroll_parameters"."max_weekly_cost" > 0);--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_month_ck" CHECK (("payroll_parameters"."max_monthly_hours" IS NULL OR "payroll_parameters"."max_monthly_hours" > 0) AND ("payroll_parameters"."max_monthly_cost" IS NULL OR "payroll_parameters"."max_monthly_cost" > 0));--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_period_ck" CHECK ("payroll_parameters"."objective_period" IS NULL OR "payroll_parameters"."objective_period" IN ('semaine', 'mois'));