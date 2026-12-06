CREATE TABLE "platform_catalog_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"category" text DEFAULT 'food' NOT NULL,
	"family" text,
	"pack_label" text,
	"pack_size" numeric(19, 4),
	"hidden_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_catalog_pack_ck" CHECK ("platform_catalog_items"."pack_size" IS NULL OR "platform_catalog_items"."pack_size" > 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "platform_item_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "platform_purchasing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_catalog_items" ADD CONSTRAINT "platform_catalog_items_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_catalog_name_unit_uq" ON "platform_catalog_items" USING btree (lower("name"),"unit") WHERE "platform_catalog_items"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_platform_item_id_platform_catalog_items_id_fk" FOREIGN KEY ("platform_item_id") REFERENCES "public"."platform_catalog_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_items_platform_idx" ON "purchase_items" USING btree ("platform_item_id");