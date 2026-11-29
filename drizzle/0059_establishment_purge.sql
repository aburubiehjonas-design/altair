-- Suppression d'un établissement par le propriétaire (Administration).
-- Les gardes « ajout seul » (HACCP, pertes, inventaires validés, bons de commande figés, demandes d'avoir…) restent actives
-- en temps normal. Elles s'effacent uniquement dans la transaction de suppression d'un établissement, qui pose
-- set_config('altair.purge_establishment', '<id>', true) (valable pour cette seule transaction), et seulement pour les lignes
-- de cet établissement (ou les lignes sans colonne establishment_id rattachées à ses lignes : lignes de facture, etc.).
-- Le journal d'audit n'est jamais concerné : il reste en ajout seul, toujours.
CREATE OR REPLACE FUNCTION altair_purge_allows(r jsonb) RETURNS boolean AS $$
DECLARE target text := COALESCE(current_setting('altair.purge_establishment', true), '');
BEGIN
  IF target = '' OR r IS NULL THEN RETURN false; END IF;
  IF r ? 'establishment_id' THEN RETURN r->>'establishment_id' = target; END IF;
  RETURN true;
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_forbid_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME <> 'audit_log' AND TG_OP IN ('UPDATE', 'DELETE') AND altair_purge_allows(to_jsonb(OLD)) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ALTAIR: % interdit sur % (table en ajout seul)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_inventory_frozen() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  SELECT status INTO st FROM inventories WHERE id = COALESCE(NEW.inventory_id, OLD.inventory_id);
  IF st = 'validated' THEN RAISE EXCEPTION 'ALTAIR: inventaire validé, modification interdite'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_inventory_header_frozen() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.status = 'validated' THEN RAISE EXCEPTION 'ALTAIR: inventaire validé, modification interdite'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_loss_cancel_only() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: perte déjà annulée'; END IF;
  IF (NEW.establishment_id, NEW.item_id, NEW.loss_date, NEW.quantity, NEW.reason, NEW.unit_cost, NEW.value, NEW.created_by, NEW.organization_id)
     IS DISTINCT FROM (OLD.establishment_id, OLD.item_id, OLD.loss_date, OLD.quantity, OLD.reason, OLD.unit_cost, OLD.value, OLD.created_by, OLD.organization_id)
  THEN RAISE EXCEPTION 'ALTAIR: perte non modifiable, annulez-la'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_order_header_frozen() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF OLD.status IN ('received', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: bon de commande figé (%), modification interdite', OLD.status; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_order_lines_frozen() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  SELECT status INTO st FROM purchase_orders WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF st IN ('received', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: bon de commande figé, lignes non modifiables'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_credit_request_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.status IN ('refused', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: demande d''avoir figée (%)', OLD.status; END IF;
  IF NEW.total_ht <> OLD.total_ht OR NEW.supplier_id <> OLD.supplier_id OR NEW.establishment_id <> OLD.establishment_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'ALTAIR: montant, fournisseur, établissement et numéro d''une demande d''avoir sont figés';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_haccp_cancel_only() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP déjà annulé'; END IF;
  IF NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  IF (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
  THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_product_temp_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN NEW; END IF;
  IF OLD.status = 'en_cours' AND NEW.status = 'termine' AND OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NULL
     AND (to_jsonb(NEW) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'end_at' - 'end_temp' - 'status' - 'conform' - 'corrective_action' - 'completed_by' - 'comment')
  THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP déjà annulé'; END IF;
  IF NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  IF (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
  THEN RAISE EXCEPTION 'ALTAIR: enregistrement HACCP non modifiable, annulez-le avec un motif'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
