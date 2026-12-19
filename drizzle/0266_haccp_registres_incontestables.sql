CREATE TABLE "equipment_threshold_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"old_min" numeric(5, 1),
	"old_max" numeric(5, 1),
	"new_min" numeric(5, 1),
	"new_max" numeric(5, 1),
	"reason" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_threshold_changes_reason_ck" CHECK (length(trim("equipment_threshold_changes"."reason")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "haccp_establishment_archives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"source_establishment_id" uuid NOT NULL,
	"establishment_name" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"pdf" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "haccp_pms_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"content" jsonb NOT NULL,
	"validated_by" uuid NOT NULL,
	"validated_by_name" text NOT NULL,
	"validated_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" DROP CONSTRAINT "stock_expiry_lots_item_id_purchase_items_id_fk";
--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "food_category" text;--> statement-breakpoint
ALTER TABLE "equipment_threshold_changes" ADD CONSTRAINT "equipment_threshold_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_threshold_changes" ADD CONSTRAINT "equipment_threshold_changes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_threshold_changes" ADD CONSTRAINT "equipment_threshold_changes_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_threshold_changes" ADD CONSTRAINT "equipment_threshold_changes_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_establishment_archives" ADD CONSTRAINT "haccp_establishment_archives_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_versions" ADD CONSTRAINT "haccp_pms_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_versions" ADD CONSTRAINT "haccp_pms_versions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_versions" ADD CONSTRAINT "haccp_pms_versions_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipment_threshold_changes_eq_idx" ON "equipment_threshold_changes" USING btree ("equipment_id","created_at");--> statement-breakpoint
CREATE INDEX "haccp_establishment_archives_org_idx" ON "haccp_establishment_archives" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_pms_versions_uq" ON "haccp_pms_versions" USING btree ("establishment_id","version");--> statement-breakpoint
CREATE INDEX "haccp_pms_versions_org_idx" ON "haccp_pms_versions" USING btree ("organization_id","establishment_id");--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- HX-05, HX-22, HX-24 (v0.612) : versions du PMS, archives HACCP d'un établissement supprimé et historique des plages
-- d'équipement en ajout seul (mêmes gardes que les autres registres, purge d'organisation permise).
CREATE TRIGGER equipment_threshold_changes_append_only BEFORE UPDATE OR DELETE ON equipment_threshold_changes
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER equipment_threshold_changes_no_truncate BEFORE TRUNCATE ON equipment_threshold_changes
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
CREATE TRIGGER haccp_pms_versions_append_only BEFORE UPDATE OR DELETE ON haccp_pms_versions
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER haccp_pms_versions_no_truncate BEFORE TRUNCATE ON haccp_pms_versions
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
CREATE TRIGGER haccp_establishment_archives_append_only BEFORE UPDATE OR DELETE ON haccp_establishment_archives
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER haccp_establishment_archives_no_truncate BEFORE TRUNCATE ON haccp_establishment_archives
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
-- HX-15 : lots à date limite en ajout seul. Seule la clôture (écoulé, perte, retour, erreur) change ; un lot clos ne se
-- rouvre que par l'annulation de la perte qui l'a clos ; le lien vers une ligne de commande peut seulement disparaître.
CREATE OR REPLACE FUNCTION altair_expiry_lot_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: lot à date limite non supprimable (registre)'; END IF;
  IF (to_jsonb(NEW) - 'closed_reason' - 'closed_at' - 'closed_by' - 'loss_id' - 'order_line_id')
     IS DISTINCT FROM (to_jsonb(OLD) - 'closed_reason' - 'closed_at' - 'closed_by' - 'loss_id' - 'order_line_id')
  THEN RAISE EXCEPTION 'ALTAIR: lot à date limite non modifiable (seule la clôture est permise)'; END IF;
  IF NEW.order_line_id IS DISTINCT FROM OLD.order_line_id AND NEW.order_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'ALTAIR: lot à date limite non modifiable (seule la clôture est permise)';
  END IF;
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NULL AND OLD.loss_id IS NULL THEN
    RAISE EXCEPTION 'ALTAIR: lot à date limite déjà clos';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_expiry_lots_guard BEFORE UPDATE OR DELETE ON stock_expiry_lots
  FOR EACH ROW EXECUTE FUNCTION altair_expiry_lot_guard();
--> statement-breakpoint
CREATE TRIGGER stock_expiry_lots_no_truncate BEFORE TRUNCATE ON stock_expiry_lots
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
--> statement-breakpoint
CREATE INDEX "equipment_threshold_changes_org_idx" ON "equipment_threshold_changes" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "equipment_threshold_changes_establishment_id_fkx" ON "equipment_threshold_changes" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "equipment_threshold_changes_changed_by_fkx" ON "equipment_threshold_changes" USING btree ("changed_by");--> statement-breakpoint
CREATE INDEX "haccp_pms_versions_validated_by_fkx" ON "haccp_pms_versions" USING btree ("validated_by");