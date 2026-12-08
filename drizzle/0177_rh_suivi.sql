CREATE TABLE "hour_bank_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"effective_date" date NOT NULL,
	"minutes" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hour_bank_adjustments_kind_ck" CHECK ("hour_bank_adjustments"."kind" IN ('correction', 'report')),
	CONSTRAINT "hour_bank_adjustments_minutes_ck" CHECK ("hour_bank_adjustments"."minutes" <> 0 AND abs("hour_bank_adjustments"."minutes") <= 60000)
);
--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD COLUMN "paid_on" date;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD COLUMN "paid_by" uuid;--> statement-breakpoint
ALTER TABLE "hour_bank_adjustments" ADD CONSTRAINT "hour_bank_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hour_bank_adjustments" ADD CONSTRAINT "hour_bank_adjustments_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hour_bank_adjustments" ADD CONSTRAINT "hour_bank_adjustments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hour_bank_adjustments" ADD CONSTRAINT "hour_bank_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hour_bank_adjustments_emp_idx" ON "hour_bank_adjustments" USING btree ("employee_id","year");--> statement-breakpoint
CREATE INDEX "hour_bank_adjustments_est_idx" ON "hour_bank_adjustments" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "hour_bank_adjustments_org_idx" ON "hour_bank_adjustments" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hour_bank_adjustments_report_uq" ON "hour_bank_adjustments" USING btree ("employee_id","year") WHERE "hour_bank_adjustments"."kind" = 'report';--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_paid_by_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
SELECT altair_enable_tenant_rls();