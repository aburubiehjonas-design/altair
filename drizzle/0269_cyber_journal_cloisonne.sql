-- Audit cyber v0.610 (CY-04) : le journal d'audit n'est plus lisible d'une organisation à l'autre sous le rôle altair_tenant.
-- Lecture : seulement les lignes de l'organisation liée à la requête. Écriture : celles de l'organisation liée ou sans
-- organisation (connexion, compte). Le rôle propriétaire (planificateur, console de la plateforme via withoutTenant,
-- fonctions altair_audit_chain / altair_audit_verify en SECURITY DEFINER) n'est pas concerné.
-- La table reste exclue de altair_enable_tenant_rls(), qui écrirait une politique sans les lignes sans organisation.
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "audit_log";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "audit_log" AS PERMISSIVE FOR ALL TO altair_tenant
  USING (organization_id = altair_current_org())
  WITH CHECK (organization_id IS NULL OR organization_id = altair_current_org());
