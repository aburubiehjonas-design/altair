CREATE TABLE "supplier_payment_notice_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"enabled_at" timestamp with time zone,
	"enabled_by" uuid,
	"baseline_establishments" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_payment_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_ref" uuid NOT NULL,
	"supplier_id" uuid,
	"supplier_name" text,
	"invoice_number" text,
	"invoice_date" date,
	"amount_ttc" numeric(19, 4),
	"paid_on" date NOT NULL,
	"paid_via" text NOT NULL,
	"transaction_ref" uuid,
	"status" text NOT NULL,
	"to_email" text,
	"email_outbox_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_notices_source_ck" CHECK ("supplier_payment_notices"."source" IN ('pennylane', 'altair')),
	CONSTRAINT "supplier_payment_notices_via_ck" CHECK ("supplier_payment_notices"."paid_via" IN ('pennylane', 'banque', 'altair')),
	CONSTRAINT "supplier_payment_notices_status_ck" CHECK ("supplier_payment_notices"."status" IN ('en_file', 'historique', 'sans_email', 'fournisseur_inconnu', 'desactive', 'sans_boite'))
);
--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "payment_notice_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_payment_notice_settings" ADD CONSTRAINT "supplier_payment_notice_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_notice_settings" ADD CONSTRAINT "supplier_payment_notice_settings_enabled_by_users_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_notices" ADD CONSTRAINT "supplier_payment_notices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_notices" ADD CONSTRAINT "supplier_payment_notices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_notices" ADD CONSTRAINT "supplier_payment_notices_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_notices" ADD CONSTRAINT "supplier_payment_notices_email_outbox_id_email_outbox_id_fk" FOREIGN KEY ("email_outbox_id") REFERENCES "public"."email_outbox"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_payment_notice_settings_enabled_by_idx" ON "supplier_payment_notice_settings" USING btree ("enabled_by");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_notices_uq" ON "supplier_payment_notices" USING btree ("organization_id","source","source_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_notices_tx_uq" ON "supplier_payment_notices" USING btree ("transaction_ref") WHERE "supplier_payment_notices"."transaction_ref" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "supplier_payment_notices_list_idx" ON "supplier_payment_notices" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_payment_notices_supplier_idx" ON "supplier_payment_notices" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_payment_notices_outbox_idx" ON "supplier_payment_notices" USING btree ("email_outbox_id");--> statement-breakpoint
CREATE INDEX "supplier_payment_notices_establishment_idx" ON "supplier_payment_notices" USING btree ("establishment_id");--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : les nouvelles tables portent organization_id.
SELECT altair_enable_tenant_rls();
