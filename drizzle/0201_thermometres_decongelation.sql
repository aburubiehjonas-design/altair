CREATE TABLE "haccp_thermometers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'sonde' NOT NULL,
	"last_reminder_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_thermometers_kind_ck" CHECK ("haccp_thermometers"."kind" IN ('sonde', 'infrarouge', 'enceinte'))
);
--> statement-breakpoint
CREATE TABLE "thermometer_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"thermometer_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"measured" numeric(5, 1) NOT NULL,
	"deviation" numeric(5, 1) NOT NULL,
	"conform" boolean NOT NULL,
	"action" text,
	"comment" text,
	"performed_by" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thermometer_checks_action_ck" CHECK ("thermometer_checks"."conform" OR "thermometer_checks"."action" IN ('retire', 'recale', 'remplace')),
	CONSTRAINT "thermometer_checks_action_value_ck" CHECK ("thermometer_checks"."action" IS NULL OR "thermometer_checks"."action" IN ('retire', 'recale', 'remplace'))
);
--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" DROP CONSTRAINT "haccp_corrective_actions_source_ck";--> statement-breakpoint
ALTER TABLE "kitchen_labels" DROP CONSTRAINT "kitchen_labels_kind_ck";--> statement-breakpoint
ALTER TABLE "trace_labels" DROP CONSTRAINT "trace_labels_usage_ck";--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD COLUMN "original_date_kind" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "thawed_shelf_life_days" smallint;--> statement-breakpoint
ALTER TABLE "haccp_thermometers" ADD CONSTRAINT "haccp_thermometers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_thermometers" ADD CONSTRAINT "haccp_thermometers_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_thermometers" ADD CONSTRAINT "haccp_thermometers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thermometer_checks" ADD CONSTRAINT "thermometer_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thermometer_checks" ADD CONSTRAINT "thermometer_checks_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thermometer_checks" ADD CONSTRAINT "thermometer_checks_thermometer_id_haccp_thermometers_id_fk" FOREIGN KEY ("thermometer_id") REFERENCES "public"."haccp_thermometers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thermometer_checks" ADD CONSTRAINT "thermometer_checks_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thermometer_checks" ADD CONSTRAINT "thermometer_checks_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "haccp_thermometers_est_idx" ON "haccp_thermometers" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "thermometer_checks_est_idx" ON "thermometer_checks" USING btree ("organization_id","establishment_id","checked_at");--> statement-breakpoint
CREATE INDEX "thermometer_checks_thermo_idx" ON "thermometer_checks" USING btree ("thermometer_id","checked_at");--> statement-breakpoint
CREATE INDEX "haccp_thermometers_establishment_idx" ON "haccp_thermometers" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "thermometer_checks_establishment_idx" ON "thermometer_checks" USING btree ("establishment_id");--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage', 'thermometre'));--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_date_kind_ck" CHECK ("kitchen_labels"."original_date_kind" IS NULL OR "kitchen_labels"."original_date_kind" IN ('dlc', 'ddm'));--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_kind_ck" CHECK ("kitchen_labels"."kind" IN ('production', 'ouverture', 'temoin', 'decongelation'));--> statement-breakpoint
ALTER TABLE "trace_labels" ADD CONSTRAINT "trace_labels_usage_ck" CHECK ("trace_labels"."usage" IN ('reception', 'ouverture', 'production', 'decongelation'));--> statement-breakpoint
-- Vérifications des thermomètres : ajout seul, annulation motivée seulement, jamais supprimées ni vidées.
CREATE TRIGGER thermometer_checks_cancel_only BEFORE UPDATE ON thermometer_checks
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER thermometer_checks_no_delete BEFORE DELETE ON thermometer_checks
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER thermometer_checks_no_truncate BEFORE TRUNCATE ON thermometer_checks
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
-- Isolation par organisation (ADR-180) des deux nouvelles tables.
SELECT altair_enable_tenant_rls();