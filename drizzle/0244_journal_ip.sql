SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "ip_erased_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "content_hash" text;--> statement-breakpoint
-- Adresse IP du journal effacée après 1 an (choix du porteur du 16/12/2026, v0.498). Le journal reste en ajout seul :
-- la seule modification permise est « IP → vide » sur une ligne de plus d'un an, intacte, toutes les autres colonnes
-- inchangées, avec l'empreinte de la ligne sans l'IP (content_hash). Le chaînage (row_hash, prev_hash) ne bouge pas :
-- une ligne retirée, ajoutée ou déplacée se voit toujours ; le contenu d'une ligne effacée est contrôlé par content_hash.
CREATE OR REPLACE FUNCTION altair_audit_log_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND COALESCE(current_setting('altair.audit_ip_erase', true), '') = 'on'
     AND OLD.ip IS NOT NULL AND NEW.ip IS NULL AND OLD.ip_erased_at IS NULL AND NEW.ip_erased_at IS NOT NULL
     AND OLD.created_at < now() - interval '1 year'
     AND OLD.row_hash IS NOT NULL AND OLD.row_hash = altair_audit_row_hash(OLD.prev_hash, OLD.chain_key, OLD.chain_seq, OLD)
     AND NEW.content_hash IS NOT NULL AND NEW.content_hash = altair_audit_row_hash(OLD.prev_hash, OLD.chain_key, OLD.chain_seq, NEW)
     AND (to_jsonb(NEW) - 'ip' - 'ip_erased_at' - 'content_hash') = (to_jsonb(OLD) - 'ip' - 'ip_erased_at' - 'content_hash') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ALTAIR: % interdit sur % (table en ajout seul)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION altair_audit_log_guard();
--> statement-breakpoint
-- Efface l'IP des lignes de plus d'un an (au plus max_rows par appel). Une ligne dont l'empreinte ne correspond plus
-- est laissée telle quelle et comptée (la vérification de nuit la signale déjà).
CREATE OR REPLACE FUNCTION altair_audit_erase_ips(max_rows integer) RETURNS TABLE (erased integer, skipped integer) AS $$
DECLARE r audit_log; h text; n integer := 0; s integer := 0;
BEGIN
  PERFORM set_config('altair.audit_ip_erase', 'on', true);
  FOR r IN SELECT * FROM audit_log a WHERE a.ip IS NOT NULL AND a.ip_erased_at IS NULL AND a.row_hash IS NOT NULL
      AND a.created_at < now() - interval '1 year' ORDER BY a.created_at LIMIT max_rows FOR UPDATE LOOP
    IF r.row_hash <> altair_audit_row_hash(r.prev_hash, r.chain_key, r.chain_seq, r) THEN s := s + 1; CONTINUE; END IF;
    r.ip := NULL;
    h := altair_audit_row_hash(r.prev_hash, r.chain_key, r.chain_seq, r);
    UPDATE audit_log SET ip = NULL, ip_erased_at = now(), content_hash = h WHERE id = r.id;
    n := n + 1;
  END LOOP;
  PERFORM set_config('altair.audit_ip_erase', '', true);
  erased := n; skipped := s; RETURN NEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_audit_verify(k text) RETURNS TABLE (chain_seq bigint, id uuid, reason text) AS $$
DECLARE r audit_log; expected_seq bigint := 1; p text := 'origine';
BEGIN
  SELECT NULL::bigint, a.id, 'ligne non chaînée' INTO chain_seq, id, reason FROM audit_log a
    WHERE COALESCE(a.organization_id::text, 'plateforme') = k AND (a.chain_key IS NULL OR a.chain_seq IS NULL OR a.prev_hash IS NULL OR a.row_hash IS NULL) LIMIT 1;
  IF FOUND THEN RETURN NEXT; RETURN; END IF;
  FOR r IN SELECT * FROM audit_log a WHERE a.chain_key = k ORDER BY a.chain_seq LOOP
    IF r.chain_seq <> expected_seq THEN chain_seq := expected_seq; id := r.id; reason := 'ligne manquante'; RETURN NEXT; RETURN; END IF;
    IF r.prev_hash <> p THEN chain_seq := r.chain_seq; id := r.id; reason := 'empreinte précédente différente'; RETURN NEXT; RETURN; END IF;
    IF r.ip_erased_at IS NOT NULL THEN
      IF r.ip IS NOT NULL OR r.content_hash IS DISTINCT FROM altair_audit_row_hash(p, k, r.chain_seq, r) THEN
        chain_seq := r.chain_seq; id := r.id; reason := 'contenu modifié'; RETURN NEXT; RETURN;
      END IF;
    ELSIF r.row_hash <> altair_audit_row_hash(p, k, r.chain_seq, r) THEN
      chain_seq := r.chain_seq; id := r.id; reason := 'contenu modifié'; RETURN NEXT; RETURN;
    END IF;
    p := r.row_hash; expected_seq := expected_seq + 1;
  END LOOP;
END;
$$ LANGUAGE plpgsql STABLE;
