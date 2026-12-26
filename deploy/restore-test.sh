#!/usr/bin/env bash
# Test de restauration (K-012, ADR-184) — cron : 30 4 * * 0 /opt/altair/restore-test.sh
# Restaure la dernière sauvegarde quotidienne dans une base temporaire (même conteneur PostgreSQL, base altair_restore_test),
# vérifie qu'elle contient bien les organisations, les établissements et les migrations, puis l'efface. Ne touche jamais
# la base de production. Résultat dans backups/restore-test.log ; signal de vie facultatif RESTORE_HEARTBEAT_URL.
set -euo pipefail
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
cd "$(dirname "$(readlink -f "$0")")"
env_get() { grep "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- || true; }
HEARTBEAT=$(env_get RESTORE_HEARTBEAT_URL)
ping_hb() { [[ "$HEARTBEAT" =~ ^https:// ]] && curl -fsS -m 10 --retry 3 -o /dev/null "$HEARTBEAT$1" || true; }
COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"
TEST_DB=altair_restore_test
psql_db() { $COMPOSE exec -T db sh -c "psql -v ON_ERROR_STOP=1 -q -U \"\$POSTGRES_USER\" -d $1"; }
cleanup() { echo "DROP DATABASE IF EXISTS $TEST_DB;" | psql_db postgres >/dev/null 2>&1 || true; }
trap cleanup EXIT
# Relevé lu par Admin ALTAIR › Site › Santé du site (C14-156) : résultat de la nuit dans le volume des fichiers, jamais bloquant.
releve() { # $1 nom, $2 ok (true|false), $3 suite du JSON
  printf '{"ok":%s,"at":"%s"%s}' "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${3:-}" \
    | timeout 30 docker compose -f docker-compose.prod.yml --env-file .env exec -T app sh -c "cat > /data/fichiers/$1.tmp && mv /data/fichiers/$1.tmp /data/fichiers/$1.json" >/dev/null 2>&1 || true
}
fail() { echo "$(date -u +%FT%TZ) ÉCHEC : $1" | tee -a backups/restore-test.log >&2; ping_hb /fail; releve etat-restauration false; exit 1; }

# Dernière sauvegarde quotidienne, au format custom (.dump, depuis TEC-013) ou ancien format (.sql.gz).
LATEST=$(ls -1t backups/altair-*-daily.dump backups/altair-*-daily.sql.gz 2>/dev/null | head -1 || true)
[ -n "$LATEST" ] || fail "aucune sauvegarde quotidienne trouvée"
AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$LATEST") ) / 3600 ))
[ "$AGE_H" -le 48 ] || fail "dernière sauvegarde quotidienne trop ancienne (${AGE_H} h) : $LATEST"
cleanup
echo "CREATE DATABASE $TEST_DB;" | psql_db postgres >/dev/null || fail "création de la base temporaire"
case "$LATEST" in
  *.dump) $COMPOSE exec -T db sh -c "pg_restore --no-owner --exit-on-error -U \"\$POSTGRES_USER\" -d $TEST_DB" < "$LATEST" >/dev/null || fail "restauration de $LATEST" ;;
  *) gunzip -c "$LATEST" | psql_db $TEST_DB >/dev/null || fail "restauration de $LATEST" ;;
esac
COUNTS=$(echo "SELECT (SELECT count(*) FROM organizations) || ' ' || (SELECT count(*) FROM establishments) || ' ' || (SELECT count(*) FROM users) || ' ' || (SELECT count(*) FROM drizzle.__drizzle_migrations);" \
  | $COMPOSE exec -T db sh -c "psql -At -U \"\$POSTGRES_USER\" -d $TEST_DB") || fail "lecture de la base restaurée"
read -r ORGS ESTS USERS MIGS <<< "$COUNTS"
[ "${ORGS:-0}" -ge 1 ] && [ "${USERS:-0}" -ge 1 ] && [ "${MIGS:-0}" -ge 1 ] || fail "base restaurée incomplète ($COUNTS)"
# Les règles qui séparent les restaurants doivent revenir toutes : aucune table d'un restaurant (organization_id)
# ne reste sans règle (user_photos, fermée exprès sans règle par la migration 0309, n'en est pas une : C12-126).
POLICIES="SELECT (SELECT count(*) FROM pg_policies) || ' ' || (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped));"
read -r POL OPEN <<< "$(echo "$POLICIES" | $COMPOSE exec -T db sh -c "psql -At -U \"\$POSTGRES_USER\" -d $TEST_DB")"
[ "${POL:-0}" -ge 1 ] && [ "${OPEN:-1}" = 0 ] || fail "séparation des restaurants incomplète (règles ${POL:-0}, tables sans règle ${OPEN:-?})"
# Preuves de pointage gardées hors de la base (C12-010) : l'archive prise avec cette sauvegarde doit les contenir (5 % de marge
# pour celles effacées après 31 jours pendant la copie).
HORS_BASE=$(echo "SELECT (SELECT count(*) FROM clock_event_photos WHERE octet_length(data) = 0) + (SELECT count(*) FROM clock_event_signatures WHERE octet_length(data) = 0);" \
  | $COMPOSE exec -T db sh -c "psql -At -U \"\$POSTGRES_USER\" -d $TEST_DB") || fail "lecture des preuves de pointage"
if [ "${HORS_BASE:-0}" -gt 0 ]; then
  FILES="${LATEST%.dump}.fichiers.tar"
  [ -s "$FILES" ] || fail "$HORS_BASE preuves de pointage hors de la base, sans archive $FILES"
  LISTE=$(tar -tf "$FILES") || fail "archive illisible : $FILES"
  N=$(grep -vc '/$' <<< "$LISTE" || true)
  [ $((N * 100)) -ge $((HORS_BASE * 95)) ] || fail "archive $FILES incomplète ($N fichiers sur $HORS_BASE)"
fi
echo "$(date -u +%FT%TZ) OK : $LATEST restaurée (organisations $ORGS, établissements $ESTS, comptes $USERS, migrations $MIGS, règles $POL)" | tee -a backups/restore-test.log
ping_hb ""
releve etat-restauration true
