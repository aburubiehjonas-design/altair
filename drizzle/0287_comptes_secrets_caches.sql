-- Audit sécurité du 21/12/2026 (K-644) : sous le rôle de cloisonnement altair_tenant, la table users (sans RLS : un compte
-- appartient à plusieurs organisations) laissait lire les empreintes des mots de passe et les secrets TOTP de tous les comptes.
-- Seule une injection SQL dans une page d'un restaurant aurait pu s'en servir ; elle ne le peut plus.
-- altair_tenant garde la lecture de toutes les autres colonnes, et l'écriture (UPDATE/INSERT) de toute la table.
-- Le code lit les secrets sous le rôle propriétaire (withoutTenant), pour un compte précis (src/lib/db/user-columns.ts).
-- Une colonne ajoutée plus tard à users doit être rendue lisible : SELECT altair_grant_users_columns(); en fin de migration
-- (le test tests/integration/comptes-secrets.test.ts le vérifie).
CREATE OR REPLACE FUNCTION altair_grant_users_columns() RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  cols text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    RETURN;
  END IF;
  SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position) INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users'
     AND column_name NOT IN ('password_hash', 'totp_secret_enc');
  EXECUTE 'REVOKE SELECT ON public.users FROM altair_tenant';
  EXECUTE format('GRANT SELECT (%s) ON public.users TO altair_tenant', cols);
  EXECUTE 'REVOKE SELECT (password_hash, totp_secret_enc) ON public.users FROM altair_tenant';
END;
$$;
--> statement-breakpoint
SELECT altair_grant_users_columns();
--> statement-breakpoint
-- Même audit : la fonction qui efface les adresses IP du journal après 1 an (SECURITY DEFINER, appelée par la tâche de
-- conservation sous le rôle propriétaire) n'est plus exécutable par altair_tenant ni par PUBLIC.
REVOKE EXECUTE ON FUNCTION altair_audit_erase_ips(integer) FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION altair_audit_erase_ips(integer) FROM altair_tenant';
  END IF;
END $$;
