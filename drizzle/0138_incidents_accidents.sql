ALTER TABLE "incidents" ADD COLUMN "accident" jsonb;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "notified_user_ids" uuid[];