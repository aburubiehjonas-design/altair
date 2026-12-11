ALTER TABLE "employees" ADD COLUMN "work_permits" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- Reprise de l'ancien titre unique (type, numéro, fin de validité) comme première autorisation de travail.
UPDATE "employees" SET "work_permits" = jsonb_build_array(jsonb_build_object(
  'type', "work_permit_type", 'number', "work_permit_number", 'validFrom', NULL, 'expiry', "work_permit_expiry"::text,
  'authorizationDate', NULL, 'pending', false))
WHERE "work_permit_type" IS NOT NULL OR "work_permit_number" IS NOT NULL OR "work_permit_expiry" IS NOT NULL;
