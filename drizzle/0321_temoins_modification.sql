-- Témoins de modification (audit vitesse 360°, tour 29) : savoir si un historique a changé sans le relire.
CREATE TABLE "change_marks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "change_marks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"organization_id" uuid NOT NULL,
	"source" text NOT NULL,
	"scope" uuid,
	"day_from" date,
	"day_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "change_marks_idx" ON "change_marks" USING btree ("organization_id","source","scope","id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();--> statement-breakpoint
-- Arguments : colonne de portée (vide : toute l'organisation) et jour de la ligne (vide : sans jour), en SQL. Une ligne par
-- organisation et par portée touchées, une fois par instruction, avec les jours extrêmes ; les lignes sans jour ont la leur.
-- Un seul ajout, jamais de mise à jour : deux écritures en même temps ne s'attendent pas. L'écriture annulée emporte son témoin.
CREATE FUNCTION altair_mark_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  colonnes text := format('organization_id, %s AS scope, %s AS jour',
    coalesce(nullif(TG_ARGV[0], ''), 'NULL::uuid'), coalesce(nullif(TG_ARGV[1], ''), 'NULL::date'));
  lignes text := CASE TG_OP
    WHEN 'INSERT' THEN format('SELECT %s FROM new_rows', colonnes)
    WHEN 'DELETE' THEN format('SELECT %s FROM old_rows', colonnes)
    ELSE format('SELECT %1$s FROM new_rows UNION ALL SELECT %1$s FROM old_rows', colonnes)
  END;
BEGIN
  EXECUTE format('INSERT INTO public.change_marks (organization_id, source, scope, day_from, day_to)
    SELECT organization_id, %L, scope, min(jour), max(jour) FROM (%s) x GROUP BY organization_id, scope, jour IS NULL',
    TG_TABLE_NAME, lignes);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER shifts_mark_insert AFTER INSERT ON "shifts" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER shifts_mark_update AFTER UPDATE ON "shifts" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER shifts_mark_delete AFTER DELETE ON "shifts" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER clock_events_mark_insert AFTER INSERT ON "clock_events" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'day');--> statement-breakpoint
CREATE TRIGGER clock_events_mark_update AFTER UPDATE ON "clock_events" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'day');--> statement-breakpoint
CREATE TRIGGER clock_events_mark_delete AFTER DELETE ON "clock_events" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'day');--> statement-breakpoint
CREATE TRIGGER planning_absences_mark_insert AFTER INSERT ON "planning_absences" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER planning_absences_mark_update AFTER UPDATE ON "planning_absences" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER planning_absences_mark_delete AFTER DELETE ON "planning_absences" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('employee_id', 'date');--> statement-breakpoint
CREATE TRIGGER sales_entries_mark_insert AFTER INSERT ON "sales_entries" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'business_date');--> statement-breakpoint
CREATE TRIGGER sales_entries_mark_update AFTER UPDATE ON "sales_entries" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'business_date');--> statement-breakpoint
CREATE TRIGGER sales_entries_mark_delete AFTER DELETE ON "sales_entries" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'business_date');--> statement-breakpoint
CREATE TRIGGER purchase_orders_mark_insert AFTER INSERT ON "purchase_orders" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'CASE WHEN status = ''received'' THEN coalesce(received_date, expected_date) END');--> statement-breakpoint
CREATE TRIGGER purchase_orders_mark_update AFTER UPDATE ON "purchase_orders" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'CASE WHEN status = ''received'' THEN coalesce(received_date, expected_date) END');--> statement-breakpoint
CREATE TRIGGER purchase_orders_mark_delete AFTER DELETE ON "purchase_orders" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('establishment_id', 'CASE WHEN status = ''received'' THEN coalesce(received_date, expected_date) END');--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_mark_insert AFTER INSERT ON "purchase_order_lines" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_mark_update AFTER UPDATE ON "purchase_order_lines" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_mark_delete AFTER DELETE ON "purchase_order_lines" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER purchase_invoices_mark_insert AFTER INSERT ON "purchase_invoices" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('', 'invoice_date');--> statement-breakpoint
CREATE TRIGGER purchase_invoices_mark_update AFTER UPDATE ON "purchase_invoices" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('', 'invoice_date');--> statement-breakpoint
CREATE TRIGGER purchase_invoices_mark_delete AFTER DELETE ON "purchase_invoices" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change('', 'invoice_date');--> statement-breakpoint
CREATE TRIGGER purchase_invoice_lines_mark_insert AFTER INSERT ON "purchase_invoice_lines" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER purchase_invoice_lines_mark_update AFTER UPDATE ON "purchase_invoice_lines" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER purchase_invoice_lines_mark_delete AFTER DELETE ON "purchase_invoice_lines" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER suppliers_mark_insert AFTER INSERT ON "suppliers" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER suppliers_mark_update AFTER UPDATE ON "suppliers" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
CREATE TRIGGER suppliers_mark_delete AFTER DELETE ON "suppliers" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION altair_mark_change();--> statement-breakpoint
-- Lectures d'une société sur quelques jours (planning, accueil) : l'index sur la société seule relisait tout l'historique.
-- Les nouveaux index commencent aussi par la société : ils servent les mêmes contrôles de liens que les anciens.
CREATE INDEX "shifts_org_date_idx" ON "shifts" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "clock_events_org_day_idx" ON "clock_events" USING btree ("organization_id","day");--> statement-breakpoint
DROP INDEX IF EXISTS "shifts_organization_id_fk_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "clock_events_organization_id_fk_idx";--> statement-breakpoint
-- Pointages en attente d'un accord : presque toujours aucun, mais tout l'historique était relu pour le savoir.
CREATE INDEX "clock_events_a_valider_idx" ON "clock_events" USING btree ("establishment_id","day") WHERE "clock_events"."status" = 'a_valider';
