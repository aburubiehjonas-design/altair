CREATE TABLE "order_template_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_template_lines_amount_ck" CHECK ("order_template_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "order_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"name" text NOT NULL,
	"weekdays" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_prepared_on" date,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_templates_weekdays_ck" CHECK ("order_templates"."weekdays" <@ ARRAY[1,2,3,4,5,6,7])
);
--> statement-breakpoint
CREATE TABLE "supplier_logos" (
	"supplier_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_logos_mime_ck" CHECK ("supplier_logos"."mime" IN ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "supplier_logos_size_ck" CHECK (octet_length("supplier_logos"."data") <= 307200)
);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "backorder_of_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "emailed_to" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "emailed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_template_lines" ADD CONSTRAINT "order_template_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_template_lines" ADD CONSTRAINT "order_template_lines_template_id_order_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."order_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_template_lines" ADD CONSTRAINT "order_template_lines_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_templates" ADD CONSTRAINT "order_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_templates" ADD CONSTRAINT "order_templates_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_templates" ADD CONSTRAINT "order_templates_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_templates" ADD CONSTRAINT "order_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_logos" ADD CONSTRAINT "supplier_logos_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_logos" ADD CONSTRAINT "supplier_logos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_template_lines_item_uq" ON "order_template_lines" USING btree ("template_id","item_id");--> statement-breakpoint
CREATE INDEX "order_template_lines_item_idx" ON "order_template_lines" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "order_template_lines_org_idx" ON "order_template_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "order_templates_org_idx" ON "order_templates" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "order_templates_est_idx" ON "order_templates" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "order_templates_supplier_idx" ON "order_templates" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "order_templates_created_by_idx" ON "order_templates" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "supplier_logos_org_idx" ON "supplier_logos" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_backorder_of_id_purchase_orders_id_fk" FOREIGN KEY ("backorder_of_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_template_id_order_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."order_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_orders_backorder_idx" ON "purchase_orders" USING btree ("backorder_of_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_template_idx" ON "purchase_orders" USING btree ("template_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
