CREATE TABLE "establishment_fee_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"rate_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"basis" text DEFAULT 'ttc' NOT NULL,
	"match_channel" text,
	"match_payment" text,
	"fixed_monthly_ht" numeric(19, 4),
	"valid_from" date NOT NULL,
	"valid_to" date,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "establishment_fee_rules_kind_ck" CHECK ("establishment_fee_rules"."kind" IN ('plateforme', 'franchise')),
	CONSTRAINT "establishment_fee_rules_basis_ck" CHECK ("establishment_fee_rules"."basis" IN ('ttc', 'ht')),
	CONSTRAINT "establishment_fee_rules_rate_ck" CHECK ("establishment_fee_rules"."rate_pct" >= 0 AND "establishment_fee_rules"."rate_pct" < 100),
	CONSTRAINT "establishment_fee_rules_fixed_ck" CHECK ("establishment_fee_rules"."fixed_monthly_ht" IS NULL OR "establishment_fee_rules"."fixed_monthly_ht" >= 0),
	CONSTRAINT "establishment_fee_rules_channel_ck" CHECK ("establishment_fee_rules"."match_channel" IS NULL OR "establishment_fee_rules"."match_channel" IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')),
	CONSTRAINT "establishment_fee_rules_dates_ck" CHECK ("establishment_fee_rules"."valid_to" IS NULL OR "establishment_fee_rules"."valid_to" >= "establishment_fee_rules"."valid_from"),
	CONSTRAINT "establishment_fee_rules_label_ck" CHECK (char_length("establishment_fee_rules"."label") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"recipe_id" uuid,
	"title" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"source" text DEFAULT 'upload' NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_assets_source_ck" CHECK ("media_assets"."source" IN ('upload', 'fiche', 'studio')),
	CONSTRAINT "media_assets_mime_ck" CHECK ("media_assets"."mime" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "media_assets_size_ck" CHECK ("media_assets"."size" BETWEEN 1 AND 5242880),
	CONSTRAINT "media_assets_title_ck" CHECK (char_length("media_assets"."title") BETWEEN 1 AND 120)
);
--> statement-breakpoint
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
ALTER TABLE "recipe_lines" ADD COLUMN "waste_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "max_posts_per_day" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "repeat_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_settings" ADD COLUMN "auto_best_times" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_fee_rules" ADD CONSTRAINT "establishment_fee_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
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
CREATE INDEX "establishment_fee_rules_est_idx" ON "establishment_fee_rules" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "media_assets_org_idx" ON "media_assets" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "media_assets_recipe_idx" ON "media_assets" USING btree ("recipe_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_hash_uq" ON "media_assets" USING btree ("organization_id","sha256");--> statement-breakpoint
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
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_waste_ck" CHECK ("recipe_lines"."waste_pct" IS NULL OR ("recipe_lines"."waste_pct" >= 0 AND "recipe_lines"."waste_pct" < 100));--> statement-breakpoint
ALTER TABLE "social_settings" ADD CONSTRAINT "social_settings_repeat_ck" CHECK ("social_settings"."max_posts_per_day" BETWEEN 1 AND 5 AND "social_settings"."repeat_days" BETWEEN 0 AND 90);--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" ADD CONSTRAINT "supplier_offer_prices_source_ck" CHECK ("supplier_offer_prices"."source" IN ('manual', 'import', 'migration', 'demande_prix'));--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD CONSTRAINT "supplier_offers_source_ck" CHECK ("supplier_offers"."source" IN ('manual', 'import', 'migration', 'demande_prix'));