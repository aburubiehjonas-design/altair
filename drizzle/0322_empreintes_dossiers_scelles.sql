CREATE TABLE "haccp_sealed_archives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"source_establishment_id" uuid NOT NULL,
	"establishment_name" text NOT NULL,
	"kind" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"verify_token" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer,
	"sealed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "haccp_sealed_archives" ADD CONSTRAINT "haccp_sealed_archives_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "haccp_sealed_archives_token_uq" ON "haccp_sealed_archives" USING btree ("verify_token");--> statement-breakpoint
CREATE INDEX "haccp_sealed_archives_org_idx" ON "haccp_sealed_archives" USING btree ("organization_id");--> statement-breakpoint
-- C01-265 : empreintes en ajout seul, comme les archives HACCP (la purge de l'organisation reste permise).
CREATE TRIGGER haccp_sealed_archives_append_only BEFORE UPDATE OR DELETE ON haccp_sealed_archives
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER haccp_sealed_archives_no_truncate BEFORE TRUNCATE ON haccp_sealed_archives
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
