CREATE TABLE "loyalty_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"visits" integer NOT NULL,
	"label" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_events_kind_ck" CHECK ("loyalty_events"."kind" IN ('ajustement', 'recompense')),
	CONSTRAINT "loyalty_events_visits_ck" CHECK ("loyalty_events"."visits" <> 0 AND ("loyalty_events"."kind" <> 'recompense' OR "loyalty_events"."visits" < 0))
);
--> statement-breakpoint
CREATE TABLE "loyalty_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"visits_per_reward" integer NOT NULL,
	"reward_label" text NOT NULL,
	"starts_on" date NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_programs_visits_ck" CHECK ("loyalty_programs"."visits_per_reward" BETWEEN 2 AND 50)
);
--> statement-breakpoint
CREATE TABLE "seo_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"directory" text NOT NULL,
	"url" text,
	"status" text NOT NULL,
	"nap_hash" text,
	"checked_by" uuid,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seo_listings_status_ck" CHECK ("seo_listings"."status" IN ('en_ligne', 'absent'))
);
--> statement-breakpoint
CREATE TABLE "seo_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"description" text,
	"cuisines" text[] DEFAULT '{}'::text[] NOT NULL,
	"price_range" text,
	"phone" text,
	"email" text,
	"website" text,
	"menu_url" text,
	"links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seo_profiles_price_ck" CHECK ("seo_profiles"."price_range" IS NULL OR "seo_profiles"."price_range" IN ('€', '€€', '€€€', '€€€€'))
);
--> statement-breakpoint
CREATE TABLE "set_menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"occasion" text,
	"description" text,
	"lines" jsonb NOT NULL,
	"min_guests" integer,
	"max_guests" integer,
	"available_from" date,
	"available_to" date,
	"recipe_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "set_menus_category_ck" CHECK ("set_menus"."category" IN ('carte', 'groupe', 'evenement')),
	CONSTRAINT "set_menus_guests_ck" CHECK (("set_menus"."min_guests" IS NULL OR "set_menus"."min_guests" > 0) AND ("set_menus"."max_guests" IS NULL OR "set_menus"."max_guests" > 0) AND ("set_menus"."min_guests" IS NULL OR "set_menus"."max_guests" IS NULL OR "set_menus"."min_guests" <= "set_menus"."max_guests")),
	CONSTRAINT "set_menus_dates_ck" CHECK ("set_menus"."available_from" IS NULL OR "set_menus"."available_to" IS NULL OR "set_menus"."available_from" <= "set_menus"."available_to")
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "set_menu_id" uuid;--> statement-breakpoint
ALTER TABLE "marketing_campaigns" ADD COLUMN "sms_text" text;--> statement-breakpoint
ALTER TABLE "loyalty_events" ADD CONSTRAINT "loyalty_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_events" ADD CONSTRAINT "loyalty_events_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_events" ADD CONSTRAINT "loyalty_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_events" ADD CONSTRAINT "loyalty_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_listings" ADD CONSTRAINT "seo_listings_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_profiles" ADD CONSTRAINT "seo_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loyalty_events_customer_idx" ON "loyalty_events" USING btree ("customer_id","establishment_id");--> statement-breakpoint
CREATE INDEX "loyalty_events_est_idx" ON "loyalty_events" USING btree ("establishment_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_programs_est_uq" ON "loyalty_programs" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "loyalty_programs_org_idx" ON "loyalty_programs" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_listings_est_dir_uq" ON "seo_listings" USING btree ("establishment_id","directory");--> statement-breakpoint
CREATE INDEX "seo_listings_org_idx" ON "seo_listings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_profiles_est_uq" ON "seo_profiles" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "seo_profiles_org_idx" ON "seo_profiles" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "set_menus_est_idx" ON "set_menus" USING btree ("organization_id","establishment_id","category");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_set_menu_id_set_menus_id_fk" FOREIGN KEY ("set_menu_id") REFERENCES "public"."set_menus"("id") ON DELETE set null ON UPDATE no action;