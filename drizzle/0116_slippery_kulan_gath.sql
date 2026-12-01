CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"recipe_id" uuid,
	"title" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"source" text DEFAULT 'upload' NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_assets_source_ck" CHECK ("media_assets"."source" IN ('upload', 'fiche', 'studio')),
	CONSTRAINT "media_assets_mime_ck" CHECK ("media_assets"."mime" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "media_assets_size_ck" CHECK ("media_assets"."size" BETWEEN 1 AND 5242880),
	CONSTRAINT "media_assets_title_ck" CHECK (char_length("media_assets"."title") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD COLUMN "waste_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_assets_org_idx" ON "media_assets" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "media_assets_recipe_idx" ON "media_assets" USING btree ("recipe_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_hash_uq" ON "media_assets" USING btree ("organization_id","sha256");--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_waste_ck" CHECK ("recipe_lines"."waste_pct" IS NULL OR ("recipe_lines"."waste_pct" >= 0 AND "recipe_lines"."waste_pct" < 100));