CREATE TABLE "reception_control_photos" (
	"control_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reception_control_photos_size_ck" CHECK ("reception_control_photos"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "reception_control_photos" ADD CONSTRAINT "reception_control_photos_control_id_reception_controls_id_fk" FOREIGN KEY ("control_id") REFERENCES "public"."reception_controls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reception_control_photos" ADD CONSTRAINT "reception_control_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reception_control_photos_org_idx" ON "reception_control_photos" USING btree ("organization_id");--> statement-breakpoint
CREATE TRIGGER reception_control_photos_immutable BEFORE UPDATE OR DELETE ON reception_control_photos
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER reception_control_photos_no_truncate BEFORE TRUNCATE ON reception_control_photos
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
