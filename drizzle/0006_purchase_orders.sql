CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"packs" numeric(19, 4),
	"pack_size" numeric(19, 4),
	"pack_label" text,
	"quantity" numeric(19, 4) NOT NULL,
	"unit_price_ht" numeric(19, 6) NOT NULL,
	"line_ht" numeric(19, 4) NOT NULL,
	"received_quantity" numeric(19, 4),
	"received_unit_price_ht" numeric(19, 6),
	"received_line_ht" numeric(19, 4),
	"reception_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_lines_qty_ck" CHECK ("purchase_order_lines"."quantity" > 0 AND "purchase_order_lines"."unit_price_ht" >= 0 AND ("purchase_order_lines"."received_quantity" IS NULL OR "purchase_order_lines"."received_quantity" >= 0))
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"number" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"expected_date" date NOT NULL,
	"comment" text,
	"lines_ht" numeric(19, 4) DEFAULT '0' NOT NULL,
	"delivery_fee_ht" numeric(19, 4) DEFAULT '0' NOT NULL,
	"total_ht" numeric(19, 4) DEFAULT '0' NOT NULL,
	"ordered_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"received_date" date,
	"received_time" text,
	"delivery_note_number" text,
	"received_ht" numeric(19, 4),
	"reception_comment" text,
	"received_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_status_ck" CHECK ("purchase_orders"."status" IN ('draft', 'sent', 'confirmed', 'received', 'cancelled')),
	CONSTRAINT "purchase_orders_time_ck" CHECK ("purchase_orders"."received_time" IS NULL OR "purchase_orders"."received_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD COLUMN "purchase_order_id" uuid;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "min_order_ht" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "order_cutoff" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "lead_time_days" integer;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "delivery_fee_mode" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "delivery_fee_fixed" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "delivery_fee_percent" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "delivery_fee_tiers" jsonb;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_id_purchase_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_lines_order_idx" ON "purchase_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_lines_item_uq" ON "purchase_order_lines" USING btree ("order_id","item_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_est_idx" ON "purchase_orders" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_number_uq" ON "purchase_orders" USING btree ("organization_id","number");--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_invoices_order_uq" ON "purchase_invoices" USING btree ("purchase_order_id") WHERE "purchase_invoices"."cancelled_at" IS NULL AND "purchase_invoices"."kind" = 'invoice' AND "purchase_invoices"."purchase_order_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_fee_mode_ck" CHECK ("suppliers"."delivery_fee_mode" IN ('none', 'fixed', 'tiers', 'percent'));--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_cutoff_ck" CHECK ("suppliers"."order_cutoff" IS NULL OR "suppliers"."order_cutoff" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');--> statement-breakpoint
-- Un bon de commande reçu ou annulé est figé (en-tête et lignes).
CREATE OR REPLACE FUNCTION altair_order_header_frozen() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('received', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: bon de commande figé (%), modification interdite', OLD.status; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_frozen BEFORE UPDATE OR DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION altair_order_header_frozen();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_order_lines_frozen() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM purchase_orders WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF st IN ('received', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: bon de commande figé, lignes non modifiables'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION altair_order_lines_frozen();
