ALTER TABLE "companies" ADD COLUMN "tax_settings" jsonb;--> statement-breakpoint
CREATE TABLE "pennylane_category_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"category_key" text NOT NULL,
	"label" text NOT NULL,
	"target" text,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "categories" jsonb;--> statement-breakpoint
ALTER TABLE "pennylane_category_mappings" ADD CONSTRAINT "pennylane_category_mappings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_category_mappings" ADD CONSTRAINT "pennylane_category_mappings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pennylane_category_mappings_uq" ON "pennylane_category_mappings" USING btree ("organization_id","category_key");--> statement-breakpoint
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