-- v0.793 : module Administratif. Liens contrôleur « administratif » avec les pièces choisies (`pieces`), type d'établissement
-- « Restauration rapide », et plusieurs fichiers possibles côte à côte pour une même pièce (lignes « serie_… »).
ALTER TABLE "establishments" DROP CONSTRAINT IF EXISTS "establishments_kind_ck";--> statement-breakpoint
ALTER TABLE "inspection_shares" DROP CONSTRAINT IF EXISTS "inspection_shares_scope_ck";--> statement-breakpoint
DROP INDEX IF EXISTS "business_documents_checklist_uq";--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD COLUMN "pieces" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "business_documents_checklist_uq" ON "business_documents" USING btree ("organization_id","establishment_id","checklist_code") WHERE "business_documents"."checklist_code" IS NOT NULL AND "business_documents"."checklist_code" NOT LIKE 'serie_%' AND "business_documents"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "establishments" ADD CONSTRAINT "establishments_kind_ck" CHECK ("establishments"."kind" IN ('restaurant', 'brasserie', 'rapide', 'cafe', 'bar', 'autre'));--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD CONSTRAINT "inspection_shares_scope_ck" CHECK ("inspection_shares"."scope" IN ('conformite', 'haccp', 'rh', 'administratif') AND ("inspection_shares"."scope" = 'conformite' OR ("inspection_shares"."period_from" IS NOT NULL AND "inspection_shares"."period_to" IS NOT NULL AND "inspection_shares"."period_from" <= "inspection_shares"."period_to")));
