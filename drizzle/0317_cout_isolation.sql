-- Les deux fonctions d'isolation des comptes font une recherche par ligne. Au coût par défaut (100), la base les croyait
-- presque gratuites et les lançait sur les comptes de tous les restaurants avant de choisir (C12-064). Le droit ne change pas.
-- Pas plus haut : au-delà, une lecture ordinaire passerait le seuil de compilation (jit_above_cost).
ALTER FUNCTION "altair_tenant_user"(uuid) COST 1000;--> statement-breakpoint
ALTER FUNCTION "altair_tenant_member"(uuid) COST 1000;
