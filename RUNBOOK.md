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

## Import erroné
Les lignes de ventes sont immuables. Tant que T-008 (annulation tracée) n'est pas livré : documenter l'incident, puis intervention manuelle
par un administrateur base de données en désactivant temporairement le trigger, avec trace écrite dans le journal d'incidents.

## Production (VPS)
- État : `cd /opt/altair && docker compose -f docker-compose.prod.yml --env-file .env ps`
- Journaux : `... logs -f app` / `... logs caddy`
- Revenir à une version : `./deploy.sh ghcr.io/<owner>/altair:<sha> ghcr.io/<owner>/altair-tools:<sha>` (après `docker login ghcr.io`)
- Sauvegarde manuelle : `./backup.sh manual`

## Port 3000 occupé
`fuser -k 3000/tcp` puis relancer.

## Diagnostiquer
Journaux serveur (`[auth]`, `[ventes]`, `[charges]`, `[administration]`) ; table `audit_log` ; `pnpm test` pour vérifier l'intégrité des règles.
