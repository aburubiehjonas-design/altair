-- v0.801 : Administratif, annuaire de l'établissement (prestataires) et fiches de poste (écrites ou en PDF), signées avec les demandes de signature existantes.
CREATE TABLE "job_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"title" text NOT NULL,
	"team" text NOT NULL,
	"positions" text[] DEFAULT '{}'::text[] NOT NULL,
	"mission" text DEFAULT '' NOT NULL,
	"sections" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"pdf" "bytea",
	"pdf_name" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_sheets_version_ck" CHECK ("job_sheets"."version" >= 1),
	CONSTRAINT "job_sheets_pdf_ck" CHECK (("job_sheets"."pdf" IS NULL) = ("job_sheets"."pdf_name" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "directory_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trade" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"siret" text,
	"address_line" text,
	"postal_code" text,
	"city" text,
	"note" text,
	"urgent" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signature_requests" ADD COLUMN "job_sheet_id" uuid;--> statement-breakpoint
ALTER TABLE "signature_requests" ADD COLUMN "job_sheet_version" integer;--> statement-breakpoint
ALTER TABLE "job_sheets" ADD CONSTRAINT "job_sheets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_sheets" ADD CONSTRAINT "job_sheets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_sheets" ADD CONSTRAINT "job_sheets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_contacts" ADD CONSTRAINT "directory_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_contacts" ADD CONSTRAINT "directory_contacts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_contacts" ADD CONSTRAINT "directory_contacts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_sheets_est_idx" ON "job_sheets" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "job_sheets_establishment_fkx" ON "job_sheets" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "job_sheets_created_by_fkx" ON "job_sheets" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "directory_contacts_est_idx" ON "directory_contacts" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "directory_contacts_establishment_fkx" ON "directory_contacts" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "directory_contacts_created_by_fkx" ON "directory_contacts" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_job_sheet_id_job_sheets_id_fk" FOREIGN KEY ("job_sheet_id") REFERENCES "public"."job_sheets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signature_requests_job_sheet_idx" ON "signature_requests" USING btree ("job_sheet_id");--> statement-breakpoint
-- Isolation par organisation (ADR-180).
SELECT altair_enable_tenant_rls();
