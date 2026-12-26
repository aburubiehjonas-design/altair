#!/bin/bash
set -e
cd "$(dirname "$0")/.."
# Mot de passe de la base locale lu dans .env.local (pnpm prep), « altairpw » pour une ancienne installation.
PGPASSWORD=$(sed -n 's#^DATABASE_URL=postgres://altair:\([^@]*\)@.*#\1#p' .env.local 2>/dev/null | head -1)
export PGPASSWORD=${PGPASSWORD:-altairpw}
if ! psql -h localhost -U altair -d postgres -tAc "select 1 from pg_database where datname='altair_tpl'" | grep -q 1; then
  psql -h localhost -U altair -d postgres -c "drop database if exists altair_dev" -c "create database altair_dev"
  ALTAIR_APP_DB_USER=altair_app ALTAIR_APP_DB_PASSWORD=apppw_loadtest_0123456789abcdef pnpm -s db:migrate
  pnpm -s db:seed-demo >/dev/null
  psql -h localhost -U altair -d postgres -c "create database altair_tpl template altair_dev"
else
  psql -h localhost -U altair -d postgres -c "drop database if exists altair_dev" -c "create database altair_dev template altair_tpl"
fi
# Comme la vraie base (deploy/docker-compose.prod.yml) : la compilation à la volée donnait 9 % de réponses au-dessus de 2 s au
# lieu de 0 (C10-063). Une copie faite par `createdb -T` ne garde pas ce réglage : le remettre sur la copie.
psql -h localhost -U altair -d postgres -c "alter database altair_dev set jit = off" -c "alter database altair_dev set work_mem = '8MB'"
