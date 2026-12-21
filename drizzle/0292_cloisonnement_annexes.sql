-- v0.774 (audit sécurité, tour 2) : tables sans `organization_id` encore lisibles d'un restaurant à l'autre sous le rôle de
-- cloisonnement `altair_tenant` (une injection SQL, aucune connue, aurait suffi) :
--   price_list_inboxes / price_list_mails : adresse secrète de réception et contenu des mercuriales reçues par e-mail ;
--   organizations : noms et réglages de tous les restaurants ;
--   membership_establishments : établissements de chaque membre ;
--   known_devices, mfa_challenges, recovery_codes, logbook_reads, feedback_votes : traces liées à un compte.
-- Chaque politique s'appuie sur une table déjà cloisonnée (establishments, memberships) ou sur `altair_tenant_member`
-- (migration 0291). Le compte de l'application (BYPASSRLS) et le propriétaire ne sont pas concernés.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    -- Mercuriales reçues par e-mail : boîte d'un établissement visible, ou d'un groupe qui contient un établissement visible.
    ALTER TABLE price_list_inboxes ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON price_list_inboxes;
    CREATE POLICY tenant_scope ON price_list_inboxes FOR ALL TO altair_tenant
      USING (
        (establishment_id IS NOT NULL AND EXISTS (SELECT 1 FROM establishments e WHERE e.id = price_list_inboxes.establishment_id))
        OR (group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM establishment_group_establishments ge JOIN establishments e ON e.id = ge.establishment_id
           WHERE ge.group_id = price_list_inboxes.group_id))
      )
      WITH CHECK (
        (establishment_id IS NOT NULL AND EXISTS (SELECT 1 FROM establishments e WHERE e.id = price_list_inboxes.establishment_id))
        OR (group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM establishment_group_establishments ge JOIN establishments e ON e.id = ge.establishment_id
           WHERE ge.group_id = price_list_inboxes.group_id))
      );
    ALTER TABLE price_list_mails ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON price_list_mails;
    CREATE POLICY tenant_scope ON price_list_mails FOR ALL TO altair_tenant
      USING (EXISTS (SELECT 1 FROM price_list_inboxes i WHERE i.id = price_list_mails.inbox_id))
      WITH CHECK (EXISTS (SELECT 1 FROM price_list_inboxes i WHERE i.id = price_list_mails.inbox_id));
    -- Restaurants : le sien, et ceux où un de ses membres a aussi une place (sélecteur d'établissement, groupes).
    ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_read ON organizations;
    DROP POLICY IF EXISTS tenant_update ON organizations;
    CREATE POLICY tenant_read ON organizations FOR SELECT TO altair_tenant
      USING (id = altair_current_org() OR EXISTS (SELECT 1 FROM memberships m WHERE m.organization_id = organizations.id));
    CREATE POLICY tenant_update ON organizations FOR UPDATE TO altair_tenant
      USING (id = altair_current_org()) WITH CHECK (id = altair_current_org());
    -- Établissements d'un membre : suivent l'appartenance (memberships, migration 0291).
    ALTER TABLE membership_establishments ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON membership_establishments;
    CREATE POLICY tenant_scope ON membership_establishments FOR ALL TO altair_tenant
      USING (EXISTS (SELECT 1 FROM memberships m WHERE m.id = membership_establishments.membership_id))
      WITH CHECK (EXISTS (SELECT 1 FROM memberships m WHERE m.id = membership_establishments.membership_id
                           AND m.organization_id = altair_current_org()));
    -- Traces d'un compte : seulement les comptes membres de l'organisation liée.
    ALTER TABLE known_devices ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON known_devices;
    CREATE POLICY tenant_scope ON known_devices FOR ALL TO altair_tenant
      USING (altair_tenant_member(user_id)) WITH CHECK (altair_tenant_member(user_id));
    ALTER TABLE mfa_challenges ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON mfa_challenges;
    CREATE POLICY tenant_scope ON mfa_challenges FOR ALL TO altair_tenant
      USING (altair_tenant_member(user_id)) WITH CHECK (altair_tenant_member(user_id));
    ALTER TABLE recovery_codes ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON recovery_codes;
    CREATE POLICY tenant_scope ON recovery_codes FOR ALL TO altair_tenant
      USING (altair_tenant_member(user_id)) WITH CHECK (altair_tenant_member(user_id));
    ALTER TABLE logbook_reads ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON logbook_reads;
    CREATE POLICY tenant_scope ON logbook_reads FOR ALL TO altair_tenant
      USING (altair_tenant_member(user_id)) WITH CHECK (altair_tenant_member(user_id));
    ALTER TABLE feedback_votes ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_scope ON feedback_votes;
    CREATE POLICY tenant_scope ON feedback_votes FOR ALL TO altair_tenant
      USING (altair_tenant_member(user_id)) WITH CHECK (altair_tenant_member(user_id));
  END IF;
END $$;
