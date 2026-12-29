#!/bin/bash
# Test de charge LOCAL : enferme l'application et PostgreSQL dans les mêmes plafonds de processeur que le serveur (deploy/KLENCIO-COHABITATION.md :
# 3 vCPU pour tout ALTAIR, dont ALTAIR_APP_CPUS pour l'application et ALTAIR_DB_CPUS pour la base). Demande d'être administrateur de la machine.
#   loadtest/plafonds.sh poser <application> <base> <total>     ex. poser 2.0 1.0 3.0 (met aussi tout PostgreSQL sous le plafond de la base)
#   loadtest/plafonds.sh entrer <pid>                           met ce processus (et ses futurs enfants) sous le plafond de l'application
#   loadtest/plafonds.sh retirer                                PostgreSQL ressort, les plafonds disparaissent
#   loadtest/plafonds.sh freine                                 temps passé à attendre à cause du plafond, en ms : application, base, total
set -euo pipefail
if [ -f /sys/fs/cgroup/cgroup.controllers ]; then V=2 R=/sys/fs/cgroup; else V=1 R=/sys/fs/cgroup/cpu; fi
G=$R/altair_essai
plafond() { # dossier, nombre de cœurs
  local us; us=$(awk -v n="$2" 'BEGIN { printf "%d", n * 100000 }')
  if [ $V = 2 ]; then echo "$us 100000" > "$1/cpu.max"; else echo 100000 > "$1/cpu.cfs_period_us"; echo "$us" > "$1/cpu.cfs_quota_us"; fi
}
base() { pgrep -x postgres || true; }
case ${1:-} in
  poser)
    [ $V = 1 ] || echo +cpu > $R/cgroup.subtree_control
    mkdir -p "$G"; plafond "$G" "$4"
    [ $V = 1 ] || echo +cpu > "$G/cgroup.subtree_control"
    mkdir -p "$G/app" "$G/base"; plafond "$G/app" "$2"; plafond "$G/base" "$3"
    # Deux passages : une connexion ouverte pendant le premier garderait l'ancienne place.
    for _ in 1 2; do for p in $(base); do echo "$p" > "$G/base/cgroup.procs" 2>/dev/null || true; done; done ;;
  entrer) echo "$2" > "$G/app/cgroup.procs" ;;
  freine) for d in app base .; do awk -v d="$d" '/^throttled_time/ { t = $2 / 1e6 } /^throttled_usec/ { t = $2 / 1e3 } END { printf "%s %d ms  ", d, t }' "$G/$d/cpu.stat"; done; echo ;;
  retirer)
    [ -d "$G" ] || exit 0
    for d in app base; do for p in $(cat "$G/$d/cgroup.procs" 2>/dev/null); do echo "$p" > "$R/cgroup.procs" 2>/dev/null || true; done; rmdir "$G/$d" 2>/dev/null || true; done
    rmdir "$G" 2>/dev/null || echo "Plafonds encore utilisés : $G" >&2 ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
