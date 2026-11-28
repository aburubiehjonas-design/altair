#!/usr/bin/env bash
# Contrôle en lecture seule (mode partagé) : aucun conteneur d'ALTAIR ne doit être joignable depuis Internet
# ni occuper les ports 80/443 du Nginx de Klencio. Ne modifie rien. Code de sortie 1 si un problème est trouvé.
set -euo pipefail
# Docker sans droits root (mode partagé) : socket propre à l'utilisateur altair.
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
status=0
while read -r name ports; do
  [ -z "${ports:-}" ] && continue
  IFS=',' read -ra list <<< "$ports"
  for p in "${list[@]}"; do
    p="${p# }"
    [[ "$p" == *"->"* ]] || continue                       # port interne non publié : sans risque
    if [[ "$p" != 127.0.0.1:* && "$p" != "[::1]:"* ]]; then
      echo "PROBLÈME : $name publie $p hors de la boucle locale"; status=1
    fi
    if [[ "$p" =~ :(80|443)-\> ]]; then
      echo "PROBLÈME : $name utilise le port ${BASH_REMATCH[1]} réservé au Nginx du serveur"; status=1
    fi
  done
done < <(docker ps --filter label=com.docker.compose.project=altair --format '{{.Names}} {{.Ports}}')
[ "$status" -eq 0 ] && echo "Cohabitation OK : ALTAIR n'écoute que sur 127.0.0.1, ports 80/443 laissés à Nginx."
exit "$status"
