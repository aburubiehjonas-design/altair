CREATE TABLE "marketing_posters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"template" text NOT NULL,
	"title" text NOT NULL,
	"fields" jsonb NOT NULL,
	"style" jsonb NOT NULL,
	"photo_media_id" uuid,
	"format" text DEFAULT 'a4' NOT NULL,
	"orientation" text DEFAULT 'portrait' NOT NULL,
	"event_date" date,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_posters_format_ck" CHECK ("marketing_posters"."format" IN ('a6', 'a5', 'a4', 'a3', 'a2', '40x60', '50x70')),
	CONSTRAINT "marketing_posters_orientation_ck" CHECK ("marketing_posters"."orientation" IN ('portrait', 'paysage'))
);
--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_photo_media_id_media_assets_id_fk" FOREIGN KEY ("photo_media_id") REFERENCES "public"."media_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_posters_est_idx" ON "marketing_posters" USING btree ("establishment_id","updated_at");--> statement-breakpoint
CREATE INDEX "marketing_posters_org_idx" ON "marketing_posters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "marketing_posters_photo_idx" ON "marketing_posters" USING btree ("photo_media_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
