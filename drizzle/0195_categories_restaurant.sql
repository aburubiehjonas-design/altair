CREATE TABLE "purchase_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"family_key" text NOT NULL,
	"family" text NOT NULL,
	"position" integer,
	"icon" text,
	"image" "bytea",
	"image_mime" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_families_position_ck" CHECK ("purchase_families"."position" IS NULL OR "purchase_families"."position" >= 0),
	CONSTRAINT "purchase_families_image_ck" CHECK (("purchase_families"."image" IS NULL AND "purchase_families"."image_mime" IS NULL) OR ("purchase_families"."image_mime" IN ('image/png', 'image/jpeg', 'image/webp') AND octet_length("purchase_families"."image") <= 204800))
);
--> statement-breakpoint
ALTER TABLE "purchase_families" ADD CONSTRAINT "purchase_families_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_families" ADD CONSTRAINT "purchase_families_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_families_org_key_uq" ON "purchase_families" USING btree ("organization_id","family_key");
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
