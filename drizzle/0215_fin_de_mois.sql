-- v0.403 : Fin de mois pour la comptable (RH › Fin de mois). Une ligne par envoi (version), jamais modifiée.
CREATE TABLE "payroll_month_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"month" text NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"open_checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"sent_by" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_month_closings_month_ck" CHECK ("payroll_month_closings"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "payroll_month_closings_version_ck" CHECK ("payroll_month_closings"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "payroll_month_closings" ADD CONSTRAINT "payroll_month_closings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_month_closings" ADD CONSTRAINT "payroll_month_closings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_month_closings" ADD CONSTRAINT "payroll_month_closings_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_month_closings_uq" ON "payroll_month_closings" USING btree ("establishment_id","month","version");--> statement-breakpoint
CREATE INDEX "payroll_month_closings_org_idx" ON "payroll_month_closings" USING btree ("organization_id","establishment_id","month");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
