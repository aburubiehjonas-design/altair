CREATE TABLE "sales_product_recipe_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"match_key" text NOT NULL,
	"match_label" text NOT NULL,
	"recipe_id" uuid,
	"portions_per_sale" numeric(10, 4),
	"valid_until" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_product_recipe_history_uq" ON "sales_product_recipe_history" USING btree ("organization_id","match_key","valid_until");