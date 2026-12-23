-- Audit 360° du 23/12/2026, chantier 12 (v0.889) : envois de formulaire uniques sur toutes les copies du serveur (C12-001),
-- contrôle de la nuit du journal sans relire tout le journal pour chaque société (C12-005), recherche par action (C12-006).
-- Ajouts seulement : aucune donnée existante n'est modifiée.
CREATE TABLE "envois_uniques" (
	"cle" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"resultat" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "envois_uniques_user_id_cle_pk" PRIMARY KEY("user_id","cle")
);
--> statement-breakpoint
ALTER TABLE "envois_uniques" ADD CONSTRAINT "envois_uniques_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envois_uniques" ADD CONSTRAINT "envois_uniques_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envois_uniques_org_idx" ON "envois_uniques" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "envois_uniques_created_idx" ON "envois_uniques" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_unchained_idx" ON "audit_log" USING btree ("id") WHERE "audit_log"."chain_key" IS NULL OR "audit_log"."chain_seq" IS NULL OR "audit_log"."prev_hash" IS NULL OR "audit_log"."row_hash" IS NULL;--> statement-breakpoint
-- Isolation par organisation (ADR-180).
SELECT altair_enable_tenant_rls();
