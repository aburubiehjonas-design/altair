-- v0.764 (API publiques gratuites) : Ciqual, Alim'confiance, vacances scolaires publiées, événements à proximité.
-- Tables de données publiques communes (aucune colonne organization_id, donc pas de RLS) + aliment Ciqual du produit.
CREATE TABLE "ciqual_foods" (
	"code" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"subgroup" text,
	"kcal" numeric(10, 3),
	"protein" numeric(10, 3),
	"carbs" numeric(10, 3),
	"sugars" numeric(10, 3),
	"fat" numeric(10, 3),
	"saturated_fat" numeric(10, 3),
	"fibre" numeric(10, 3),
	"salt" numeric(10, 3),
	"below_threshold" text[] DEFAULT '{}'::text[] NOT NULL,
	"version" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nearby_events" (
	"place" text NOT NULL,
	"event_id" text NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"venue" text,
	"distance_m" integer NOT NULL,
	"url" text,
	"tags" text,
	"price_type" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nearby_events_place_event_id_pk" PRIMARY KEY("place","event_id")
);
--> statement-breakpoint
CREATE TABLE "school_holiday_periods" (
	"zone" text NOT NULL,
	"label" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"school_year" text NOT NULL,
	"end_estimated" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_holiday_periods_zone_label_from_day_pk" PRIMARY KEY("zone","label","from_day"),
	CONSTRAINT "school_holiday_periods_zone_ck" CHECK ("school_holiday_periods"."zone" IN ('A', 'B', 'C')),
	CONSTRAINT "school_holiday_periods_dates_ck" CHECK ("school_holiday_periods"."to_day" >= "school_holiday_periods"."from_day")
);
--> statement-breakpoint
CREATE TABLE "alimconfiance_inspections" (
	"inspection_number" text PRIMARY KEY NOT NULL,
	"siret" text NOT NULL,
	"inspected_on" date NOT NULL,
	"level" smallint NOT NULL,
	"level_label" text NOT NULL,
	"published_name" text,
	"published_address" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alimconfiance_level_ck" CHECK ("alimconfiance_inspections"."level" BETWEEN 1 AND 4)
);
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "ciqual_code" integer;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "ciqual_source" text;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "ciqual_for_name" text;--> statement-breakpoint
ALTER TABLE "nearby_events" ADD CONSTRAINT "nearby_events_place_weather_places_place_fk" FOREIGN KEY ("place") REFERENCES "public"."weather_places"("place") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ciqual_foods_name_idx" ON "ciqual_foods" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "nearby_events_place_start_idx" ON "nearby_events" USING btree ("place","starts_at");--> statement-breakpoint
CREATE INDEX "alimconfiance_siret_idx" ON "alimconfiance_inspections" USING btree ("siret","inspected_on");--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_ciqual_source_ck" CHECK ("purchase_items"."ciqual_source" IS NULL OR "purchase_items"."ciqual_source" IN ('auto', 'choisi', 'aucun'));