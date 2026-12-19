#!/usr/bin/env bash
# Durcissement Nginx d'ALTAIR (audit sécurité du 17/12/2026, S-04 et S-12). À lancer en root (sudo) sur le serveur partagé.
#   sudo bash durcir-nginx.sh            applique
#   sudo bash durcir-nginx.sh --retirer  revient à l'état d'avant
# Ne touche QUE des fichiers d'ALTAIR : /etc/nginx/conf.d/altair-limites.conf (zones nommées altair_*, sans effet sur les
# autres sites) et les sites marqués « ALTAIR-SITE ». Klencio n'est ni lu ni modifié (deploy/KLENCIO-COHABITATION.md).
# Chaque site ALTAIR reçoit, dans chacun de ses blocs server : version de Nginx cachée, limite générale par adresse IP,
# limite stricte sur les envois des pages de connexion, d'inscription et de mot de passe, et (audit sécurité N-11, v0.594)
# un seul exemplaire des en-têtes nosniff et Referrer-Policy : ceux de Nginx (« always », pages d'erreur comprises), ceux
# de l'application masqués. Copie de sauvegarde, `nginx -t`
# avant tout rechargement, retour automatique à l'état d'avant si le test échoue ou si un site surveillé change de réponse.
set -euo pipefail
die() { echo "ERREUR : $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "à lancer avec sudo"
LIMITS=/etc/nginx/conf.d/altair-limites.conf
MARK="# ALTAIR-DURCI"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=/root/altair-install/nginx-$STAMP; install -d -m 700 "$BACKUP"
mapfile -t SITES < <(grep -l 'ALTAIR-SITE' /etc/nginx/sites-available/* 2>/dev/null || true)
[ "${#SITES[@]}" -gt 0 ] || die "aucun site ALTAIR (marqué ALTAIR-SITE) trouvé"
for f in "${SITES[@]}" "$LIMITS"; do [ -f "$f" ] && cp -p "$f" "$BACKUP/"; done
echo "Sauvegarde : $BACKUP"

codes() { for d in $(grep -ho 'server_name[^;]*' /etc/nginx/sites-enabled/* 2>/dev/null | awk '{for(i=2;i<=NF;i++)print $i}' | grep -v '^_$' | sort -u); do
  printf '%s %s\n' "$d" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' --resolve "$d:443:127.0.0.1" "https://$d/" || echo erreur)"; done; }
restore() {
  for f in "${SITES[@]}"; do cp -p "$BACKUP/$(basename "$f")" "$f"; done
  if [ -f "$BACKUP/$(basename "$LIMITS")" ]; then cp -p "$BACKUP/$(basename "$LIMITS")" "$LIMITS"; else rm -f "$LIMITS"; fi
  nginx -t >/dev/null 2>&1 && systemctl reload nginx
}
codes > "$BACKUP/avant.txt"

if [ "${1:-}" = "--retirer" ]; then
  for f in "${SITES[@]}"; do sed -i "/$MARK/d" "$f"; done
  rm -f "$LIMITS"
else
  cat > "$LIMITS" <<'CONF'
# ALTAIR — ajouté par durcir-nginx.sh. Zones utilisées seulement par les sites ALTAIR (aucun effet sur les autres sites).
limit_req_zone $binary_remote_addr zone=altair_general:10m rate=30r/s;
map "$request_method:$uri" $altair_cle_connexion {
    ~^POST:/(login|mot-de-passe-oublie|reinitialiser|inscription|installation|tablette|verifier|signer|controle)(/|$) $binary_remote_addr;
    default "";
}
limit_req_zone $altair_cle_connexion zone=altair_connexion:10m rate=10r/m;
CONF
  for f in "${SITES[@]}"; do
    sed -i "/$MARK/d" "$f"
    # Version cachée dans CHAQUE bloc server (redirections comprises), juste après son server_name.
    sed -i "/^[[:space:]]*server_name[[:space:]]/a\\
    server_tokens off; $MARK" "$f"
    sed -i "/client_max_body_size/a\\
    limit_req zone=altair_general burst=200 nodelay; $MARK\\
    limit_req zone=altair_connexion burst=10 nodelay; $MARK\\
    limit_req_status 429; $MARK\\
    proxy_hide_header X-Content-Type-Options; $MARK\\
    proxy_hide_header Referrer-Policy; $MARK" "$f"
    grep -q "$MARK" "$f" || echo "Attention : $f n'a pas de ligne client_max_body_size, non modifié"
  done
fi

if ! nginx -t 2>"$BACKUP/nginx-t.txt"; then cat "$BACKUP/nginx-t.txt" >&2; restore; die "nginx -t en échec : état d'avant remis"; fi
systemctl reload nginx; sleep 2
codes > "$BACKUP/apres.txt"
if ! diff -q "$BACKUP/avant.txt" "$BACKUP/apres.txt" >/dev/null; then
  diff "$BACKUP/avant.txt" "$BACKUP/apres.txt" || true; restore; die "un site a changé de réponse : état d'avant remis"
fi
echo "Sites (avant = après) :"; cat "$BACKUP/apres.txt"
echo "Terminé."
