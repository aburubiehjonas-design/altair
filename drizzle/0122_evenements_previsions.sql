CREATE TABLE "forecast_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"label" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"impact_pct" numeric(6, 2),
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_events_range_ck" CHECK ("forecast_events"."to_day" >= "forecast_events"."from_day" AND "forecast_events"."to_day" - "forecast_events"."from_day" <= 92),
	CONSTRAINT "forecast_events_impact_ck" CHECK ("forecast_events"."impact_pct" IS NULL OR ("forecast_events"."impact_pct" >= -100 AND "forecast_events"."impact_pct" <= 500))
);
--> statement-breakpoint
ALTER TABLE "forecast_events" ADD CONSTRAINT "forecast_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_events" ADD CONSTRAINT "forecast_events_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_events" ADD CONSTRAINT "forecast_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_events_org_idx" ON "forecast_events" USING btree ("organization_id","from_day");--> statement-breakpoint
-- Isolation RLS (ADR-180) : nouvelles tables avec organization_id.
SELECT altair_enable_tenant_rls();
