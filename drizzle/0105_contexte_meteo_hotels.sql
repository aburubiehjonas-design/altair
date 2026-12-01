CREATE TABLE "context_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"series" text NOT NULL,
	"period" date NOT NULL,
	"value" numeric(12, 3),
	"extra" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "context_observations_source_ck" CHECK ("context_observations"."source" IN ('meteo_france', 'insee'))
);
--> statement-breakpoint
CREATE TABLE "context_sources" (
	"source" text PRIMARY KEY NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"rows" integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX "context_observations_uq" ON "context_observations" USING btree ("source","series","period");