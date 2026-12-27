-- K-773 (audit 360°, chantier 13, tour 100) : sous le rôle d'isolation `altair_tenant`, les sessions (adresse IP, appareil)
-- et les liens d'invitation étaient encore lisibles d'un restaurant à l'autre en cas d'injection SQL (aucune connue).
-- Visibles désormais : les lignes de l'organisation liée, et celles d'un compte que `users` laisse déjà voir (membre de
-- l'organisation, ou compte sans aucune appartenance ; `altair_tenant_user`, migration 0291).
-- Le compte de l'application (BYPASSRLS) et le propriétaire ne sont pas concernés : connexion, inscription, mot de passe
-- oublié, assistance et planificateur fonctionnent comme avant.
-- Retour arrière : ALTER TABLE sessions DISABLE ROW LEVEL SECURITY ; idem account_invites. Aucune donnée n'est modifiée.
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    FOREACH t IN ARRAY ARRAY['sessions', 'account_invites'] LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS tenant_scope ON %I', t);
      EXECUTE format('CREATE POLICY tenant_scope ON %I FOR ALL TO altair_tenant '
        'USING (organization_id = altair_current_org() OR altair_tenant_user(user_id)) '
        'WITH CHECK (organization_id = altair_current_org() OR altair_tenant_user(user_id))', t);
    END LOOP;
  END IF;
END $$;
