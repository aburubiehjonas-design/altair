CREATE TABLE "google_post_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"schedule_mode" text DEFAULT 'per_week' NOT NULL,
	"weekdays" integer[] DEFAULT ARRAY[2,5]::integer[] NOT NULL,
	"per_week" integer DEFAULT 2 NOT NULL,
	"post_time" text DEFAULT '10:00' NOT NULL,
	"lead_hours" integer DEFAULT 48 NOT NULL,
	"src_menu" boolean DEFAULT true NOT NULL,
	"src_events" boolean DEFAULT true NOT NULL,
	"src_hours" boolean DEFAULT true NOT NULL,
	"src_best_sellers" boolean DEFAULT true NOT NULL,
	"src_seasonal" boolean DEFAULT true NOT NULL,
	"src_reviews" boolean DEFAULT true NOT NULL,
	"review_min_rating" integer DEFAULT 5 NOT NULL,
	"default_cta_type" text,
	"default_cta_url" text,
	"language" text DEFAULT 'fr' NOT NULL,
	"autopublish" boolean DEFAULT false NOT NULL,
	"enabled_by" uuid,
	"enabled_at" timestamp with time zone,
	"confirmation" text,
	"paused_reason" text,
	"last_generated_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_post_settings_mode_ck" CHECK ("google_post_settings"."schedule_mode" IN ('weekdays', 'per_week')),
	CONSTRAINT "google_post_settings_weekdays_ck" CHECK (cardinality("google_post_settings"."weekdays") BETWEEN 1 AND 7 AND "google_post_settings"."weekdays" <@ ARRAY[1,2,3,4,5,6,7]::integer[]),
	CONSTRAINT "google_post_settings_per_week_ck" CHECK ("google_post_settings"."per_week" BETWEEN 1 AND 7),
	CONSTRAINT "google_post_settings_time_ck" CHECK ("google_post_settings"."post_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "google_post_settings_lead_ck" CHECK ("google_post_settings"."lead_hours" BETWEEN 12 AND 168),
	CONSTRAINT "google_post_settings_rating_ck" CHECK ("google_post_settings"."review_min_rating" BETWEEN 4 AND 5),
	CONSTRAINT "google_post_settings_cta_ck" CHECK ("google_post_settings"."default_cta_type" IS NULL OR "google_post_settings"."default_cta_type" IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')),
	CONSTRAINT "google_post_settings_autopublish_ck" CHECK (NOT "google_post_settings"."autopublish" OR "google_post_settings"."confirmation" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "google_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_key" text,
	"generator" text NOT NULL,
	"rationale" text,
	"facts" jsonb,
	"topic_type" text DEFAULT 'STANDARD' NOT NULL,
	"summary" text NOT NULL,
	"cta_type" text,
	"cta_url" text,
	"event_title" text,
	"event_start_date" date,
	"event_start_time" text,
	"event_end_date" date,
	"event_end_time" text,
	"offer_coupon" text,
	"offer_url" text,
	"offer_terms" text,
	"visual_id" uuid,
	"image" "bytea",
	"image_mime" text,
	"public_token" text NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"blocked_words" jsonb,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"google_name" text,
	"google_state" text,
	"search_url" text,
	"published_at" timestamp with time zone,
	"ai_cost_usd" numeric(12, 6),
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_posts_source_ck" CHECK ("google_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'horaires', 'meilleures_ventes', 'saison', 'avis')),
	CONSTRAINT "google_posts_generator_ck" CHECK ("google_posts"."generator" IN ('ia', 'modele', 'humain')),
	CONSTRAINT "google_posts_topic_ck" CHECK ("google_posts"."topic_type" IN ('STANDARD', 'EVENT', 'OFFER')),
	CONSTRAINT "google_posts_status_ck" CHECK ("google_posts"."status" IN ('brouillon', 'planifie', 'publishing', 'publie', 'echec', 'bloque', 'annule', 'expire', 'retire')),
	CONSTRAINT "google_posts_summary_ck" CHECK (char_length("google_posts"."summary") BETWEEN 1 AND 1500),
	CONSTRAINT "google_posts_cta_ck" CHECK ("google_posts"."cta_type" IS NULL OR "google_posts"."cta_type" IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')),
	CONSTRAINT "google_posts_image_ck" CHECK (("google_posts"."image" IS NULL) = ("google_posts"."image_mime" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "google_post_settings" ADD CONSTRAINT "google_post_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_post_settings" ADD CONSTRAINT "google_post_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_post_settings" ADD CONSTRAINT "google_post_settings_enabled_by_users_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_post_settings" ADD CONSTRAINT "google_post_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_visual_id_studio_visuals_id_fk" FOREIGN KEY ("visual_id") REFERENCES "public"."studio_visuals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_post_settings_org_idx" ON "google_post_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "google_posts_due_idx" ON "google_posts" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "google_posts_cal_idx" ON "google_posts" USING btree ("organization_id","establishment_id","scheduled_for");--> statement-breakpoint
CREATE UNIQUE INDEX "google_posts_source_uq" ON "google_posts" USING btree ("establishment_id","source","source_key") WHERE "google_posts"."source_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "google_posts_token_uq" ON "google_posts" USING btree ("public_token");