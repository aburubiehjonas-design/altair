ALTER TYPE "public"."member_role" ADD VALUE 'rh';--> statement-breakpoint
ALTER TYPE "public"."member_role" ADD VALUE 'controller';--> statement-breakpoint
ALTER TYPE "public"."member_role" ADD VALUE 'purchasing';--> statement-breakpoint
CREATE TABLE "shift_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"team" text,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"tag" text,
	"color" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_templates_time_ck" CHECK ("shift_templates"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "shift_templates"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "shift_templates"."start_time" <> "shift_templates"."end_time"),
	CONSTRAINT "shift_templates_break_ck" CHECK ("shift_templates"."break_minutes" >= 0 AND "shift_templates"."break_minutes" <= 240)
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "permissions_added" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "permissions_removed" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_templates_est_idx" ON "shift_templates" USING btree ("establishment_id");