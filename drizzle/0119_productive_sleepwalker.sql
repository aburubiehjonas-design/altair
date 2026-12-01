CREATE TABLE "price_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"label" text NOT NULL,
	"unit" text NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"pack_size" numeric(19, 4),
	"pack_label" text,
	CONSTRAINT "price_request_lines_amount_ck" CHECK ("price_request_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "price_request_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_supplier_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"unit_price_ht" numeric(19, 6),
	"awarded" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_request_offers_price_ck" CHECK ("price_request_offers"."unit_price_ht" IS NULL OR "price_request_offers"."unit_price_ht" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_request_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"token_hash" text,
	"emailed" boolean DEFAULT false NOT NULL,
	"answered_at" timestamp with time zone,
	"answered_via" text,
	"answered_name" text,
	"answer_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_request_suppliers_via_ck" CHECK ("price_request_suppliers"."answered_via" IS NULL OR "price_request_suppliers"."answered_via" IN ('en_ligne', 'saisie'))
);
--> statement-breakpoint
CREATE TABLE "price_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"reply_by" date NOT NULL,
	"needed_by" date,
	"note" text,
	"status" text DEFAULT 'brouillon' NOT NULL,
	"sent_at" timestamp with time zone,
	"awarded_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_requests_status_ck" CHECK ("price_requests"."status" IN ('brouillon', 'envoyee', 'attribuee', 'annulee'))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"number" text,
	"expected_date" date NOT NULL,
	"comment" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"sent_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_groups_status_ck" CHECK ("purchase_order_groups"."status" IN ('draft', 'sent', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" DROP CONSTRAINT "supplier_offer_prices_source_ck";--> statement-breakpoint
ALTER TABLE "supplier_offers" DROP CONSTRAINT "supplier_offers_source_ck";--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "price_request_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "price_request_lines" ADD CONSTRAINT "price_request_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_lines" ADD CONSTRAINT "price_request_lines_request_id_price_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."price_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_lines" ADD CONSTRAINT "price_request_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_offers" ADD CONSTRAINT "price_request_offers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_offers" ADD CONSTRAINT "price_request_offers_request_supplier_id_price_request_suppliers_id_fk" FOREIGN KEY ("request_supplier_id") REFERENCES "public"."price_request_suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_offers" ADD CONSTRAINT "price_request_offers_line_id_price_request_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."price_request_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_suppliers" ADD CONSTRAINT "price_request_suppliers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_suppliers" ADD CONSTRAINT "price_request_suppliers_request_id_price_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."price_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_request_suppliers" ADD CONSTRAINT "price_request_suppliers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_requests" ADD CONSTRAINT "price_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_requests" ADD CONSTRAINT "price_requests_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_requests" ADD CONSTRAINT "price_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_groups" ADD CONSTRAINT "purchase_order_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_groups" ADD CONSTRAINT "purchase_order_groups_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_groups" ADD CONSTRAINT "purchase_order_groups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_request_lines_item_uq" ON "price_request_lines" USING btree ("request_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_request_offers_uq" ON "price_request_offers" USING btree ("request_supplier_id","line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_request_suppliers_uq" ON "price_request_suppliers" USING btree ("request_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_request_suppliers_token_uq" ON "price_request_suppliers" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "price_requests_number_uq" ON "price_requests" USING btree ("organization_id","number");--> statement-breakpoint
CREATE INDEX "price_requests_est_idx" ON "price_requests" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_groups_number_uq" ON "purchase_order_groups" USING btree ("organization_id","number");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_price_request_id_price_requests_id_fk" FOREIGN KEY ("price_request_id") REFERENCES "public"."price_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_group_id_purchase_order_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."purchase_order_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_orders_group_idx" ON "purchase_orders" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" ADD CONSTRAINT "supplier_offer_prices_source_ck" CHECK ("supplier_offer_prices"."source" IN ('manual', 'import', 'migration', 'demande_prix'));--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_source_ck" CHECK ("supplier_offers"."source" IN ('manual', 'import', 'migration', 'demande_prix'));