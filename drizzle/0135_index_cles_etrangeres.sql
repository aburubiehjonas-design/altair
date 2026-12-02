-- TEC-011 : index des clés étrangères vers les tables de structure (organisations, établissements, sociétés, salariés,
-- fournisseurs, articles, clients, réservations, fiches techniques…). Sans eux, supprimer un établissement ou une organisation
-- (ON DELETE) et filtrer par organisation (RLS) parcourent chaque table en entier.
-- Les colonnes « créé par » (vers users) restent sans index : la suppression d'un compte est rare et ces colonnes ne sont
-- jamais filtrées. Tables encore petites (un restaurant pilote) : création simple, dans la transaction de migration.
-- Plus tard, sur de gros volumes, préférer CREATE INDEX CONCURRENTLY hors transaction (RUNBOOK.md).
-- Attente de verrou bornée : si une table est occupée, la migration échoue en 10 s (déploiement annulé, ancienne version
-- conservée) au lieu de bloquer les écritures du restaurant derrière elle. Rétabli à la fin.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
DO $$
DECLARE
  r record;
  idx text;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
      AND c.confrelid::regclass::text <> 'users'
      AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1] AND i.indpred IS NULL)
    ORDER BY 1, 2
  LOOP
    idx := left(r.tbl || '_' || r.col, 56) || '_fk_idx';
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (%I)', idx, r.tbl, r.col);
  END LOOP;
END $$;
--> statement-breakpoint
SET LOCAL lock_timeout = DEFAULT;
