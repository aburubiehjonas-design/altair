ALTER TABLE "establishments" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "modules_chosen_at" timestamp with time zone DEFAULT now();