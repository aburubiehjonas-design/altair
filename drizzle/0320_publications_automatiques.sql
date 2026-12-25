ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_source_ck";--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "auto_networks" text[] DEFAULT ARRAY['instagram','facebook']::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "auto_weekdays" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "src_photos" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "src_closures" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "src_best_sellers" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "src_seasonal" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "src_reviews" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD COLUMN "auto_weekdays" integer[] DEFAULT ARRAY[2,5]::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD COLUMN "auto_time" text DEFAULT '18:30' NOT NULL;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD COLUMN "auto_ready" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_source_ck" CHECK ("social_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis', 'photo', 'campagne', 'meilleures_ventes', 'saison'));--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_auto_ck" CHECK ("social_settings"."auto_networks" <@ ARRAY['instagram','facebook']::text[] AND cardinality("social_settings"."auto_networks") >= 1 AND "social_settings"."auto_weekdays" <@ ARRAY[1,2,3,4,5,6,7]::integer[]);--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD CONSTRAINT "xiaohongshu_profiles_auto_ck" CHECK (cardinality("xiaohongshu_profiles"."auto_weekdays") BETWEEN 1 AND 7 AND "xiaohongshu_profiles"."auto_weekdays" <@ ARRAY[1,2,3,4,5,6,7]::integer[] AND "xiaohongshu_profiles"."auto_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');--> statement-breakpoint
-- Préparation déjà active : elle garde les réseaux qu'elle utilisait jusqu'ici.
UPDATE "social_settings" SET "auto_networks" = "networks" WHERE "auto_photos";
