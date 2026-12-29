#!/bin/bash
# Test de charge LOCAL (jamais la production) : vitesse, limite et endurance en une commande.
#   loadtest/capacite.sh rythme      300 personnes à la fois pendant 200 s : temps de réponse
#   loadtest/capacite.sh rupture     de plus en plus de demandes par seconde : où ça sature, et aucune saisie perdue
#   loadtest/capacite.sh endurance   une heure de service avec 300 personnes, travaux de nuit en même temps : mémoire et connexions stables
# Avant : une base avec les restaurants fictifs « charge-* » (LISEZMOI.md, étapes 1 et 6) et « pnpm build ».
# Réglages : BASE (altair_c1000), PORT (3190), COPIES du serveur (3, comme en ligne), COEURS de l'application (0,1,2), SECONDES de l'endurance (3600),
#            PLAFONDS (2.5 1.0 3.0) : mêmes plafonds que le serveur (application, base, total ; voir plafonds.sh), base comprise,
#            COEURS_ESSAI (3 : ce qui simule les personnes et les travaux de nuit), SERVEUR (un autre cluster-server.cjs, pour comparer deux versions).
set -euo pipefail
# Plafonds du serveur posés d'office quand la machine le permet (administrateur) ; PLAFONDS= pour s'en passer.
if [ -z "${PLAFONDS+x}" ] && [ "$(id -u)" = 0 ]; then PLAFONDS="2.5 1.0 3.0"; fi
cd "$(dirname "$0")/.."
MODE=${1:-rythme}
export BASE=${BASE:-altair_c1000} PORT=${PORT:-3190}
export DATABASE_URL=${ADMIN_URL:-postgres://altair:dev_only_password@localhost:5432/$BASE}
SITE=.next/standalone
[ -f "$SITE/server.js" ] || { echo "Site non construit : lancer « pnpm build » d'abord." >&2; exit 1; }
if curl -s -m 2 -o /dev/null "http://127.0.0.1:$PORT/api/health"; then echo "Un serveur répond déjà sur le port $PORT." >&2; exit 1; fi

# Même disposition que l'image du serveur (Dockerfile).
mkdir -p "$SITE/.next/static" "$SITE/public"
cp -r .next/static/. "$SITE/.next/static/"; cp -r public/. "$SITE/public/"
cp "${SERVEUR:-scripts/cluster-server.cjs}" "$SITE/cluster.cjs"

case $MODE in rythme) RESTAURANTS=20 ;; rupture) RESTAURANTS=200 ;; endurance) RESTAURANTS=30 ;; *) echo "Mode inconnu : $MODE" >&2; exit 1 ;; esac
node loadtest/preparer-capacite.mjs "$RESTAURANTS"

JOURNAL=$(mktemp -t capacite-XXXX.log)
if [ -n "${PLAFONDS:-}" ]; then
  # shellcheck disable=SC2086
  loadtest/plafonds.sh poser $PLAFONDS
  export ENTRER=1
fi
ALTAIR_SCHEDULER=off CPU=${COEURS:-0,1,2} ENTRY=cluster.cjs ALTAIR_APP_WORKERS=${COPIES:-3} ALTAIR_APP_WORKER_HEAP_MB=700 \
  bash loadtest/start-app.sh > "$JOURNAL" 2>&1 &
APP=$!
A_ARRETER=("$APP")
trap 'for p in "${A_ARRETER[@]}"; do kill "$p" 2>/dev/null || true; done; if [ -n "${PLAFONDS:-}" ]; then sleep 3; loadtest/plafonds.sh retirer; fi' EXIT
for _ in $(seq 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "Le serveur ne démarre pas, voir $JOURNAL" >&2; exit 1; }
# Premières pages ouvertes une fois, comme à chaque mise en ligne (deploy.sh). L'accueil public échoue ici : il attend HTTPS.
(cd "$SITE" && NODE_ENV=production RENDER_CHECK_URL="http://127.0.0.1:$PORT" RENDER_CHECK_WARM=1 RENDER_CHECK_MAX=1 \
  RENDER_CHECK_PAGES="/,/haccp,/planning,/achats/catalogue,/rh,/mon-planning,/finance/benefice,/finance/mon-argent" \
  node - < ../../deploy/render-check.js > /dev/null) || true
echo "Serveur prêt : ${COPIES:-3} copies, cœurs ${COEURS:-0,1,2}, base $BASE. Journal : $JOURNAL"

SORTIE=0
ESSAI=(taskset -c "${COEURS_ESSAI:-3}")
case $MODE in
  rythme) RAMPE=45 "${ESSAI[@]}" node loadtest/load-20.mjs 200 2 10 ;;
  rupture) "${ESSAI[@]}" node loadtest/rupture.mjs "${PALIERS:-20,30,40,50,60,80}" 40 || SORTIE=$? ;;
  endurance)
    node loadtest/surveiller.mjs "$APP" & SURVEILLANCE=$!; A_ARRETER+=("$SURVEILLANCE")
    SECONDES=${SECONDES:-3600}
    FIN=$((SECONDS + SECONDES))
    ( PASSES=0
      while [ $SECONDS -lt $FIN ]; do
        for h in 23:05 02:05 03:05 04:05 05:05 06:05 10:05; do
          [ $SECONDS -lt $FIN ] || break
          nice "${ESSAI[@]}" npx tsx loadtest/planificateur.ts "$h" 1 > "$JOURNAL.nuit" 2>&1 || echo "Travaux de $h en échec, voir $JOURNAL.nuit"
          PASSES=$((PASSES + 1)); echo "Travaux de $h : $(grep -m1 '^Passe' "$JOURNAL.nuit" || echo 'aucun bilan')"
        done
      done; echo "$PASSES passes des travaux de nuit" ) & NUIT=$!
    A_ARRETER+=("$NUIT")
    RAMPE=60 "${ESSAI[@]}" node loadtest/load-20.mjs "$SECONDES" 1 5
    kill "$SURVEILLANCE"; wait "$SURVEILLANCE" || true
    wait "$NUIT" || true ;;
esac
[ -z "${PLAFONDS:-}" ] || echo "Freiné par les plafonds : $(loadtest/plafonds.sh freine)"
echo "Erreurs écrites par le serveur : $(grep -ac '"level":"error"' "$JOURNAL" || true) (détail : $JOURNAL)"
exit "$SORTIE"
