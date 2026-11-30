CREATE TABLE "posting_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"code" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"location" text,
	"installed_on" date,
	"photo_mime" text,
	"photo_size" integer,
	"photo" "bytea",
	"validated_by" uuid,
	"validated_by_name" text,
	"validated_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posting_records_photo_ck" CHECK (("posting_records"."photo" IS NULL) = ("posting_records"."photo_mime" IS NULL) AND ("posting_records"."photo" IS NULL OR "posting_records"."photo_mime" IN ('image/jpeg', 'image/png', 'image/webp'))),
	CONSTRAINT "posting_records_validation_ck" CHECK (("posting_records"."validated_at" IS NULL) = ("posting_records"."validated_by_name" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "posting_records" ADD CONSTRAINT "posting_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_records" ADD CONSTRAINT "posting_records_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_records" ADD CONSTRAINT "posting_records_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_records" ADD CONSTRAINT "posting_records_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "posting_records_uq" ON "posting_records" USING btree ("establishment_id","code");--> statement-breakpoint
CREATE INDEX "posting_records_org_idx" ON "posting_records" USING btree ("organization_id");