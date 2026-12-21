-- v0.773 (audit sécurité, tour 1, K-703) : sous le rôle de cloisonnement `altair_tenant`, les comptes (`users`), les
-- appartenances (`memberships`) n'étaient pas cloisonnés : une injection SQL (aucune connue) aurait lu les e-mails, noms
-- et appartenances de tous les restaurants (le journal `audit_log` l'est depuis la migration 0269). Désormais :
--   memberships : lignes de l'organisation liée + autres appartenances de ses propres membres (sélecteur d'établissement,
--                 groupes) ; écriture seulement dans l'organisation liée ;
--   users       : seulement les comptes membres de l'organisation liée, ou sans aucune appartenance (création d'un
--                 membre : la ligne est relue avant que son appartenance existe) ;
-- Le compte de l'application (BYPASSRLS) et le propriétaire ne sont pas concernés : planificateur, connexion,
-- inscription et pages publiques fonctionnent comme avant.
CREATE OR REPLACE FUNCTION altair_tenant_member(uid uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = uid AND m.organization_id = altair_current_org())
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION altair_tenant_member(uuid) FROM PUBLIC;
--> statement-breakpoint
-- Compte visible : membre de l'organisation liée, ou compte encore sans aucune appartenance (création d'un membre :
-- `INSERT … RETURNING` doit relire la ligne avant que l'appartenance existe).
CREATE OR REPLACE FUNCTION altair_tenant_user(uid uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = uid AND m.organization_id = altair_current_org())
      OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = uid)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION altair_tenant_user(uuid) FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    GRANT EXECUTE ON FUNCTION altair_tenant_member(uuid) TO altair_tenant;
    GRANT EXECUTE ON FUNCTION altair_tenant_user(uuid) TO altair_tenant;
    -- memberships
    ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_read ON memberships;
    DROP POLICY IF EXISTS tenant_write ON memberships;
    DROP POLICY IF EXISTS tenant_update ON memberships;
    DROP POLICY IF EXISTS tenant_delete ON memberships;
    CREATE POLICY tenant_read ON memberships FOR SELECT TO altair_tenant
      USING (organization_id = altair_current_org() OR altair_tenant_member(user_id));
    CREATE POLICY tenant_write ON memberships FOR INSERT TO altair_tenant
      WITH CHECK (organization_id = altair_current_org());
    CREATE POLICY tenant_update ON memberships FOR UPDATE TO altair_tenant
      USING (organization_id = altair_current_org()) WITH CHECK (organization_id = altair_current_org());
    CREATE POLICY tenant_delete ON memberships FOR DELETE TO altair_tenant
      USING (organization_id = altair_current_org());
    -- users
    ALTER TABLE users ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_read ON users;
    DROP POLICY IF EXISTS tenant_write ON users;
    DROP POLICY IF EXISTS tenant_update ON users;
    DROP POLICY IF EXISTS tenant_delete ON users;
    CREATE POLICY tenant_read ON users FOR SELECT TO altair_tenant USING (altair_tenant_user(id));
    CREATE POLICY tenant_write ON users FOR INSERT TO altair_tenant WITH CHECK (true);
    CREATE POLICY tenant_update ON users FOR UPDATE TO altair_tenant
      USING (altair_tenant_user(id)) WITH CHECK (true);
    CREATE POLICY tenant_delete ON users FOR DELETE TO altair_tenant USING (altair_tenant_user(id));
  END IF;
END $$;
