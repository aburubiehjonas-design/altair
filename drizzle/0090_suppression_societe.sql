-- Suppression d'une société par le propriétaire (Administration, v1.0).
-- La société est effacée avec TOUS ses établissements dans une seule transaction. Le réglage de transaction
-- altair.purge_establishment accepte désormais une LISTE d'identifiants séparés par des virgules (avant : un seul).
-- Les gardes « ajout seul » restent levées uniquement pour les lignes de ces établissements (et les lignes sans colonne
-- establishment_id rattachées à leurs lignes), pendant cette seule transaction. Le journal d'audit n'est jamais concerné.
CREATE OR REPLACE FUNCTION altair_purge_allows(r jsonb) RETURNS boolean AS $$
DECLARE target text := COALESCE(current_setting('altair.purge_establishment', true), '');
BEGIN
  IF target = '' OR r IS NULL THEN RETURN false; END IF;
  IF r ? 'establishment_id' THEN RETURN (r->>'establishment_id') = ANY (string_to_array(target, ',')); END IF;
  RETURN true;
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
-- Transferts de stock entre deux établissements effacés ENSEMBLE (même société) : effaçables dans cette transaction.
-- Un transfert dont un seul des deux établissements est effacé reste interdit (le service refuse d'ailleurs la suppression).
CREATE OR REPLACE FUNCTION altair_purge_covers(a uuid, b uuid) RETURNS boolean AS $$
DECLARE target text := COALESCE(current_setting('altair.purge_establishment', true), '');
BEGIN
  IF target = '' OR a IS NULL OR b IS NULL THEN RETURN false; END IF;
  RETURN a::text = ANY (string_to_array(target, ',')) AND b::text = ANY (string_to_array(target, ','));
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_stock_transfer_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'ALTAIR: UPDATE interdit sur stock_transfer_lines (transfert figé)'; END IF;
  IF EXISTS (SELECT 1 FROM stock_transfers t WHERE t.id = OLD.transfer_id AND altair_purge_covers(t.from_establishment_id, t.to_establishment_id)) THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM stock_transfers WHERE id = OLD.transfer_id) AND EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id) THEN RAISE EXCEPTION 'ALTAIR: DELETE interdit sur stock_transfer_lines (transfert figé)'; END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_stock_transfer_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF altair_purge_covers(OLD.from_establishment_id, OLD.to_establishment_id) THEN RETURN OLD; END IF;
    IF EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id) THEN RAISE EXCEPTION 'ALTAIR: DELETE interdit sur stock_transfers (annuler avec un motif)'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: transfert déjà annulé'; END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.from_establishment_id <> OLD.from_establishment_id OR NEW.to_establishment_id <> OLD.to_establishment_id
     OR NEW.number <> OLD.number OR NEW.transfer_date <> OLD.transfer_date OR NEW.total_value <> OLD.total_value OR NEW.created_by <> OLD.created_by
     OR NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN
    RAISE EXCEPTION 'ALTAIR: transfert figé (seule l''annulation avec motif est permise)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
