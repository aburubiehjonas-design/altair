ALTER TABLE "haccp_day_settings" ADD COLUMN "witness_samples" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Les établissements qui ont déjà imprimé un plat témoin gardent l'option (H-17).
INSERT INTO "haccp_day_settings" ("establishment_id", "organization_id", "witness_samples")
SELECT DISTINCT "establishment_id", "organization_id", true FROM "kitchen_labels" WHERE "kind" = 'temoin'
ON CONFLICT ("establishment_id") DO UPDATE SET "witness_samples" = true;
