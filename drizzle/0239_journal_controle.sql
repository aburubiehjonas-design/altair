CREATE TABLE "audit_chain_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ok" boolean NOT NULL,
	"lines" integer NOT NULL,
	"last_seq" bigint,
	"last_hash" text,
	"broken_seq" bigint,
	"reason" text,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "audit_chain_checks_ok_ck" CHECK ("audit_chain_checks"."ok" = ("audit_chain_checks"."reason" IS NULL)),
	CONSTRAINT "audit_chain_checks_lines_ck" CHECK ("audit_chain_checks"."lines" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_chain_checks" ADD CONSTRAINT "audit_chain_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_chain_checks_org_idx" ON "audit_chain_checks" USING btree ("organization_id","checked_at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("organization_id","entity_type","entity_id","created_at");--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : la nouvelle table porte organization_id.
SELECT altair_enable_tenant_rls();
