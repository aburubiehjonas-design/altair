ALTER TABLE "users" ADD COLUMN "platform_marketing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "platform_clients" uuid[];