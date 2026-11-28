ALTER TABLE "companies" ADD COLUMN "hr_settings" jsonb;--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "siret" text;--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "ape_code" text;