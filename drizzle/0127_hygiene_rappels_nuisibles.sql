CREATE TABLE "allergen_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"token" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "haccp_sealed_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text DEFAULT 'dossier' NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"verify_token" text NOT NULL,
	"sha256" text,
	"bytes" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_sealed_exports_kind_ck" CHECK ("haccp_sealed_exports"."kind" IN ('dossier'))
);
--> statement-breakpoint
CREATE TABLE "pest_control_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"provider_name" text NOT NULL,
	"certibiocide_number" text,
	"contact_phone" text,
	"contact_email" text,
	"starts_on" date,
	"ends_on" date,
	"visits_per_year" integer,
	"trap_plan" "bytea",
	"trap_plan_mime" text,
	"trap_plan_size" integer,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pest_control_contracts_visits_ck" CHECK ("pest_control_contracts"."visits_per_year" IS NULL OR ("pest_control_contracts"."visits_per_year" BETWEEN 1 AND 52)),
	CONSTRAINT "pest_control_contracts_plan_ck" CHECK ("pest_control_contracts"."trap_plan_size" IS NULL OR "pest_control_contracts"."trap_plan_size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "pest_control_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"contract_id" uuid,
	"visit_on" date NOT NULL,
	"kind" text DEFAULT 'contrat' NOT NULL,
	"technician_name" text,
	"activity" text,
	"pests" text[] DEFAULT '{}'::text[] NOT NULL,
	"findings" text,
	"actions" text,
	"recommendations" text,
	"products" text,
	"sign_token_hash" text,
	"sign_token_expires_at" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"signer_name" text,
	"signature" "bytea",
	"corrective_action_id" uuid,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pest_control_visits_kind_ck" CHECK ("pest_control_visits"."kind" IN ('contrat', 'curatif')),
	CONSTRAINT "pest_control_visits_activity_ck" CHECK ("pest_control_visits"."activity" IS NULL OR "pest_control_visits"."activity" IN ('aucune', 'faible', 'forte')),
	CONSTRAINT "pest_control_visits_signed_ck" CHECK (("pest_control_visits"."signed_at" IS NULL) = ("pest_control_visits"."signature" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "product_recalls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" integer NOT NULL,
	"fiche_number" text,
	"version" integer,
	"published_at" timestamp with time zone NOT NULL,
	"label" text NOT NULL,
	"brand" text,
	"subcategory" text,
	"references" text,
	"gtins" text[] DEFAULT '{}'::text[] NOT NULL,
	"lots" text[] DEFAULT '{}'::text[] NOT NULL,
	"reason" text,
	"risks" text,
	"consumer_actions" text,
	"sale_area" text,
	"distributors" text,
	"fiche_url" text,
	"image_url" text,
	"ends_on" date,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" DROP CONSTRAINT "haccp_corrective_actions_source_ck";--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD COLUMN "client_ref" uuid;--> statement-breakpoint
ALTER TABLE "temperature_readings" ADD COLUMN "entered_offline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "allergen_pages" ADD CONSTRAINT "allergen_pages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergen_pages" ADD CONSTRAINT "allergen_pages_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergen_pages" ADD CONSTRAINT "allergen_pages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_sealed_exports" ADD CONSTRAINT "haccp_sealed_exports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_sealed_exports" ADD CONSTRAINT "haccp_sealed_exports_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_sealed_exports" ADD CONSTRAINT "haccp_sealed_exports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_contracts" ADD CONSTRAINT "pest_control_contracts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_contracts" ADD CONSTRAINT "pest_control_contracts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_contracts" ADD CONSTRAINT "pest_control_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_contract_id_pest_control_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."pest_control_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_corrective_action_id_haccp_corrective_actions_id_fk" FOREIGN KEY ("corrective_action_id") REFERENCES "public"."haccp_corrective_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pest_control_visits" ADD CONSTRAINT "pest_control_visits_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "allergen_pages_token_uq" ON "allergen_pages" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "allergen_pages_est_uq" ON "allergen_pages" USING btree ("establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_sealed_exports_token_uq" ON "haccp_sealed_exports" USING btree ("verify_token");--> statement-breakpoint
CREATE INDEX "haccp_sealed_exports_est_idx" ON "haccp_sealed_exports" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "pest_control_contracts_est_idx" ON "pest_control_contracts" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "pest_control_visits_est_idx" ON "pest_control_visits" USING btree ("organization_id","establishment_id","visit_on");--> statement-breakpoint
CREATE UNIQUE INDEX "pest_control_visits_token_uq" ON "pest_control_visits" USING btree ("sign_token_hash") WHERE "pest_control_visits"."sign_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "product_recalls_source_uq" ON "product_recalls" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "product_recalls_published_idx" ON "product_recalls" USING btree ("published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "temperature_readings_client_ref_uq" ON "temperature_readings" USING btree ("organization_id","client_ref") WHERE "temperature_readings"."client_ref" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles'));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
