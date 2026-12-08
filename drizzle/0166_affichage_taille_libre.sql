ALTER TABLE "marketing_posters" DROP CONSTRAINT "marketing_posters_format_ck";--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD COLUMN "custom_size" jsonb;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD COLUMN "prompt" text;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_libre_ck" CHECK ("marketing_posters"."format" <> 'libre' OR "marketing_posters"."custom_size" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_format_ck" CHECK ("marketing_posters"."format" IN ('a6', 'a5', 'a4', 'a3', 'a2', '40x60', '50x70', 'libre'));