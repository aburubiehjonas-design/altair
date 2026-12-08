ALTER TABLE "platform_catalog_items" ADD COLUMN "vat_rate" numeric(6, 4);--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "vat_rate" numeric(6, 4);--> statement-breakpoint
ALTER TABLE "platform_catalog_items" ADD CONSTRAINT "platform_catalog_vat_ck" CHECK ("platform_catalog_items"."vat_rate" IS NULL OR "platform_catalog_items"."vat_rate" IN (0, 0.055, 0.10, 0.20));--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_vat_ck" CHECK ("purchase_items"."vat_rate" IS NULL OR "purchase_items"."vat_rate" IN (0, 0.055, 0.10, 0.20));