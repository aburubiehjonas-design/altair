CREATE TABLE "haccp_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"file" "bytea" NOT NULL,
	"file_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"period_from" date,
	"period_to" date,
	"record_count" integer NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"unreadable_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	CONSTRAINT "haccp_import_batches_kind_ck" CHECK ("haccp_import_batches"."kind" IN ('mixte', 'temperatures', 'nettoyage', 'receptions', 'tracabilite', 'huiles', 'checklists', 'produit')),
	CONSTRAINT "haccp_import_batches_size_ck" CHECK ("haccp_import_batches"."file_size" BETWEEN 1 AND 5242880)
);
--> statement-breakpoint
CREATE TABLE "haccp_imported_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"has_time" boolean NOT NULL,
	"item" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	"conform" boolean,
	"corrective_action" text,
	"comment" text,
	"done_by" text,
	"dedup_key" text NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_imported_records_kind_ck" CHECK ("haccp_imported_records"."kind" IN ('temperatures', 'nettoyage', 'receptions', 'tracabilite', 'huiles', 'checklists', 'produit'))
);
--> statement-breakpoint
ALTER TABLE "haccp_import_batches" ADD CONSTRAINT "haccp_import_batches_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_import_batches" ADD CONSTRAINT "haccp_import_batches_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_import_batches" ADD CONSTRAINT "haccp_import_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_import_batches" ADD CONSTRAINT "haccp_import_batches_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_imported_records" ADD CONSTRAINT "haccp_imported_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_imported_records" ADD CONSTRAINT "haccp_imported_records_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_imported_records" ADD CONSTRAINT "haccp_imported_records_batch_id_haccp_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."haccp_import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_imported_records" ADD CONSTRAINT "haccp_imported_records_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "haccp_import_batches_est_idx" ON "haccp_import_batches" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "haccp_import_batches_establishment_fkx" ON "haccp_import_batches" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "haccp_import_batches_created_by_fkx" ON "haccp_import_batches" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "haccp_import_batches_cancelled_by_fkx" ON "haccp_import_batches" USING btree ("cancelled_by");--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_import_batches_file_uq" ON "haccp_import_batches" USING btree ("establishment_id","sha256") WHERE "haccp_import_batches"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "haccp_imported_records_est_idx" ON "haccp_imported_records" USING btree ("organization_id","establishment_id","kind","occurred_at");--> statement-breakpoint
CREATE INDEX "haccp_imported_records_establishment_fkx" ON "haccp_imported_records" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "haccp_imported_records_batch_idx" ON "haccp_imported_records" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "haccp_imported_records_cancelled_by_fkx" ON "haccp_imported_records" USING btree ("cancelled_by");--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_imported_records_dedup_uq" ON "haccp_imported_records" USING btree ("establishment_id","dedup_key") WHERE "haccp_imported_records"."cancelled_at" IS NULL;--> statement-breakpoint
-- Historique importé : jamais modifié ni supprimé, seulement annulé avec un motif (mêmes gardes que les registres HACCP).
CREATE TRIGGER haccp_import_batches_cancel_only BEFORE UPDATE ON haccp_import_batches
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER haccp_import_batches_no_delete BEFORE DELETE ON haccp_import_batches
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER haccp_import_batches_no_truncate BEFORE TRUNCATE ON haccp_import_batches
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
CREATE TRIGGER haccp_imported_records_cancel_only BEFORE UPDATE ON haccp_imported_records
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER haccp_imported_records_no_delete BEFORE DELETE ON haccp_imported_records
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER haccp_imported_records_no_truncate BEFORE TRUNCATE ON haccp_imported_records
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
-- Isolation par organisation (ADR-180).
SELECT altair_enable_tenant_rls();
