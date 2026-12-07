CREATE TABLE "lab_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"provider_name" text NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"starts_on" date,
	"ends_on" date,
	"visits_per_year" integer,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lab_contracts_visits_ck" CHECK ("lab_contracts"."visits_per_year" IS NULL OR ("lab_contracts"."visits_per_year" BETWEEN 1 AND 52))
);
--> statement-breakpoint
CREATE TABLE "lab_documents" (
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
	CONSTRAINT "lab_documents_kind_ck" CHECK (("lab_documents"."kind" = 'contrat' AND "lab_documents"."contract_id" IS NOT NULL AND "lab_documents"."visit_id" IS NULL) OR ("lab_documents"."kind" = 'rapport' AND "lab_documents"."visit_id" IS NOT NULL AND "lab_documents"."contract_id" IS NULL)),
	CONSTRAINT "lab_documents_size_ck" CHECK ("lab_documents"."size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "lab_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"contract_id" uuid,
	"visit_on" date NOT NULL,
	"technician_name" text,
	"samples" text,
	"result" text DEFAULT 'en_attente' NOT NULL,
	"result_note" text,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lab_visits_result_ck" CHECK ("lab_visits"."result" IN ('en_attente', 'conforme', 'non_conforme'))
);
--> statement-breakpoint
ALTER TABLE "lab_contracts" ADD CONSTRAINT "lab_contracts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_contracts" ADD CONSTRAINT "lab_contracts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_contracts" ADD CONSTRAINT "lab_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_contract_id_lab_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."lab_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_visit_id_lab_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."lab_visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_documents" ADD CONSTRAINT "lab_documents_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD CONSTRAINT "lab_visits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD CONSTRAINT "lab_visits_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD CONSTRAINT "lab_visits_contract_id_lab_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."lab_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD CONSTRAINT "lab_visits_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD CONSTRAINT "lab_visits_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lab_contracts_est_idx" ON "lab_contracts" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "lab_contracts_org_idx" ON "lab_contracts" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "lab_documents_org_idx" ON "lab_documents" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lab_documents_est_idx" ON "lab_documents" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "lab_documents_contract_idx" ON "lab_documents" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "lab_documents_visit_idx" ON "lab_documents" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "lab_visits_est_idx" ON "lab_visits" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "lab_visits_org_idx" ON "lab_visits" USING btree ("organization_id","establishment_id","visit_on");--> statement-breakpoint
CREATE INDEX "lab_visits_contract_idx" ON "lab_visits" USING btree ("contract_id");--> statement-breakpoint
-- Passage du laboratoire : jamais effacé ; une fois annulé, figé ; sinon seuls le résultat, son commentaire et l'annulation changent.
CREATE OR REPLACE FUNCTION altair_lab_visit_guard() RETURNS trigger AS $$
DECLARE mutable text[] := ARRAY['result', 'result_note', 'cancelled_at', 'cancelled_by', 'cancel_reason'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: un passage du laboratoire n''est jamais supprimé (annulez-le avec un motif)'; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: passage annulé, non modifiable'; END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN RAISE EXCEPTION 'ALTAIR: passage du laboratoire non modifiable (résultat ou annulation seulement)'; END IF;
  IF NEW.cancelled_at IS NOT NULL AND NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: motif d''annulation obligatoire'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lab_visits_guard BEFORE UPDATE OR DELETE ON lab_visits
  FOR EACH ROW EXECUTE FUNCTION altair_lab_visit_guard();
--> statement-breakpoint
CREATE TRIGGER lab_visits_no_truncate BEFORE TRUNCATE ON lab_visits
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
CREATE TRIGGER lab_documents_guard BEFORE UPDATE OR DELETE ON lab_documents
  FOR EACH ROW EXECUTE FUNCTION altair_removal_only_guard();
--> statement-breakpoint
CREATE TRIGGER lab_documents_no_truncate BEFORE TRUNCATE ON lab_documents
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
