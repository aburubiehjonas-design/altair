-- Journal d'audit : contexte de chaque événement (TRA-003). Colonnes ajoutées vides : les lignes existantes ne changent pas.
-- Index créé sans CONCURRENTLY (le migrateur travaille dans une transaction ; journal de quelques milliers de lignes),
-- avec un délai d'attente de verrou court pour ne jamais bloquer l'application (politique d'index : RUNBOOK).
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "establishment_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "user_agent" text;--> statement-breakpoint
CREATE INDEX "audit_org_est_idx" ON "audit_log" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
-- Empreinte : les nouveaux champs entrent dans le calcul, chacun préfixé de son nom. concat_ws ignore les valeurs NULL et
-- « préfixe || NULL » vaut NULL : une ligne sans ces champs (toutes les lignes antérieures) garde exactement son empreinte.
CREATE OR REPLACE FUNCTION altair_audit_row_hash(prev text, k text, seq bigint, r audit_log) RETURNS text AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', prev, k, seq::text, r.id::text, COALESCE(r.organization_id::text, ''), COALESCE(r.user_id::text, ''),
    r.action, r.entity_type, COALESCE(r.entity_id, ''), COALESCE(r.before::text, ''), COALESCE(r.after::text, ''), COALESCE(r.ip, ''),
    to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    'etablissement=' || r.establishment_id::text, 'motif=' || r.reason, 'canal=' || r.source, 'navigateur=' || r.user_agent), 'UTF8')), 'hex');
$$ LANGUAGE sql IMMUTABLE;
