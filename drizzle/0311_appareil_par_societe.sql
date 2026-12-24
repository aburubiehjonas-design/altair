-- Audit 360° du 23/12/2026, chantier 16, lot 2 (K-901) : un même téléphone peut être rattaché à chaque société de la personne.
-- Index seulement : aucune donnée modifiée, aucune table créée.
DROP INDEX "push_subscriptions_endpoint_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscriptions_org_endpoint_uq" ON "push_subscriptions" USING btree ("organization_id","endpoint");--> statement-breakpoint
CREATE INDEX "push_subscriptions_endpoint_idx" ON "push_subscriptions" USING btree ("endpoint");