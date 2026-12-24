#!/usr/bin/env bash
# Prépare une machine de développement en une commande (v0.610.5) : `pnpm prep`.
# Pour les sessions de développement (Claude Code dans le cloud, poste local avec PostgreSQL 16 installé) : démarre
# PostgreSQL, règle les verrous (263+ migrations dans une transaction), crée le rôle et les bases de test, écrit un
# .env.local DE TEST s'il n'existe pas (jamais commité, aucune vraie valeur), installe les dépendances.
# Idempotent : relancer ne casse rien. Ne touche jamais à une base de production (refus si ALTAIR_ENV=production).
set -euo pipefail
cd "$(dirname "$0")/.."

[ "${ALTAIR_ENV:-}" = production ] && { echo "Refusé : ALTAIR_ENV=production." >&2; exit 2; }

PGUSER_APP=altair
PGPASS_APP=dev_only_password
as_pg() { if [ "$(id -un)" = postgres ]; then "$@"; elif command -v sudo >/dev/null && [ "$(id -u)" != 0 ]; then sudo -u postgres "$@"; else su postgres -c "$(printf '%q ' "$@")"; fi; }
pg_up() { pg_isready -q -h localhost -p 5432; }

# 1. PostgreSQL démarré (service système, sinon pg_ctlcluster).
if ! pg_up; then
  echo "• Démarrage de PostgreSQL"
  (service postgresql start || pg_ctlcluster 16 main start) >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do pg_up && break; sleep 0.5; done
fi
pg_up || { echo "PostgreSQL ne répond pas sur localhost:5432 (docker compose up -d db ?)." >&2; exit 1; }

# 2. Verrous par transaction (toutes les migrations d'une base neuve passent dans une seule transaction).
locks=$(as_pg psql -tAc "SHOW max_locks_per_transaction" 2>/dev/null || echo 0)
if [ "${locks:-0}" -lt 1024 ]; then
  echo "• max_locks_per_transaction ${locks} → 1024 (redémarrage)"
  as_pg psql -qc "ALTER SYSTEM SET max_locks_per_transaction = 1024" >/dev/null
  (service postgresql restart || pg_ctlcluster 16 main restart) >/dev/null 2>&1
  for _ in $(seq 1 20); do pg_up && break; sleep 0.5; done
fi

# 3. Rôle et bases (test, e2e, développement).
as_pg psql -qtAc "SELECT 1 FROM pg_roles WHERE rolname='${PGUSER_APP}'" | grep -q 1 ||
  as_pg psql -qc "CREATE ROLE ${PGUSER_APP} LOGIN SUPERUSER PASSWORD '${PGPASS_APP}'" >/dev/null
for db in altair_test altair_e2e altair_dev; do
  as_pg psql -qtAc "SELECT 1 FROM pg_database WHERE datname='${db}'" | grep -q 1 ||
    { echo "• Base ${db}"; as_pg createdb -O "${PGUSER_APP}" "${db}"; }
done

# 4. .env.local de test (seulement s'il n'existe pas : on ne remplace jamais celui de quelqu'un).
if [ ! -f .env.local ]; then
  echo "• .env.local de développement (valeurs de test, jamais commité)"
  cat > .env.local <<EOF
ALTAIR_ENV=development
DATABASE_URL=postgres://${PGUSER_APP}:${PGPASS_APP}@localhost:5432/altair_dev
TEST_DATABASE_URL=postgres://${PGUSER_APP}:${PGPASS_APP}@localhost:5432/altair_test
ALTAIR_ENCRYPTION_KEY=$(openssl rand -hex 32)
ALTAIR_MAIL_TRANSPORT=log
ALTAIR_PENNYLANE_TRANSPORT=mock
EOF
  chmod 600 .env.local
fi

# 5. Dépendances.
# Toujours, même si node_modules existe : une bibliothèque restée ancienne fait échouer des tests sans rapport (2 s à jour).
[ -L node_modules ] || { echo "• pnpm install"; pnpm install --frozen-lockfile --prefer-offline >/dev/null; }

echo "Prêt. Pendant le travail : pnpm test:touche (tests liés aux fichiers modifiés depuis main). La CI lance tout."
