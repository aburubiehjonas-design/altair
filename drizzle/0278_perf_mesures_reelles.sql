CREATE TABLE "client_measures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"platform" text NOT NULL,
	"app_version" text,
	"route" text NOT NULL,
	"metric" text NOT NULL,
	"value" numeric(12, 3),
	"message" text,
	CONSTRAINT "client_measures_platform_ck" CHECK ("client_measures"."platform" IN ('web', 'ios', 'android')),
	CONSTRAINT "client_measures_metric_ck" CHECK ("client_measures"."metric" IN ('LCP', 'INP', 'CLS', 'FCP', 'TTFB', 'error')),
	CONSTRAINT "client_measures_route_ck" CHECK (length("client_measures"."route") <= 200),
	CONSTRAINT "client_measures_message_ck" CHECK ("client_measures"."message" IS NULL OR length("client_measures"."message") <= 300)
);
--> statement-breakpoint
CREATE INDEX "client_measures_time_idx" ON "client_measures" USING btree ("created_at");