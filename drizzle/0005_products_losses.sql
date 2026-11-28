CREATE TABLE "item_stock_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"min_stock" numeric(19, 4),
	"target_stock" numeric(19, 4),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_stock_settings_ck" CHECK (("item_stock_settings"."min_stock" IS NULL OR "item_stock_settings"."min_stock" >= 0) AND ("item_stock_settings"."target_stock" IS NULL OR "item_stock_settings"."target_stock" >= 0))
);
--> statement-breakpoint
CREATE TABLE "stock_losses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"loss_date" date NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"reason" text NOT NULL,
	"comment" text,
	"unit_cost" numeric(19, 6),
	"value" numeric(19, 4),
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_losses_qty_ck" CHECK ("stock_losses"."quantity" > 0),
	CONSTRAINT "stock_losses_reason_ck" CHECK ("stock_losses"."reason" IN ('peremption', 'casse', 'erreur_production', 'retour_client', 'repas_personnel', 'offert', 'vol', 'autre'))
);
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "family" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "storage_zone" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "pack_label" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "pack_size" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "default_supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "supplier_ref" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "catalog_price_ht" numeric(19, 6);--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "catalog_price_date" date;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "item_stock_settings" ADD CONSTRAINT "item_stock_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_stock_settings" ADD CONSTRAINT "item_stock_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_stock_settings" ADD CONSTRAINT "item_stock_settings_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_stock_settings_uq" ON "item_stock_settings" USING btree ("establishment_id","item_id");--> statement-breakpoint
CREATE INDEX "stock_losses_est_idx" ON "stock_losses" USING btree ("organization_id","establishment_id","loss_date");--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_default_supplier_id_suppliers_id_fk" FOREIGN KEY ("default_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_pack_ck" CHECK ("purchase_items"."pack_size" IS NULL OR "purchase_items"."pack_size" > 0);--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_catalog_ck" CHECK ("purchase_items"."catalog_price_ht" IS NULL OR "purchase_items"."catalog_price_ht" >= 0);--> statement-breakpoint
-- Une perte n'est jamais modifiée : seule l'annulation (cancelled_*) est permise, une seule fois.
CREATE OR REPLACE FUNCTION altair_loss_cancel_only() RETURNS trigger AS $$
BEGIN
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: perte déjà annulée'; END IF;
  IF (NEW.establishment_id, NEW.item_id, NEW.loss_date, NEW.quantity, NEW.reason, NEW.unit_cost, NEW.value, NEW.created_by, NEW.organization_id)
     IS DISTINCT FROM (OLD.establishment_id, OLD.item_id, OLD.loss_date, OLD.quantity, OLD.reason, OLD.unit_cost, OLD.value, OLD.created_by, OLD.organization_id)
  THEN RAISE EXCEPTION 'ALTAIR: perte non modifiable, annulez-la'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_losses_cancel_only BEFORE UPDATE ON stock_losses
  FOR EACH ROW EXECUTE FUNCTION altair_loss_cancel_only();
--> statement-breakpoint
CREATE TRIGGER stock_losses_no_delete BEFORE DELETE ON stock_losses
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
