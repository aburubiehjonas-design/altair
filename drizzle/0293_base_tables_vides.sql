-- deux-temps: aucune page ni tâche de la v0.779 ne lit ces 13 tables (modules retirés en v0.747/v0.760, audit du 21/12).
-- Audit base de données du 21/12/2026 (v0.780, K-775) : tables des modules retirés en v0.747/v0.760, lues par aucune page.
-- Accord de Jonas requis (carte du fil « Assainir la base de données et le code »). Une table n'est retirée QUE si elle
-- est vide : une table qui contient au moins une ligne est gardée telle quelle (avis dans le journal de la base), aucune
-- donnée n'est jamais effacée par cette migration. Ordre : tables qui en citent une autre d'abord (lectures avant messages,
-- brouillons avant modèles). Les 4 autres tables inutilisées (ai_conversations, job_openings, mail_messages,
-- onboarding_steps) sont gardées : des tables encore utilisées pointent vers elles.
DO $$
DECLARE
  t text;
  n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'logbook_reads', 'logbook_entries', 'mail_reply_drafts', 'mail_reply_templates', 'ai_actions', 'ai_reco_dismissals',
    'investment_scenarios', 'cash_counts', 'cash_withdrawals', 'waiter_closings', 'sales_challenges',
    'platform_contract_trames', 'intercompany_flows'
  ] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    IF n = 0 THEN
      EXECUTE format('DROP TABLE public.%I', t);
    ELSE
      RAISE NOTICE 'Table % gardée : % ligne(s)', t, n;
    END IF;
  END LOOP;
END $$;
