CREATE TABLE "invoice_label_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"link_key" text NOT NULL,
	"supplier_name" text,
	"label" text NOT NULL,
	"item_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pennylane_item_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"line_index" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"invoice_date" date NOT NULL,
	"supplier_name" text,
	"label" text NOT NULL,
	"quantity" numeric(19, 4) NOT NULL,
	"unit_price_ht" numeric(19, 6) NOT NULL,
	"method" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pennylane_item_prices_method_ck" CHECK ("pennylane_item_prices"."method" IN ('confirme', 'reference', 'libelle')),
	CONSTRAINT "pennylane_item_prices_values_ck" CHECK ("pennylane_item_prices"."quantity" > 0 AND "pennylane_item_prices"."unit_price_ht" >= 0)
);
--> statement-breakpoint
ALTER TABLE "invoice_label_links" ADD CONSTRAINT "invoice_label_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_label_links" ADD CONSTRAINT "invoice_label_links_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_label_links" ADD CONSTRAINT "invoice_label_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_item_prices" ADD CONSTRAINT "pennylane_item_prices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_item_prices" ADD CONSTRAINT "pennylane_item_prices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_item_prices" ADD CONSTRAINT "pennylane_item_prices_record_id_pennylane_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."pennylane_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_item_prices" ADD CONSTRAINT "pennylane_item_prices_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_label_links_key_uq" ON "invoice_label_links" USING btree ("organization_id","link_key");--> statement-breakpoint
CREATE UNIQUE INDEX "pennylane_item_prices_line_uq" ON "pennylane_item_prices" USING btree ("record_id","line_index");--> statement-breakpoint
CREATE INDEX "pennylane_item_prices_item_idx" ON "pennylane_item_prices" USING btree ("organization_id","item_id","invoice_date");