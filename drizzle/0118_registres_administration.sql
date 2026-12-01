CREATE TABLE "dish_quality_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_by" uuid NOT NULL,
	"weight_g" integer,
	"target_weight_g" integer,
	"tolerance_pct" smallint,
	"plating_ok" boolean NOT NULL,
	"temperature_ok" boolean,
	"conform" boolean NOT NULL,
	"comment" text,
	"photo" "bytea",
	"photo_mime" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dish_quality_checks_weight_ck" CHECK (("dish_quality_checks"."weight_g" IS NULL OR "dish_quality_checks"."weight_g" BETWEEN 1 AND 20000) AND ("dish_quality_checks"."target_weight_g" IS NULL OR "dish_quality_checks"."target_weight_g" BETWEEN 1 AND 20000))
);
--> statement-breakpoint
CREATE TABLE "fixed_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"label" text NOT NULL,
	"category" text NOT NULL,
	"financing" text NOT NULL,
	"acquired_on" date NOT NULL,
	"amount_ht" numeric(19, 4),
	"useful_life_months" integer,
	"supplier_id" uuid,
	"purchase_invoice_id" uuid,
	"pennylane_record_id" uuid,
	"document_id" uuid,
	"lease_monthly_ht" numeric(19, 4),
	"lease_end_on" date,
	"lease_residual_ht" numeric(19, 4),
	"disposed_on" date,
	"disposal_reason" text,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "fixed_assets_category_ck" CHECK ("fixed_assets"."category" IN ('materiel_cuisine', 'mobilier', 'informatique', 'agencement', 'vehicule', 'autre')),
	CONSTRAINT "fixed_assets_financing_ck" CHECK ("fixed_assets"."financing" IN ('achat', 'credit_bail', 'location_financiere')),
	CONSTRAINT "fixed_assets_purchase_ck" CHECK ("fixed_assets"."financing" <> 'achat' OR ("fixed_assets"."amount_ht" IS NOT NULL AND "fixed_assets"."amount_ht" > 0 AND "fixed_assets"."useful_life_months" IS NOT NULL)),
	CONSTRAINT "fixed_assets_lease_ck" CHECK ("fixed_assets"."financing" = 'achat' OR ("fixed_assets"."lease_monthly_ht" IS NOT NULL AND "fixed_assets"."lease_monthly_ht" > 0 AND "fixed_assets"."lease_end_on" IS NOT NULL AND "fixed_assets"."lease_end_on" > "fixed_assets"."acquired_on")),
	CONSTRAINT "fixed_assets_life_ck" CHECK ("fixed_assets"."useful_life_months" IS NULL OR "fixed_assets"."useful_life_months" BETWEEN 1 AND 600),
	CONSTRAINT "fixed_assets_amounts_ck" CHECK (("fixed_assets"."amount_ht" IS NULL OR "fixed_assets"."amount_ht" >= 0) AND ("fixed_assets"."lease_residual_ht" IS NULL OR "fixed_assets"."lease_residual_ht" >= 0)),
	CONSTRAINT "fixed_assets_disposal_ck" CHECK ("fixed_assets"."disposed_on" IS NULL OR ("fixed_assets"."disposed_on" >= "fixed_assets"."acquired_on" AND "fixed_assets"."disposal_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "register_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"topic" text NOT NULL,
	"title" text NOT NULL,
	"employee_id" uuid,
	"supplier_id" uuid,
	"organism" text,
	"performed_on" date NOT NULL,
	"next_due_on" date,
	"quantity" integer,
	"size" text,
	"result" text,
	"participants" integer,
	"duration_minutes" integer,
	"observations" text,
	"document_id" uuid,
	"source" text DEFAULT 'saisie' NOT NULL,
	"source_ref" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	CONSTRAINT "register_entries_kind_ck" CHECK ("register_entries"."kind" IN ('epi', 'exercice_incendie', 'controle', 'vigilance')),
	CONSTRAINT "register_entries_result_ck" CHECK ("register_entries"."result" IS NULL OR "register_entries"."result" IN ('conforme', 'reserves', 'non_conforme')),
	CONSTRAINT "register_entries_source_ck" CHECK ("register_entries"."source" IN ('saisie', 'document')),
	CONSTRAINT "register_entries_due_ck" CHECK ("register_entries"."next_due_on" IS NULL OR "register_entries"."next_due_on" >= "register_entries"."performed_on"),
	CONSTRAINT "register_entries_counts_ck" CHECK (("register_entries"."quantity" IS NULL OR "register_entries"."quantity" BETWEEN 1 AND 1000) AND ("register_entries"."participants" IS NULL OR "register_entries"."participants" BETWEEN 0 AND 10000) AND ("register_entries"."duration_minutes" IS NULL OR "register_entries"."duration_minutes" BETWEEN 1 AND 1440)),
	CONSTRAINT "register_entries_cancel_ck" CHECK ("register_entries"."cancelled_at" IS NULL OR ("register_entries"."cancelled_by" IS NOT NULL AND "register_entries"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "reservation_waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"time_from" text NOT NULL,
	"time_to" text NOT NULL,
	"covers" integer NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"note" text,
	"status" text DEFAULT 'en_attente' NOT NULL,
	"offered_at" timestamp with time zone,
	"offered_from_reservation_id" uuid,
	"offered_time" text,
	"reservation_id" uuid,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_waitlist_status_ck" CHECK ("reservation_waitlist"."status" IN ('en_attente', 'proposee', 'convertie', 'annulee')),
	CONSTRAINT "reservation_waitlist_covers_ck" CHECK ("reservation_waitlist"."covers" BETWEEN 1 AND 500),
	CONSTRAINT "reservation_waitlist_time_ck" CHECK ("reservation_waitlist"."time_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "reservation_waitlist"."time_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "reservation_waitlist"."time_to" >= "reservation_waitlist"."time_from"),
	CONSTRAINT "reservation_waitlist_contact_ck" CHECK ("reservation_waitlist"."phone" IS NOT NULL OR "reservation_waitlist"."email" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "calendar_settings" jsonb;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "portion_weight_g" integer;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "quality_tolerance_pct" smallint;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "plating_standard" text;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "waitlist_auto_offer" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_purchase_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("purchase_invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_pennylane_record_id_pennylane_records_id_fk" FOREIGN KEY ("pennylane_record_id") REFERENCES "public"."pennylane_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_document_id_business_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."business_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_document_id_business_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."business_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_waitlist" ADD CONSTRAINT "reservation_waitlist_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_waitlist" ADD CONSTRAINT "reservation_waitlist_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_waitlist" ADD CONSTRAINT "reservation_waitlist_offered_from_reservation_id_reservations_id_fk" FOREIGN KEY ("offered_from_reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_waitlist" ADD CONSTRAINT "reservation_waitlist_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_waitlist" ADD CONSTRAINT "reservation_waitlist_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dish_quality_checks_est_idx" ON "dish_quality_checks" USING btree ("organization_id","establishment_id","checked_at");--> statement-breakpoint
CREATE INDEX "dish_quality_checks_recipe_idx" ON "dish_quality_checks" USING btree ("recipe_id","checked_at");--> statement-breakpoint
CREATE INDEX "fixed_assets_est_idx" ON "fixed_assets" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fixed_assets_invoice_uq" ON "fixed_assets" USING btree ("purchase_invoice_id") WHERE "fixed_assets"."purchase_invoice_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "fixed_assets_pennylane_uq" ON "fixed_assets" USING btree ("pennylane_record_id") WHERE "fixed_assets"."pennylane_record_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "register_entries_est_idx" ON "register_entries" USING btree ("organization_id","establishment_id","kind","performed_on");--> statement-breakpoint
CREATE UNIQUE INDEX "register_entries_source_uq" ON "register_entries" USING btree ("organization_id","kind","source_ref") WHERE "register_entries"."source_ref" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reservation_waitlist_day_idx" ON "reservation_waitlist" USING btree ("organization_id","establishment_id","day");--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_quality_ck" CHECK (("recipes"."portion_weight_g" IS NULL OR "recipes"."portion_weight_g" BETWEEN 1 AND 20000) AND ("recipes"."quality_tolerance_pct" IS NULL OR "recipes"."quality_tolerance_pct" BETWEEN 1 AND 50));