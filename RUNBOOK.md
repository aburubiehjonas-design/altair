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

## Port 3000 occupé
`fuser -k 3000/tcp` puis relancer.

## Diagnostiquer
Journaux serveur (`[auth]`, `[ventes]`, `[charges]`, `[administration]`) ; table `audit_log` ; `pnpm test` pour vérifier l'intégrité des règles.
