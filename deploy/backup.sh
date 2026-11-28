#!/usr/bin/env bash
# Sauvegarde PostgreSQL compressée, conservation 14 jours (quotidiennes) — cron : 0 3 * * * /opt/altair/backup.sh daily
# Copie hors serveur recommandée (OVH Object Storage) : voir DEPLOYMENT.md.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
LABEL="${1:-manual}"
mkdir -p backups && chmod 700 backups
FILE="backups/altair-$(date -u +%Y%m%dT%H%M%SZ)-$LABEL.sql.gz"
docker compose -f docker-compose.prod.yml --env-file .env exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' | gzip -9 > "$FILE"
[ -s "$FILE" ] || { echo "Sauvegarde vide : échec" >&2; rm -f "$FILE"; exit 1; }
chmod 600 "$FILE"
find backups -name '*.sql.gz' -mtime +14 -delete
echo "Sauvegarde : $FILE"
