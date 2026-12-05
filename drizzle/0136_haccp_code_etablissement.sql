CREATE TABLE "haccp_access_codes" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"pin_hash" text NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_access_codes_failed_ck" CHECK ("haccp_access_codes"."failed_attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD COLUMN "service_user_id" uuid;--> statement-breakpoint
ALTER TABLE "haccp_access_codes" ADD CONSTRAINT "haccp_access_codes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_access_codes" ADD CONSTRAINT "haccp_access_codes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_access_codes" ADD CONSTRAINT "haccp_access_codes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "haccp_access_codes_org_idx" ON "haccp_access_codes" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_service_user_id_users_id_fk" FOREIGN KEY ("service_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
