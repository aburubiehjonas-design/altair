CREATE TABLE "social_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"visual_id" uuid,
	"source" text NOT NULL,
	"source_key" text,
	"networks" text[] NOT NULL,
	"caption" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"image_mime" text,
	"image" "bytea",
	"image_format" text,
	"public_token" text NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"external" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_posts_source_ck" CHECK ("social_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis')),
	CONSTRAINT "social_posts_status_ck" CHECK ("social_posts"."status" IN ('a_valider', 'planifie', 'publie', 'partiel', 'echec', 'annule')),
	CONSTRAINT "social_posts_networks_ck" CHECK ("social_posts"."networks" <@ ARRAY['instagram','facebook']::text[] AND cardinality("social_posts"."networks") >= 1),
	CONSTRAINT "social_posts_image_ck" CHECK (("social_posts"."image" IS NULL) = ("social_posts"."image_mime" IS NULL) AND ("social_posts"."image_mime" IS NULL OR "social_posts"."image_mime" = 'image/png')),
	CONSTRAINT "social_posts_format_ck" CHECK ("social_posts"."image_format" IS NULL OR "social_posts"."image_format" IN ('carre', 'portrait', 'facebook')),
	CONSTRAINT "social_posts_caption_ck" CHECK (char_length("social_posts"."caption") BETWEEN 1 AND 2200)
);
--> statement-breakpoint
CREATE TABLE "social_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"networks" text[] DEFAULT ARRAY['instagram','facebook']::text[] NOT NULL,
	"require_approval" boolean DEFAULT true NOT NULL,
	"auto_menu" boolean DEFAULT false NOT NULL,
	"menu_time" text DEFAULT '11:00' NOT NULL,
	"auto_events" boolean DEFAULT false NOT NULL,
	"event_time" text DEFAULT '18:00' NOT NULL,
	"closure_days_before" integer DEFAULT 3 NOT NULL,
	"auto_reviews" boolean DEFAULT false NOT NULL,
	"review_min_rating" integer DEFAULT 5 NOT NULL,
	"review_time" text DEFAULT '17:30' NOT NULL,
	"hashtags" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_settings_networks_ck" CHECK ("social_settings"."networks" <@ ARRAY['instagram','facebook']::text[] AND cardinality("social_settings"."networks") >= 1),
	CONSTRAINT "social_settings_times_ck" CHECK ("social_settings"."menu_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "social_settings"."event_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "social_settings"."review_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "social_settings_rating_ck" CHECK ("social_settings"."review_min_rating" BETWEEN 4 AND 5),
	CONSTRAINT "social_settings_days_ck" CHECK ("social_settings"."closure_days_before" BETWEEN 0 AND 14)
);
--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_visual_id_studio_visuals_id_fk" FOREIGN KEY ("visual_id") REFERENCES "public"."studio_visuals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_posts_cal_idx" ON "social_posts" USING btree ("organization_id","establishment_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "social_posts_due_idx" ON "social_posts" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "social_posts_source_uq" ON "social_posts" USING btree ("establishment_id","source","source_key") WHERE "social_posts"."source_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "social_posts_token_uq" ON "social_posts" USING btree ("public_token");--> statement-breakpoint
CREATE INDEX "social_settings_org_idx" ON "social_settings" USING btree ("organization_id");