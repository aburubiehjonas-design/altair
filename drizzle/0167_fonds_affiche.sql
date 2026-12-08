CREATE TABLE "poster_backgrounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"theme" text NOT NULL,
	"title" text NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"thumb" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sha256" text NOT NULL,
	"audience" text DEFAULT 'tous' NOT NULL,
	"styles" text[] DEFAULT '{}'::text[] NOT NULL,
	"establishment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "poster_backgrounds_audience_ck" CHECK ("poster_backgrounds"."audience" IN ('tous', 'types', 'restaurants'))
);
--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "restaurant_style" text;--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD COLUMN "background_id" uuid;--> statement-breakpoint
CREATE INDEX "poster_backgrounds_theme_idx" ON "poster_backgrounds" USING btree ("theme","created_at");--> statement-breakpoint
ALTER TABLE "marketing_posters" ADD CONSTRAINT "marketing_posters_background_id_poster_backgrounds_id_fk" FOREIGN KEY ("background_id") REFERENCES "public"."poster_backgrounds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_posters_background_idx" ON "marketing_posters" USING btree ("background_id");