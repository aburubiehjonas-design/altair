CREATE TABLE "cleaning_record_photos" (
	"record_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cleaning_record_photos_size_ck" CHECK ("cleaning_record_photos"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD COLUMN "scope" text DEFAULT 'conformite' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD COLUMN "period_from" date;--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD COLUMN "period_to" date;--> statement-breakpoint
ALTER TABLE "cleaning_record_photos" ADD CONSTRAINT "cleaning_record_photos_record_id_cleaning_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."cleaning_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cleaning_record_photos" ADD CONSTRAINT "cleaning_record_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cleaning_record_photos_org_idx" ON "cleaning_record_photos" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD CONSTRAINT "inspection_shares_scope_ck" CHECK ("inspection_shares"."scope" IN ('conformite', 'haccp') AND ("inspection_shares"."scope" = 'conformite' OR ("inspection_shares"."period_from" IS NOT NULL AND "inspection_shares"."period_to" IS NOT NULL AND "inspection_shares"."period_from" <= "inspection_shares"."period_to")));
--> statement-breakpoint
CREATE TRIGGER cleaning_record_photos_immutable BEFORE UPDATE OR DELETE ON cleaning_record_photos
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cleaning_record_photos_no_truncate BEFORE TRUNCATE ON cleaning_record_photos
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
