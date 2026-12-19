-- Audit admin AA-09 (v0.603) : plus aucun « responsable des achats de la plateforme » en dehors du super-administrateur.
-- La colonne reste (parcours de bout en bout de la CI, base de démonstration) mais ne donne plus la gestion de la Base Achats
-- et ne peut plus être donnée depuis l'administration.
UPDATE "users" SET "platform_purchasing" = false WHERE "platform_purchasing" = true AND "platform_admin" = false;
