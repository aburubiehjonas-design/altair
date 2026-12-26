#!/usr/bin/env bash
# Remet en place une sauvegarde sur un serveur neuf (reprise après sinistre, audit du 23/12/2026).
#   /opt/altair/restore.sh base.dump [fichiers.tar]
# fichiers.tar : photos et signatures de pointage, présent seulement si elles étaient gardées hors de la base (C12-010).
# Un simple pg_restore ne suffit PAS sur un serveur neuf : une sauvegarde ne contient pas les rôles PostgreSQL. Sans le rôle
# altair_tenant, les 294 règles qui séparent les restaurants sont refusées une à une, la commande continue, et toutes les
# pages s'ouvrent vides. Ce script crée le rôle d'abord, s'arrête à la première erreur et contrôle le résultat.
# Refuse une base qui contient déjà des restaurants : jamais de restauration par-dessus la production.
set -euo pipefail
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
FILE=$(readlink -f "${1:?Usage : restore.sh base.dump [fichiers.tar]}")
FILES=""; [ -z "${2:-}" ] || FILES=$(readlink -f "$2")
cd "$(dirname "$(readlink -f "$0")")"
[ -s "$FILE" ] || { echo "Sauvegarde introuvable ou vide : $FILE" >&2; exit 1; }
[ -z "$FILES" ] || tar -tf "$FILES" > /dev/null || { echo "Archive de fichiers illisible : $FILES" >&2; exit 1; }
DB_EXEC="docker compose -f docker-compose.prod.yml --env-file .env exec -T db"
sql() { $DB_EXEC sh -c 'psql -v ON_ERROR_STOP=1 -At -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<< "$1"; }

if [ "$(sql "SELECT to_regclass('public.organizations') IS NOT NULL")" = t ]; then
  echo "La base contient déjà ALTAIR : restauration refusée. Partir d'une base vide (nouveau volume)." >&2
  exit 1
fi
sql "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant') THEN
    CREATE ROLE altair_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  -- Compte de l'application (SEC-006) : la sauvegarde lui rend ses droits, il doit exister. Sans connexion possible ici :
  -- deploy.sh lui donne son mot de passe et ses attributs (C12-126 : sans lui, la restauration s'arrêtait).
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'altair_app') THEN
    CREATE ROLE altair_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END \$\$;"
# Tout ou rien : une erreur annule la restauration entière, la commande peut être relancée.
$DB_EXEC sh -c 'pg_restore --no-owner --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$FILE"
# Seules les tables d'un restaurant (organization_id) doivent avoir une règle : user_photos est fermée exprès, sans règle (0309).
read -r ORGS USERS POLICIES OPEN <<< "$(sql "SELECT (SELECT count(*) FROM organizations) || ' ' || (SELECT count(*) FROM users) || ' ' || (SELECT count(*) FROM pg_policies) || ' ' ||
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relrowsecurity
     AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped))")"
[ "$ORGS" -ge 1 ] && [ "$USERS" -ge 1 ] || { echo "Base restaurée sans restaurant ni compte : mauvaise sauvegarde ?" >&2; exit 1; }
[ "$POLICIES" -ge 1 ] && [ "$OPEN" = 0 ] || { echo "Séparation des restaurants incomplète ($OPEN tables sans règle) : ne pas mettre en service." >&2; exit 1; }
HORS_BASE=$(sql "SELECT (SELECT count(*) FROM clock_event_photos WHERE octet_length(data) = 0) + (SELECT count(*) FROM clock_event_signatures WHERE octet_length(data) = 0)")
if [ -n "$FILES" ]; then
  docker compose -f docker-compose.prod.yml --env-file .env run --rm --no-deps -T --entrypoint tar app -C /data/fichiers -xf - < "$FILES"
  echo "Fichiers de pointage remis en place ($HORS_BASE attendus)."
elif [ "$HORS_BASE" -gt 0 ]; then
  echo "ATTENTION : $HORS_BASE photos ou signatures de pointage étaient hors de la base et fichiers.tar n'a pas été donné." >&2
fi
# Ce qui a été effacé après la sauvegarde revient avec elle : à refaire avant de rouvrir (C12-133, RUNBOOK « Reprise »).
DERNIER=$(sql "SELECT coalesce(to_char(max(created_at) AT TIME ZONE 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), 'inconnu') FROM audit_log")
echo "ATTENTION : ce qui a été effacé après la dernière action de cette sauvegarde ($DERNIER, heure de Paris) est revenu. Refaire ces effacements avant de rouvrir." >&2
echo "Base restaurée : $ORGS restaurants, $USERS comptes, $POLICIES règles de séparation. Lancer maintenant deploy.sh."
