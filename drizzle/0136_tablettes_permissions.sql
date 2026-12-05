CREATE TABLE "access_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"role" "member_role" NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"teams" text[] DEFAULT '{}'::text[] NOT NULL,
	"description" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tablet_devices" DROP CONSTRAINT "tablet_devices_mode_ck";--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "teams" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "access_profile" text;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD COLUMN "service" text;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD COLUMN "modules" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "access_profiles" ADD CONSTRAINT "access_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_profiles" ADD CONSTRAINT "access_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_profiles_org_name_uq" ON "access_profiles" USING btree ("organization_id","name");--> statement-breakpoint
UPDATE "tablet_devices" SET "mode" = 'modules', "modules" = ARRAY['haccp']::text[], "service" = 'Cuisine' WHERE "mode" = 'haccp';--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_mode_ck" CHECK ("tablet_devices"."mode" IN ('pointeuse', 'modules'));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
