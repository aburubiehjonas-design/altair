-- Audit de propreté v0.643.1 (20/12/2026), lot 2 « Base rangée », PR-08 : les 4 colonnes « kind » sans contrôle
-- (auth_throttle, email_outbox, notifications, signature_requests) n'acceptent plus qu'un code court sans espace.
-- Contrôle volontairement large (les codes viennent du programme et de nouveaux codes s'ajoutent sans migration) :
-- il refuse un texte vide, un texte libre avec espaces ou un texte de plus de 80 caractères.
-- Posé seulement si toutes les lignes existantes le respectent (sinon NOTICE, rien n'est bloqué), comme la migration 0238.
CREATE OR REPLACE FUNCTION altair_try_check(tbl text, cname text, expr text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE bad boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = cname AND conrelid = format('public.%I', tbl)::regclass) THEN RETURN; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE (%s) IS FALSE)', tbl, expr) INTO bad;
  IF bad THEN RAISE NOTICE 'Contrôle % non posé : des lignes de % ne le respectent pas', cname, tbl;
  ELSE EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', tbl, cname, expr);
  END IF;
END $f$
--> statement-breakpoint
SELECT altair_try_check('auth_throttle', 'auth_throttle_kind_ck', $e$"kind" ~ '^\S{1,80}$'$e$)
--> statement-breakpoint
SELECT altair_try_check('email_outbox', 'email_outbox_kind_ck', $e$"kind" ~ '^\S{1,80}$'$e$)
--> statement-breakpoint
SELECT altair_try_check('notifications', 'notifications_kind_ck', $e$"kind" ~ '^\S{1,80}$'$e$)
--> statement-breakpoint
SELECT altair_try_check('signature_requests', 'signature_requests_kind_ck', $e$"kind" ~ '^\S{1,80}$'$e$)
--> statement-breakpoint
DROP FUNCTION altair_try_check(text, text, text)
