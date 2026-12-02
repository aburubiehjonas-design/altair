ALTER TABLE "haccp_corrective_actions" DROP CONSTRAINT "haccp_corrective_actions_source_ck";--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "allergens_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "allergens_verified_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_allergens_verified_by_users_id_fk" FOREIGN KEY ("allergens_verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage'));--> statement-breakpoint
-- Registres HACCP et pointages : non-altérabilité garantie par la base (jamais supprimés ; seules les transitions prévues).
CREATE OR REPLACE FUNCTION altair_corrective_action_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: une action corrective HACCP n''est jamais supprimée'; END IF;
  IF OLD.closed_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: action corrective HACCP close, non modifiable'; END IF;
  IF (to_jsonb(NEW) - 'action_taken' - 'closed_at' - 'closed_by') IS DISTINCT FROM (to_jsonb(OLD) - 'action_taken' - 'closed_at' - 'closed_by')
  THEN RAISE EXCEPTION 'ALTAIR: action corrective HACCP : seule la clôture est permise'; END IF;
  IF NEW.closed_at IS NULL OR NEW.action_taken IS NULL OR NEW.closed_by IS NULL THEN RAISE EXCEPTION 'ALTAIR: clôture d''action corrective incomplète'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER haccp_corrective_actions_guard BEFORE UPDATE OR DELETE ON haccp_corrective_actions
  FOR EACH ROW EXECUTE FUNCTION altair_corrective_action_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_pest_visit_guard() RETURNS trigger AS $$
DECLARE mutable text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason', 'sign_token_hash', 'sign_token_expires_at', 'corrective_action_id', 'contract_id'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: un passage du prestataire nuisibles n''est jamais supprimé'; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: passage annulé, non modifiable'; END IF;
  IF OLD.corrective_action_id IS NOT NULL AND NEW.corrective_action_id IS DISTINCT FROM OLD.corrective_action_id THEN RAISE EXCEPTION 'ALTAIR: passage signé, non modifiable'; END IF;
  IF OLD.signed_at IS NOT NULL AND (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable)
  THEN RAISE EXCEPTION 'ALTAIR: passage signé, non modifiable (annulez-le avec un motif)'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER pest_control_visits_guard BEFORE UPDATE OR DELETE ON pest_control_visits
  FOR EACH ROW EXECUTE FUNCTION altair_pest_visit_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_clock_event_guard() RETURNS trigger AS $$
DECLARE mutable text[] := ARRAY['status', 'cancel_reason', 'reviewed_by', 'reviewed_at'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALTAIR: un pointage n''est jamais supprimé (annulez-le avec un motif)'; END IF;
  IF OLD.status = 'annule' THEN RAISE EXCEPTION 'ALTAIR: pointage annulé, non modifiable'; END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN RAISE EXCEPTION 'ALTAIR: pointage non modifiable (validation ou annulation seulement)'; END IF;
  IF NEW.status = 'annule' AND NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: motif d''annulation obligatoire'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER clock_events_guard BEFORE UPDATE OR DELETE ON clock_events
  FOR EACH ROW EXECUTE FUNCTION altair_clock_event_guard();
