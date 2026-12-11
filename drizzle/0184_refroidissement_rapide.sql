CREATE TABLE "cooling_methods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"method" text NOT NULL,
	"equipment_id" uuid,
	"max_quantity_kg" numeric(8, 2),
	"container" text,
	"target_temp" numeric(5, 1) DEFAULT '10' NOT NULL,
	"max_minutes" integer DEFAULT 120 NOT NULL,
	"check_every_minutes" integer,
	"steps" text,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cooling_methods_method_ck" CHECK ("cooling_methods"."method" IN ('cellule', 'bain_glace', 'paliers', 'autre')),
	CONSTRAINT "cooling_methods_target_ck" CHECK ("cooling_methods"."target_temp" <= 10 AND "cooling_methods"."target_temp" >= -5),
	CONSTRAINT "cooling_methods_minutes_ck" CHECK ("cooling_methods"."max_minutes" BETWEEN 10 AND 120),
	CONSTRAINT "cooling_methods_every_ck" CHECK ("cooling_methods"."check_every_minutes" IS NULL OR "cooling_methods"."check_every_minutes" BETWEEN 5 AND 120),
	CONSTRAINT "cooling_methods_qty_ck" CHECK ("cooling_methods"."max_quantity_kg" IS NULL OR "cooling_methods"."max_quantity_kg" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_temperature_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"product_temperature_id" uuid NOT NULL,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"temperature" numeric(5, 1) NOT NULL,
	"note" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "cooling_method_id" uuid;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "cooling_method" text;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "cooling_method_name" text;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "quantity_kg" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "container" text;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "target_temp" numeric(5, 1);--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "max_minutes" integer;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "danger_exit_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD COLUMN "danger_minutes" integer;--> statement-breakpoint
ALTER TABLE "cooling_methods" ADD CONSTRAINT "cooling_methods_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cooling_methods" ADD CONSTRAINT "cooling_methods_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cooling_methods" ADD CONSTRAINT "cooling_methods_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cooling_methods" ADD CONSTRAINT "cooling_methods_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperature_points" ADD CONSTRAINT "product_temperature_points_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperature_points" ADD CONSTRAINT "product_temperature_points_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperature_points" ADD CONSTRAINT "product_temperature_points_product_temperature_id_product_temperatures_id_fk" FOREIGN KEY ("product_temperature_id") REFERENCES "public"."product_temperatures"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperature_points" ADD CONSTRAINT "product_temperature_points_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperature_points" ADD CONSTRAINT "product_temperature_points_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cooling_methods_org_idx" ON "cooling_methods" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "cooling_methods_est_idx" ON "cooling_methods" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "cooling_methods_equipment_idx" ON "cooling_methods" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "product_temperature_points_org_idx" ON "product_temperature_points" USING btree ("organization_id","product_temperature_id");--> statement-breakpoint
CREATE INDEX "product_temperature_points_pt_idx" ON "product_temperature_points" USING btree ("product_temperature_id","measured_at");--> statement-breakpoint
CREATE INDEX "product_temperature_points_est_idx" ON "product_temperature_points" USING btree ("establishment_id");--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_cooling_method_id_cooling_methods_id_fk" FOREIGN KEY ("cooling_method_id") REFERENCES "public"."cooling_methods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_temperatures_cooling_method_idx" ON "product_temperatures" USING btree ("cooling_method_id");--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_cooling_method_ck" CHECK ("product_temperatures"."cooling_method" IS NULL OR "product_temperatures"."cooling_method" IN ('cellule', 'bain_glace', 'paliers', 'autre'));--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_quantity_ck" CHECK ("product_temperatures"."quantity_kg" IS NULL OR "product_temperatures"."quantity_kg" > 0);--> statement-breakpoint
-- Points d'un refroidissement : ajout seul, annulation motivée seulement, jamais supprimés ni vidés.
CREATE TRIGGER product_temperature_points_cancel_only BEFORE UPDATE ON product_temperature_points
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER product_temperature_points_no_delete BEFORE DELETE ON product_temperature_points
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER product_temperature_points_no_truncate BEFORE TRUNCATE ON product_temperature_points
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
-- Fin d'un refroidissement : la sortie de zone de danger (calculée par le serveur) s'ajoute avec la mesure de fin, une seule fois.
CREATE OR REPLACE FUNCTION altair_product_temp_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.status = 'en_cours' AND NEW.status = 'termine' AND OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NULL
     AND (to_jsonb(NEW) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment' - 'danger_exit_at' - 'danger_minutes')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment' - 'danger_exit_at' - 'danger_minutes')
  THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP déjà annulé'; END IF;
  IF NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  IF (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
  THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
