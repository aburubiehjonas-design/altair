CREATE TABLE "pest_control_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"contract_id" uuid,
	"visit_id" uuid,
	"file_name" text,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "pest_control_documents_kind_ck" CHECK (("pest_control_documents"."kind" = 'contrat' AND "pest_control_documents"."contract_id" IS NOT NULL AND "pest_control_documents"."visit_id" IS NULL) OR ("pest_control_documents"."kind" = 'bon_passage' AND "pest_control_documents"."visit_id" IS NOT NULL AND "pest_control_documents"."contract_id" IS NULL)),
	CONSTRAINT "pest_control_documents_size_ck" CHECK ("pest_control_documents"."size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "trace_label_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"trace_label_id" uuid NOT NULL,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "trace_label_photos_size_ck" CHECK ("trace_label_photos"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_contract_id_pest_control_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."pest_control_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_visit_id_pest_control_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."pest_control_visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_documents" ADD CONSTRAINT "pest_control_documents_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_photos" ADD CONSTRAINT "trace_label_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_photos" ADD CONSTRAINT "trace_label_photos_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_photos" ADD CONSTRAINT "trace_label_photos_trace_label_id_trace_labels_id_fk" FOREIGN KEY ("trace_label_id") REFERENCES "public"."trace_labels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_photos" ADD CONSTRAINT "trace_label_photos_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_photos" ADD CONSTRAINT "trace_label_photos_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pest_control_documents_contract_idx" ON "pest_control_documents" USING btree ("organization_id","contract_id");--> statement-breakpoint
CREATE INDEX "pest_control_documents_visit_idx" ON "pest_control_documents" USING btree ("organization_id","visit_id");--> statement-breakpoint
CREATE INDEX "pest_control_documents_contract_fk_idx" ON "pest_control_documents" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "pest_control_documents_visit_fk_idx" ON "pest_control_documents" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "pest_control_documents_est_idx" ON "pest_control_documents" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "trace_label_photos_label_idx" ON "trace_label_photos" USING btree ("organization_id","trace_label_id");--> statement-breakpoint
CREATE INDEX "trace_label_photos_trace_idx" ON "trace_label_photos" USING btree ("trace_label_id");--> statement-breakpoint
CREATE INDEX "trace_label_photos_est_idx" ON "trace_label_photos" USING btree ("establishment_id");--> statement-breakpoint
-- Photos de traçabilité et documents nuisibles : jamais modifiés ni effacés ; seul le retrait (removed_at, removed_by) est permis,
-- une fois. La purge d'un établissement ou d'une organisation (altair_purge_allows) reste possible.
CREATE OR REPLACE FUNCTION altair_removal_only_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL AND NEW.removed_by IS NOT NULL
     AND (to_jsonb(NEW) - 'removed_at' - 'removed_by') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'removed_at' - 'removed_by')
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'ALTAIR: % interdit sur % (seul le retrait d''un fichier est possible)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER trace_label_photos_guard BEFORE UPDATE OR DELETE ON trace_label_photos
  FOR EACH ROW EXECUTE FUNCTION altair_removal_only_guard();
--> statement-breakpoint
CREATE TRIGGER trace_label_photos_no_truncate BEFORE TRUNCATE ON trace_label_photos
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
CREATE TRIGGER pest_control_documents_guard BEFORE UPDATE OR DELETE ON pest_control_documents
  FOR EACH ROW EXECUTE FUNCTION altair_removal_only_guard();
--> statement-breakpoint
CREATE TRIGGER pest_control_documents_no_truncate BEFORE TRUNCATE ON pest_control_documents
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
-- Photos d'origine des étiquettes recopiées : la page ne lit plus que trace_label_photos.
INSERT INTO trace_label_photos (organization_id, establishment_id, trace_label_id, data, mime, size, added_by, created_at)
  SELECT organization_id, establishment_id, id, photo, photo_mime, photo_size, recorded_by, taken_at FROM trace_labels
  WHERE photo IS NOT NULL AND photo_mime IS NOT NULL AND photo_size IS NOT NULL;
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
