-- v0.390 : plan de maîtrise sanitaire (responsable, activité, eau, déchets, dernière validation du plan).
CREATE TABLE "haccp_pms_profiles" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"responsible_name" text,
	"on_site" boolean,
	"takeaway" boolean,
	"delivery" boolean,
	"water_source" text,
	"water_note" text,
	"waste_note" text,
	"validated_at" timestamp with time zone,
	"validated_by" uuid,
	"validated_by_name" text,
	"validated_fingerprint" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haccp_pms_profiles_water_ck" CHECK ("haccp_pms_profiles"."water_source" IS NULL OR "haccp_pms_profiles"."water_source" IN ('reseau_public', 'forage', 'autre'))
);
--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD CONSTRAINT "haccp_pms_profiles_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD CONSTRAINT "haccp_pms_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD CONSTRAINT "haccp_pms_profiles_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD CONSTRAINT "haccp_pms_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "haccp_pms_profiles_org_idx" ON "haccp_pms_profiles" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
