-- Audit 360° du 23/12/2026, chantier 12 (C12-013, trouvé par le contre-audit) : suite des migrations 0270 et 0305.
-- Quand la clé simple vide la colonne à la suppression du parent (SET NULL), la clé « même restaurant » en NO ACTION ne passait
-- que si PostgreSQL exécutait la clé simple d'abord. Cet ordre suit l'ordre de création, et une sauvegarde restaurée recrée les
-- clés par ordre de nom : la suppression du parent était alors refusée. La clé composée vide maintenant la même colonne (et
-- jamais organization_id) : l'ordre n'a plus d'effet. Aucune donnée modifiée.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT o.conname AS nom, o.conrelid::regclass AS enfant, o.confrelid::regclass AS parent, a.attname AS colonne
    FROM pg_constraint o
    JOIN pg_constraint s ON s.contype = 'f' AND s.conrelid = o.conrelid AND s.confrelid = o.confrelid
      AND cardinality(s.conkey) = 1 AND s.conkey <@ o.conkey AND s.confdeltype = 'n'
    JOIN pg_attribute a ON a.attrelid = s.conrelid AND a.attnum = s.conkey[1]
    WHERE o.contype = 'f' AND o.confdeltype = 'a' AND o.conname LIKE '%\_org\_fk'
    ORDER BY 1
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I) REFERENCES %s (organization_id, id) ON DELETE SET NULL (%I)',
      r.enfant, r.nom, r.nom, r.colonne, r.parent, r.colonne);
  END LOOP;
END $$;
