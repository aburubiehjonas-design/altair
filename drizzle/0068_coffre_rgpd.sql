CREATE TABLE "business_document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"uploaded_at" timestamp with time zone,
	"replaced_by" uuid,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_document_versions_size_ck" CHECK ("business_document_versions"."size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "file_downloads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid,
	"source" text NOT NULL,
	"entity_id" uuid,
	"file_name" text NOT NULL,
	"sha256" text,
	"sensitivity" text,
	"disposition" text NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "file_downloads_source_ck" CHECK ("file_downloads"."source" IN ('business_document', 'business_document_version', 'employee_file', 'vault_zip', 'privacy_export', 'signature_request')),
	CONSTRAINT "file_downloads_disposition_ck" CHECK ("file_downloads"."disposition" IN ('inline', 'attachment', 'zip'))
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"subject_kind" text NOT NULL,
	"employee_id" uuid,
	"customer_id" uuid,
	"subject_label" text NOT NULL,
	"request_type" text NOT NULL,
	"channel" text NOT NULL,
	"received_on" date NOT NULL,
	"target_on" date,
	"status" text DEFAULT 'recue' NOT NULL,
	"responded_on" date,
	"handled_by" uuid,
	"outcome" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "privacy_requests_kind_ck" CHECK ("privacy_requests"."subject_kind" IN ('salarie', 'client', 'autre')),
	CONSTRAINT "privacy_requests_type_ck" CHECK ("privacy_requests"."request_type" IN ('acces', 'rectification', 'effacement', 'opposition')),
	CONSTRAINT "privacy_requests_channel_ck" CHECK ("privacy_requests"."channel" IN ('email', 'courrier', 'oral', 'sur_place', 'autre')),
	CONSTRAINT "privacy_requests_status_ck" CHECK ("privacy_requests"."status" IN ('recue', 'en_cours', 'traitee', 'refusee', 'sans_suite')),
	CONSTRAINT "privacy_requests_done_ck" CHECK ("privacy_requests"."status" NOT IN ('traitee', 'refusee') OR "privacy_requests"."responded_on" IS NOT NULL),
	CONSTRAINT "privacy_requests_refused_ck" CHECK ("privacy_requests"."status" <> 'refusee' OR "privacy_requests"."outcome" IS NOT NULL),
	CONSTRAINT "privacy_requests_dates_ck" CHECK ("privacy_requests"."responded_on" IS NULL OR "privacy_requests"."responded_on" >= "privacy_requests"."received_on")
);
--> statement-breakpoint
ALTER TABLE "business_documents" ADD COLUMN "file_version" integer;--> statement-breakpoint
ALTER TABLE "business_documents" ADD COLUMN "notice_on" date;--> statement-breakpoint
ALTER TABLE "business_documents" ADD COLUMN "sensitivity" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_documents" ADD COLUMN "duplicate_of_id" uuid;--> statement-breakpoint
ALTER TABLE "employee_files" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "employee_files" ADD COLUMN "duplicate_of_id" uuid;--> statement-breakpoint
ALTER TABLE "business_document_versions" ADD CONSTRAINT "business_document_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_document_versions" ADD CONSTRAINT "business_document_versions_document_id_business_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."business_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_document_versions" ADD CONSTRAINT "business_document_versions_replaced_by_users_id_fk" FOREIGN KEY ("replaced_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_downloads" ADD CONSTRAINT "file_downloads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_downloads" ADD CONSTRAINT "file_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_document_versions_uq" ON "business_document_versions" USING btree ("document_id","version_no");--> statement-breakpoint
CREATE INDEX "business_document_versions_sha_idx" ON "business_document_versions" USING btree ("organization_id","sha256");--> statement-breakpoint
CREATE INDEX "file_downloads_entity_idx" ON "file_downloads" USING btree ("organization_id","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "privacy_requests_org_idx" ON "privacy_requests" USING btree ("organization_id","status","received_on");--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_duplicate_of_id_business_documents_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."business_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_files" ADD CONSTRAINT "employee_files_duplicate_of_id_employee_files_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."employee_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "business_documents_sha_idx" ON "business_documents" USING btree ("organization_id","sha256");--> statement-breakpoint
CREATE INDEX "employee_files_sha_idx" ON "employee_files" USING btree ("organization_id","sha256");--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_sensitivity_ck" CHECK ("business_documents"."sensitivity" IN ('normal', 'confidentiel', 'restreint'));--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_notice_ck" CHECK ("business_documents"."notice_on" IS NULL OR "business_documents"."expires_on" IS NULL OR "business_documents"."notice_on" <= "business_documents"."expires_on");--> statement-breakpoint
UPDATE "business_documents" SET "sensitivity" = CASE "category" WHEN 'banque' THEN 'restreint' WHEN 'fiscal' THEN 'restreint' WHEN 'bail' THEN 'confidentiel' WHEN 'contrat' THEN 'confidentiel' WHEN 'juridique' THEN 'confidentiel' ELSE 'normal' END;--> statement-breakpoint
UPDATE "business_documents" SET "file_version" = 1 WHERE "data" IS NOT NULL;--> statement-breakpoint
UPDATE "employee_files" SET "sha256" = encode(sha256("data"), 'hex') WHERE "sha256" IS NULL;
