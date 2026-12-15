ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_source_ck";--> statement-breakpoint
ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_format_ck";--> statement-breakpoint
ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_caption_ck";--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "kind" text DEFAULT 'post' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "media_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "auto_photos" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "photos_per_week" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "photo_time" text DEFAULT '12:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_kind_ck" CHECK ("social_posts"."kind" IN ('post', 'carrousel', 'story') AND cardinality("social_posts"."media_ids") <= 10 AND ("social_posts"."kind" <> 'carrousel' OR cardinality("social_posts"."media_ids") >= 2));--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_source_ck" CHECK ("social_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis', 'photo'));--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_format_ck" CHECK ("social_posts"."image_format" IS NULL OR "social_posts"."image_format" IN ('carre', 'portrait', 'facebook', 'story'));--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_caption_ck" CHECK (char_length("social_posts"."caption") BETWEEN 0 AND 2200);--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_photos_ck" CHECK ("social_settings"."photos_per_week" BETWEEN 1 AND 7 AND "social_settings"."photo_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');