CREATE TABLE "weather_days" (
	"place" text NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"t_min" numeric(5, 1),
	"t_max" numeric(5, 1),
	"rain_mm" numeric(6, 1),
	"symbol" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weather_days_place_day_pk" PRIMARY KEY("place","day"),
	CONSTRAINT "weather_days_kind_ck" CHECK ("weather_days"."kind" IN ('prevision', 'observe'))
);
--> statement-breakpoint
CREATE TABLE "weather_places" (
	"place" text PRIMARY KEY NOT NULL,
	"lat" numeric(8, 4) NOT NULL,
	"lng" numeric(8, 4) NOT NULL,
	"department" text,
	"station" text,
	"station_name" text,
	"forecast_fetched_at" timestamp with time zone,
	"forecast_expires_at" timestamp with time zone,
	"forecast_last_modified" text,
	"observed_fetched_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "weather_place" text;--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "weather_address" text;--> statement-breakpoint
ALTER TABLE "weather_days" ADD CONSTRAINT "weather_days_place_weather_places_place_fk" FOREIGN KEY ("place") REFERENCES "public"."weather_places"("place") ON DELETE cascade ON UPDATE no action;