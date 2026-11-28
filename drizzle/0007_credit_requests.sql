CREATE TABLE "credit_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid,
	"label" text NOT NULL,
	"unit" text NOT NULL,
	"category" text NOT NULL,
	"reason" text NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit_price_ht" numeric(19, 6) NOT NULL,
	"amount_ht" numeric(19, 4) NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_request_lines_amount_ck" CHECK ("credit_request_lines"."quantity" > 0 AND "credit_request_lines"."unit_price_ht" > 0 AND "credit_request_lines"."amount_ht" > 0),
	CONSTRAINT "credit_request_lines_reason_ck" CHECK ("credit_request_lines"."reason" IN ('manquant', 'abime', 'non_conforme', 'erreur_prix', 'erreur_quantite', 'dlc_courte', 'autre'))
);
--> statement-breakpoint
CREATE TABLE "credit_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"request_date" date NOT NULL,
	"purchase_order_id" uuid,
	"invoice_id" uuid,
	"total_ht" numeric(19, 4) NOT NULL,
	"comment" text,
	"sent_at" timestamp with time zone,
	"credited_ht" numeric(19, 4),
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"close_reason" text,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_requests_status_ck" CHECK ("credit_requests"."status" IN ('open', 'sent', 'accepted', 'refused', 'cancelled')),
	CONSTRAINT "credit_requests_total_ck" CHECK ("credit_requests"."total_ht" > 0)
);
--> statement-breakpoint
ALTER TABLE "stock_losses" DROP CONSTRAINT "stock_losses_reason_ck";--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD COLUMN "credit_request_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD COLUMN "credit_request_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_request_lines" ADD CONSTRAINT "credit_request_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_lines" ADD CONSTRAINT "credit_request_lines_request_id_credit_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."credit_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_request_lines" ADD CONSTRAINT "credit_request_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_request_lines_req_idx" ON "credit_request_lines" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "credit_requests_est_idx" ON "credit_requests" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_requests_number_uq" ON "credit_requests" USING btree ("organization_id","number");--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_credit_request_id_credit_requests_id_fk" FOREIGN KEY ("credit_request_id") REFERENCES "public"."credit_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_credit_request_id_credit_requests_id_fk" FOREIGN KEY ("credit_request_id") REFERENCES "public"."credit_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_invoices_credit_request_uq" ON "purchase_invoices" USING btree ("credit_request_id") WHERE "purchase_invoices"."cancelled_at" IS NULL AND "purchase_invoices"."credit_request_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_reason_ck" CHECK ("stock_losses"."reason" IN ('peremption', 'casse', 'erreur_production', 'retour_client', 'repas_personnel', 'offert', 'vol', 'retour_fournisseur', 'autre'));--> statement-breakpoint
-- Lignes de demande d'avoir : jamais modifiées ni supprimées.
CREATE TRIGGER credit_request_lines_immutable BEFORE UPDATE OR DELETE ON credit_request_lines
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER credit_requests_no_delete BEFORE DELETE ON credit_requests
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
-- Une demande refusée ou annulée est figée ; montant, fournisseur, établissement et numéro ne changent jamais.
CREATE OR REPLACE FUNCTION altair_credit_request_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('refused', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: demande d''avoir figée (%)', OLD.status; END IF;
  IF NEW.total_ht <> OLD.total_ht OR NEW.supplier_id <> OLD.supplier_id OR NEW.establishment_id <> OLD.establishment_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'ALTAIR: montant, fournisseur, établissement et numéro d''une demande d''avoir sont figés';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER credit_requests_guard BEFORE UPDATE ON credit_requests
  FOR EACH ROW EXECUTE FUNCTION altair_credit_request_guard();
