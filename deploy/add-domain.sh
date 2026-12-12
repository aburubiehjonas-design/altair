#!/usr/bin/env bash
# Nouvelle adresse pour ALTAIR (ex. altair.paris) sur le serveur partagé avec Klencio, en root :
#   sudo bash add-domain.sh            (adresse par défaut : altair.paris, avec www.altair.paris)
#   sudo NEW_DOMAIN=altair.paris bash add-domain.sh
#
# Ce que fait le script (et seulement ça) :
#  1. vérifie que le DNS de l'adresse et de www pointe sur CE serveur (sinon il s'arrête sans rien changer) ;
#  2. AJOUTE un site Nginx /etc/nginx/sites-available/altair-<adresse> (marqué ALTAIR-SITE, sans default_server),
#     `nginx -t` avant chaque rechargement, retiré si le test échoue ;
#  3. demande un certificat Let's Encrypt pour ces deux noms seulement (`certbot certonly --nginx` : aucun fichier
#     Nginx modifié par certbot), renouvelé par le timer certbot déjà en place ;
#  4. pose la configuration HTTPS finale : http → https, www → adresse sans www, proxy vers 127.0.0.1:3100 ;
#  5. écrit APP_URL=https://<adresse> dans /opt/altair/.env (pris en compte au prochain déploiement) ;
#  6. contrôle que rien n'a changé pour Klencio (empreintes Nginx hors ALTAIR, réponses de klencio.com et app.klencio.com).
# L'ancien site (/etc/nginx/sites-available/altair, altair.klencio.fr) n'est PAS modifié : c'est l'application qui renvoie
# les visiteurs de navigateur vers la nouvelle adresse (v0.340), les applications des stores y restent.
# Relançable sans risque. Retour arrière : sudo bash add-domain.sh --retirer (retire le site ajouté ; certificat gardé).
set -Eeuo pipefail
trap 'rc=$?; printf "\nARRÊT ligne %s (code %s) : %s\n" "$LINENO" "$rc" "$BASH_COMMAND" >&2' ERR
log() { printf '\n== %s\n' "$*"; }
die() { printf '\nARRÊT : %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "à lancer avec sudo"

DOMAIN="${NEW_DOMAIN:-altair.paris}"
WWW="www.$DOMAIN"
PORT="${ALTAIR_PORT:-3100}"
CHECK_DOMAINS="${CHECK_DOMAINS:-klencio.com app.klencio.com altair.klencio.fr}"
ENV_FILE="${ALTAIR_ENV_FILE:-/opt/altair/.env}"
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "nom de domaine invalide : $DOMAIN"
SITE="/etc/nginx/sites-available/altair-$DOMAIN"
LINK="/etc/nginx/sites-enabled/altair-$DOMAIN"
STATE=/root/altair-install; install -d -m 700 "$STATE"

reload_nginx() {
  if ! nginx -t 2>"$STATE/nginx-t.txt"; then
    rm -f "$LINK"; cat "$STATE/nginx-t.txt" >&2
    nginx -t >/dev/null 2>&1 && systemctl reload nginx
    die "nginx -t en échec : site $DOMAIN retiré, configuration précédente gardée"
  fi
  systemctl reload nginx
}

if [ "${1:-}" = "--retirer" ]; then
  log "Retrait du site $DOMAIN"
  [ -f "$SITE" ] && ! grep -q 'ALTAIR-SITE' "$SITE" && die "$SITE n'a pas été créé par ALTAIR"
  rm -f "$LINK" "$SITE"; reload_nginx
  echo "Site $DOMAIN retiré (certificat gardé dans /etc/letsencrypt). APP_URL de $ENV_FILE à remettre si besoin."
  exit 0
fi

# ---------------------------------------------------------------- 0. Contrôles (lecture seule)
log "0. Contrôles préalables"
command -v nginx >/dev/null || die "Nginx introuvable"
systemctl is-active --quiet nginx || die "Nginx n'est pas actif"
command -v certbot >/dev/null || die "certbot absent : à voir avec le mainteneur"
[ -f "$ENV_FILE" ] || die "$ENV_FILE introuvable (ALTAIR n'est pas installé ici ?)"
if [ -f "$SITE" ] && ! grep -q 'ALTAIR-SITE' "$SITE"; then die "$SITE existe déjà et n'a pas été créé par ALTAIR"; fi
if grep -RlsE "server_name[^;]*[[:space:]]($DOMAIN|$WWW)[[:space:];]" /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ | grep -v "altair-$DOMAIN" | grep -q .; then
  die "un autre site Nginx déclare déjà $DOMAIN : rien n'est modifié"
fi
MYIPS=$(ip -o addr show scope global | awk '{print $4}' | cut -d/ -f1 || true)
for name in "$DOMAIN" "$WWW"; do
  v4=$(getent ahostsv4 "$name" 2>/dev/null | awk '{print $1}' | sort -u || true)
  [ -n "$v4" ] || die "DNS : $name n'a pas encore d'adresse IPv4. Réessayer quand la zone OVH est à jour."
  for ip in $v4; do grep -qx "$ip" <<< "$MYIPS" || die "DNS : $name pointe sur $ip, pas sur ce serveur. Réessayer plus tard."; done
  v6=$(getent ahostsv6 "$name" 2>/dev/null | awk '{print $1}' | grep ':' | grep -vi '^::ffff:' | sort -u || true)  # ::ffff:a.b.c.d = IPv4 écrite en IPv6
  for ip in $v6; do grep -qix "$ip" <<< "$MYIPS" || die "DNS : $name a une adresse IPv6 ($ip) qui n'est pas ce serveur. Supprimer la ligne AAAA chez OVH."; done
  echo "DNS OK : $name → $(tr '\n' ' ' <<< "$v4$v6")"
done

snapshot() (
  set +e +o pipefail; trap - ERR
  for f in /etc/nginx/nginx.conf /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*; do
    [ -e "$f" ] || continue
    case "$(basename "$f")" in altair|altair-*) continue ;; esac
    sha256sum "$(readlink -f "$f")"
  done
  exit 0
)
site_codes() { for d in "$@"; do printf '%s %s\n' "$d" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' --resolve "$d:443:127.0.0.1" "https://$d/" || echo erreur)"; done; }
snapshot > "$STATE/domaine-avant.txt"; site_codes $CHECK_DOMAINS > "$STATE/domaine-sites-avant.txt"
echo "Sites surveillés :"; cat "$STATE/domaine-sites-avant.txt"

V6=""; [ -s /proc/net/if_inet6 ] && V6=1   # écoute IPv6 seulement si le serveur a IPv6 (comme le site altair existant)
listen() { echo "    listen $1;"; [ -n "$V6" ] && echo "    listen [::]:$1;"; return 0; }

proxy_block() {
  cat <<EOF
    client_max_body_size 6m;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_read_timeout 60s;
    }
EOF
}

