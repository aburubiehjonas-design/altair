CREATE TABLE "studio_brands" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"display_name" text,
	"handle" text,
	"contact" text,
	"background" text DEFAULT '#1f2a24' NOT NULL,
	"primary" text DEFAULT '#d9a441' NOT NULL,
	"text" text DEFAULT '#fbf7ee' NOT NULL,
	"font" text DEFAULT 'classique' NOT NULL,
	"logo_mime" text,
	"logo" "bytea",
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_brands_colors_ck" CHECK ("studio_brands"."background" ~ '^#[0-9a-f]{6}$' AND "studio_brands"."primary" ~ '^#[0-9a-f]{6}$' AND "studio_brands"."text" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "studio_brands_font_ck" CHECK ("studio_brands"."font" IN ('classique', 'moderne', 'elegant')),
	CONSTRAINT "studio_brands_logo_ck" CHECK (("studio_brands"."logo" IS NULL) = ("studio_brands"."logo_mime" IS NULL) AND ("studio_brands"."logo_mime" IS NULL OR "studio_brands"."logo_mime" IN ('image/jpeg', 'image/png', 'image/webp')))
);
--> statement-breakpoint
CREATE TABLE "studio_visuals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"template" text NOT NULL,
	"format" text NOT NULL,
	"title" text NOT NULL,
	"content" jsonb NOT NULL,
	"caption" text,
	"photo_mime" text,
	"photo" "bytea",
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_visuals_template_ck" CHECK ("studio_visuals"."template" IN ('menu_du_jour', 'plat', 'evenement', 'avis')),
	CONSTRAINT "studio_visuals_format_ck" CHECK ("studio_visuals"."format" IN ('carre', 'portrait', 'story', 'facebook')),
	CONSTRAINT "studio_visuals_photo_ck" CHECK (("studio_visuals"."photo" IS NULL) = ("studio_visuals"."photo_mime" IS NULL) AND ("studio_visuals"."photo_mime" IS NULL OR "studio_visuals"."photo_mime" IN ('image/jpeg', 'image/png', 'image/webp')))
);
--> statement-breakpoint
ALTER TABLE "studio_brands" ADD CONSTRAINT "studio_brands_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_brands" ADD CONSTRAINT "studio_brands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_brands" ADD CONSTRAINT "studio_brands_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_visuals" ADD CONSTRAINT "studio_visuals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_visuals" ADD CONSTRAINT "studio_visuals_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_visuals" ADD CONSTRAINT "studio_visuals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_brands_org_idx" ON "studio_brands" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "studio_visuals_est_idx" ON "studio_visuals" USING btree ("organization_id","establishment_id","updated_at");