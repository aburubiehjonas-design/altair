CREATE TABLE "maintenance_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"issue_id" uuid,
	"quote_id" uuid,
	"source" text NOT NULL,
	"pennylane_record_id" uuid,
	"kind" text DEFAULT 'reparation' NOT NULL,
	"repairer" text,
	"invoice_number" text,
	"invoice_date" date NOT NULL,
	"amount_ht" numeric(19, 4),
	"amount_ttc" numeric(19, 4),
	"document" "bytea",
	"document_mime" text,
	"document_name" text,
	"extracted" jsonb,
	"auto" boolean DEFAULT false NOT NULL,
	"match_reason" text,
	"linked_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_invoices_source_ck" CHECK ("maintenance_invoices"."source" IN ('pennylane', 'document', 'saisie')),
	CONSTRAINT "maintenance_invoices_kind_ck" CHECK ("maintenance_invoices"."kind" IN ('entretien', 'reparation', 'controle')),
	CONSTRAINT "maintenance_invoices_amount_ck" CHECK (("maintenance_invoices"."amount_ht" IS NOT NULL OR "maintenance_invoices"."amount_ttc" IS NOT NULL) AND ("maintenance_invoices"."amount_ht" IS NULL OR "maintenance_invoices"."amount_ht" >= 0) AND ("maintenance_invoices"."amount_ttc" IS NULL OR "maintenance_invoices"."amount_ttc" >= 0))
);
--> statement-breakpoint
CREATE TABLE "maintenance_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"repairer" text NOT NULL,
	"quote_ref" text,
	"received_on" date NOT NULL,
	"amount_ht" numeric(19, 4),
	"amount_ttc" numeric(19, 4),
	"note" text,
	"document" "bytea",
	"document_mime" text,
	"document_name" text,
	"extracted" jsonb,
	"status" text DEFAULT 'a_valider' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_quotes_status_ck" CHECK ("maintenance_quotes"."status" IN ('a_valider', 'valide', 'refuse')),
	CONSTRAINT "maintenance_quotes_amount_ck" CHECK (("maintenance_quotes"."amount_ht" IS NOT NULL OR "maintenance_quotes"."amount_ttc" IS NOT NULL) AND ("maintenance_quotes"."amount_ht" IS NULL OR "maintenance_quotes"."amount_ht" >= 0) AND ("maintenance_quotes"."amount_ttc" IS NULL OR "maintenance_quotes"."amount_ttc" >= 0))
);
--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_quote_id_maintenance_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."maintenance_quotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_pennylane_record_id_pennylane_records_id_fk" FOREIGN KEY ("pennylane_record_id") REFERENCES "public"."pennylane_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_linked_by_users_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_invoices" ADD CONSTRAINT "maintenance_invoices_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quotes" ADD CONSTRAINT "maintenance_quotes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quotes" ADD CONSTRAINT "maintenance_quotes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quotes" ADD CONSTRAINT "maintenance_quotes_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quotes" ADD CONSTRAINT "maintenance_quotes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quotes" ADD CONSTRAINT "maintenance_quotes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_invoices_est_idx" ON "maintenance_invoices" USING btree ("organization_id","establishment_id","invoice_date");--> statement-breakpoint
CREATE INDEX "maintenance_invoices_issue_idx" ON "maintenance_invoices" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_invoices_pennylane_uq" ON "maintenance_invoices" USING btree ("pennylane_record_id") WHERE "maintenance_invoices"."pennylane_record_id" IS NOT NULL AND "maintenance_invoices"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "maintenance_quotes_issue_idx" ON "maintenance_quotes" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "maintenance_quotes_est_idx" ON "maintenance_quotes" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_quotes_one_valid_uq" ON "maintenance_quotes" USING btree ("issue_id") WHERE "maintenance_quotes"."status" = 'valide';
--> statement-breakpoint
-- Devis de réparation : jamais supprimés (refusés au besoin), sauf suppression d'établissement.
CREATE TRIGGER maintenance_quotes_no_delete BEFORE DELETE ON maintenance_quotes
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
-- Factures de réparation : détachées avec un motif, jamais supprimées ; seule une facture lue dans Pennylane disparaît
-- avec les pièces Pennylane (déconnexion : « tout ce qui vient de Pennylane est effacé »).
CREATE OR REPLACE FUNCTION altair_maintenance_invoice_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) OR OLD.source = 'pennylane' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'ALTAIR: DELETE interdit sur maintenance_invoices (détacher avec un motif)';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER maintenance_invoices_no_delete BEFORE DELETE ON maintenance_invoices
  FOR EACH ROW EXECUTE FUNCTION altair_maintenance_invoice_guard();
