-- Photos d'étiquettes HACCP gardées 6 mois puis effacées (choix de Jonas, 13/12/2026, test de charge 18 restaurants).
-- Le texte de traçabilité (produit, lot, DLC, fournisseur, qui, quand) reste dans trace_labels ; seule l'image part.
-- La règle « jamais modifiée ni effacée » reste vraie pendant 6 mois ; ensuite seul l'effacement de la ligne est permis.
CREATE OR REPLACE FUNCTION altair_trace_photo_guard() RETURNS trigger AS $$
BEGIN
  IF altair_purge_allows(to_jsonb(OLD)) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' AND OLD.created_at < now() - interval '6 months' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL AND NEW.removed_by IS NOT NULL
     AND (to_jsonb(NEW) - 'removed_at' - 'removed_by') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'removed_at' - 'removed_by')
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'ALTAIR: % interdit sur % (seul le retrait d''une photo, ou son effacement après 6 mois, est possible)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trace_label_photos_guard ON trace_label_photos;
--> statement-breakpoint
CREATE TRIGGER trace_label_photos_guard BEFORE UPDATE OR DELETE ON trace_label_photos
  FOR EACH ROW EXECUTE FUNCTION altair_trace_photo_guard();
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trace_label_photos_created_idx" ON "trace_label_photos" USING btree ("created_at");
