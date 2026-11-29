ALTER TABLE "users" ADD COLUMN "created_by_organization_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_organization_id_organizations_id_fk" FOREIGN KEY ("created_by_organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Comptes existants : l'organisation de leur plus ancienne appartenance (celle qui les a créés).
UPDATE "users" u SET "created_by_organization_id" = (SELECT m."organization_id" FROM "memberships" m WHERE m."user_id" = u."id" ORDER BY m."created_at", m."id" LIMIT 1) WHERE u."created_by_organization_id" IS NULL;--> statement-breakpoint
-- Comptes sans appartenance (accès retiré) : l'organisation dont le journal montre la création du compte.
UPDATE "users" u SET "created_by_organization_id" = (SELECT a."organization_id" FROM "audit_log" a JOIN "organizations" o ON o."id" = a."organization_id"
  WHERE a."action" IN ('member.invite', 'employee.access_grant') AND a."after"->>'userId' = u."id"::text AND a."after"->>'created' = 'true' ORDER BY a."created_at" LIMIT 1)
  WHERE u."created_by_organization_id" IS NULL;
