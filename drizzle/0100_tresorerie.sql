CREATE TABLE "treasury_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"vat_regime" text,
	"vat_due_day" smallint,
	"alert_threshold" numeric(19, 4),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "treasury_settings_vat_ck" CHECK (("treasury_settings"."vat_regime" IS NULL OR "treasury_settings"."vat_regime" IN ('monthly', 'quarterly')) AND ("treasury_settings"."vat_due_day" IS NULL OR "treasury_settings"."vat_due_day" BETWEEN 1 AND 31))
);
--> statement-breakpoint
ALTER TABLE "pennylane_records" DROP CONSTRAINT "pennylane_records_kind_ck";--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "tax" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "bank_account_ref" text;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "treasury_settings_est_uq" ON "treasury_settings" USING btree ("establishment_id");--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD CONSTRAINT "pennylane_records_kind_ck" CHECK ("pennylane_records"."kind" IN ('supplier_invoice', 'customer_invoice', 'transaction', 'bank_account'));