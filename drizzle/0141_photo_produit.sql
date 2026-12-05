ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_source_ck";--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_assets_item_idx" ON "media_assets" USING btree ("item_id");--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_source_ck" CHECK ("media_assets"."source" IN ('upload', 'fiche', 'studio', 'produit'));