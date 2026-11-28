CREATE TABLE "inventories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"count_date" date NOT NULL,
	"label" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_value" numeric(19, 4),
	"created_by" uuid NOT NULL,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventories_status_ck" CHECK ("inventories"."status" IN ('draft', 'validated'))
);
--> statement-breakpoint
CREATE TABLE "inventory_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"inventory_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit_cost" numeric(19, 6),
	"value" numeric(19, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_lines_qty_ck" CHECK ("inventory_lines"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "recipe_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recipe_lines_qty_ck" CHECK ("recipe_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"course" text DEFAULT 'plat' NOT NULL,
	"portions" numeric(10, 2) DEFAULT '1' NOT NULL,
	"selling_price_ttc" numeric(19, 4),
	"vat_rate" numeric(6, 4) DEFAULT '0.10' NOT NULL,
	"method" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recipes_portions_ck" CHECK ("recipes"."portions" > 0)
);
--> statement-breakpoint
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lines" ADD CONSTRAINT "inventory_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lines" ADD CONSTRAINT "inventory_lines_inventory_id_inventories_id_fk" FOREIGN KEY ("inventory_id") REFERENCES "public"."inventories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lines" ADD CONSTRAINT "inventory_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventories_est_idx" ON "inventories" USING btree ("organization_id","establishment_id","count_date");--> statement-breakpoint
CREATE UNIQUE INDEX "inventories_validated_day_uq" ON "inventories" USING btree ("establishment_id","count_date") WHERE "inventories"."status" = 'validated';--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_lines_item_uq" ON "inventory_lines" USING btree ("inventory_id","item_id");--> statement-breakpoint
CREATE INDEX "recipe_lines_recipe_idx" ON "recipe_lines" USING btree ("recipe_id");--> statement-breakpoint
CREATE INDEX "recipes_org_idx" ON "recipes" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recipes_org_name_uq" ON "recipes" USING btree ("organization_id",lower("name"));--> statement-breakpoint
-- Un inventaire validé est figé : ni ses lignes ni sa valeur ne changent.
CREATE OR REPLACE FUNCTION altair_inventory_frozen() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM inventories WHERE id = COALESCE(NEW.inventory_id, OLD.inventory_id);
  IF st = 'validated' THEN RAISE EXCEPTION 'ALTAIR: inventaire validé, modification interdite'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER inventory_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON inventory_lines
  FOR EACH ROW EXECUTE FUNCTION altair_inventory_frozen();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_inventory_header_frozen() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'validated' THEN RAISE EXCEPTION 'ALTAIR: inventaire validé, modification interdite'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER inventories_frozen BEFORE UPDATE ON inventories
  FOR EACH ROW EXECUTE FUNCTION altair_inventory_header_frozen();
--> statement-breakpoint
CREATE TRIGGER inventories_no_delete_validated BEFORE DELETE ON inventories
  FOR EACH ROW WHEN (OLD.status = 'validated') EXECUTE FUNCTION altair_forbid_mutation();
