-- v0.197 : retrait du mode « Démonstration » (bouton du super-administrateur). Les organisations de démonstration
-- qu'il avait créées (adresse « altair-demo-u-… », données fictives uniquement) deviennent inaccessibles : suspendues,
-- sessions renvoyées hors d'elles, accès retirés. Aucune donnée n'est effacée ici ; l'organisation de test de la CI
-- (« altair-demo ») n'est pas concernée.
UPDATE "organizations" SET "suspended_at" = now() WHERE "is_demo" = true AND "slug" LIKE 'altair-demo-u-%' AND "suspended_at" IS NULL;--> statement-breakpoint
UPDATE "sessions" SET "organization_id" = NULL WHERE "organization_id" IN (SELECT "id" FROM "organizations" WHERE "is_demo" = true AND "slug" LIKE 'altair-demo-u-%');--> statement-breakpoint
DELETE FROM "memberships" WHERE "organization_id" IN (SELECT "id" FROM "organizations" WHERE "is_demo" = true AND "slug" LIKE 'altair-demo-u-%');
