ALTER TABLE "organizations" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "platform_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_demo_or_test_ck" CHECK (NOT ("organizations"."is_demo" AND "organizations"."is_test"));--> statement-breakpoint
-- Société « TEST » et super-administrateur de la plateforme (décision du porteur, 29/11/2026).
-- Uniquement s'il existe exactement UNE organisation hors démonstration (celle créée à l'installation) : elle devient la
-- société de test « TEST », et ses propriétaires deviennent super-administrateurs. Sinon rien n'est modifié (simple NOTICE).
-- Boîte d'envoi de la plateforme : si la société TEST a une boîte Gmail connectée et testée (même règle que activeMailConfig)
-- et qu'aucune boîte n'est encore choisie, elle devient la boîte de la plateforme (platform_settings.mail_organization_id).
-- Rejouable sans effet : une seconde exécution réécrit les mêmes valeurs, sans nouvelle ligne de journal.
DO $$
DECLARE
  n integer;
  set_rows integer;
  org_id uuid;
  old_name text;
  was_test boolean;
BEGIN
  SELECT count(*) INTO n FROM "organizations" WHERE "is_demo" = false;
  IF n <> 1 THEN
    RAISE NOTICE 'Société TEST : % organisation(s) hors démonstration, aucune modification.', n;
    RETURN;
  END IF;
  SELECT "id", "name", "is_test" INTO org_id, old_name, was_test FROM "organizations" WHERE "is_demo" = false;
  IF EXISTS (SELECT 1 FROM "organizations" WHERE "id" = org_id AND "created_via" = 'inscription') THEN
    RAISE NOTICE 'Société TEST : la seule organisation vient de l''inscription publique, aucune modification.';
    RETURN;
  END IF;
  UPDATE "organizations" SET "name" = 'TEST', "is_test" = true WHERE "id" = org_id;
  UPDATE "users" SET "platform_admin" = true
    WHERE "id" IN (SELECT "user_id" FROM "memberships" WHERE "organization_id" = org_id AND "role" = 'owner');
  IF NOT was_test THEN
    INSERT INTO "audit_log" ("organization_id", "user_id", "action", "entity_type", "entity_id", "before", "after")
    VALUES (org_id, NULL, 'platform.test_organization', 'organization', org_id::text,
      jsonb_build_object('name', old_name, 'isTest', false),
      jsonb_build_object('name', 'TEST', 'isTest', true,
        'platformAdmins', (SELECT count(*) FROM "memberships" WHERE "organization_id" = org_id AND "role" = 'owner')));
  END IF;
  IF EXISTS (SELECT 1 FROM "integration_connections" c WHERE c."organization_id" = org_id AND c."provider" = 'gmail'
      AND c."establishment_id" IS NULL AND c."status" = 'connected' AND c."secret_enc" IS NOT NULL
      AND COALESCE(c."public_config"->>'address', '') <> '' AND COALESCE(c."public_config"->>'senderName', '') <> ''
      AND COALESCE(c."public_config"->>'appUrl', '') <> '') THEN
    INSERT INTO "platform_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
    UPDATE "platform_settings" SET "mail_organization_id" = org_id, "updated_at" = now()
      WHERE "id" = 1 AND "mail_organization_id" IS NULL;
    GET DIAGNOSTICS set_rows = ROW_COUNT;
    IF set_rows > 0 THEN
      INSERT INTO "audit_log" ("organization_id", "user_id", "action", "entity_type", "entity_id", "before", "after")
      VALUES (org_id, NULL, 'platform.mail_organization', 'platform_settings', '1',
        jsonb_build_object('mailOrganizationId', NULL), jsonb_build_object('mailOrganizationId', org_id::text, 'by', 'migration 0058'));
    END IF;
  END IF;
END $$;
