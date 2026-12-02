CREATE TABLE "pennylane_match_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"pennylane_record_id" uuid NOT NULL,
	"purchase_invoice_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"covered_invoice_ids" jsonb,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pennylane_match_decisions_ck" CHECK ("pennylane_match_decisions"."decision" IN ('same', 'distinct'))
);
--> statement-breakpoint
ALTER TABLE "pennylane_match_decisions" ADD CONSTRAINT "pennylane_match_decisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_match_decisions" ADD CONSTRAINT "pennylane_match_decisions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_match_decisions" ADD CONSTRAINT "pennylane_match_decisions_pennylane_record_id_pennylane_records_id_fk" FOREIGN KEY ("pennylane_record_id") REFERENCES "public"."pennylane_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_match_decisions" ADD CONSTRAINT "pennylane_match_decisions_purchase_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("purchase_invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_match_decisions" ADD CONSTRAINT "pennylane_match_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pennylane_match_decisions_uq" ON "pennylane_match_decisions" USING btree ("organization_id","pennylane_record_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
