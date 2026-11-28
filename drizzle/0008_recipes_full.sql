ALTER TABLE "recipe_lines" ALTER COLUMN "item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "allergens" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "allergen_traces" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD COLUMN "sub_recipe_id" uuid;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "yield_quantity" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "yield_unit" text;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "steps" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "target_margin_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "allergens" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "allergen_traces" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_sub_recipe_id_recipes_id_fk" FOREIGN KEY ("sub_recipe_id") REFERENCES "public"."recipes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recipe_lines_sub_idx" ON "recipe_lines" USING btree ("sub_recipe_id");--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_source_ck" CHECK (("recipe_lines"."item_id" IS NULL) <> ("recipe_lines"."sub_recipe_id" IS NULL));--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_self_ck" CHECK ("recipe_lines"."sub_recipe_id" IS NULL OR "recipe_lines"."sub_recipe_id" <> "recipe_lines"."recipe_id");--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_yield_ck" CHECK (("recipes"."yield_quantity" IS NULL AND "recipes"."yield_unit" IS NULL) OR ("recipes"."yield_quantity" > 0 AND "recipes"."yield_unit" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_margin_ck" CHECK ("recipes"."target_margin_pct" IS NULL OR ("recipes"."target_margin_pct" >= 0 AND "recipes"."target_margin_pct" < 100));