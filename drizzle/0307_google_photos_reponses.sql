CREATE TABLE "google_listing_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"location_name" text NOT NULL,
	"category" text NOT NULL,
	"status" text NOT NULL,
	"google_name" text,
	"last_error" text,
	"sent_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_listing_photos_status_ck" CHECK ("google_listing_photos"."status" IN ('envoi', 'envoyee', 'echec')),
	CONSTRAINT "google_listing_photos_category_ck" CHECK ("google_listing_photos"."category" IN ('FOOD_AND_DRINK', 'MENU', 'INTERIOR', 'EXTERIOR', 'AT_WORK', 'TEAMS', 'ADDITIONAL'))
);
--> statement-breakpoint
ALTER TABLE "review_publications" ADD COLUMN "replaces" text;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "photos" jsonb;--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_media_id_media_assets_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "google_listing_photos_uq" ON "google_listing_photos" USING btree ("establishment_id","location_name","media_id");--> statement-breakpoint
CREATE INDEX "google_listing_photos_org_idx" ON "google_listing_photos" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "google_listing_photos_media_idx" ON "google_listing_photos" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "google_listing_photos_sent_by_idx" ON "google_listing_photos" USING btree ("sent_by");--> statement-breakpoint
-- Clés « même restaurant » (règle de la migration 0305, src/lib/db/org-keys.ts).
CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_id_org_uq" ON "media_assets" ("id","organization_id");--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_establishment_id_org_fk" FOREIGN KEY ("organization_id","establishment_id") REFERENCES "public"."establishments"("organization_id","id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "google_listing_photos" ADD CONSTRAINT "google_listing_photos_media_id_org_fk" FOREIGN KEY ("organization_id","media_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE cascade;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
