ALTER TABLE "reputation_settings" ADD COLUMN "review_card" jsonb;--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD COLUMN "card_logo_mime" text;--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD COLUMN "card_logo" "bytea";