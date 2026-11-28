CREATE TABLE "pennylane_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"number" text,
	"label" text,
	"third_party" text,
	"date" date,
	"due_date" date,
	"amount" numeric(19, 4),
	"remaining" numeric(19, 4),
	"payment_status" text DEFAULT 'unknown' NOT NULL,
	"currency" text,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pennylane_records_kind_ck" CHECK ("pennylane_records"."kind" IN ('supplier_invoice', 'customer_invoice', 'transaction'))
);
--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD CONSTRAINT "pennylane_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD CONSTRAINT "pennylane_records_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pennylane_records_uq" ON "pennylane_records" USING btree ("establishment_id","kind","external_id");--> statement-breakpoint
CREATE INDEX "pennylane_records_date_idx" ON "pennylane_records" USING btree ("organization_id","establishment_id","kind","date");