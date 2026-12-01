CREATE TABLE "mail_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"provider" text DEFAULT 'gmail' NOT NULL,
	"email" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"secret_enc" text,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cursor_ms" text,
	"last_sync_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_accounts_provider_ck" CHECK ("mail_accounts"."provider" IN ('gmail', 'outlook')),
	CONSTRAINT "mail_accounts_status_ck" CHECK ("mail_accounts"."status" IN ('connected', 'error', 'disabled')),
	CONSTRAINT "mail_accounts_failures_ck" CHECK ("mail_accounts"."consecutive_failures" >= 0)
);
--> statement-breakpoint
CREATE TABLE "mail_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"establishment_id" uuid,
	"part_id" text NOT NULL,
	"file_name" text,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"kind" text NOT NULL,
	"extracted" jsonb,
	"supplier_name" text,
	"siret" text,
	"invoice_number" text,
	"invoice_date" date,
	"amount_ht" numeric(19, 4),
	"amount_ttc" numeric(19, 4),
	"status" text DEFAULT 'a_verifier' NOT NULL,
	"supplier_id" uuid,
	"pennylane_record_id" uuid,
	"suggested_issue_id" uuid,
	"match_reason" text,
	"business_document_id" uuid,
	"maintenance_invoice_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_documents_kind_ck" CHECK ("mail_documents"."kind" IN ('facture', 'devis', 'attestation', 'autre')),
	CONSTRAINT "mail_documents_status_ck" CHECK ("mail_documents"."status" IN ('a_verifier', 'verifiee', 'classee', 'ignoree')),
	CONSTRAINT "mail_documents_size_ck" CHECK ("mail_documents"."size" <= 4718592)
);
--> statement-breakpoint
CREATE TABLE "mail_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"thread_id" text,
	"from_name" text,
	"from_email" text,
	"to_text" text,
	"subject" text,
	"snippet" text,
	"body_text" text,
	"received_at" timestamp with time zone NOT NULL,
	"category" text DEFAULT 'autre' NOT NULL,
	"attachment_count" integer DEFAULT 0 NOT NULL,
	"read_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_messages_category_ck" CHECK ("mail_messages"."category" IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre'))
);
--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_pennylane_record_id_pennylane_records_id_fk" FOREIGN KEY ("pennylane_record_id") REFERENCES "public"."pennylane_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_suggested_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("suggested_issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_business_document_id_business_documents_id_fk" FOREIGN KEY ("business_document_id") REFERENCES "public"."business_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_maintenance_invoice_id_maintenance_invoices_id_fk" FOREIGN KEY ("maintenance_invoice_id") REFERENCES "public"."maintenance_invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_documents" ADD CONSTRAINT "mail_documents_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_accounts_email_uq" ON "mail_accounts" USING btree ("organization_id","provider",lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "mail_documents_part_uq" ON "mail_documents" USING btree ("message_id","part_id");--> statement-breakpoint
CREATE INDEX "mail_documents_org_idx" ON "mail_documents" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_messages_ext_uq" ON "mail_messages" USING btree ("account_id","external_id");--> statement-breakpoint
CREATE INDEX "mail_messages_org_idx" ON "mail_messages" USING btree ("organization_id","received_at");