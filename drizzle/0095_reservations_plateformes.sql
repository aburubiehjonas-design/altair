CREATE TABLE "partner_booking_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"partner" text NOT NULL,
	"origin" text NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_booking_imports_partner_ck" CHECK ("partner_booking_imports"."partner" IN ('thefork', 'opentable', 'google')),
	CONSTRAINT "partner_booking_imports_origin_ck" CHECK ("partner_booking_imports"."origin" IN ('api', 'fichier', 'demo'))
);
--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "external_ref" text;--> statement-breakpoint
ALTER TABLE "partner_booking_imports" ADD CONSTRAINT "partner_booking_imports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_booking_imports" ADD CONSTRAINT "partner_booking_imports_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_booking_imports" ADD CONSTRAINT "partner_booking_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_booking_imports_est_idx" ON "partner_booking_imports" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_external_ref_uq" ON "reservations" USING btree ("establishment_id","source","external_ref") WHERE "reservations"."external_ref" IS NOT NULL;