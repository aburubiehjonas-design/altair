#!/usr/bin/env bash
# Antivirus des fichiers reçus (ClamAV, gratuit ; K-703, audit 360° chantier 13, tour 50). Lancé depuis /opt/altair.
#   ./antivirus.sh on     installe et active : conteneur « antivirus » prêt, puis l'application l'utilise
#   ./antivirus.sh off    retour arrière : l'application ne l'appelle plus, conteneur arrêté (signatures gardées)
#   ./antivirus.sh        (sync) applique ce que dit ALTAIR_ANTIVIRUS dans .env ; appelé par deploy.sh à chaque mise en ligne
# Sans ALTAIR_ANTIVIRUS=on, rien ne change et rien n'est téléchargé. Demande environ 1,2 Go de mémoire et 1 Go de disque.
set -euo pipefail
cd "$(dirname "$0")"
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
[ -f .env ] || { echo "antivirus.sh : .env introuvable" >&2; exit 1; }
lire() { grep "^$1=" .env | cut -d= -f2- || true; }
set_var() {
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; return; fi
  [ -n "$(tail -c1 .env)" ] && echo >> .env
  echo "$1=$2" >> .env
}

MODE=${1:-sync}
COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"
[ "$(lire ALTAIR_MODE)" = "shared" ] &&
  COMPOSE="docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env"

case "$MODE" in
  on)
    # Assez de place d'abord : une base sans mémoire arrêterait tous les restaurants.
    LIBRE=$(awk '/^MemAvailable:/{print int($2/1024)}' "${MEMINFO:-/proc/meminfo}")
    [ "$LIBRE" -ge 3000 ] || { echo "antivirus.sh : $LIBRE Mo de mémoire libre, il en faut 3 000. Rien n'est changé." >&2; exit 1; }
    ;;
  off)
    set_var ALTAIR_ANTIVIRUS off
    sed -i '/^ALTAIR_ANTIVIRUS_HOST=/d' .env
    $COMPOSE up -d app
    $COMPOSE --profile antivirus rm -sf antivirus >/dev/null 2>&1 || true
    echo "Antivirus : éteint"
    exit 0
    ;;
  sync) [ "$(lire ALTAIR_ANTIVIRUS)" = "on" ] || exit 0 ;;
  *) echo "Usage : ./antivirus.sh [on|off]" >&2; exit 2 ;;
esac

# D'abord l'antivirus, prêt à répondre ; ensuite seulement l'application. Un échec laisse l'application comme elle était.
$COMPOSE --profile antivirus up -d antivirus
PRET=non
for _ in $(seq 1 "${ESSAIS:-60}"); do
  if [ "$($COMPOSE --profile antivirus exec -T antivirus clamdscan --ping 1 2>/dev/null || true)" = "PONG" ]; then PRET=oui; break; fi
  sleep "${PAUSE:-3}"
done
if [ "$PRET" != oui ]; then
  echo "antivirus.sh : le conteneur ne répond pas (docker compose logs antivirus)." >&2
  [ "$MODE" = on ] && $COMPOSE --profile antivirus rm -sf antivirus >/dev/null 2>&1
  exit 1
fi
set_var ALTAIR_ANTIVIRUS on
set_var ALTAIR_ANTIVIRUS_HOST antivirus
$COMPOSE up -d app
echo "Antivirus : en marche"
