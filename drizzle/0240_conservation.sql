CREATE TABLE "retention_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_holds_reason_ck" CHECK (length(btrim("retention_holds"."reason")) BETWEEN 3 AND 500),
	CONSTRAINT "retention_holds_rule_key_ck" CHECK ("retention_holds"."rule_key" IN ('salarie_identite', 'salarie_banque', 'pointages', 'signatures', 'candidats', 'clients', 'prospects', 'devis_acceptes', 'devis_autres', 'reservations', 'liste_attente', 'marketing', 'telechargements'))
);
--> statement-breakpoint
CREATE TABLE "retention_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"first_notice_at" timestamp with time zone,
	"last_notice_at" timestamp with time zone,
	"last_notice_count" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_applied" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_states_rule_key_ck" CHECK ("retention_states"."rule_key" IN ('salarie_identite', 'salarie_banque', 'pointages', 'signatures', 'candidats', 'clients', 'prospects', 'devis_acceptes', 'devis_autres', 'reservations', 'liste_attente', 'marketing', 'telechargements'))
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "anonymized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retention_holds" ADD CONSTRAINT "retention_holds_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_holds" ADD CONSTRAINT "retention_holds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_states" ADD CONSTRAINT "retention_states_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "retention_holds_uq" ON "retention_holds" USING btree ("organization_id","rule_key","entity_id");--> statement-breakpoint
CREATE INDEX "retention_holds_created_by_idx" ON "retention_holds" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "retention_states_uq" ON "retention_states" USING btree ("organization_id","rule_key");--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : les nouvelles tables portent organization_id.
SELECT altair_enable_tenant_rls();
