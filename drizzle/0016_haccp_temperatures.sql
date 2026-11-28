CREATE TABLE "equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"location" text,
	"temp_tracked" boolean DEFAULT true NOT NULL,
	"temp_min" numeric(5, 1),
	"temp_max" numeric(5, 1),
	"readings_per_day" integer DEFAULT 2 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_range_ck" CHECK ("equipment"."temp_min" IS NULL OR "equipment"."temp_max" IS NULL OR "equipment"."temp_min" <= "equipment"."temp_max"),
	CONSTRAINT "equipment_rpd_ck" CHECK ("equipment"."readings_per_day" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE TABLE "reception_control_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"control_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid,
	"label" text NOT NULL,
	"category" text NOT NULL,
	"temperature" numeric(5, 1),
	"temp_max" numeric(5, 1),
	"dlc" date,
	"lot_number" text,
	"packaging_ok" boolean DEFAULT true NOT NULL,
	"label_ok" boolean DEFAULT true NOT NULL,
	"conform" boolean NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "reception_controls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid,
	"supplier_name" text NOT NULL,
	"purchase_order_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery_note" text,
	"truck_temperature" numeric(5, 1),
	"vehicle_clean" boolean,
	"conform" boolean NOT NULL,
	"decision" text NOT NULL,
	"corrective_action" text,
	"comment" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reception_controls_decision_ck" CHECK ("reception_controls"."decision" IN ('accepte', 'accepte_reserve', 'refuse')),
	CONSTRAINT "reception_controls_action_ck" CHECK ("reception_controls"."conform" OR "reception_controls"."corrective_action" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "temperature_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"temperature" numeric(5, 1) NOT NULL,
	"temp_min" numeric(5, 1),
	"temp_max" numeric(5, 1),
	"conform" boolean NOT NULL,
	"corrective_action" text,
	"comment" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "temperature_readings_action_ck" CHECK ("temperature_readings"."conform" OR "temperature_readings"."corrective_action" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD CONSTRAINT "reception_control_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD CONSTRAINT "reception_control_lines_control_id_reception_controls_id_fk" FOREIGN KEY ("control_id") REFERENCES "public"."reception_controls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD CONSTRAINT "reception_control_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD CONSTRAINT "temperature_readings_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipment_est_idx" ON "equipment" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "reception_control_lines_ctl_idx" ON "reception_control_lines" USING btree ("control_id");--> statement-breakpoint
CREATE INDEX "reception_controls_est_idx" ON "reception_controls" USING btree ("organization_id","establishment_id","received_at");--> statement-breakpoint
CREATE INDEX "temperature_readings_est_idx" ON "temperature_readings" USING btree ("organization_id","establishment_id","read_at");--> statement-breakpoint
CREATE INDEX "temperature_readings_eq_idx" ON "temperature_readings" USING btree ("equipment_id","read_at");--> statement-breakpoint
-- Enregistrements HACCP : jamais modifiés ni supprimés, seulement annulés avec un motif (trace pour un contrôle sanitaire).
CREATE OR REPLACE FUNCTION altair_haccp_cancel_only() RETURNS trigger AS $$
BEGIN
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP déjà annulé'; END IF;
  IF NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  IF (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
  THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER temperature_readings_cancel_only BEFORE UPDATE ON temperature_readings
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER temperature_readings_no_delete BEFORE DELETE ON temperature_readings
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER reception_controls_cancel_only BEFORE UPDATE ON reception_controls
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER reception_controls_no_delete BEFORE DELETE ON reception_controls
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER reception_control_lines_immutable BEFORE UPDATE OR DELETE ON reception_control_lines
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
