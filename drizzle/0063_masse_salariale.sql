CREATE TABLE "payroll_parameters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"employer_charge_pct" numeric(5, 2),
	"labor_alert_pct" numeric(5, 2),
	"source_note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_parameters_pct_ck" CHECK (("payroll_parameters"."employer_charge_pct" IS NULL OR "payroll_parameters"."employer_charge_pct" BETWEEN 0 AND 100) AND ("payroll_parameters"."labor_alert_pct" IS NULL OR "payroll_parameters"."labor_alert_pct" BETWEEN 0 AND 100))
);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_parameters" ADD CONSTRAINT "payroll_parameters_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_parameters_est_from_uq" ON "payroll_parameters" USING btree ("establishment_id","effective_from");--> statement-breakpoint
CREATE INDEX "payroll_parameters_org_idx" ON "payroll_parameters" USING btree ("organization_id");