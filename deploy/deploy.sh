#!/usr/bin/env bash
# Déploiement d'une version sur le serveur. Appelé par GitHub Actions via SSH :
#   deploy.sh <image_app> <image_tools>
# 1) sauvegarde de la base  2) migrations  3) redémarrage de l'app  4) contrôle de santé
# En cas d'échec du contrôle de santé, l'image précédente est relancée.
set -euo pipefail
# Docker sans droits root (mode partagé) : socket propre à l'utilisateur altair.
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
cd "$(dirname "$(readlink -f "$0")")"
APP_IMAGE="$1"; TOOLS_IMAGE="$2"
[[ "$APP_IMAGE" =~ ^ghcr\.io/[a-z0-9._/-]+(:[A-Za-z0-9._-]+|@sha256:[a-f0-9]{64})$ ]] || { echo "Image invalide"; exit 2; }
[[ "$TOOLS_IMAGE" =~ ^ghcr\.io/[a-z0-9._/-]+(:[A-Za-z0-9._-]+|@sha256:[a-f0-9]{64})$ ]] || { echo "Image invalide"; exit 2; }

# Jeton GHCR (lecture des images) reçu sur l'entrée standard : jamais en argument ni dans les journaux.
if [ ! -t 0 ]; then
  GHCR_TOKEN=$(cat)
  if [ -n "$GHCR_TOKEN" ]; then
    printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USER:-github-actions}" --password-stdin >/dev/null
    trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT
  fi
  unset GHCR_TOKEN
fi

PREVIOUS_IMAGE=$(grep '^ALTAIR_IMAGE=' .env | cut -d= -f2- || true)
# Images de cette version exportées pour Docker Compose (indispensable au premier déploiement, quand .env ne les contient pas encore).
export ALTAIR_IMAGE="$APP_IMAGE" ALTAIR_TOOLS_IMAGE="$TOOLS_IMAGE"
set_var() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }

# Clé de chiffrement des secrets applicatifs (double authentification…) : créée une seule fois, jamais remplacée.
if ! grep -q '^ALTAIR_ENCRYPTION_KEY=[0-9a-f]\{64\}$' .env; then
  if grep -q '^ALTAIR_ENCRYPTION_KEY=' .env; then echo "ALTAIR_ENCRYPTION_KEY invalide dans .env : corrigez-la à la main (ne pas la régénérer si des secrets existent)" >&2; exit 1; fi
  [ -n "$(tail -c1 .env)" ] && echo >> .env
  echo "ALTAIR_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env; echo "Clé de chiffrement créée dans .env"
fi

MODE=$(grep '^ALTAIR_MODE=' .env | cut -d= -f2- || true)
COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"
SERVICES="app caddy"
if [ "$MODE" = "shared" ]; then
  COMPOSE="docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env"
  SERVICES="app"   # le reverse proxy existant du serveur gère le HTTPS
fi
docker pull -q "$APP_IMAGE"; docker pull -q "$TOOLS_IMAGE"
$COMPOSE up -d --wait db
./backup.sh pre-deploy
set_var ALTAIR_IMAGE "$APP_IMAGE"; set_var ALTAIR_TOOLS_IMAGE "$TOOLS_IMAGE"
$COMPOSE --profile tools run --rm migrate
$COMPOSE up -d $SERVICES

for i in $(seq 1 30); do
  if $COMPOSE exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    if [ "$MODE" = "shared" ] && ! ./check-coexistence.sh; then
      echo "Cohabitation non respectée : arrêt d'ALTAIR par précaution" >&2; $COMPOSE stop app; exit 1
    fi
    echo "Déploiement réussi : $APP_IMAGE"; docker image prune -f >/dev/null; exit 0
  fi
  sleep 2
done
echo "Contrôle de santé en échec : retour à $PREVIOUS_IMAGE" >&2
if [ -n "$PREVIOUS_IMAGE" ]; then set_var ALTAIR_IMAGE "$PREVIOUS_IMAGE"; export ALTAIR_IMAGE="$PREVIOUS_IMAGE"; $COMPOSE up -d app; fi
exit 1
