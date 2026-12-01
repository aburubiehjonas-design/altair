ALTER TABLE "social_settings" ADD COLUMN "max_posts_per_day" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "repeat_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "auto_best_times" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_repeat_ck" CHECK ("social_settings"."max_posts_per_day" BETWEEN 1 AND 5 AND "social_settings"."repeat_days" BETWEEN 0 AND 90);