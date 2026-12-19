CREATE TABLE "group_campaign_sites" (
	"campaign_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"google_post_id" uuid,
	"social_post_id" uuid,
	"budget" numeric(19, 2),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_campaign_sites_campaign_id_establishment_id_pk" PRIMARY KEY("campaign_id","establishment_id"),
	CONSTRAINT "group_campaign_sites_budget_ck" CHECK ("group_campaign_sites"."budget" IS NULL OR "group_campaign_sites"."budget" >= 0)
);
--> statement-breakpoint
CREATE TABLE "group_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"google_text" text,
	"social_caption" text,
	"networks" text[] DEFAULT '{}'::text[] NOT NULL,
	"media_id" uuid,
	"scheduled_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_campaigns_title_ck" CHECK (char_length("group_campaigns"."title") BETWEEN 1 AND 80),
	CONSTRAINT "group_campaigns_content_ck" CHECK ("group_campaigns"."google_text" IS NOT NULL OR "group_campaigns"."social_caption" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "google_posts" DROP CONSTRAINT "google_posts_source_ck";--> statement-breakpoint
ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_source_ck";--> statement-breakpoint
ALTER TABLE "group_campaign_sites" ADD CONSTRAINT "group_campaign_sites_campaign_id_group_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."group_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaign_sites" ADD CONSTRAINT "group_campaign_sites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaign_sites" ADD CONSTRAINT "group_campaign_sites_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaign_sites" ADD CONSTRAINT "group_campaign_sites_google_post_id_google_posts_id_fk" FOREIGN KEY ("google_post_id") REFERENCES "public"."google_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaign_sites" ADD CONSTRAINT "group_campaign_sites_social_post_id_social_posts_id_fk" FOREIGN KEY ("social_post_id") REFERENCES "public"."social_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaigns" ADD CONSTRAINT "group_campaigns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaigns" ADD CONSTRAINT "group_campaigns_media_id_media_assets_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_campaigns" ADD CONSTRAINT "group_campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_campaign_sites_org_idx" ON "group_campaign_sites" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "group_campaign_sites_establishment_idx" ON "group_campaign_sites" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "group_campaign_sites_google_post_idx" ON "group_campaign_sites" USING btree ("google_post_id");--> statement-breakpoint
CREATE INDEX "group_campaign_sites_social_post_idx" ON "group_campaign_sites" USING btree ("social_post_id");--> statement-breakpoint
CREATE INDEX "group_campaigns_org_idx" ON "group_campaigns" USING btree ("organization_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "group_campaigns_media_idx" ON "group_campaigns" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "group_campaigns_created_by_idx" ON "group_campaigns" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "google_posts" ADD CONSTRAINT "google_posts_source_ck" CHECK ("google_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'horaires', 'meilleures_ventes', 'saison', 'avis', 'photo', 'campagne'));--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_source_ck" CHECK ("social_posts"."source" IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis', 'photo', 'campagne'));--> statement-breakpoint
SELECT altair_enable_tenant_rls();