# ---------------------------------------------------------------- 1. Site HTTP (validation du certificat)
CERT="/etc/letsencrypt/live/$DOMAIN/fullchain.pem"
if [ ! -f "$CERT" ]; then
  log "1. Site HTTP provisoire pour $DOMAIN et $WWW"
  { echo "# ALTAIR-SITE — ajouté par add-domain.sh. Ne concerne que $DOMAIN et $WWW (pas de default_server)."
    echo "server {"; listen 80; echo "    server_name $DOMAIN $WWW;"; proxy_block; echo "}"; } > "$SITE"
  ln -sfn "$SITE" "$LINK"; reload_nginx

  log "2. Certificat Let's Encrypt pour $DOMAIN et $WWW seulement"
  ACCOUNT=$(ls /etc/letsencrypt/accounts/*/directory/ 2>/dev/null | grep -c . || true)
  MAIL=(); if [ -n "${CERTBOT_EMAIL:-}" ]; then MAIL=(-m "$CERTBOT_EMAIL"); elif [ "$ACCOUNT" = 0 ]; then MAIL=(--register-unsafely-without-email); fi
  certbot certonly --nginx --cert-name "$DOMAIN" -d "$DOMAIN" -d "$WWW" --non-interactive --agree-tos "${MAIL[@]}"
  [ -f "$CERT" ] || die "certificat introuvable après certbot"
else
  echo "Certificat déjà présent : $CERT"
fi

# ---------------------------------------------------------------- 3. Configuration HTTPS finale
log "3. HTTPS : $DOMAIN (www renvoie vers $DOMAIN)"
SSL_OPTS=""; [ -f /etc/letsencrypt/options-ssl-nginx.conf ] && SSL_OPTS="    include /etc/letsencrypt/options-ssl-nginx.conf;"
DH=""; [ -f /etc/letsencrypt/ssl-dhparams.pem ] && DH="    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;"
ssl_lines() { printf '    ssl_certificate /etc/letsencrypt/live/%s/fullchain.pem;\n    ssl_certificate_key /etc/letsencrypt/live/%s/privkey.pem;\n' "$DOMAIN" "$DOMAIN"; [ -n "$SSL_OPTS" ] && echo "$SSL_OPTS"; [ -n "$DH" ] && echo "$DH"; return 0; }
rm -f "$STATE/altair-$DOMAIN.precedent"; [ -f "$SITE" ] && cp -a "$SITE" "$STATE/altair-$DOMAIN.precedent"
{
  echo "# ALTAIR-SITE — ajouté par add-domain.sh. Ne concerne que $DOMAIN et $WWW (pas de default_server)."
  echo "server {"; listen 80; echo "    server_name $DOMAIN $WWW;"
  echo "    location / { return 301 https://$DOMAIN\$request_uri; }"; echo "}"
  echo "server {"; listen "443 ssl"; echo "    server_name $WWW;"; ssl_lines
  echo "    return 301 https://$DOMAIN\$request_uri;"; echo "}"
  echo "server {"; listen "443 ssl"; echo "    server_name $DOMAIN;"; ssl_lines; proxy_block; echo "}"
} > "$SITE.nouveau"
mv "$SITE.nouveau" "$SITE"; ln -sfn "$SITE" "$LINK"
if ! nginx -t 2>"$STATE/nginx-t.txt"; then
  cat "$STATE/nginx-t.txt" >&2
  if [ -f "$STATE/altair-$DOMAIN.precedent" ]; then cp -a "$STATE/altair-$DOMAIN.precedent" "$SITE"; else rm -f "$LINK"; fi
  nginx -t >/dev/null 2>&1 && systemctl reload nginx
  die "nginx -t en échec sur la configuration HTTPS : version précédente remise"
fi
systemctl reload nginx

# ---------------------------------------------------------------- 4. Adresse officielle d'ALTAIR
log "4. APP_URL=https://$DOMAIN dans $ENV_FILE (appliqué au prochain déploiement)"
cp -a "$ENV_FILE" "$STATE/env.avant-$DOMAIN"; chmod 600 "$STATE/env.avant-$DOMAIN"
if grep -q '^APP_URL=' "$ENV_FILE"; then sed -i "s|^APP_URL=.*|APP_URL=https://$DOMAIN|" "$ENV_FILE"
else [ -n "$(tail -c1 "$ENV_FILE")" ] && echo >> "$ENV_FILE"; echo "APP_URL=https://$DOMAIN" >> "$ENV_FILE"; fi
grep -c '^APP_URL=' "$ENV_FILE" | grep -qx 1 || die "APP_URL en double dans $ENV_FILE"

# ---------------------------------------------------------------- 5. Contrôles finaux
log "5. Contrôles"
snapshot > "$STATE/domaine-apres.txt"
diff -u "$STATE/domaine-avant.txt" "$STATE/domaine-apres.txt" || die "un fichier Nginx hors ALTAIR a changé : à examiner"
site_codes $CHECK_DOMAINS > "$STATE/domaine-sites-apres.txt"
diff -u "$STATE/domaine-sites-avant.txt" "$STATE/domaine-sites-apres.txt" || die "la réponse d'un site surveillé a changé : à examiner"
for u in "https://$DOMAIN/" "https://$DOMAIN/api/health" "https://$WWW/" "http://$DOMAIN/"; do
  h=${u#*://}; h=${h%%/*}; p=443; [[ "$u" == http://* ]] && p=80
  printf '%s %s\n' "$u" "$(curl -s -o /dev/null -m 15 -w '%{http_code} %{redirect_url}' --resolve "$h:$p:127.0.0.1" "$u" || echo erreur)"
done
echo "Klencio inchangé. $DOMAIN en service. Prochaine étape : mise en ligne de la version qui renvoie altair.klencio.fr vers $DOMAIN."
