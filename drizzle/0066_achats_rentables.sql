CREATE TABLE "purchase_control_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"rise_threshold_pct" numeric(5, 2),
	"rise_window_days" integer,
	"reception_tolerance_pct" numeric(5, 2),
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_control_settings_ck" CHECK (("purchase_control_settings"."rise_threshold_pct" IS NULL OR ("purchase_control_settings"."rise_threshold_pct" > 0 AND "purchase_control_settings"."rise_threshold_pct" <= 100)) AND ("purchase_control_settings"."rise_window_days" IS NULL OR "purchase_control_settings"."rise_window_days" BETWEEN 7 AND 365) AND ("purchase_control_settings"."reception_tolerance_pct" IS NULL OR ("purchase_control_settings"."reception_tolerance_pct" >= 0 AND "purchase_control_settings"."reception_tolerance_pct" <= 50)))
);
--> statement-breakpoint
CREATE TABLE "stock_transfer_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit_cost" numeric(19, 6) NOT NULL,
	"value" numeric(19, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfer_lines_ck" CHECK ("stock_transfer_lines"."quantity" > 0 AND "stock_transfer_lines"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"from_establishment_id" uuid NOT NULL,
	"to_establishment_id" uuid NOT NULL,
	"number" text NOT NULL,
	"transfer_date" date NOT NULL,
	"comment" text,
	"total_value" numeric(19, 4) NOT NULL,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfers_distinct_ck" CHECK ("stock_transfers"."from_establishment_id" <> "stock_transfers"."to_establishment_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_ref" text,
	"label" text,
	"price_ht" numeric(19, 6) NOT NULL,
	"content_quantity" numeric(19, 4) NOT NULL,
	"content_unit" text NOT NULL,
	"price_date" date,
	"source" text DEFAULT 'manual' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_offers_price_ck" CHECK ("supplier_offers"."price_ht" >= 0 AND "supplier_offers"."content_quantity" > 0),
	CONSTRAINT "supplier_offers_unit_ck" CHECK ("supplier_offers"."content_unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'colis', 'bouteille', 'fût', 'lot', 'heure', 'forfait')),
	CONSTRAINT "supplier_offers_source_ck" CHECK ("supplier_offers"."source" IN ('manual', 'import', 'migration'))
);
--> statement-breakpoint
ALTER TABLE "purchase_control_settings" ADD CONSTRAINT "purchase_control_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_control_settings" ADD CONSTRAINT "purchase_control_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_control_settings" ADD CONSTRAINT "purchase_control_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_establishment_id_establishments_id_fk" FOREIGN KEY ("from_establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_establishment_id_establishments_id_fk" FOREIGN KEY ("to_establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_control_settings_org_uq" ON "purchase_control_settings" USING btree ("organization_id") WHERE "purchase_control_settings"."establishment_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_control_settings_est_uq" ON "purchase_control_settings" USING btree ("establishment_id") WHERE "purchase_control_settings"."establishment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_lines_item_uq" ON "stock_transfer_lines" USING btree ("transfer_id","item_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_lines_item_idx" ON "stock_transfer_lines" USING btree ("organization_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfers_number_uq" ON "stock_transfers" USING btree ("organization_id","number");--> statement-breakpoint
CREATE INDEX "stock_transfers_from_idx" ON "stock_transfers" USING btree ("organization_id","from_establishment_id","transfer_date");--> statement-breakpoint
CREATE INDEX "stock_transfers_to_idx" ON "stock_transfers" USING btree ("organization_id","to_establishment_id","transfer_date");--> statement-breakpoint
CREATE INDEX "supplier_offers_item_idx" ON "supplier_offers" USING btree ("organization_id","item_id");--> statement-breakpoint
CREATE INDEX "supplier_offers_supplier_idx" ON "supplier_offers" USING btree ("organization_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_offers_active_uq" ON "supplier_offers" USING btree ("item_id","supplier_id",lower(coalesce("supplier_ref", ''))) WHERE "supplier_offers"."archived_at" IS NULL;--> statement-breakpoint
-- Lignes de transfert : jamais modifiées ; supprimées seulement par la cascade (transfert ou organisation déjà effacés).
CREATE OR REPLACE FUNCTION altair_stock_transfer_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'ALTAIR: UPDATE interdit sur stock_transfer_lines (transfert figé)'; END IF;
  IF EXISTS (SELECT 1 FROM stock_transfers WHERE id = OLD.transfer_id) AND EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id) THEN RAISE EXCEPTION 'ALTAIR: DELETE interdit sur stock_transfer_lines (transfert figé)'; END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_transfer_lines_immutable BEFORE UPDATE OR DELETE ON stock_transfer_lines
  FOR EACH ROW EXECUTE FUNCTION altair_stock_transfer_line_guard();
--> statement-breakpoint
-- Transfert : seule l'annulation (une fois, avec motif) est permise ; suppression seulement avec l'organisation.
CREATE OR REPLACE FUNCTION altair_stock_transfer_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id) THEN RAISE EXCEPTION 'ALTAIR: DELETE interdit sur stock_transfers (annuler avec un motif)'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: transfert déjà annulé'; END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.from_establishment_id <> OLD.from_establishment_id OR NEW.to_establishment_id <> OLD.to_establishment_id
     OR NEW.number <> OLD.number OR NEW.transfer_date <> OLD.transfer_date OR NEW.total_value <> OLD.total_value OR NEW.created_by <> OLD.created_by
     OR NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN
    RAISE EXCEPTION 'ALTAIR: transfert figé (seule l''annulation avec motif est permise)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_transfers_guard BEFORE UPDATE OR DELETE ON stock_transfers
  FOR EACH ROW EXECUTE FUNCTION altair_stock_transfer_guard();
--> statement-breakpoint
-- Reprise : le prix catalogue et le fournisseur habituel de chaque produit deviennent une offre (contenu 1 × unité du produit).
-- Auteur = premier propriétaire de l'organisation ; sans propriétaire, rien n'est repris (aucun auteur inventé).
INSERT INTO "supplier_offers" ("organization_id", "item_id", "supplier_id", "supplier_ref", "price_ht", "content_quantity", "content_unit", "price_date", "source", "created_by")
SELECT pi."organization_id", pi."id", pi."default_supplier_id", pi."supplier_ref", pi."catalog_price_ht", 1, pi."unit", pi."catalog_price_date", 'migration', o."user_id"
FROM "purchase_items" pi
JOIN LATERAL (
  SELECT m."user_id" FROM "memberships" m WHERE m."organization_id" = pi."organization_id" AND m."role" = 'owner' ORDER BY m."created_at", m."user_id" LIMIT 1
) o ON true
WHERE pi."default_supplier_id" IS NOT NULL AND pi."catalog_price_ht" IS NOT NULL AND pi."archived_at" IS NULL
  AND pi."unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'colis', 'bouteille', 'fût', 'lot', 'heure', 'forfait');
