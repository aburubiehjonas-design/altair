#!/usr/bin/env bash
# Tâches planifiées dans un conteneur à part (audit d'architecture ARC-25, v0.623). Lancé depuis /opt/altair.
#   ./worker.sh on     active : conteneur « worker » démarré, planificateur coupé dans l'application
#   ./worker.sh off    retour arrière : planificateur de nouveau dans l'application, conteneur « worker » arrêté
#   ./worker.sh        (sync) applique ce que dit ALTAIR_WORKER dans .env ; appelé par deploy.sh à chaque mise en ligne
# Sans ALTAIR_WORKER=on, rien ne change par rapport à avant. Les deux planificateurs peuvent tourner un instant ensemble
# pendant la bascule : le verrou PostgreSQL (TEC-010) ne laisse passer qu'une passe à la fois.
set -euo pipefail
cd "$(dirname "$0")"
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
[ -f .env ] || { echo "worker.sh : .env introuvable" >&2; exit 1; }
set_var() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }

case "${1:-sync}" in
  on | off) set_var ALTAIR_WORKER "$1" ;;
  sync) ;;
  *) echo "Usage : ./worker.sh [on|off]" >&2; exit 2 ;;
esac
WANT=$(grep '^ALTAIR_WORKER=' .env | cut -d= -f2- || true)

COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"
[ "$(grep '^ALTAIR_MODE=' .env | cut -d= -f2- || true)" = "shared" ] &&
  COMPOSE="docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env"

if [ "$WANT" = "on" ]; then
  # D'abord le worker (planificateur allumé), ensuite l'application sans planificateur : jamais de trou.
  set_var ALTAIR_APP_SCHEDULER off
  $COMPOSE --profile worker up -d worker
  $COMPOSE up -d app
  echo "Tâches planifiées : conteneur worker (ALTAIR_WORKER=on)"
else
  # D'abord l'application avec son planificateur, ensuite l'arrêt du worker s'il existe.
  sed -i '/^ALTAIR_APP_SCHEDULER=/d' .env
  $COMPOSE up -d app
  $COMPOSE --profile worker rm -sf worker >/dev/null 2>&1 || true
  echo "Tâches planifiées : dans l'application (ALTAIR_WORKER absent ou off)"
fi
