# Runbook d'exploitation (développement)

## Démarrer
`docker compose --env-file .env.local up -d db` (ou PostgreSQL local) → `pnpm db:migrate` → `pnpm dev`.

## Réinitialiser la base de développement et la démonstration
```bash
dropdb altair_dev && createdb altair_dev   # ou supprimer le volume Docker altair-pg
pnpm db:migrate && pnpm db:seed-demo
```

## Créer un compte réel
`pnpm db:create-admin` (mot de passe saisi au terminal).

## Compte verrouillé
Attendre 15 minutes, ou en base : `UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE lower(email) = lower('…');` (consigner l'intervention).

## Double authentification perdue
L'utilisateur se connecte avec un code de secours, puis désactive et réactive la 2FA depuis `/profil`.
Sans code de secours : `echo "email@exemple.fr" | pnpm db:disable-2fa` (dans le conteneur `migrate` en production) ; ferme ses sessions et trace `account.mfa_disabled_by_operator`.

## Clé de chiffrement (ALTAIR_ENCRYPTION_KEY)
Créée une seule fois dans `/opt/altair/.env` par `deploy.sh`. Ne jamais la supprimer : les secrets (2FA, NIR, IBAN, jetons) deviendraient illisibles
(recours pour la 2FA : `db:disable-2fa` pour chaque compte). La conserver avec la copie hors serveur des sauvegardes (T-012).

### Changer la clé de chiffrement (SEC-010)
Les secrets se lisent avec la clé courante ou une ancienne clé déclarée (formats `v1` et `v2`, ce dernier portant l'identifiant public de sa clé). Pour changer de clé sans rien perdre :
1. Sauvegarde : `./backup.sh manual`.
2. Dans `/opt/altair/.env` : `ALTAIR_ENCRYPTION_KEYS_OLD=<ancienne clé>` puis `ALTAIR_ENCRYPTION_KEY=$(openssl rand -hex 32)`.
3. Redémarrer : `docker compose -f docker-compose.prod.yml --env-file .env up -d app` (les deux clés sont lues).
4. Rechiffrer : `docker compose … --profile tools run --rm migrate node_modules/.bin/tsx scripts/rotate-encryption-key.ts --essai`, puis sans `--essai`.
   Le rapport doit dire « 0 échec » ; le script est idempotent (relançable).
5. Retirer `ALTAIR_ENCRYPTION_KEYS_OLD` de `.env`, redémarrer l'app, garder l'ancienne clé hors ligne jusqu'à expiration des sauvegardes (30 jours).

## Import erroné
Les lignes de ventes sont immuables (pas de modification). Depuis v0.51.0, un import erroné s'annule dans `/ventes` › Historique des imports ›
« Annuler l'import » (motif obligatoire, trace `sales.revert` au journal d'audit), puis le bon fichier se réimporte. Aucune intervention en base.

## Production (VPS)
- État : `cd /opt/altair && docker compose -f docker-compose.prod.yml --env-file .env ps`
- Journaux : `... logs -f app` / `... logs caddy`
- Revenir à une version : `./deploy.sh ghcr.io/<owner>/altair:<sha> ghcr.io/<owner>/altair-tools:<sha>` (après `docker login ghcr.io`)
- Sauvegarde manuelle : `./backup.sh manual`

## Compte de la base utilisé par l'application (SEC-006)
- L'application se connecte avec `altair_app` (créé par `deploy.sh` dans `.env` : `ALTAIR_APP_DB_USER`, `ALTAIR_APP_DB_PASSWORD`) : lecture et
  écriture des lignes seulement, ni TRUNCATE, ni création ou suppression de table, ni désactivation des déclencheurs. Le compte propriétaire
  (`POSTGRES_USER`) ne sert qu'aux migrations (conteneur `migrate`) et aux sauvegardes.
- Les droits sont remis à jour à chaque migration. Erreur « permission denied » après une mise à jour : relancer
  `docker compose … --profile tools run --rm migrate`. Retour d'urgence à l'ancien mode (persistant) : ajouter la ligne `ALTAIR_APP_DB=off` dans `.env`, retirer les lignes
  `ALTAIR_APP_DB_USER` et `ALTAIR_APP_DB_PASSWORD`, puis `up -d app` ; tant que `ALTAIR_APP_DB=off` reste, aucun déploiement ne les recrée.
  Pour revenir au compte applicatif : retirer `ALTAIR_APP_DB=off`, le déploiement suivant recrée le compte et ses droits.
- Après une restauration sur un nouveau serveur, les `GRANT` vers `altair_app` du fichier de sauvegarde peuvent échouer (rôle absent) : sans
  conséquence, le déploiement suivant recrée le rôle et ses droits.

## Journal d'audit et registres (TRA-001)
- Consultation : Administration › « Journal complet, filtres et export » (`/administration/journal`, droit « audit.view ») :
  période, établissement, auteur, objet, début d'action ; avant / après ; export CSV lui-même inscrit au journal (TRA-003).
  Un membre limité à certains établissements ne voit que les événements rattachés à ses établissements.
- Journal chaîné : chaque ligne porte l'empreinte de la précédente (par organisation). Vérifier : Administration › « Vérifier l'intégrité
  du journal », ou en base `SELECT * FROM altair_audit_verify('<organization_id>');` (aucune ligne = intègre).
- TRUNCATE est refusé sur le journal et sur tous les registres protégés (HACCP, ventes, pointages, téléchargements…).

## Politique d'index et de contraintes dans les migrations (TEC-013)
- Le migrateur applique toutes les migrations en attente dans UNE transaction : `CREATE INDEX CONCURRENTLY` y est impossible.
- Petite table (moins d'environ 1 million de lignes, ex. `audit_log`, tables de réglages) : index ou contrainte dans la migration,
  précédé de `SET LOCAL lock_timeout = '10s';` (le déploiement échoue proprement plutôt que de bloquer l'application).
- Grosse table (`sales_entries`, `clock_events`, `haccp_*` au-delà d'environ 1 million de lignes) : la migration ne crée PAS l'index.
  Le créer avant le déploiement, hors transaction, avec `CREATE INDEX CONCURRENTLY IF NOT EXISTS <nom> ON <table> (...)` lancé
  via `docker compose … exec -T db psql`, puis écrire la même instruction sans CONCURRENTLY et avec `IF NOT EXISTS` dans la
  migration (sans effet puisque l'index existe). Contrainte CHECK : `ADD CONSTRAINT … NOT VALID` dans la migration, puis
  `VALIDATE CONSTRAINT` hors transaction.
- Vérifier la taille avant d'écrire la migration : `SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY n_live_tup DESC;`.

## Retour arrière du lot « base et registres » (SEC-006, TRA-001, SEC-010)
- La migration 0131 ajoute des colonnes et des déclencheurs, elle ne supprime rien ; elle abandonne au bout de 10 s d'attente de verrou
  (le déploiement échoue alors sans rien changer, l'ancienne version reste en ligne).
- Revenir à l'image précédente (`./deploy.sh` avec l'ancien sha) suffit pour le code : les colonnes et déclencheurs ajoutés restent et
  l'ancien code les ignore (le chaînage du journal continue en base).
- La sauvegarde `pre-deploy` est faite par `deploy.sh` avant la migration ; si elle échoue, le déploiement s'arrête.
- Secrets : cette version écrit encore le format v1, lisible par l'image précédente (jetons Google renouvelés, 2FA activée
  après la mise en ligne compris). Le format v2 ne s'écrit qu'avec `ALTAIR_SECRET_FORMAT=v2` : ne l'activer qu'une fois le
  retour arrière exclu (une rotation de clé en v1 fonctionne aussi).

## Isolation des restaurants (RLS, ADR-180)
- Symptôme d'une page vide ou d'une erreur « row-level security » après une mise à jour : un traitement qui traverse plusieurs organisations
  n'a pas été placé dans `withoutTenant`. En urgence : ajouter `ALTAIR_RLS=off` dans `/opt/altair/.env` puis
  `docker compose -f docker-compose.prod.yml --env-file .env up -d app` (comportement d'avant la v0.165), et corriger le code.
- Vérifier en base : `SELECT count(*) FROM pg_policies WHERE policyname = 'tenant_isolation';` (171 à la v0.165).

## Interrupteurs d'exploitation et réglages de la base (lot 5)
- Variables lues par l'application (toutes transmises au conteneur, test `deploy-runbook-env`), à mettre dans `/opt/altair/.env`
  puis `up -d app` : `ALTAIR_RLS=off` (urgence isolation), `ALTAIR_SCHEDULER=off` (arrêt du planificateur),
  `ALTAIR_MAIL_TRANSPORT=log` et `ALTAIR_PUSH_TRANSPORT=log` (aucun envoi réel), `ALTAIR_CONTEXT_SYNC=off`, `ALTAIR_RAPPELCONSO=off`,
  `ALTAIR_HEARTBEAT_URL=…`, `ALTAIR_DB_STATEMENT_TIMEOUT_MS` (délai maximal d'une requête en millisecondes, 30 000 par défaut, plafonné à 120 000 ; une valeur sous 1 000 revient à 30 000).
- Planificateur : une seule passe à la fois sur tous les processus (verrou PostgreSQL) ; chaque étape est isolée, la console de
  supervision affiche les étapes en échec (« Étape(s) en échec : … »).
- PostgreSQL est démarré avec des réglages explicites (mémoire partagée 384 Mo, `work_mem` 8 Mo, transactions oubliées coupées
  après 2 min, requêtes de plus de 2 s journalisées : `docker compose logs db | grep duration`). **Le premier déploiement qui
  apporte ces réglages redémarre le conteneur de la base** (quelques secondes, avant la sauvegarde et la migration) : le prévoir
  hors service. Les valeurs des paramètres ne sont jamais écrites dans ce journal (`log_parameter_max_length=0`) ; le journal du
  conteneur est borné à 5 fichiers de 10 Mo. La migration des index (0135) abandonne en 10 s si une table est verrouillée :
  le déploiement échoue alors proprement (ancienne version conservée), relancer hors service. Réglables par `ALTAIR_PG_SHARED_BUFFERS`, `ALTAIR_PG_CACHE_SIZE`, `ALTAIR_PG_WORK_MEM`, `ALTAIR_PG_SLOW_MS`.
- Écrans de détail des ventes (analyse, tickets, serveurs, indicateurs) : au-delà de 80 000 lignes de vente sur la période et les
  établissements choisis, l'écran demande de réduire la période au lieu de tout charger. Le résultat estimé et le Centre de
  commande, comme les challenges, sont calculés en base et ne sont pas concernés.

## Supervision (ADR-185)
- Console : `/plateforme` › « Supervision du site » (base, migrations, planificateur, e-mails, connecteurs).
- `/api/health` répond 503 si la base est injoignable ou si une migration de l'image manque : le déploiement garde alors l'ancienne version.
- Surveillance extérieure (TECH-003, ADR-281), un seul compte gratuit Healthchecks.io et un seul secret GitHub :
  1. Healthchecks.io › Settings du projet › « Ping key » › créer la clé, la copier.
  2. GitHub › dépôt › Settings › Secrets and variables › Actions › New repository secret : `HEALTHCHECKS_PING_KEY` = la clé.
  3. Au déploiement suivant, `deploy.sh` écrit `ALTAIR_HEARTBEAT_URL`, `BACKUP_HEARTBEAT_URL` et `RESTORE_HEARTBEAT_URL` dans
     `/opt/altair/.env` et crée les contrôles `altair-planificateur`, `altair-sauvegarde`, `altair-restauration`. Le contrôle
     `altair-site` est nourri par `watchdog.sh` toutes les 5 min (adresse publique ouverte depuis le serveur, `SITE_HEARTBEAT_URL`) ;
     `.github/workflows/surveillance.yml` reste lançable à la main (ses exécutions planifiées ne partaient pas, 13/12/2026).
  4. Dans Healthchecks, régler les périodes (défaut : 1 jour, grâce 1 h) : `altair-planificateur` 15 min, grâce 30 min ;
     `altair-site` 10 min, grâce 1 h (les tâches planifiées de GitHub ont parfois du retard) ; `altair-restauration` 7 jours, grâce 1 jour ;
     `altair-sauvegarde` 1 jour, grâce 2 h (défaut presque bon).
  Le site qui répond mal envoie `/fail` : alerte immédiate. Plus aucun signal : alerte à la fin du délai de grâce.
- Relance automatique (ADR-283) : `deploy/watchdog.sh`, chaque minute (crontab altair, posée par `deploy.sh`). 3 échecs de
  `/api/health` en local → redémarrage du conteneur application ; encore en échec dans les 15 min → base + application ;
  au plus 3 relances par heure. Journal : `/opt/altair/backups/watchdog.log`. Couper : retirer sa ligne de la crontab altair.
- Site bloqué et serveur injoignable en SSH (panne du 13/12/2026, K-482) : redémarrer le VPS depuis le manager OVH
  (Bare Metal Cloud › Serveurs privés virtuels › le VPS › « Redémarrer », jamais « mode rescue »). ALTAIR repart seul
  (linger + `restart: unless-stopped`), Postgres rejoue son journal. Diagnostic en lecture seule : workflow `server-stats`.
- Console : ligne « Taille de la base » (alerte au-delà de 20 Go, `DB_SIZE_ALERT_GB`) : sortir alors les photos et documents de la
  base vers un stockage objet (TECH-004, ADR-282).
- Modules masqués (TECH-006) : leurs étapes du planificateur sont suspendues (réservations, challenges, boîtes mail, réseaux sociaux,
  rapports programmés, données publiques de Finance) ; le journal l'écrit une fois au démarrage. Réactiver le côté dans
  `src/lib/modules/packs.ts` (`SIDES`) les relance.

## Sauvegardes et reprise après sinistre (ADR-184)
- Quotidienne 3 h (`backup.sh daily`), 7 jours sur le serveur, plus les 3 dernières d'avant mise en ligne (v0.406) ; test de restauration le dimanche 4 h 30 (`restore-test.sh`, résultat dans
  `backups/restore-test.log`). Tâches posées par `deploy.sh` dans la crontab de l'utilisateur `altair` seulement.
- Copie hors serveur (inactive tant que rien n'est réglé) : dans `/opt/altair/.env`, `BACKUP_REMOTE_TYPE` (fournisseur rclone :
  `Scaleway`, `Other` pour OVH, `B2`…), `BACKUP_REMOTE_ENDPOINT`, `BACKUP_REMOTE_REGION`, `BACKUP_REMOTE_BUCKET`,
  `BACKUP_REMOTE_ACCESS_KEY`, `BACKUP_REMOTE_SECRET_KEY`. Tester avec `./backup.sh manual`.
- Clé privée de déchiffrement : dans les fichiers du projet (`altair-briefs/sauvegardes/backup-private.pem`), **jamais sur le serveur**.
  En garder une seconde copie hors ligne (clé USB, gestionnaire de mots de passe).
- Reprise : télécharger la dernière archive `altair-…-daily.tar`, puis `deploy/backup-decrypt.sh archive.tar backup-private.pem sortie/`
  donne `base.dump` (archives d'avant TEC-013 : `base.sql.gz`) et `env`. Sur le nouveau serveur : installer (`install-shared.sh`),
  remettre `env` en `/opt/altair/.env`, démarrer la base, `docker compose … exec -T db pg_restore --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB" < base.dump`
  (ancien format : `gunzip -c base.sql.gz | docker compose … exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`), puis déployer.

## Port 3000 occupé
`fuser -k 3000/tcp` puis relancer.

## Diagnostiquer
Journaux serveur (`[auth]`, `[ventes]`, `[charges]`, `[administration]`) ; table `audit_log` ; `pnpm test` pour vérifier l'intégrité des règles.
