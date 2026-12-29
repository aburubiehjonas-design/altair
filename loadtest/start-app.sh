#!/bin/bash
cd "$(dirname "$0")/.."
set -a; source .env.local; set +a
export DATABASE_URL=postgres://altair_app:apppw_loadtest_0123456789abcdef@localhost:5432/${BASE:-altair_dev}
export NODE_ENV=production PORT=${PORT:-3000} HOSTNAME=127.0.0.1
export NODE_OPTIONS="${NODE_OPTIONS:-}"
export ALTAIR_PENNYLANE_TRANSPORT=mock ALTAIR_MAIL_TRANSPORT=log
[ -z "${ENTRER:-}" ] || loadtest/plafonds.sh entrer $$
exec taskset -c ${CPU:-0} node .next/standalone/${ENTRY:-server.js}
