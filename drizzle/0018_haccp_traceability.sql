CREATE TABLE "product_temperatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"product_label" text NOT NULL,
	"start_at" timestamp with time zone DEFAULT now() NOT NULL,
	"start_temp" numeric(5, 1) NOT NULL,
	"end_at" timestamp with time zone,
	"end_temp" numeric(5, 1),
	"status" text NOT NULL,
	"conform" boolean,
	"corrective_action" text,
	"comment" text,
	"recorded_by" uuid NOT NULL,
	"completed_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_temperatures_kind_ck" CHECK ("product_temperatures"."kind" IN ('refroidissement', 'remise_en_temperature', 'coeur_chaud', 'coeur_froid')),
	CONSTRAINT "product_temperatures_status_ck" CHECK ("product_temperatures"."status" IN ('en_cours', 'termine')),
	CONSTRAINT "product_temperatures_action_ck" CHECK ("product_temperatures"."conform" IS NOT FALSE OR "product_temperatures"."corrective_action" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "trace_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"photo" "bytea",
	"photo_mime" text,
	"photo_size" integer,
	"item_id" uuid,
	"product_label" text NOT NULL,
	"brand" text,
	"supplier_name" text,
	"weight" text,
	"dlc" date,
	"usage" text NOT NULL,
	"lot_number" text,
	"allergens" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"production_name" text,
	"comment" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trace_labels_usage_ck" CHECK ("trace_labels"."usage" IN ('reception', 'ouverture', 'production')),
	CONSTRAINT "trace_labels_size_ck" CHECK ("trace_labels"."photo_size" IS NULL OR "trace_labels"."photo_size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_temperatures" ADD CONSTRAINT "product_temperatures_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_temperatures_est_idx" ON "product_temperatures" USING btree ("organization_id","establishment_id","start_at");--> statement-breakpoint
CREATE INDEX "trace_labels_est_idx" ON "trace_labels" USING btree ("organization_id","establishment_id","taken_at");--> statement-breakpoint
CREATE TRIGGER trace_labels_cancel_only BEFORE UPDATE ON trace_labels
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER trace_labels_no_delete BEFORE DELETE ON trace_labels
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
-- Température produit : la fin d'un refroidissement ou d'une remise en température s'ajoute une seule fois ; ensuite seule l'annulation est possible.
CREATE OR REPLACE FUNCTION altair_product_temp_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'en_cours' AND NEW.status = 'termine' AND OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NULL
     AND (to_jsonb(NEW) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment')
  THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP déjà annulé'; END IF;
  IF NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  IF (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
  THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER product_temperatures_guard BEFORE UPDATE ON product_temperatures
  FOR EACH ROW EXECUTE FUNCTION altair_product_temp_guard();
--> statement-breakpoint
CREATE TRIGGER product_temperatures_no_delete BEFORE DELETE ON product_temperatures
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
