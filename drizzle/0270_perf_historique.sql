-- Audit performance v0.610, lot 1 « Historique sans lenteur » (PERF-02) : les totaux de caisse (Bénéfice, Pré-bilan,
-- Mon argent, Clients) se lisent dans l'index seul. Les colonnes INCLUDE sont celles de listSalesTotals ; la clé reste
-- celle de l'ancien index de période, qu'il remplace (mêmes recherches par organisation, établissement et jour).
-- Mesuré sur une base de 3 ans (20 restaurants, 2,9 M lignes) : une année d'un restaurant 2,2 s à froid → 27 ms.
DROP INDEX IF EXISTS "sales_entries_period_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_entries_totals_idx" ON "sales_entries" USING btree ("organization_id","establishment_id","business_date") INCLUDE ("amount_ht","amount_ttc","covers","data_status","batch_id","channel","payment_method","id");
