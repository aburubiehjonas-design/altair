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
CREATE UNIQUE INDEX "pennylane_category_mappings_uq" ON "pennylane_category_mappings" USING btree ("organization_id","category_key");