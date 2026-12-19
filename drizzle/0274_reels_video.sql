CREATE TABLE "social_video_parts" (
	"video_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_video_parts_video_id_idx_pk" PRIMARY KEY("video_id","idx")
);
--> statement-breakpoint
CREATE TABLE "social_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"parts" integer NOT NULL,
	"seconds" integer,
	"status" text DEFAULT 'envoi' NOT NULL,
	"public_token" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	CONSTRAINT "social_videos_mime_ck" CHECK ("social_videos"."mime" IN ('video/mp4', 'video/quicktime')),
	CONSTRAINT "social_videos_status_ck" CHECK ("social_videos"."status" IN ('envoi', 'pret', 'efface')),
	CONSTRAINT "social_videos_size_ck" CHECK ("social_videos"."size" BETWEEN 1 AND 104857600 AND "social_videos"."parts" BETWEEN 1 AND 30)
);
--> statement-breakpoint
ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_kind_ck";--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "video_id" uuid;--> statement-breakpoint
ALTER TABLE "social_video_parts" ADD CONSTRAINT "social_video_parts_video_id_social_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."social_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_video_parts" ADD CONSTRAINT "social_video_parts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_videos" ADD CONSTRAINT "social_videos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_videos" ADD CONSTRAINT "social_videos_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_videos" ADD CONSTRAINT "social_videos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_video_parts_org_idx" ON "social_video_parts" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "social_videos_token_uq" ON "social_videos" USING btree ("public_token");--> statement-breakpoint
CREATE INDEX "social_videos_org_idx" ON "social_videos" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "social_videos_establishment_idx" ON "social_videos" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "social_videos_created_by_idx" ON "social_videos" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_video_id_social_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."social_videos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_posts_video_idx" ON "social_posts" USING btree ("video_id");--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_kind_ck" CHECK ("social_posts"."kind" IN ('post', 'carrousel', 'story', 'reel') AND cardinality("social_posts"."media_ids") <= 10 AND ("social_posts"."kind" <> 'carrousel' OR cardinality("social_posts"."media_ids") >= 2) AND (("social_posts"."kind" = 'reel') = ("social_posts"."video_id" IS NOT NULL)));--> statement-breakpoint
SELECT altair_enable_tenant_rls();