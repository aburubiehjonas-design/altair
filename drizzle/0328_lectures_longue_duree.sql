-- Lectures qui restent rapides avec des années d'historique (C12-341, C12-343). Index seulement : aucune donnée changée.
-- Retour arrière : DROP INDEX des quatre premiers, puis CREATE INDEX "purchase_order_lines_organization_id_fk_idx" ON "purchase_order_lines" ("organization_id").
CREATE INDEX "audit_log_author_idx" ON "audit_log" USING btree ("organization_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_orders_received_idx" ON "purchase_orders" USING btree ("organization_id","establishment_id","received_date");--> statement-breakpoint
CREATE INDEX "trace_labels_dlc_idx" ON "trace_labels" USING btree ("organization_id","establishment_id","dlc");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_org_order_idx" ON "purchase_order_lines" USING btree ("organization_id","order_id");--> statement-breakpoint
-- Remplacé par le précédent, qui commence aussi par la société. Seul, il faisait relire toutes les lignes du restaurant.
DROP INDEX IF EXISTS "purchase_order_lines_organization_id_fk_idx";
