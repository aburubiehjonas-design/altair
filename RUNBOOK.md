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
Créée une seule fois dans `/opt/altair/.env` par `deploy.sh`. Ne jamais la modifier ni la supprimer : les secrets 2FA deviendraient illisibles
(la page Profil afficherait une erreur ; recours : `db:disable-2fa` pour chaque compte). La conserver avec la copie hors serveur des sauvegardes (T-012).

## Import erroné
Les lignes de ventes sont immuables (pas de modification). Depuis v0.51.0, un import erroné s'annule dans `/ventes` › Historique des imports ›
« Annuler l'import » (motif obligatoire, trace `sales.revert` au journal d'audit), puis le bon fichier se réimporte. Aucune intervention en base.

## Production (VPS)
- État : `cd /opt/altair && docker compose -f docker-compose.prod.yml --env-file .env ps`
- Journaux : `... logs -f app` / `... logs caddy`
- Revenir à une version : `./deploy.sh ghcr.io/<owner>/altair:<sha> ghcr.io/<owner>/altair-tools:<sha>` (après `docker login ghcr.io`)
- Sauvegarde manuelle : `./backup.sh manual`

## Isolation des restaurants (RLS, ADR-180)
- Symptôme d'une page vide ou d'une erreur « row-level security » après une mise à jour : un traitement qui traverse plusieurs organisations
  n'a pas été placé dans `withoutTenant`. En urgence : ajouter `ALTAIR_RLS=off` dans `/opt/altair/.env` puis
  `docker compose -f docker-compose.prod.yml --env-file .env up -d app` (comportement d'avant la v0.165), et corriger le code.
- Vérifier en base : `SELECT count(*) FROM pg_policies WHERE policyname = 'tenant_isolation';` (171 à la v0.165).

## Supervision (ADR-185)
- Console : `/plateforme` › « Supervision du site » (base, migrations, planificateur, e-mails, connecteurs).
- `/api/health` répond 503 si la base est injoignable ou si une migration de l'image manque : le déploiement garde alors l'ancienne version.
- Surveillance extérieure (offres gratuites, comptes à ouvrir par le porteur) :
  1. Healthchecks.io : créer 3 contrôles (« ALTAIR planificateur » période 15 min, grâce 30 min ; « ALTAIR sauvegarde » période 1 jour,
     grâce 2 h ; « ALTAIR restauration » période 7 jours, grâce 1 jour), puis mettre leurs adresses dans `/opt/altair/.env` :
     `ALTAIR_HEARTBEAT_URL=…`, `BACKUP_HEARTBEAT_URL=…`, `RESTORE_HEARTBEAT_URL=…` (le premier exige un redémarrage de l'app).
  2. UptimeRobot : un moniteur HTTP(S) sur `https://altair.klencio.fr/api/health` toutes les 5 minutes.

## Sauvegardes et reprise après sinistre (ADR-184)
- Quotidienne 3 h (`backup.sh daily`), 14 jours sur le serveur ; test de restauration le dimanche 4 h 30 (`restore-test.sh`, résultat dans
  `backups/restore-test.log`). Tâches posées par `deploy.sh` dans la crontab de l'utilisateur `altair` seulement.
- Copie hors serveur (inactive tant que rien n'est réglé) : dans `/opt/altair/.env`, `BACKUP_REMOTE_TYPE` (fournisseur rclone :
  `Scaleway`, `Other` pour OVH, `B2`…), `BACKUP_REMOTE_ENDPOINT`, `BACKUP_REMOTE_REGION`, `BACKUP_REMOTE_BUCKET`,
  `BACKUP_REMOTE_ACCESS_KEY`, `BACKUP_REMOTE_SECRET_KEY`. Tester avec `./backup.sh manual`.
- Clé privée de déchiffrement : dans les fichiers du projet (`altair-briefs/sauvegardes/backup-private.pem`), **jamais sur le serveur**.
  En garder une seconde copie hors ligne (clé USB, gestionnaire de mots de passe).
- Reprise : télécharger la dernière archive `altair-…-daily.tar`, puis `deploy/backup-decrypt.sh archive.tar backup-private.pem sortie/`
  donne `base.sql.gz` et `env`. Sur le nouveau serveur : installer (`install-shared.sh`), remettre `env` en `/opt/altair/.env`,
  démarrer la base, `gunzip -c base.sql.gz | docker compose … exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`, puis déployer.

## Port 3000 occupé
`fuser -k 3000/tcp` puis relancer.

## Diagnostiquer
Journaux serveur (`[auth]`, `[ventes]`, `[charges]`, `[administration]`) ; table `audit_log` ; `pnpm test` pour vérifier l'intégrité des règles.
