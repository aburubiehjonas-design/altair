CREATE TABLE "sales_product_recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"match_key" text NOT NULL,
	"match_label" text NOT NULL,
	"recipe_id" uuid,
	"portions_per_sale" numeric(10, 4),
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_product_recipes_ck" CHECK (("sales_product_recipes"."recipe_id" IS NULL AND "sales_product_recipes"."portions_per_sale" IS NULL) OR ("sales_product_recipes"."recipe_id" IS NOT NULL AND "sales_product_recipes"."portions_per_sale" > 0))
);
--> statement-breakpoint
CREATE TABLE "stock_rotation_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"overstock_days" integer,
	"lookback_days" integer DEFAULT 28 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_rotation_overstock_ck" CHECK ("stock_rotation_settings"."overstock_days" IS NULL OR "stock_rotation_settings"."overstock_days" BETWEEN 1 AND 365),
	CONSTRAINT "stock_rotation_lookback_ck" CHECK ("stock_rotation_settings"."lookback_days" BETWEEN 7 AND 365)
);
--> statement-breakpoint
ALTER TABLE "item_stock_settings" DROP CONSTRAINT "item_stock_settings_ck";--> statement-breakpoint
ALTER TABLE "item_stock_settings" ADD COLUMN "overstock_days" integer;--> statement-breakpoint
ALTER TABLE "sales_product_recipes" ADD CONSTRAINT "sales_product_recipes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipes" ADD CONSTRAINT "sales_product_recipes_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipes" ADD CONSTRAINT "sales_product_recipes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipes" ADD CONSTRAINT "sales_product_recipes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD CONSTRAINT "stock_rotation_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD CONSTRAINT "stock_rotation_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rotation_settings" ADD CONSTRAINT "stock_rotation_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_product_recipes_key_uq" ON "sales_product_recipes" USING btree ("organization_id","match_key");--> statement-breakpoint
CREATE INDEX "sales_product_recipes_recipe_idx" ON "sales_product_recipes" USING btree ("recipe_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_rotation_settings_est_uq" ON "stock_rotation_settings" USING btree ("establishment_id");--> statement-breakpoint
ALTER TABLE "item_stock_settings" ADD CONSTRAINT "item_stock_settings_ck" CHECK (("item_stock_settings"."min_stock" IS NULL OR "item_stock_settings"."min_stock" >= 0) AND ("item_stock_settings"."target_stock" IS NULL OR "item_stock_settings"."target_stock" >= 0) AND ("item_stock_settings"."overstock_days" IS NULL OR "item_stock_settings"."overstock_days" BETWEEN 1 AND 365));