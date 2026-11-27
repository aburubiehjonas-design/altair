-- Journal d'audit en ajout seul et lignes de ventes fiscales immuables.
CREATE OR REPLACE FUNCTION altair_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ALTAIR: % interdit sur % (table en ajout seul)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sales_entries_immutable BEFORE UPDATE ON sales_entries
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER expense_amounts_immutable BEFORE UPDATE OF amount_ht, vat_amount, amount_ttc, period_start, period_end, category ON expense_entries
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
