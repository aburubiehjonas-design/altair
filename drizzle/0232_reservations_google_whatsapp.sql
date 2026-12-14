CREATE TABLE "whatsapp_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"customer_id" uuid,
	"phone" text NOT NULL,
	"template" text NOT NULL,
	"language" text NOT NULL,
	"params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'en_attente' NOT NULL,
	"message_id" text,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "whatsapp_sends_status_ck" CHECK ("whatsapp_sends"."status" IN ('en_attente', 'envoye', 'echec', 'annule'))
);
--> statement-breakpoint
CREATE TABLE "whatsapp_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_phone" text,
	"waba_id" text,
	"phone_number_id" text,
	"token_enc" text,
	"connected_at" timestamp with time zone,
	"monthly_cap" integer DEFAULT 500 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_settings_cap_ck" CHECK ("whatsapp_settings"."monthly_cap" BETWEEN 1 AND 10000),
	CONSTRAINT "whatsapp_settings_phone_ck" CHECK ("whatsapp_settings"."contact_phone" IS NULL OR "whatsapp_settings"."contact_phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
ALTER TABLE "booking_channels" ADD COLUMN "google_link_name" text;--> statement-breakpoint
ALTER TABLE "booking_channels" ADD COLUMN "google_link_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_whatsapp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_sends" ADD CONSTRAINT "whatsapp_sends_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_sends" ADD CONSTRAINT "whatsapp_sends_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_sends" ADD CONSTRAINT "whatsapp_sends_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_sends" ADD CONSTRAINT "whatsapp_sends_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_settings" ADD CONSTRAINT "whatsapp_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_settings" ADD CONSTRAINT "whatsapp_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_settings" ADD CONSTRAINT "whatsapp_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_sends_est_idx" ON "whatsapp_sends" USING btree ("establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_sends_pending_idx" ON "whatsapp_sends" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_sends_org_idx" ON "whatsapp_sends" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "whatsapp_sends_customer_idx" ON "whatsapp_sends" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "whatsapp_settings_org_idx" ON "whatsapp_settings" USING btree ("organization_id");
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
