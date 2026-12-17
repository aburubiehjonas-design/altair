-- Gérants de groupe d'établissements (Admin ALTAIR) : Administrateur au lieu de Directeur (choix de Jonas du 17/12/2026).
-- Seuls les accès ouverts par un groupe (via_group) changent ; un accès donné par le restaurant lui-même n'est jamais touché.
UPDATE "memberships" SET "role" = 'admin' WHERE "via_group" = true AND "role" = 'director';
