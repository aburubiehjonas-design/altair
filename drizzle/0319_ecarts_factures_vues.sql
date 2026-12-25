ALTER TABLE "purchase_orders" ADD COLUMN "supplier_gaps_ack_invoice" text;--> statement-breakpoint
-- C03-205 : une commande reçue reste figée, sauf la note « écarts vus et traités » (date, personne, facture vue). Le bouton
-- échouait sur toute commande reçue, c'est-à-dire sur tous les écarts de facture.
CREATE OR REPLACE FUNCTION altair_order_header_frozen() RETURNS trigger AS $$
DECLARE note text[] := ARRAY['supplier_gaps_ack_at', 'supplier_gaps_ack_by', 'supplier_gaps_ack_invoice'];
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'received' AND to_jsonb(NEW) - note = to_jsonb(OLD) - note THEN RETURN NEW; END IF;
  IF OLD.status IN ('received', 'cancelled') THEN RAISE EXCEPTION 'ALTAIR: bon de commande figé (%), modification interdite', OLD.status; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Écarts déjà marqués traités : on ne sait pas quelle facture avait été vue, ils restent traités.
UPDATE "purchase_orders" SET "supplier_gaps_ack_invoice" = 'toutes' WHERE "supplier_gaps_ack_at" IS NOT NULL AND "status" <> 'cancelled';
