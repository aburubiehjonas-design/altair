CREATE TABLE "maintenance_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"amount_ht" numeric(19, 4) NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_budgets_amount_ck" CHECK ("maintenance_budgets"."amount_ht" >= 0),
	CONSTRAINT "maintenance_budgets_year_ck" CHECK ("maintenance_budgets"."year" BETWEEN 2000 AND 2100)
);
--> statement-breakpoint
CREATE TABLE "maintenance_issue_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"text" text NOT NULL,
	"severity" text,
	"photo" "bytea",
	"photo_mime" text,
	"created_issue" boolean DEFAULT false NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_issue_signals_source_ck" CHECK ("maintenance_issue_signals"."source" IN ('flash'))
);
--> statement-breakpoint
CREATE TABLE "temperature_excursions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"sensor_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_out_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"peak_temperature" numeric(5, 1) NOT NULL,
	"temp_min" numeric(5, 1),
	"temp_max" numeric(5, 1),
	"out_count" integer DEFAULT 1 NOT NULL,
	"alerted_at" timestamp with time zone,
	"corrective_action_id" uuid,
	"maintenance_issue_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "temperature_excursions_end_ck" CHECK ("temperature_excursions"."ended_at" IS NULL OR "temperature_excursions"."ended_at" >= "temperature_excursions"."started_at")
);
--> statement-breakpoint
CREATE TABLE "temperature_sensor_gateways" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"vendor" text NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_hint" text NOT NULL,
	"last_seen_at" timestamp with time zone,
	"unknown_devices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "temperature_sensor_gateways_vendor_ck" CHECK ("temperature_sensor_gateways"."vendor" IN ('disruptive', 'ttn', 'shelly'))
);
--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "gateway_id" uuid;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "battery_pct" integer;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "signal_pct" integer;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "battery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "alert_after_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD COLUMN "silent_after_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_budgets" ADD CONSTRAINT "maintenance_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_budgets" ADD CONSTRAINT "maintenance_budgets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_budgets" ADD CONSTRAINT "maintenance_budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issue_signals" ADD CONSTRAINT "maintenance_issue_signals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issue_signals" ADD CONSTRAINT "maintenance_issue_signals_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issue_signals" ADD CONSTRAINT "maintenance_issue_signals_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issue_signals" ADD CONSTRAINT "maintenance_issue_signals_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_sensor_id_temperature_sensors_id_fk" FOREIGN KEY ("sensor_id") REFERENCES "public"."temperature_sensors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_corrective_action_id_haccp_corrective_actions_id_fk" FOREIGN KEY ("corrective_action_id") REFERENCES "public"."haccp_corrective_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_excursions" ADD CONSTRAINT "temperature_excursions_maintenance_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("maintenance_issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensor_gateways" ADD CONSTRAINT "temperature_sensor_gateways_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensor_gateways" ADD CONSTRAINT "temperature_sensor_gateways_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensor_gateways" ADD CONSTRAINT "temperature_sensor_gateways_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_budgets_est_year_uq" ON "maintenance_budgets" USING btree ("establishment_id","year");--> statement-breakpoint
CREATE INDEX "maintenance_budgets_org_idx" ON "maintenance_budgets" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_issue_signals_ref_uq" ON "maintenance_issue_signals" USING btree ("organization_id","source","source_ref");--> statement-breakpoint
CREATE INDEX "maintenance_issue_signals_issue_idx" ON "maintenance_issue_signals" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "maintenance_issue_signals_est_idx" ON "maintenance_issue_signals" USING btree ("establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "temperature_excursions_open_uq" ON "temperature_excursions" USING btree ("sensor_id") WHERE "temperature_excursions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "temperature_excursions_est_idx" ON "temperature_excursions" USING btree ("organization_id","establishment_id","started_at");--> statement-breakpoint
CREATE INDEX "temperature_excursions_establishment_idx" ON "temperature_excursions" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "temperature_excursions_sensor_idx" ON "temperature_excursions" USING btree ("sensor_id","started_at");--> statement-breakpoint
CREATE INDEX "temperature_excursions_equipment_idx" ON "temperature_excursions" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "temperature_excursions_ca_idx" ON "temperature_excursions" USING btree ("corrective_action_id");--> statement-breakpoint
CREATE INDEX "temperature_excursions_issue_idx" ON "temperature_excursions" USING btree ("maintenance_issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "temperature_sensor_gateways_token_uq" ON "temperature_sensor_gateways" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "temperature_sensor_gateways_est_idx" ON "temperature_sensor_gateways" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "temperature_sensor_gateways_establishment_idx" ON "temperature_sensor_gateways" USING btree ("establishment_id");--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_gateway_id_temperature_sensor_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."temperature_sensor_gateways"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "temperature_sensors_gateway_idx" ON "temperature_sensors" USING btree ("gateway_id");--> statement-breakpoint
CREATE UNIQUE INDEX "temperature_sensors_device_uq" ON "temperature_sensors" USING btree ("gateway_id","external_id") WHERE "temperature_sensors"."gateway_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_alert_ck" CHECK ("temperature_sensors"."alert_after_minutes" BETWEEN 0 AND 240);--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_silent_ck" CHECK ("temperature_sensors"."silent_after_minutes" BETWEEN 15 AND 1440);--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_battery_ck" CHECK (("temperature_sensors"."battery_pct" IS NULL OR "temperature_sensors"."battery_pct" BETWEEN 0 AND 100) AND ("temperature_sensors"."signal_pct" IS NULL OR "temperature_sensors"."signal_pct" BETWEEN 0 AND 100));--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_device_ck" CHECK (("temperature_sensors"."gateway_id" IS NULL) = ("temperature_sensors"."external_id" IS NULL));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
