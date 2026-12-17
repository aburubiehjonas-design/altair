ALTER TABLE "haccp_day_settings" ADD COLUMN "open_days" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "haccp_day_settings" ADD COLUMN "closures" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "haccp_day_settings" SET "open_days" = jsonb_build_array("open_on"::text) WHERE "open_on" IS NOT NULL;
