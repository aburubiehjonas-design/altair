-- Fermeture du compte par le propriétaire (AUTONOMIE-004) : 30 jours annulables, puis effacement par le planificateur.
-- Export complet de l'organisation (AUTONOMIE-001) tracé au journal des téléchargements (source « organization_export »).
ALTER TABLE "file_downloads" DROP CONSTRAINT "file_downloads_source_ck";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "closure_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "closure_requested_by" uuid;--> statement-breakpoint
ALTER TABLE "file_downloads" ADD CONSTRAINT "file_downloads_source_ck" CHECK ("file_downloads"."source" IN ('business_document', 'business_document_version', 'employee_file', 'vault_zip', 'privacy_export', 'signature_request', 'sos_zip', 'generated_report', 'generated_hr_document', 'data_export', 'organization_export'));