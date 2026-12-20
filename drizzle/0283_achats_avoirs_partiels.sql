CREATE TABLE "credit_request_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"credit_note_number" text NOT NULL,
	"credit_note_date" date NOT NULL,
	"amount_ht" numeric(19, 4) NOT NULL,
	"purchase_invoice_id" uuid,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	CONSTRAINT "credit_request_receipts_amount_ck" CHECK ("credit_request_receipts"."amount_ht" > 0)
);
--> statement-breakpoint
ALTER TABLE "credit_requests" DROP CONSTRAINT "credit_requests_status_ck";--> statement-breakpoint
DROP INDEX "purchase_invoices_credit_request_uq";--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "sent_customer_ref" text;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD COLUMN "remainder_waived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_request_id_credit_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."credit_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_purchase_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("purchase_invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_receipts" ADD CONSTRAINT "credit_request_receipts_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_request_receipts_req_idx" ON "credit_request_receipts" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "credit_request_receipts_org_idx" ON "credit_request_receipts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "credit_request_receipts_supplier_idx" ON "credit_request_receipts" USING btree ("supplier_id","credit_note_number");--> statement-breakpoint
CREATE INDEX "credit_request_receipts_created_by_idx" ON "credit_request_receipts" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "credit_request_receipts_cancelled_by_idx" ON "credit_request_receipts" USING btree ("cancelled_by");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_request_receipts_invoice_uq" ON "credit_request_receipts" USING btree ("purchase_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_request_receipts_number_uq" ON "credit_request_receipts" USING btree ("request_id",lower("credit_note_number")) WHERE "credit_request_receipts"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_invoices_credit_request_idx" ON "purchase_invoices" USING btree ("credit_request_id") WHERE "purchase_invoices"."credit_request_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_status_ck" CHECK ("credit_requests"."status" IN ('open', 'sent', 'partial', 'accepted', 'refused', 'cancelled'));--> statement-breakpoint
-- Avoirs déjà liés à une demande (pièce d'achat « avoir » saisie par l'administration ALTAIR) : repris comme avoirs reçus.
INSERT INTO "credit_request_receipts" ("organization_id", "request_id", "supplier_id", "credit_note_number", "credit_note_date", "amount_ht", "purchase_invoice_id", "created_by", "created_at")
SELECT pi."organization_id", pi."credit_request_id", pi."supplier_id", pi."invoice_number", pi."invoice_date", pi."total_ht", pi."id", pi."created_by", pi."created_at"
FROM "purchase_invoices" pi
WHERE pi."credit_request_id" IS NOT NULL AND pi."cancelled_at" IS NULL AND pi."kind" = 'credit_note' AND pi."total_ht" > 0;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
