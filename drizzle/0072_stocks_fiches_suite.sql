CREATE TABLE "recipe_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_from" date,
	"portions" numeric(10, 2) NOT NULL,
	"yield_quantity" numeric(19, 4),
	"yield_unit" text,
	"lines" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recipe_versions_ck" CHECK ("recipe_versions"."version" >= 1 AND "recipe_versions"."portions" > 0 AND (("recipe_versions"."version" = 1) = ("recipe_versions"."effective_from" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "stock_expiry_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"expires_on" date NOT NULL,
	"received_on" date NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"lot_number" text,
	"order_line_id" uuid,
	"closed_reason" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_expiry_lots_kind_ck" CHECK ("stock_expiry_lots"."kind" IN ('dlc', 'ddm')),
	CONSTRAINT "stock_expiry_lots_qty_ck" CHECK ("stock_expiry_lots"."quantity" > 0),
	CONSTRAINT "stock_expiry_lots_close_ck" CHECK (("stock_expiry_lots"."closed_at" IS NULL) = ("stock_expiry_lots"."closed_reason" IS NULL) AND ("stock_expiry_lots"."closed_reason" IS NULL OR "stock_expiry_lots"."closed_reason" IN ('ecoule', 'perte', 'retour', 'erreur')))
);
--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "product_code" text;--> statement-breakpoint
ALTER TABLE "sales_product_recipes" ADD COLUMN "match_code" text;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD COLUMN "level_basis" text DEFAULT 'compte' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD COLUMN "expiry_alert_days" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_order_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_no_uq" ON "recipe_versions" USING btree ("recipe_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_from_uq" ON "recipe_versions" USING btree ("recipe_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_origin_uq" ON "recipe_versions" USING btree ("recipe_id") WHERE "recipe_versions"."effective_from" IS NULL;--> statement-breakpoint
CREATE INDEX "recipe_versions_org_idx" ON "recipe_versions" USING btree ("organization_id","effective_from");--> statement-breakpoint
CREATE INDEX "stock_expiry_lots_open_idx" ON "stock_expiry_lots" USING btree ("organization_id","establishment_id","expires_on") WHERE "stock_expiry_lots"."closed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "stock_expiry_lots_item_idx" ON "stock_expiry_lots" USING btree ("establishment_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_product_recipes_code_uq" ON "sales_product_recipes" USING btree ("organization_id","match_code") WHERE "sales_product_recipes"."match_code" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD CONSTRAINT "stock_rotation_basis_ck" CHECK ("stock_rotation_settings"."level_basis" IN ('compte', 'theorique'));--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD CONSTRAINT "stock_rotation_expiry_ck" CHECK ("stock_rotation_settings"."expiry_alert_days" BETWEEN 0 AND 30);--> statement-breakpoint
INSERT INTO "recipe_versions" ("organization_id", "recipe_id", "version", "effective_from", "portions", "yield_quantity", "yield_unit", "lines", "created_by", "created_at")
SELECT r."organization_id", r."id", 1, NULL, r."portions", r."yield_quantity", r."yield_unit",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('itemId', l."item_id", 'subRecipeId', l."sub_recipe_id", 'quantity', l."quantity"::text, 'unit', l."unit") ORDER BY l."position")
    FROM "recipe_lines" l WHERE l."recipe_id" = r."id"), '[]'::jsonb),
  r."created_by", r."created_at"
FROM "recipes" r;
