CREATE TABLE "sales_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_family_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"match_kind" text NOT NULL,
	"match_key" text NOT NULL,
	"match_label" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_family_rules_kind_ck" CHECK ("sales_family_rules"."match_kind" IN ('category', 'product'))
);
--> statement-breakpoint
CREATE TABLE "sales_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"ticket_ref" text NOT NULL,
	"method" text NOT NULL,
	"amount_ttc" numeric(19, 4) NOT NULL,
	"row_hash" text NOT NULL,
	"data_status" "data_status" DEFAULT 'real_unvalidated' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_service_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_service_periods_time_ck" CHECK ("sales_service_periods"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "sales_service_periods"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "sales_service_periods"."start_time" <> "sales_service_periods"."end_time")
);
--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "format_version" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "line_ref" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "sold_time" time;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "service" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "product" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "quantity" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "server_name" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "table_label" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "discount_ttc" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "sales_entries" ADD COLUMN "comp_ttc" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "sales_import_batches" ADD COLUMN "payment_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_families" ADD CONSTRAINT "sales_families_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_families" ADD CONSTRAINT "sales_families_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_family_rules" ADD CONSTRAINT "sales_family_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_family_rules" ADD CONSTRAINT "sales_family_rules_family_id_sales_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."sales_families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_family_rules" ADD CONSTRAINT "sales_family_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_batch_id_sales_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."sales_import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_service_periods" ADD CONSTRAINT "sales_service_periods_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_service_periods" ADD CONSTRAINT "sales_service_periods_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_service_periods" ADD CONSTRAINT "sales_service_periods_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_families_name_uq" ON "sales_families" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "sales_family_rules_uq" ON "sales_family_rules" USING btree ("organization_id","match_kind","match_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_payments_row_uq" ON "sales_payments" USING btree ("establishment_id","row_hash");--> statement-breakpoint
CREATE INDEX "sales_payments_period_idx" ON "sales_payments" USING btree ("organization_id","establishment_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_service_periods_name_uq" ON "sales_service_periods" USING btree ("establishment_id",lower("name"));--> statement-breakpoint
CREATE INDEX "sales_entries_ticket_idx" ON "sales_entries" USING btree ("establishment_id","business_date","ticket_ref");--> statement-breakpoint
ALTER TABLE "sales_entries" ADD CONSTRAINT "sales_format_version_ck" CHECK ("sales_entries"."format_version" IN (1, 2));--> statement-breakpoint
ALTER TABLE "sales_entries" ADD CONSTRAINT "sales_channel_ck" CHECK ("sales_entries"."channel" IS NULL OR "sales_entries"."channel" IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre'));--> statement-breakpoint
ALTER TABLE "sales_entries" ADD CONSTRAINT "sales_discount_ck" CHECK ("sales_entries"."discount_ttc" IS NULL OR "sales_entries"."discount_ttc" >= 0);--> statement-breakpoint
ALTER TABLE "sales_entries" ADD CONSTRAINT "sales_comp_ck" CHECK ("sales_entries"."comp_ttc" IS NULL OR "sales_entries"."comp_ttc" >= 0);--> statement-breakpoint
ALTER TABLE "sales_entries" ADD CONSTRAINT "sales_quantity_ck" CHECK ("sales_entries"."quantity" IS NULL OR "sales_entries"."quantity" <> 0);--> statement-breakpoint
CREATE TRIGGER sales_payments_immutable BEFORE UPDATE ON sales_payments
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
