CREATE TABLE "db_guard_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ok" boolean NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tables" integer NOT NULL,
	"bytes" bigint NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "db_guard_runs_tables_ck" CHECK ("db_guard_runs"."tables" >= 0)
);
--> statement-breakpoint
CREATE TABLE "db_table_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"table_name" text NOT NULL,
	"bytes" bigint NOT NULL,
	"rows" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "db_table_stats_name_ck" CHECK ("db_table_stats"."table_name" ~ '^[a-z][a-z0-9_]{0,62}$'),
	CONSTRAINT "db_table_stats_bytes_ck" CHECK ("db_table_stats"."bytes" >= 0 AND "db_table_stats"."rows" >= 0)
);
--> statement-breakpoint
CREATE INDEX "db_guard_runs_checked_idx" ON "db_guard_runs" USING btree ("checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "db_table_stats_day_table_uq" ON "db_table_stats" USING btree ("day","table_name");--> statement-breakpoint
CREATE INDEX "db_table_stats_table_idx" ON "db_table_stats" USING btree ("table_name","day");