CREATE TABLE "platform_family_icons" (
	"family_key" text PRIMARY KEY NOT NULL,
	"family" text NOT NULL,
	"icon" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_family_icons" ADD CONSTRAINT "platform_family_icons_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;