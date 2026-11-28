CREATE TABLE "purchase_invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid,
	"label" text NOT NULL,
	"category" text NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit" text NOT NULL,
	"unit_price_ht" numeric(19, 6) NOT NULL,
	"vat_rate" numeric(6, 4) NOT NULL,
	"line_ht" numeric(19, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_lines_qty_ck" CHECK ("purchase_invoice_lines"."quantity" > 0),
	CONSTRAINT "purchase_lines_price_ck" CHECK ("purchase_invoice_lines"."unit_price_ht" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"kind" text DEFAULT 'invoice' NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"total_ht" numeric(19, 4) NOT NULL,
	"total_vat" numeric(19, 4) NOT NULL,
	"total_ttc" numeric(19, 4) NOT NULL,
	"printed_ttc" numeric(19, 4),
	"data_status" "data_status" DEFAULT 'real_unvalidated' NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_invoices_kind_ck" CHECK ("purchase_invoices"."kind" IN ('invoice', 'credit_note')),
	CONSTRAINT "purchase_invoices_ttc_ck" CHECK ("purchase_invoices"."total_ttc" = "purchase_invoices"."total_ht" + "purchase_invoices"."total_vat"),
	CONSTRAINT "purchase_invoices_due_ck" CHECK ("purchase_invoices"."due_date" IS NULL OR "purchase_invoices"."due_date" >= "purchase_invoices"."invoice_date")
);
--> statement-breakpoint
CREATE TABLE "purchase_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"category" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"siret" text,
	"vat_number" text,
	"contact_name" text,
	"email" text,
	"phone" text,
	"address_line" text,
	"postal_code" text,
	"city" text,
	"payment_terms_days" integer,
	"default_category" text DEFAULT 'food' NOT NULL,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_siret_ck" CHECK ("suppliers"."siret" IS NULL OR "suppliers"."siret" ~ '^[0-9]{14}$'),
	CONSTRAINT "suppliers_terms_ck" CHECK ("suppliers"."payment_terms_days" IS NULL OR ("suppliers"."payment_terms_days" >= 0 AND "suppliers"."payment_terms_days" <= 365))
);
--> statement-breakpoint
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_lines_invoice_idx" ON "purchase_invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "purchase_lines_item_idx" ON "purchase_invoice_lines" USING btree ("organization_id","item_id");--> statement-breakpoint
CREATE INDEX "purchase_invoices_period_idx" ON "purchase_invoices" USING btree ("organization_id","establishment_id","invoice_date");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_invoices_number_uq" ON "purchase_invoices" USING btree ("organization_id","supplier_id","kind",lower("invoice_number")) WHERE "purchase_invoices"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_items_org_idx" ON "purchase_items" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_items_org_name_unit_uq" ON "purchase_items" USING btree ("organization_id",lower("name"),"unit");--> statement-breakpoint
CREATE INDEX "suppliers_org_idx" ON "suppliers" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_org_name_uq" ON "suppliers" USING btree ("organization_id",lower("name"));--> statement-breakpoint
-- Factures d'achat : montants et lignes non modifiables (annulation tracée puis nouvelle saisie).
CREATE TRIGGER purchase_lines_immutable BEFORE UPDATE ON purchase_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER purchase_invoice_amounts_immutable BEFORE UPDATE OF total_ht, total_vat, total_ttc, invoice_date, establishment_id, supplier_id, kind ON purchase_invoices
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
