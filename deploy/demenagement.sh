#!/usr/bin/env bash
# Déménager ALTAIR sur un serveur à lui (lot D « rachat », v0.668), procédure : docs/exploitation/SEPARATION_HEBERGEMENT.md.
# Ne touche à rien hors d'ALTAIR (ni Nginx, ni fichiers, ni base de Klencio) et ne modifie jamais la base : lecture seule.
#
#   ./demenagement.sh inventaire [fichier.tsv]   nombre exact de lignes de chaque table + migrations, base ALTAIR de CE serveur
#   ./demenagement.sh comparer ancien.tsv nouveau.tsv   0 si identiques, sinon la liste des écarts (code 1)
#   ./demenagement.sh verifier-cible domaine      contrôles du nouveau serveur avant la bascule (Docker, pare-feu, .env, DNS)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"

compose() {
  local mode; mode=$(grep '^ALTAIR_MODE=' .env 2>/dev/null | cut -d= -f2- || true)
  if [ "$mode" = "shared" ]; then
    docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env "$@"
  else
    docker compose -f docker-compose.prod.yml --env-file .env "$@"
  fi
}

inventaire() {
  local out="${1:-inventaire-$(date -u +%Y%m%dT%H%M%SZ).tsv}"
  # Une requête qui en écrit une autre : un count(*) exact par table du schéma public, puis le nombre de migrations.
  compose exec -T db sh -c 'psql -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$out" <<'SQL'
SELECT string_agg(format('SELECT %L || E''\t'' || count(*) FROM public.%I', tablename, tablename), ' UNION ALL ' ORDER BY tablename)
FROM pg_tables WHERE schemaname = 'public' \gexec
SELECT '__migrations' || E'\t' || count(*) FROM drizzle.__drizzle_migrations;
SQL
  sort -o "$out" "$out"
  echo "Inventaire : $out ($(wc -l < "$out") lignes)"
}

comparer() {
  [ -f "$1" ] && [ -f "$2" ] || { echo "Usage : $0 comparer ancien.tsv nouveau.tsv" >&2; exit 2; }
  local diffs; diffs=$(join -t $'\t' -a1 -a2 -e '(absente)' -o 0,1.2,2.2 <(sort "$1") <(sort "$2") | awk -F'\t' '$2 != $3')
  if [ -z "$diffs" ]; then
    echo "Identiques : $(wc -l < "$1") tables et migrations, mêmes nombres de lignes."
  else
    echo "Écarts (table, ancien, nouveau) :"; echo "$diffs"; exit 1
  fi
}

verifier_cible() {
  local domaine="${1:?Usage : $0 verifier-cible altair.paris}" ok=1
  check() { if eval "$2" >/dev/null 2>&1; then echo "OK   $1"; else echo "NON  $1"; ok=0; fi; }
  check "Docker répond" "docker info"
  check "fichier .env présent (copie de celui de l'ancien serveur)" "test -s .env"
  check "ALTAIR_MODE n'est pas « shared » (serveur à ALTAIR seul)" "! grep -q '^ALTAIR_MODE=shared' .env"
  check "clé de chiffrement présente dans .env" "grep -q '^ALTAIR_ENCRYPTION_KEY=.\+' .env"
  check "pare-feu actif (ufw)" "ufw status | grep -q 'Status: active'"
  check "aucun autre site web sur ce serveur (ports 80/443 libres ou tenus par ALTAIR)" \
    "! ss -ltnp 2>/dev/null | grep -E ':(80|443) ' | grep -vq -E 'docker|caddy'"
  check "base ALTAIR démarrée" "compose exec -T db pg_isready"
  local ip; ip=$(curl -fsS -m 10 https://api.ipify.org || true)
  local dns; dns=$(getent ahostsv4 "$domaine" | awk 'NR==1{print $1}' || true)
  if [ -n "$ip" ] && [ "$ip" = "$dns" ]; then echo "OK   $domaine pointe déjà ici ($ip)"; else echo "INFO $domaine pointe vers ${dns:-?}, ce serveur est ${ip:-?} (normal avant la bascule DNS)"; fi
  [ "$ok" = 1 ] && echo "Nouveau serveur prêt." || { echo "Nouveau serveur pas prêt : corriger les lignes NON."; exit 1; }
}

case "${1:-}" in
  inventaire) shift; inventaire "$@" ;;
  comparer) shift; comparer "$@" ;;
  verifier-cible) shift; verifier_cible "$@" ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
