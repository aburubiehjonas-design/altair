-- C12-352 : chaque migration qui crée une table appelle altair_enable_tenant_rls(). Elle reposait la règle d'isolation sur
-- TOUTES les tables des restaurants, donc les fermait toutes jusqu'à la fin de la migration.
-- Elle ne touche plus que les tables où la règle manque. Même règle, mêmes exceptions. Aucune donnée modifiée.
-- Une règle modifiée à la main est signalée par le contrôle de nuit de la base (db-guard.ts).
-- Retour arrière : reprendre la fonction de la migration 0121.
CREATE OR REPLACE FUNCTION altair_enable_tenant_rls() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  t text;
  n integer := 0;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
    WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND c.relname NOT IN ('memberships', 'sessions', 'audit_log', 'account_invites')
      AND NOT (c.relrowsecurity
        AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_isolation'))
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON public.%I AS PERMISSIVE FOR ALL TO altair_tenant USING (organization_id = altair_current_org()) WITH CHECK (organization_id = altair_current_org())', t);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
