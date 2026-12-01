CREATE TABLE "haccp_corrective_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid,
	"dedup_key" text,
	"title" text NOT NULL,
	"detail" text,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action_taken" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel')),
	CONSTRAINT "haccp_corrective_actions_close_ck" CHECK (("haccp_corrective_actions"."closed_at" IS NULL) = ("haccp_corrective_actions"."action_taken" IS NULL) AND ("haccp_corrective_actions"."closed_at" IS NULL) = ("haccp_corrective_actions"."closed_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "temperature_sensors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_hint" text NOT NULL,
	"keep_every_minutes" integer DEFAULT 15 NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_temperature" numeric(5, 1),
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "temperature_sensors_keep_ck" CHECK ("temperature_sensors"."keep_every_minutes" BETWEEN 1 AND 240)
);
--> statement-breakpoint
ALTER TABLE "temperature_readings" DROP CONSTRAINT "temperature_readings_action_ck";--> statement-breakpoint
ALTER TABLE "temperature_readings" ALTER COLUMN "recorded_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD COLUMN "quantity" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD COLUMN "stock_lot_id" uuid;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD COLUMN "sensor_id" uuid;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_sensors" ADD CONSTRAINT "temperature_sensors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_corrective_actions_dedup_uq" ON "haccp_corrective_actions" USING btree ("organization_id","dedup_key");--> statement-breakpoint
CREATE INDEX "haccp_corrective_actions_open_idx" ON "haccp_corrective_actions" USING btree ("organization_id","establishment_id","detected_at") WHERE "haccp_corrective_actions"."closed_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "temperature_sensors_token_uq" ON "temperature_sensors" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "temperature_sensors_est_idx" ON "temperature_sensors" USING btree ("organization_id","establishment_id");--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD CONSTRAINT "reception_control_lines_stock_lot_id_stock_expiry_lots_id_fk" FOREIGN KEY ("stock_lot_id") REFERENCES "public"."stock_expiry_lots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_sensor_id_temperature_sensors_id_fk" FOREIGN KEY ("sensor_id") REFERENCES "public"."temperature_sensors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "temperature_readings_sensor_idx" ON "temperature_readings" USING btree ("sensor_id","read_at");--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_author_ck" CHECK ("temperature_readings"."recorded_by" IS NOT NULL OR "temperature_readings"."sensor_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_action_ck" CHECK ("temperature_readings"."conform" OR "temperature_readings"."corrective_action" IS NOT NULL OR "temperature_readings"."sensor_id" IS NOT NULL);