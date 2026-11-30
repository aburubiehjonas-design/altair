CREATE TABLE "seo_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"directory" text NOT NULL,
	"url" text,
	"status" text NOT NULL,
	"nap_hash" text,
	"checked_by" uuid,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seo_listings_status_ck" CHECK ("seo_listings"."status" IN ('en_ligne', 'absent'))
);
--> statement-breakpoint
CREATE TABLE "seo_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"description" text,
	"cuisines" text[] DEFAULT '{}'::text[] NOT NULL,
	"price_range" text,
	"phone" text,
	"email" text,
	"website" text,
	"menu_url" text,
	"links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seo_profiles_price_ck" CHECK ("seo_profiles"."price_range" IS NULL OR "seo_profiles"."price_range" IN ('€', '€€', '€€€', '€€€€'))
);
--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "seo_listings_est_dir_uq" ON "seo_listings" USING btree ("establishment_id","directory");--> statement-breakpoint
CREATE INDEX "seo_listings_org_idx" ON "seo_listings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_profiles_est_uq" ON "seo_profiles" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "seo_profiles_org_idx" ON "seo_profiles" USING btree ("organization_id");