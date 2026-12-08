ALTER TABLE "google_posts" DROP CONSTRAINT "google_posts_source_ck";--> statement-breakpoint
ALTER TABLE "google_post_settings" ADD COLUMN "src_photos" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "google_posts" ADD COLUMN "photo_media_id" uuid;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_photo_media_id_media_assets_id_fk" FOREIGN KEY ("photo_media_id") REFERENCES "public"."media_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_posts_photo_idx" ON "google_posts" USING btree ("photo_media_id","establishment_id");--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_source_ck" CHECK ("google_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'horaires', 'meilleures_ventes', 'saison', 'avis', 'photo'));