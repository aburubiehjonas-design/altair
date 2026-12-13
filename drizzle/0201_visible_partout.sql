ALTER TABLE "seo_listings" ADD COLUMN "hours_hash" text;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD COLUMN "mismatches" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD COLUMN "public_slug" text;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD COLUMN "public_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD COLUMN "weekly_done" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "seo_profiles_public_slug_uq" ON "seo_profiles" USING btree ("public_slug");
