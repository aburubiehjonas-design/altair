CREATE TABLE "influencer_kits" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"public_token" text,
	"pitch" text DEFAULT '' NOT NULL,
	"photo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "influencer_kits_pitch_ck" CHECK (char_length("influencer_kits"."pitch") <= 400)
);
--> statement-breakpoint
CREATE TABLE "influencer_scan_days" (
	"influencer_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"scans" integer DEFAULT 0 NOT NULL,
	"people" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "influencer_scan_days_influencer_id_day_pk" PRIMARY KEY("influencer_id","day")
);
--> statement-breakpoint
CREATE TABLE "influencers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"handle" text,
	"platform" text DEFAULT 'instagram' NOT NULL,
	"profile_url" text,
	"status" text DEFAULT 'a_contacter' NOT NULL,
	"visit_on" date,
	"offer" text DEFAULT '' NOT NULL,
	"offer_value" numeric(19, 4),
	"content_url" text,
	"content_on" date,
	"code" text NOT NULL,
	"qr_token" text NOT NULL,
	"walk_ins" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "influencers_platform_ck" CHECK ("influencers"."platform" IN ('instagram', 'tiktok', 'youtube', 'facebook', 'blog', 'autre')),
	CONSTRAINT "influencers_status_ck" CHECK ("influencers"."status" IN ('a_contacter', 'prevu', 'venu', 'publie', 'annule')),
	CONSTRAINT "influencers_walk_ins_ck" CHECK ("influencers"."walk_ins" >= 0),
	CONSTRAINT "influencers_offer_value_ck" CHECK ("influencers"."offer_value" IS NULL OR "influencers"."offer_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "influencer_kits" ADD CONSTRAINT "influencer_kits_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_kits" ADD CONSTRAINT "influencer_kits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_kits" ADD CONSTRAINT "influencer_kits_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_scan_days" ADD CONSTRAINT "influencer_scan_days_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_scan_days" ADD CONSTRAINT "influencer_scan_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencers" ADD CONSTRAINT "influencers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencers" ADD CONSTRAINT "influencers_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencers" ADD CONSTRAINT "influencers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "influencer_kits_org_idx" ON "influencer_kits" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "influencer_kits_public_token_uq" ON "influencer_kits" USING btree ("public_token");--> statement-breakpoint
CREATE INDEX "influencer_scan_days_org_idx" ON "influencer_scan_days" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "influencers_est_idx" ON "influencers" USING btree ("establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "influencers_org_idx" ON "influencers" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "influencers_created_by_idx" ON "influencers" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_qr_token_uq" ON "influencers" USING btree ("qr_token");--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_org_code_uq" ON "influencers" USING btree ("organization_id","code");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
