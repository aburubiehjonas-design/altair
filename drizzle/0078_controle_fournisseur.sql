CREATE TABLE "delivery_note_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"content" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"status" text NOT NULL,
	"extracted" jsonb,
	"error" text,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_note_scans_status_ck" CHECK ("delivery_note_scans"."status" IN ('lu', 'echec')),
	CONSTRAINT "delivery_note_scans_size_ck" CHECK ("delivery_note_scans"."size" > 0 AND "delivery_note_scans"."size" <= 10485760)
);
--> statement-breakpoint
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
ALTER TABLE "pennylane_records" ADD COLUMN "lines" jsonb;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "supplier_gaps_ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "supplier_gaps_ack_by" uuid;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD COLUMN "loss_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_note_scans" ADD CONSTRAINT "delivery_note_scans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_scans" ADD CONSTRAINT "delivery_note_scans_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_scans" ADD CONSTRAINT "delivery_note_scans_order_id_purchase_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_scans" ADD CONSTRAINT "delivery_note_scans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_product_recipe_history" ADD CONSTRAINT "sales_product_recipe_history_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_note_scans_order_idx" ON "delivery_note_scans" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "delivery_note_scans_org_idx" ON "delivery_note_scans" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_product_recipe_history_uq" ON "sales_product_recipe_history" USING btree ("organization_id","match_key","valid_until");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_gaps_ack_by_users_id_fk" FOREIGN KEY ("supplier_gaps_ack_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_expiry_lots" ADD CONSTRAINT "stock_expiry_lots_loss_id_stock_losses_id_fk" FOREIGN KEY ("loss_id") REFERENCES "public"."stock_losses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_expiry_lots_loss_idx" ON "stock_expiry_lots" USING btree ("loss_id") WHERE "stock_expiry_lots"."loss_id" IS NOT NULL;