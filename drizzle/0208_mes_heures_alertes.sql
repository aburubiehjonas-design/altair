CREATE TABLE "planning_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"changed_days" text[] DEFAULT '{}'::text[] NOT NULL,
	"notified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "planning_notices" ADD CONSTRAINT "planning_notices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_notices" ADD CONSTRAINT "planning_notices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_notices" ADD CONSTRAINT "planning_notices_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "planning_notices_uq" ON "planning_notices" USING btree ("employee_id","week_start");--> statement-breakpoint
CREATE INDEX "planning_notices_org_idx" ON "planning_notices" USING btree ("organization_id","week_start");--> statement-breakpoint
CREATE INDEX "planning_notices_est_idx" ON "planning_notices" USING btree ("establishment_id","week_start");
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
