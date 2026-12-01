CREATE TABLE "review_autopublish" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"levels" jsonb NOT NULL,
	"enabled_by" uuid,
	"enabled_at" timestamp with time zone,
	"confirmation" text,
	"paused_reason" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"status" text NOT NULL,
	"rating" integer NOT NULL,
	"text" text NOT NULL,
	"scheduled_for" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"blocked_words" jsonb,
	"published_at" timestamp with time zone,
	"google_reply_state" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_publications_status_ck" CHECK ("review_publications"."status" IN ('scheduled', 'publishing', 'published', 'failed', 'blocked', 'cancelled', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "external_name" text;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "external_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "reply_origin" text;--> statement-breakpoint
ALTER TABLE "review_autopublish" ADD CONSTRAINT "review_autopublish_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_autopublish" ADD CONSTRAINT "review_autopublish_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_autopublish" ADD CONSTRAINT "review_autopublish_enabled_by_users_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_autopublish" ADD CONSTRAINT "review_autopublish_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_publications" ADD CONSTRAINT "review_publications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_publications" ADD CONSTRAINT "review_publications_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_publications" ADD CONSTRAINT "review_publications_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "review_publications_review_uq" ON "review_publications" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "review_publications_due_idx" ON "review_publications" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_external_uq" ON "reviews" USING btree ("establishment_id","source","external_id") WHERE "reviews"."external_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reply_origin_ck" CHECK ("reviews"."reply_origin" IS NULL OR "reviews"."reply_origin" IN ('manuel', 'google', 'auto'));