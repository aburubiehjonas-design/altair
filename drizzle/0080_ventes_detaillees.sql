CREATE TABLE "sales_import_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"header_signature" text NOT NULL,
	"headers" jsonb NOT NULL,
	"mapping" jsonb NOT NULL,
	"use_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_import_profiles_name_ck" CHECK (length("sales_import_profiles"."name") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "sales_server_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"server_key" text NOT NULL,
	"server_label" text NOT NULL,
	"employee_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_server_links_key_ck" CHECK (length("sales_server_links"."server_key") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "sales_import_profiles" ADD CONSTRAINT "sales_import_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_import_profiles" ADD CONSTRAINT "sales_import_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_server_links" ADD CONSTRAINT "sales_server_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_server_links" ADD CONSTRAINT "sales_server_links_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_server_links" ADD CONSTRAINT "sales_server_links_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_server_links" ADD CONSTRAINT "sales_server_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_import_profiles_sig_uq" ON "sales_import_profiles" USING btree ("organization_id","header_signature");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_server_links_uq" ON "sales_server_links" USING btree ("establishment_id","server_key");--> statement-breakpoint
CREATE INDEX "sales_server_links_org_idx" ON "sales_server_links" USING btree ("organization_id");