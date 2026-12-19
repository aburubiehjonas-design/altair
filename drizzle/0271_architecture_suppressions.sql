-- Audit d'architecture, suppressions validées par Jonas le 19/12/2026 (v0.629.2, ARC-15 et ARC-28).
-- deux-temps: la table supplier_order_reminders n'est plus lue ni écrite par aucune version depuis le retrait des relances (v0.588) ; les 5 index sont couverts par un index unique qui commence par les mêmes colonnes.
-- La table n'est supprimée que si elle est vide : sinon elle reste en place (message dans le journal) et sera traitée à part.
DO $$
BEGIN
  IF to_regclass('public.supplier_order_reminders') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "supplier_order_reminders" LIMIT 1) THEN
      RAISE NOTICE 'supplier_order_reminders contient des lignes : table conservée';
    ELSE
      DROP TABLE "supplier_order_reminders";
    END IF;
  END IF;
END $$;--> statement-breakpoint
-- Chaque index (organization_id) n'est retiré que si l'index unique (organization_id, id) posé par 0270 existe bien.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['companies', 'purchase_items', 'recipes', 'suppliers'] LOOP
    IF to_regclass('public.' || t || '_org_id_uq') IS NOT NULL THEN
      EXECUTE format('DROP INDEX IF EXISTS %I', t || '_org_idx');
    ELSE
      RAISE NOTICE '% : index unique absent, % conservé', t, t || '_org_idx';
    END IF;
  END LOOP;
END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "purchase_order_lines_order_idx";
