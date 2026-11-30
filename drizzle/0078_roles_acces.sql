ALTER TYPE "public"."member_role" ADD VALUE 'rh';--> statement-breakpoint
ALTER TYPE "public"."member_role" ADD VALUE 'controller';--> statement-breakpoint
ALTER TYPE "public"."member_role" ADD VALUE 'purchasing';--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "permissions_added" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "permissions_removed" text[] DEFAULT '{}'::text[] NOT NULL;