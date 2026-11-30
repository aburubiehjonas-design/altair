CREATE TABLE "duerp_risks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"hazard" text NOT NULL,
	"situation" text NOT NULL,
	"existing_measures" text,
	"gravity" integer,
	"probability" integer,
	"planned_action" text,
	"action_owner" text,
	"action_due" date,
	"action_status" text,
	"from_template" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "duerp_risks_scale_ck" CHECK (("duerp_risks"."gravity" IS NULL OR "duerp_risks"."gravity" BETWEEN 1 AND 4) AND ("duerp_risks"."probability" IS NULL OR "duerp_risks"."probability" BETWEEN 1 AND 4)),
	CONSTRAINT "duerp_risks_action_ck" CHECK ("duerp_risks"."action_status" IS NULL OR ("duerp_risks"."action_status" IN ('a_faire', 'en_cours', 'faite') AND "duerp_risks"."planned_action" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "duerp_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"headcount" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "duerp_units_headcount_ck" CHECK ("duerp_units"."headcount" IS NULL OR "duerp_units"."headcount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "duerp_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"note" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"published_by" uuid,
	"published_by_name" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "duerp_risks" ADD CONSTRAINT "duerp_risks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_risks" ADD CONSTRAINT "duerp_risks_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_risks" ADD CONSTRAINT "duerp_risks_unit_id_duerp_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."duerp_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_units" ADD CONSTRAINT "duerp_units_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_units" ADD CONSTRAINT "duerp_units_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_versions" ADD CONSTRAINT "duerp_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duerp_versions" ADD CONSTRAINT "duerp_versions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "duerp_risks_unit_idx" ON "duerp_risks" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "duerp_risks_est_idx" ON "duerp_risks" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "duerp_units_est_idx" ON "duerp_units" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "duerp_units_name_uq" ON "duerp_units" USING btree ("establishment_id",lower("name")) WHERE "duerp_units"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "duerp_versions_no_uq" ON "duerp_versions" USING btree ("establishment_id","version_no");--> statement-breakpoint
CREATE INDEX "duerp_versions_org_idx" ON "duerp_versions" USING btree ("organization_id");--> statement-breakpoint
-- Versions publiées du DUERP : ajout seul (effacées seulement avec leur établissement, réglage altair.purge_establishment).
CREATE TRIGGER duerp_versions_append_only BEFORE UPDATE OR DELETE ON duerp_versions
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
