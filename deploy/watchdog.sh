#!/usr/bin/env bash
# Relance automatique d'ALTAIR (panne du 13/12/2026, ADR-283) : lancé chaque minute par la crontab de l'utilisateur
# altair (jamais celle de Klencio). Ouvre /api/health de l'application en local ; après 3 échecs d'affilée, redémarre
# le conteneur de l'application ; si elle reste en échec après ce redémarrage, redémarre aussi la base.
# Garde-fous : rien pendant un déploiement ou une restauration, rien si l'application a été arrêtée volontairement,
# au plus 3 redémarrages par heure (au-delà : il ne fait que noter, l'alerte Healthchecks prend le relais).
# Ne touche qu'aux conteneurs du projet Docker « altair ». Journal : backups/watchdog.log.
set -u
cd "$(dirname "$0")" || exit 0
# cron ne lit pas .profile : sans cette ligne, le Docker sans droits root (mode partagé, la production) n'est pas trouvé
# et la relance ne voit jamais le conteneur (audit OPS-02).
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
STATE=backups/.watchdog-state
LOG=backups/watchdog.log
LIMIT_PER_HOUR=3
mkdir -p backups
# Une seule vérification à la fois (serveur lent : les passes ne s'empilent pas).
exec 9>backups/.watchdog.lock
flock -n 9 || exit 0

log() { echo "$(date -u +%FT%TZ) $*" >> "$LOG"; }

# Déploiement ou restauration en cours : on ne s'en mêle pas.
if pgrep -u "$(id -u)" -f "deploy.sh|restore-test.sh" >/dev/null 2>&1; then exit 0; fi

# Contrôle du site public toutes les 5 minutes (ADR-281 révisé, 13/12/2026) : les tâches planifiées de GitHub ne se
# déclenchaient pas pour ce dépôt. Le serveur ouvre l'adresse publique (Nginx, certificat, application) et prévient le
# contrôle « altair-site » de Healthchecks ; si le serveur entier tombe, plus aucun signal n'arrive et Healthchecks alerte.
SITE_HB=$(grep '^SITE_HEARTBEAT_URL=' .env 2>/dev/null | cut -d= -f2-)
SITE_URL=$(grep '^APP_URL=' .env 2>/dev/null | cut -d= -f2-)
if [[ "$SITE_HB" =~ ^https://hc-ping\.com/ ]] && [[ "$SITE_URL" =~ ^https:// ]] && [ $((10#$(date +%M) % 5)) -eq 2 ]; then
  if curl -fsS -m 20 -o /dev/null "${SITE_URL%/}/api/health"; then sfx=""; else sfx="/fail"; fi
  curl -fsS -m 10 --retry 2 -o /dev/null "$SITE_HB$sfx" || true
fi

FAILS=0; RESTARTS=""; LAST_APP=0
# shellcheck disable=SC1090
[ -f "$STATE" ] && . "$STATE"
save() { printf 'FAILS=%s\nRESTARTS="%s"\nLAST_APP=%s\n' "$FAILS" "$RESTARTS" "$LAST_APP" > "$STATE"; }

APP=$(timeout 30 docker ps -a --filter label=com.docker.compose.project=altair --filter label=com.docker.compose.service=app --format '{{.Names}} {{.State}}' 2>/dev/null | head -1)
APP_NAME=${APP%% *}; APP_STATE=${APP##* }
# Application arrêtée à la main (ou jamais installée) : pas de relance.
if [ -z "$APP_NAME" ] || [ "$APP_STATE" = "exited" ] || [ "$APP_STATE" = "created" ]; then FAILS=0; save; exit 0; fi

# Santé lue dans le conteneur, comme deploy.sh : marche aussi en mode autonome, où aucun port n'est publié (audit OPS-08).
healthy() {
  timeout 20 docker exec "$APP_NAME" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
}
if healthy; then
  [ "$FAILS" -gt 0 ] && log "santé revenue après $FAILS échec(s)"
  FAILS=0; save; exit 0
fi

FAILS=$((FAILS + 1)); log "santé en échec ($FAILS/3)"
if [ "$FAILS" -lt 3 ]; then save; exit 0; fi

NOW=$(date +%s); KEPT=""
for t in $RESTARTS; do [ $((NOW - t)) -lt 3600 ] && KEPT="$KEPT $t"; done
RESTARTS=${KEPT# }
if [ "$(wc -w <<< "$RESTARTS")" -ge "$LIMIT_PER_HOUR" ]; then
  log "déjà $LIMIT_PER_HOUR redémarrages dans l'heure : pas de nouvelle relance (intervention nécessaire)"
  FAILS=0; save; exit 0
fi

# Une relance de l'application il y a moins de 15 minutes n'a pas suffi : la base est redémarrée aussi.
if [ $((NOW - LAST_APP)) -lt 900 ]; then
  DB_NAME=$(timeout 30 docker ps -a --filter label=com.docker.compose.project=altair --filter label=com.docker.compose.service=db --format '{{.Names}}' 2>/dev/null | head -1)
  if [ -n "$DB_NAME" ]; then
    log "relance de la base ($DB_NAME) puis de l'application"
    timeout 120 docker restart "$DB_NAME" >/dev/null 2>&1 || log "relance de la base en échec"
  fi
fi
log "relance de l'application ($APP_NAME)"
timeout 120 docker restart "$APP_NAME" >/dev/null 2>&1 || log "relance de l'application en échec"
RESTARTS="$RESTARTS $NOW"; RESTARTS=${RESTARTS# }; LAST_APP=$NOW; FAILS=0; save
exit 0
