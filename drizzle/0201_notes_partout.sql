CREATE TABLE "review_platform_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"establishment_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"recorded_on" date NOT NULL,
	"rating" numeric(2, 1) NOT NULL,
	"review_count" integer,
	"origin" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_platform_ratings_platform_ck" CHECK ("review_platform_ratings"."platform" IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo')),
	CONSTRAINT "review_platform_ratings_rating_ck" CHECK ("review_platform_ratings"."rating" BETWEEN 1 AND 5),
	CONSTRAINT "review_platform_ratings_count_ck" CHECK ("review_platform_ratings"."review_count" IS NULL OR "review_platform_ratings"."review_count" >= 0),
	CONSTRAINT "review_platform_ratings_origin_ck" CHECK ("review_platform_ratings"."origin" IN ('saisie', 'google'))
);
--> statement-breakpoint
CREATE TABLE "review_platforms" (
	"establishment_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"page_url" text,
	"review_url" text,
	"in_qr" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_platforms_establishment_id_platform_pk" PRIMARY KEY("establishment_id","platform"),
	CONSTRAINT "review_platforms_platform_ck" CHECK ("review_platforms"."platform" IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo'))
);
--> statement-breakpoint
CREATE TABLE "review_qr_scans" (
	"establishment_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"platform" text NOT NULL,
	"scans" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "review_qr_scans_establishment_id_day_platform_pk" PRIMARY KEY("establishment_id","day","platform")
);
--> statement-breakpoint
ALTER TABLE "reviews" DROP CONSTRAINT "reviews_source_ck";--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD COLUMN "qr_mode" text DEFAULT 'equilibre' NOT NULL;--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD COLUMN "qr_token" text;--> statement-breakpoint
ALTER TABLE "review_platform_ratings" ADD CONSTRAINT "review_platform_ratings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_platform_ratings" ADD CONSTRAINT "review_platform_ratings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_platform_ratings" ADD CONSTRAINT "review_platform_ratings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_platforms" ADD CONSTRAINT "review_platforms_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_platforms" ADD CONSTRAINT "review_platforms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_platforms" ADD CONSTRAINT "review_platforms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_qr_scans" ADD CONSTRAINT "review_qr_scans_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_qr_scans" ADD CONSTRAINT "review_qr_scans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "review_platform_ratings_day_uq" ON "review_platform_ratings" USING btree ("establishment_id","platform","recorded_on");--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_settings_qr_token_uq" ON "reputation_settings" USING btree ("qr_token");--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD CONSTRAINT "reputation_settings_qr_mode_ck" CHECK ("reputation_settings"."qr_mode" IN ('equilibre', 'google'));--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_source_ck" CHECK ("reviews"."source" IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo', 'direct', 'autre'));
--> statement-breakpoint
CREATE INDEX "review_platforms_org_idx" ON "review_platforms" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "review_platform_ratings_org_idx" ON "review_platform_ratings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "review_qr_scans_org_idx" ON "review_qr_scans" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
