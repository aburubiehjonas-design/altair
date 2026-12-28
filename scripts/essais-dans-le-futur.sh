#!/usr/bin/env bash
# Rejoue les essais Vitest comme si on était plus tard (C12-317) : un essai qui attend une date écrite en toutes lettres
# devient rouge le jour où elle passe, et bloque alors toutes les mises en ligne. L'horloge de Node ET de PostgreSQL avance.
#
#   scripts/essais-dans-le-futur.sh 45                 toute la suite, dans 45 jours (environ 15 minutes, 4 cœurs)
#   scripts/essais-dans-le-futur.sh 45 tests/unit/x    seulement ces fichiers
#
# Correction d'un essai rouge ici : `aLaDate("…")` juste après ses imports (tests/aides/horloge.ts).
# Une base jetable est créée puis effacée : la base de travail n'est jamais touchée.
# Il faut PostgreSQL 16 et `apt-get install faketime`.
set -euo pipefail
cd "$(dirname "$0")/.."

JOURS=${1:?Nombre de jours attendu, par exemple 45}
[[ $JOURS =~ ^[0-9]+$ ]] || { echo "Nombre de jours illisible : $JOURS" >&2; exit 2; }
shift
MORCEAUX=${MORCEAUX:-4}
PORT=${PORT:-5440}
PG=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1 || true)
LIB=$(ls /usr/lib/*/faketime/libfaketime.so.1 2>/dev/null | head -1 || true)
[ -n "$PG" ] || { echo "PostgreSQL absent." >&2; exit 2; }
[ -n "$LIB" ] || { echo "faketime absent : apt-get install faketime" >&2; exit 2; }
if (exec 3<>"/dev/tcp/localhost/$PORT") 2>/dev/null; then echo "Le port $PORT est déjà pris : PORT=…" >&2; exit 2; fi

FUTUR=(LD_PRELOAD="$LIB" FAKETIME="+$((JOURS * 86400))s" DONT_FAKE_MONOTONIC=1 TZ=UTC)
# Laissés de côté : leur horloge avancée ne vaut pas pour la date des fichiers sur le disque (nettoyages « plus vieux que… »).
# Relus un par un : aucune date qui finirait par les rendre rouges.
HORS=(unit/altair-pdf unit/altair-pdf-comparer unit/altair-pdf-tableaux unit/sauvegarde-hors-serveur unit/sauvegardes-visibles
  integration/preuves-dossier integration/services-jamais-joues)
HORS=("${HORS[@]/%/.test.ts}")
D=$(mktemp -d /tmp/altair-futur-XXXXXX)
# PostgreSQL refuse de tourner en root.
as_pg() { if [ "$(id -u)" != 0 ]; then "$@"; else (cd / && su postgres -c "$(printf '%q ' "$@")"); fi; }
[ "$(id -u)" != 0 ] || chown postgres "$D"
menage() {
  as_pg "$PG/pg_ctl" -D "$D/base" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$D"
}
trap menage EXIT

as_pg "$PG/initdb" -D "$D/base" -U altair -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
as_pg env "${FUTUR[@]}" "$PG/pg_ctl" -D "$D/base" -l "$D/journal" -w start \
  -o "-p $PORT -k $D -c max_locks_per_transaction=1024 -c fsync=off -c synchronous_commit=off -c full_page_writes=off" >/dev/null
BASE="postgres://altair@localhost:$PORT"
echo "Base et essais au $(psql "$BASE/postgres" -Atc "SELECT to_char(now(), 'DD/MM/YYYY')")"
# Rôle commun à toutes les bases : créé d'avance, sinon les morceaux le créent en même temps (migration 0121).
psql "$BASE/postgres" -qc "CREATE ROLE altair_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"

FILES=("$@")
suivis=()
for i in $(seq 1 "$MORCEAUX"); do
  psql "$BASE/postgres" -qc "CREATE DATABASE altair_test_futur_$i"
  env "${FUTUR[@]}" TEST_DATABASE_URL="$BASE/altair_test_futur_$i" node_modules/.bin/vitest run ${FILES[@]+"${FILES[@]}"} \
    "${HORS[@]/#/--exclude=tests/}" --shard="$i/$MORCEAUX" >"$D/$i.txt" 2>&1 &
  suivis+=($!)
done
rouge=0
for i in $(seq 1 "$MORCEAUX"); do
  wait "${suivis[$((i - 1))]}" || { rouge=1; sed -n '/Failed \(Tests\|Suites\)/,$p' "$D/$i.txt"; }
  grep -aE "^ +(Test Files|Tests) " "$D/$i.txt" || tail -20 "$D/$i.txt"
done
exit $rouge
