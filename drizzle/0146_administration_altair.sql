ALTER TABLE "organizations" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "impersonator_user_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_impersonator_user_id_users_id_fk" FOREIGN KEY ("impersonator_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Suppression d'un client par l'administrateur ALTAIR (/plateforme). Réglage de transaction altair.purge_organization :
-- les gardes « ajout seul » sont levées pour les seules lignes de CETTE organisation, pendant cette seule transaction.
-- Le journal d'audit n'est jamais concerné (altair_forbid_mutation l'exclut toujours) : la ligne de l'organisation reste.
CREATE OR REPLACE FUNCTION altair_purge_allows(r jsonb) RETURNS boolean AS $$
DECLARE
  target text := COALESCE(current_setting('altair.purge_establishment', true), '');
  org text := COALESCE(current_setting('altair.purge_organization', true), '');
BEGIN
  IF r IS NULL THEN RETURN false; END IF;
  IF org <> '' AND (NOT (r ? 'organization_id') OR (r->>'organization_id') = org) THEN RETURN true; END IF;
  IF target = '' THEN RETURN false; END IF;
  IF r ? 'establishment_id' THEN RETURN (r->>'establishment_id') = ANY (string_to_array(target, ',')); END IF;
  RETURN true;
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_purge_covers(a uuid, b uuid) RETURNS boolean AS $$
DECLARE
  target text := COALESCE(current_setting('altair.purge_establishment', true), '');
  org text := COALESCE(current_setting('altair.purge_organization', true), '');
BEGIN
  IF a IS NULL OR b IS NULL THEN RETURN false; END IF;
  IF org <> '' AND EXISTS (SELECT 1 FROM establishments WHERE id = a AND organization_id::text = org)
     AND EXISTS (SELECT 1 FROM establishments WHERE id = b AND organization_id::text = org) THEN RETURN true; END IF;
  IF target = '' THEN RETURN false; END IF;
  RETURN a::text = ANY (string_to_array(target, ',')) AND b::text = ANY (string_to_array(target, ','));
END;
$$ LANGUAGE plpgsql STABLE;
