CREATE TABLE "payroll_deductions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"month_from" text NOT NULL,
	"month_to" text,
	"amount" numeric(19, 4) NOT NULL,
	"status" text DEFAULT 'demande' NOT NULL,
	"creditor" text,
	"note" text,
	"requested_by_employee" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_deductions_kind_ck" CHECK ("payroll_deductions"."kind" IN ('acompte', 'saisie')),
	CONSTRAINT "payroll_deductions_status_ck" CHECK ("payroll_deductions"."status" IN ('demande', 'accepte', 'refuse')),
	CONSTRAINT "payroll_deductions_amount_ck" CHECK ("payroll_deductions"."amount" > 0),
	CONSTRAINT "payroll_deductions_month_ck" CHECK ("payroll_deductions"."month_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ("payroll_deductions"."month_to" IS NULL OR ("payroll_deductions"."month_to" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "payroll_deductions"."month_to" >= "payroll_deductions"."month_from")))
);
--> statement-breakpoint
CREATE TABLE "planning_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"content_hash" text NOT NULL,
	"signature_png" "bytea" NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid
);
--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_deductions" ADD CONSTRAINT "payroll_deductions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD CONSTRAINT "planning_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD CONSTRAINT "planning_signatures_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD CONSTRAINT "planning_signatures_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD CONSTRAINT "planning_signatures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_deductions_org_idx" ON "payroll_deductions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "payroll_deductions_est_idx" ON "payroll_deductions" USING btree ("establishment_id","month_from");--> statement-breakpoint
CREATE INDEX "payroll_deductions_emp_idx" ON "payroll_deductions" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "planning_signatures_uq" ON "planning_signatures" USING btree ("employee_id","week_start");--> statement-breakpoint
CREATE INDEX "planning_signatures_org_idx" ON "planning_signatures" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "planning_signatures_est_idx" ON "planning_signatures" USING btree ("establishment_id","week_start");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
