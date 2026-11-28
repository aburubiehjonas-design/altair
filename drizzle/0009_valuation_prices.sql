CREATE TABLE "catalog_price_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_id" uuid,
	"old_price_ht" numeric(19, 6),
	"new_price_ht" numeric(19, 6) NOT NULL,
	"effective_date" date NOT NULL,
	"source" text NOT NULL,
	"file_name" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_price_changes_source_ck" CHECK ("catalog_price_changes"."source" IN ('import', 'manual')),
	CONSTRAINT "catalog_price_changes_price_ck" CHECK ("catalog_price_changes"."new_price_ht" >= 0 AND ("catalog_price_changes"."old_price_ht" IS NULL OR "catalog_price_changes"."old_price_ht" >= 0))
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "stock_valuation" text DEFAULT 'dernier_prix' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_price_changes" ADD CONSTRAINT "catalog_price_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_price_changes" ADD CONSTRAINT "catalog_price_changes_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_price_changes" ADD CONSTRAINT "catalog_price_changes_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_price_changes" ADD CONSTRAINT "catalog_price_changes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_price_changes_org_idx" ON "catalog_price_changes" USING btree ("organization_id","effective_date");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_stock_valuation_ck" CHECK ("organizations"."stock_valuation" IN ('dernier_prix', 'cump', 'fifo'));