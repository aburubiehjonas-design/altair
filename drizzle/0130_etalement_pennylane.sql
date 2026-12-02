CREATE TABLE "pennylane_category_spreads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"category_key" text NOT NULL,
	"label" text NOT NULL,
	"months" smallint NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pennylane_category_spreads_months_ck" CHECK ("pennylane_category_spreads"."months" IN (1, 3, 6, 12))
);
--> statement-breakpoint
ALTER TABLE "pennylane_category_spreads" ADD CONSTRAINT "pennylane_category_spreads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_category_spreads" ADD CONSTRAINT "pennylane_category_spreads_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pennylane_category_spreads_uq" ON "pennylane_category_spreads" USING btree ("organization_id","category_key");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
