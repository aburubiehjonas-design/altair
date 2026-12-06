CREATE TABLE "platform_catalog_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_ref" text,
	"label" text,
	"price_ht" numeric(19, 6) NOT NULL,
	"content_quantity" numeric(19, 4) NOT NULL,
	"content_unit" text NOT NULL,
	"pack_label" text,
	"price_date" date,
	"archived_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_offers_price_ck" CHECK ("platform_catalog_offers"."price_ht" >= 0 AND "platform_catalog_offers"."content_quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "platform_catalog_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"family" text,
	"default_category" text DEFAULT 'food' NOT NULL,
	"email" text,
	"order_email" text,
	"phone" text,
	"siret" text,
	"address_line" text,
	"postal_code" text,
	"city" text,
	"min_order_ht" numeric(19, 4),
	"order_cutoff" text,
	"lead_time_days" integer,
	"delivery_days" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"delivery_fee_mode" text DEFAULT 'none' NOT NULL,
	"delivery_fee_fixed" numeric(19, 4),
	"delivery_fee_tiers" jsonb,
	"order_note" text,
	"hidden_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_suppliers_fee_mode_ck" CHECK ("platform_catalog_suppliers"."delivery_fee_mode" IN ('none', 'fixed', 'tiers')),
	CONSTRAINT "platform_suppliers_days_ck" CHECK ("platform_catalog_suppliers"."delivery_days" <@ ARRAY[1,2,3,4,5,6,7]),
	CONSTRAINT "platform_suppliers_cutoff_ck" CHECK ("platform_catalog_suppliers"."order_cutoff" IS NULL OR "platform_catalog_suppliers"."order_cutoff" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD COLUMN "platform_offer_id" uuid;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "platform_supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD CONSTRAINT "platform_catalog_offers_supplier_id_platform_catalog_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."platform_catalog_suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD CONSTRAINT "platform_catalog_offers_item_id_platform_catalog_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."platform_catalog_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD CONSTRAINT "platform_catalog_offers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_catalog_suppliers" ADD CONSTRAINT "platform_catalog_suppliers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_offers_supplier_idx" ON "platform_catalog_offers" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "platform_offers_item_idx" ON "platform_catalog_offers" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_offers_active_uq" ON "platform_catalog_offers" USING btree ("supplier_id","item_id",lower(coalesce("supplier_ref", ''))) WHERE "platform_catalog_offers"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_suppliers_name_uq" ON "platform_catalog_suppliers" USING btree (lower("name")) WHERE "platform_catalog_suppliers"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_platform_offer_id_platform_catalog_offers_id_fk" FOREIGN KEY ("platform_offer_id") REFERENCES "public"."platform_catalog_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_platform_supplier_id_platform_catalog_suppliers_id_fk" FOREIGN KEY ("platform_supplier_id") REFERENCES "public"."platform_catalog_suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_offers_platform_idx" ON "supplier_offers" USING btree ("platform_offer_id");--> statement-breakpoint
CREATE INDEX "suppliers_platform_idx" ON "suppliers" USING btree ("platform_supplier_id");