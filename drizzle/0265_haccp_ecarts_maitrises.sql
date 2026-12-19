ALTER TABLE "haccp_corrective_actions" DROP CONSTRAINT "haccp_corrective_actions_source_ck";--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD COLUMN "immediate_action" text;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD COLUMN "proposed_action" text;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD COLUMN "proposed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD COLUMN "proposed_by" uuid;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD COLUMN "refusal_note" text;--> statement-breakpoint
ALTER TABLE "lab_visits" ADD COLUMN "result_correction_reason" text;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_proposal_ck" CHECK (("haccp_corrective_actions"."proposed_at" IS NULL) = ("haccp_corrective_actions"."proposed_action" IS NULL) AND ("haccp_corrective_actions"."proposed_at" IS NULL) = ("haccp_corrective_actions"."proposed_by" IS NULL));--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage', 'thermometre', 'reception', 'laboratoire'));--> statement-breakpoint
-- HX-01 (audit HACCP v0.610) : tant que l'écart est ouvert, seule la proposition (mesure immédiate, action, auteur, date) et le
-- motif de refus changent ; la clôture (responsable) reste définitive et complète. Rien n'est jamais supprimé.
CREATE OR REPLACE FUNCTION altair_corrective_action_guard() RETURNS trigger AS $$
DECLARE mutable text[] := ARRAY['action_taken', 'closed_at', 'closed_by', 'immediate_action', 'proposed_action', 'proposed_at', 'proposed_by', 'refusal_note'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: une action corrective HACCP n''est jamais supprimée'; END IF;
  IF OLD.closed_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: action corrective HACCP close, non modifiable'; END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable)
  THEN RAISE EXCEPTION 'ALTAIR: action corrective HACCP : seules la proposition et la clôture sont permises'; END IF;
  IF (NEW.closed_at IS NULL) <> (NEW.action_taken IS NULL) OR (NEW.closed_at IS NULL) <> (NEW.closed_by IS NULL)
  THEN RAISE EXCEPTION 'ALTAIR: clôture d''action corrective incomplète'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- HX-04 : un résultat de laboratoire déjà rendu ne change qu'avec un nouveau motif de correction.
CREATE OR REPLACE FUNCTION altair_lab_visit_guard() RETURNS trigger AS $$
DECLARE mutable text[] := ARRAY['result', 'result_note', 'result_correction_reason', 'cancelled_at', 'cancelled_by', 'cancel_reason'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: un passage du laboratoire n''est jamais supprimé (annulez-le avec un motif)'; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: passage annulé, non modifiable'; END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN RAISE EXCEPTION 'ALTAIR: passage du laboratoire non modifiable (résultat ou annulation seulement)'; END IF;
  IF NEW.cancelled_at IS NOT NULL AND NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: motif d''annulation obligatoire'; END IF;
  IF OLD.result <> 'en_attente' AND NEW.result IS DISTINCT FROM OLD.result
     AND (NEW.result_correction_reason IS NULL OR length(trim(NEW.result_correction_reason)) < 10
          OR NEW.result_correction_reason IS NOT DISTINCT FROM OLD.result_correction_reason)
  THEN RAISE EXCEPTION 'ALTAIR: résultat de laboratoire déjà rendu : motif de correction obligatoire'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_corrective_actions_proposed_by_fkx" ON "haccp_corrective_actions" (proposed_by);
