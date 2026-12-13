CREATE TABLE "haccp_day_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"reading_times" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"alert_after_minutes" integer DEFAULT 30,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_day_settings_alert_ck" CHECK ("haccp_day_settings"."alert_after_minutes" IS NULL OR "haccp_day_settings"."alert_after_minutes" BETWEEN 0 AND 240)
);
--> statement-breakpoint
CREATE TABLE "haccp_late_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"task_key" text NOT NULL,
	"title" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "haccp_day_settings" ADD CONSTRAINT "haccp_day_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_day_settings" ADD CONSTRAINT "haccp_day_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_day_settings" ADD CONSTRAINT "haccp_day_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_late_alerts" ADD CONSTRAINT "haccp_late_alerts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_late_alerts" ADD CONSTRAINT "haccp_late_alerts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "haccp_day_settings_org_idx" ON "haccp_day_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_late_alerts_uq" ON "haccp_late_alerts" USING btree ("establishment_id","day","task_key");--> statement-breakpoint
CREATE INDEX "haccp_late_alerts_org_idx" ON "haccp_late_alerts" USING btree ("organization_id","day");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
