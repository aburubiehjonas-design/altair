ALTER TABLE "audit_log" ADD COLUMN "chain_key" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "chain_seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "row_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_chain_idx" ON "audit_log" USING btree ("chain_key","chain_seq");--> statement-breakpoint
-- TRA-001 : journal d'audit chaîné. Chaque ligne porte l'empreinte SHA-256 de la ligne précédente de la même chaîne
-- (une chaîne par organisation, « plateforme » sans organisation). Les colonnes sont posées ici, jamais par l'application.
-- Un verrou par chaîne, tenu jusqu'à la fin de la transaction, ordonne les écritures concurrentes de la même organisation.
CREATE OR REPLACE FUNCTION altair_audit_row_hash(prev text, k text, seq bigint, r audit_log) RETURNS text AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', prev, k, seq::text, r.id::text, COALESCE(r.organization_id::text, ''), COALESCE(r.user_id::text, ''),
    r.action, r.entity_type, COALESCE(r.entity_id, ''), COALESCE(r.before::text, ''), COALESCE(r.after::text, ''), COALESCE(r.ip, ''),
    to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex');
$$ LANGUAGE sql IMMUTABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_audit_chain() RETURNS trigger AS $$
DECLARE k text := COALESCE(NEW.organization_id::text, 'plateforme'); last_seq bigint; last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('altair_audit_chain:' || k, 0));
  SELECT chain_seq, row_hash INTO last_seq, last_hash FROM audit_log WHERE chain_key = k ORDER BY chain_seq DESC LIMIT 1;
  NEW.chain_key := k;
  NEW.chain_seq := COALESCE(last_seq, 0) + 1;
  NEW.prev_hash := COALESCE(last_hash, 'origine');
  NEW.row_hash := altair_audit_row_hash(NEW.prev_hash, k, NEW.chain_seq, NEW);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
--> statement-breakpoint
-- Lignes existantes : chaînées une fois, dans l'ordre de création (seule mise à jour jamais faite sur le journal).
ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only;
--> statement-breakpoint
DO $$
DECLARE r audit_log; k text; seqs jsonb := '{}'::jsonb; hashes jsonb := '{}'::jsonb; s bigint; p text; h text;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY created_at, id LOOP
    k := COALESCE(r.organization_id::text, 'plateforme');
    s := COALESCE((seqs->>k)::bigint, 0) + 1;
    p := COALESCE(hashes->>k, 'origine');
    h := altair_audit_row_hash(p, k, s, r);
    UPDATE audit_log SET chain_key = k, chain_seq = s, prev_hash = p, row_hash = h WHERE id = r.id;
    seqs := seqs || jsonb_build_object(k, s);
    hashes := hashes || jsonb_build_object(k, h);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION altair_audit_chain();
--> statement-breakpoint
-- Vérification : renvoie la première ligne dont l'empreinte ne correspond plus (aucune ligne = chaîne intègre).
CREATE OR REPLACE FUNCTION altair_audit_verify(k text) RETURNS TABLE (chain_seq bigint, id uuid, reason text) AS $$
DECLARE r audit_log; expected_seq bigint := 1; p text := 'origine';
BEGIN
  FOR r IN SELECT * FROM audit_log a WHERE a.chain_key = k ORDER BY a.chain_seq LOOP
    IF r.chain_seq <> expected_seq THEN chain_seq := expected_seq; id := r.id; reason := 'ligne manquante'; RETURN NEXT; RETURN; END IF;
    IF r.prev_hash <> p THEN chain_seq := r.chain_seq; id := r.id; reason := 'empreinte précédente différente'; RETURN NEXT; RETURN; END IF;
    IF r.row_hash <> altair_audit_row_hash(p, k, r.chain_seq, r) THEN chain_seq := r.chain_seq; id := r.id; reason := 'contenu modifié'; RETURN NEXT; RETURN; END IF;
    p := r.row_hash; expected_seq := expected_seq + 1;
  END LOOP;
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
-- TRA-002 : journaux des téléchargements et des consultations sensibles en ajout seul (purge d'établissement permise).
CREATE TRIGGER file_downloads_append_only BEFORE UPDATE OR DELETE ON file_downloads FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sensitive_views_append_only BEFORE UPDATE OR DELETE ON sensitive_views FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
-- TRA-001 : aucun registre protégé ne peut être vidé d'un coup (TRUNCATE ne déclenche pas les gardes par ligne).
-- Seule exception : la remise à zéro des bases de TEST, qui pose altair.allow_truncate = 'tests' pour sa transaction.
-- En production, le rôle de l'application n'a de toute façon pas le droit TRUNCATE (rôle applicatif séparé).
CREATE OR REPLACE FUNCTION altair_forbid_truncate() RETURNS trigger AS $$
BEGIN
  IF COALESCE(current_setting('altair.allow_truncate', true), '') = 'tests' THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'ALTAIR: TRUNCATE interdit sur % (registre protégé)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT DISTINCT c.relname FROM pg_trigger g
      JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_proc f ON f.oid = g.tgfoid
    WHERE n.nspname = 'public' AND NOT g.tgisinternal AND f.proname IN (
      'altair_forbid_mutation', 'altair_haccp_cancel_only', 'altair_stock_transfer_line_guard', 'altair_stock_transfer_guard', 'altair_product_temp_guard',
      'altair_pest_visit_guard', 'altair_order_lines_frozen', 'altair_order_header_frozen', 'altair_maintenance_invoice_guard', 'altair_loss_cancel_only',
      'altair_inventory_header_frozen', 'altair_inventory_frozen', 'altair_credit_request_guard', 'altair_corrective_action_guard', 'altair_clock_event_guard')
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate()', left(t, 50) || '_no_truncate', t);
  END LOOP;
END $$;
