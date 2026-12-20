#!/usr/bin/env bash
# Ménage des anciennes versions d'ALTAIR sur le serveur (accord du porteur du 30/11/2026 : « à chaque fois les 5 dernières »).
#   prune-images.sh [versions_application] [versions_outils]   (5 et 2 par défaut)
# Outils (migrations) : 2 suffisent, la version en cours et la précédente que le retour arrière automatique remet
# (deploy.sh) ; chacune pèse 2,4 Go (audit de propreté du 20/12/2026, PR-05 : 12 Go → 5 Go). Une version plus ancienne
# reste téléchargeable depuis ghcr.io si besoin.
# Ne touche QU'aux images des deux dépôts ALTAIR (application et outils) lus dans /opt/altair/.env :
# jamais aux volumes (base de données), jamais aux images d'un autre site, jamais à une image utilisée par un conteneur
# (pas de suppression forcée), jamais aux images de la version en cours. N'affiche que des nombres et des tailles.
set -uo pipefail
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
cd "$(dirname "$(readlink -f "$0")")"
KEEP_APP="${1:-5}"; KEEP_TOOLS="${2:-2}"
for K in "$KEEP_APP" "$KEEP_TOOLS"; do
  [[ "$K" =~ ^[0-9]+$ ]] && [ "$K" -ge 2 ] || { echo "Nombre de versions à garder invalide (2 au minimum)"; exit 2; }
done

current() { grep "^$1=" .env 2>/dev/null | cut -d= -f2- || true; }
APP_CUR=$(current ALTAIR_IMAGE); TOOLS_CUR=$(current ALTAIR_TOOLS_IMAGE)
[ -n "$APP_CUR" ] && [ -n "$TOOLS_CUR" ] || { echo "Version en cours introuvable dans .env : aucun ménage"; exit 0; }
repo_of() { local r="${1%@*}"; case "${r##*/}" in *:*) r="${r%:*}";; esac; printf '%s' "$r"; }

images_size() { docker system df --format '{{.Type}} {{.Size}}' 2>/dev/null | awk '$1=="Images"{print $2}'; }
BEFORE=$(images_size)

# Images utilisées par un conteneur (même arrêté) : toujours gardées.
IN_USE=$(docker ps -a --format '{{.Image}}' | xargs -r docker image inspect --format '{{.Id}}' 2>/dev/null | sort -u)
removed=0; kept=0
for CUR in "$APP_CUR" "$TOOLS_CUR"; do
  if [ "$CUR" = "$APP_CUR" ]; then KEEP="$KEEP_APP"; else KEEP="$KEEP_TOOLS"; fi
  REPO=$(repo_of "$CUR")
  [[ "$REPO" =~ ^ghcr\.io/[a-z0-9._/-]+$ ]] || { echo "Dépôt d'image inattendu : ignoré"; continue; }
  CUR_ID=$(docker image inspect --format '{{.Id}}' "$CUR" 2>/dev/null || true)
  # Une ligne par image (identifiant), de la plus récente à la plus ancienne.
  IDS=$(docker images --no-trunc --format '{{.CreatedAt}}|{{.ID}}' "$REPO" | sort -r | cut -d'|' -f2 | awk '!seen[$0]++')
  n=0
  while read -r ID; do
    [ -z "$ID" ] && continue
    n=$((n + 1))
    if [ "$n" -le "$KEEP" ] || [ "$ID" = "$CUR_ID" ] || grep -qx "$ID" <<<"$IN_USE"; then kept=$((kept + 1)); continue; fi
    # Suppression par étiquette (sans -f) : refusée par Docker si un conteneur l'utilise.
    TAGS=$(docker images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}' "$REPO" | awk -F'|' -v id="$ID" '$2==id && $1 !~ /:<none>$/ {print $1}')
    ok=1
    if [ -n "$TAGS" ]; then for T in $TAGS; do docker rmi "$T" >/dev/null 2>&1 || ok=0; done
    else docker rmi "$ID" >/dev/null 2>&1 || ok=0; fi
    [ "$ok" = 1 ] && removed=$((removed + 1))
  done <<<"$IDS"
done
docker image prune -f >/dev/null 2>&1 || true   # couches orphelines seulement (jamais une image étiquetée)
AFTER=$(images_size)
echo "Anciennes versions supprimées : $removed image(s) ; gardées : $kept. Images Docker : ${BEFORE:-?} avant, ${AFTER:-?} après."
