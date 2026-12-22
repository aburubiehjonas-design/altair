CREATE TABLE "xiaohongshu_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source" text DEFAULT 'manuel' NOT NULL,
	"source_key" text,
	"label" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"french" text,
	"hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"media_ids" uuid[] NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"remind_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"comments_at" timestamp with time zone,
	"comments_step" smallint DEFAULT 0 NOT NULL,
	"comments_due" boolean DEFAULT false NOT NULL,
	"views" integer,
	"likes" integer,
	"saves" integer,
	"comments" integer,
	"stats_at" timestamp with time zone,
	"approved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "xiaohongshu_posts_kind_ck" CHECK ("xiaohongshu_posts"."kind" IN ('plat', 'menu', 'soiree', 'fermeture', 'ambiance')),
	CONSTRAINT "xiaohongshu_posts_source_ck" CHECK ("xiaohongshu_posts"."source" IN ('manuel', 'photo', 'fermeture', 'menu', 'instagram')),
	CONSTRAINT "xiaohongshu_posts_status_ck" CHECK ("xiaohongshu_posts"."status" IN ('a_valider', 'prete', 'programmee', 'publiee', 'annulee')),
	CONSTRAINT "xiaohongshu_posts_text_ck" CHECK (char_length("xiaohongshu_posts"."title") BETWEEN 1 AND 20 AND char_length("xiaohongshu_posts"."body") BETWEEN 1 AND 1000 AND cardinality("xiaohongshu_posts"."hashtags") <= 10),
	CONSTRAINT "xiaohongshu_posts_media_ck" CHECK (cardinality("xiaohongshu_posts"."media_ids") BETWEEN 1 AND 18),
	CONSTRAINT "xiaohongshu_posts_stats_ck" CHECK (coalesce("xiaohongshu_posts"."views", 0) >= 0 AND coalesce("xiaohongshu_posts"."likes", 0) >= 0 AND coalesce("xiaohongshu_posts"."saves", 0) >= 0 AND coalesce("xiaohongshu_posts"."comments", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "xiaohongshu_profiles" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_name" text,
	"account_key" text,
	"linked_at" timestamp with time zone,
	"linked_by" uuid,
	"auto_photos" boolean DEFAULT false NOT NULL,
	"auto_closures" boolean DEFAULT false NOT NULL,
	"auto_menus" boolean DEFAULT false NOT NULL,
	"auto_instagram" boolean DEFAULT false NOT NULL,
	"auto_since" timestamp with time zone,
	"remind_publish" boolean DEFAULT true NOT NULL,
	"remind_comments" boolean DEFAULT true NOT NULL,
	"menu_zh" boolean DEFAULT false NOT NULL,
	"alipay" boolean DEFAULT false NOT NULL,
	"dish_names" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "xiaohongshu_profiles_link_ck" CHECK (("xiaohongshu_profiles"."account_key" IS NULL) = ("xiaohongshu_profiles"."account_name" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "xiaohongshu_posts" ADD CONSTRAINT "xiaohongshu_posts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_posts" ADD CONSTRAINT "xiaohongshu_posts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_posts" ADD CONSTRAINT "xiaohongshu_posts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_posts" ADD CONSTRAINT "xiaohongshu_posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD CONSTRAINT "xiaohongshu_profiles_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD CONSTRAINT "xiaohongshu_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD CONSTRAINT "xiaohongshu_profiles_linked_by_users_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xiaohongshu_profiles" ADD CONSTRAINT "xiaohongshu_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_establishment_idx" ON "xiaohongshu_posts" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_approved_by_idx" ON "xiaohongshu_posts" USING btree ("approved_by");--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_created_by_idx" ON "xiaohongshu_posts" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_cal_idx" ON "xiaohongshu_posts" USING btree ("organization_id","establishment_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_remind_idx" ON "xiaohongshu_posts" USING btree ("remind_at") WHERE "xiaohongshu_posts"."remind_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "xiaohongshu_posts_comments_idx" ON "xiaohongshu_posts" USING btree ("comments_at") WHERE "xiaohongshu_posts"."comments_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "xiaohongshu_posts_source_uq" ON "xiaohongshu_posts" USING btree ("establishment_id","source","source_key") WHERE "xiaohongshu_posts"."source_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "xiaohongshu_profiles_account_uq" ON "xiaohongshu_profiles" USING btree ("organization_id","account_key") WHERE "xiaohongshu_profiles"."account_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "xiaohongshu_profiles_org_idx" ON "xiaohongshu_profiles" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "xiaohongshu_profiles_linked_by_idx" ON "xiaohongshu_profiles" USING btree ("linked_by");--> statement-breakpoint
CREATE INDEX "xiaohongshu_profiles_updated_by_idx" ON "xiaohongshu_profiles" USING btree ("updated_by");--> statement-breakpoint
-- Isolation par organisation (ADR-180).
SELECT altair_enable_tenant_rls();
