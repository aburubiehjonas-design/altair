#!/usr/bin/env bash
# Installation UNIQUE d'ALTAIR sur un serveur Ubuntu déjà en service (ex. Klencio), en root :
#   sudo ALTAIR_DOMAIN=altair.klencio.com DEPLOY_PUBKEY="ssh-ed25519 AAAA… altair-deploy" bash install-shared.sh
# Variables facultatives : CERTBOT_EMAIL (si certbot n'a pas encore de compte), CHECK_DOMAINS (sites à surveiller,
# par défaut « klencio.com app.klencio.com »), ALTAIR_PORT (3100).
#
# Garanties (vérifiées à la fin, sinon le script s'arrête en erreur) :
#  - Docker SANS DROITS ROOT pour l'utilisateur « altair » : aucun démon Docker système, aucune règle de pare-feu
#    ajoutée au serveur (le réseau des conteneurs vit dans l'espace de l'utilisateur), aucun accès aux fichiers des
#    autres projets au-delà de ce qu'un utilisateur ordinaire peut lire (les conteneurs ne montent aucun dossier du serveur) ;
#  - ports 80/443 laissés à Nginx ; ALTAIR n'écoute que sur 127.0.0.1:3100 ;
#  - aucun fichier existant modifié : un site Nginx AJOUTÉ (/etc/nginx/sites-available/altair), certificat pour ce seul nom ;
#  - ressources plafonnées pour TOUT ce que lance l'utilisateur altair : 3 vCPU, 6 Go de RAM.
# Relançable sans risque : chaque étape déjà faite est sautée. Retour arrière : uninstall-shared.sh.
set -Eeuo pipefail
# Toute commande en échec est signalée avec sa ligne (texte de la commande non développé : aucun secret affiché).
trap 'rc=$?; printf "\nARRÊT ligne %s (code %s) : %s\n" "$LINENO" "$rc" "$BASH_COMMAND" >&2' ERR
log() { printf '\n== %s\n' "$*"; }
die() { printf '\nARRÊT : %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "à lancer avec sudo"

DOMAIN="${ALTAIR_DOMAIN:?ALTAIR_DOMAIN manquant}"
PUBKEY="${DEPLOY_PUBKEY:?DEPLOY_PUBKEY manquant (clé publique de déploiement)}"
PORT="${ALTAIR_PORT:-3100}"
CHECK_DOMAINS="${CHECK_DOMAINS:-klencio.com app.klencio.com}"
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "nom de domaine invalide : $DOMAIN"
[[ "$PUBKEY" =~ ^ssh-ed25519\ [A-Za-z0-9+/]+={0,2}(\ [A-Za-z0-9@._-]+)?$ ]] || die "clé publique invalide (ssh-ed25519 attendue)"
STATE=/root/altair-install; install -d -m 700 "$STATE"

# ---------------------------------------------------------------- 0. État initial (lecture seule)
log "0. Contrôles préalables"
. /etc/os-release
[ "$ID" = ubuntu ] || die "Ubuntu attendu (trouvé : $PRETTY_NAME)"
echo "Système : $PRETTY_NAME"
command -v nginx >/dev/null || die "Nginx introuvable"
systemctl is-active --quiet nginx || die "Nginx n'est pas actif"
grep -Rqs 'sites-enabled' /etc/nginx/nginx.conf || die "nginx.conf n'inclut pas sites-enabled : configuration à voir avec le mainteneur"
if ss -ltnH "sport = :$PORT" | grep -q .; then
  ss -ltnpH "sport = :$PORT" | grep -q 'rootlesskit\|docker' || die "le port $PORT est déjà utilisé par un autre programme"
fi
if systemctl is-active --quiet docker 2>/dev/null; then die "un Docker système est déjà actif : installation à revoir avec le mainteneur"; fi

snapshot() (   # empreinte de tout ce qui ne doit PAS changer (sous-shell tolérant : lecture seule)
  set +e +o pipefail; trap - ERR
  {
    echo "## ufw"; (ufw status verbose 2>/dev/null || echo "ufw absent")
    echo "## iptables"; (iptables-save 2>/dev/null | grep -v '^#' | sed 's/\[[0-9]*:[0-9]*\]//') || true
    echo "## ip6tables"; (ip6tables-save 2>/dev/null | grep -v '^#' | sed 's/\[[0-9]*:[0-9]*\]//') || true
    echo "## nft"; (nft list ruleset 2>/dev/null | grep -v 'packets [0-9]* bytes' ) || true
    echo "## ports 80/443"; ss -ltnpH '( sport = :80 or sport = :443 )' | awk '{print $4, $6}' | sed 's/pid=[0-9]*,fd=[0-9]*//g' | sort -u
    echo "## sysctl"; sysctl -n net.ipv4.ip_forward
    echo "## nginx (hors site altair)"; for f in /etc/nginx/nginx.conf /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*; do
      [ -e "$f" ] && [ "$(basename "$f")" != altair ] && sha256sum "$(readlink -f "$f")"; done
    echo "## crontabs"; ls /var/spool/cron/crontabs 2>/dev/null | grep -v '^altair$' | while read -r u; do echo "$u $(sha256sum < "/var/spool/cron/crontabs/$u")"; done
  } 2>/dev/null
  exit 0
)
site_codes() { for d in "$@"; do printf '%s %s\n' "$d" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' --resolve "$d:443:127.0.0.1" "https://$d/" || echo erreur)"; done; }
[ -f "$STATE/avant.txt" ] || { snapshot > "$STATE/avant.txt"; site_codes $CHECK_DOMAINS > "$STATE/sites-avant.txt"; }
echo "Sites surveillés :"; cat "$STATE/sites-avant.txt"

# ---------------------------------------------------------------- 1. Paquets Docker (sans démarrer de démon système)
log "1. Paquets Docker (dépôt officiel signé), aucun démon système démarré"
if ! dpkg -s docker-ce-rootless-extras >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  [ -f /etc/apt/keyrings/docker.asc ] || curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  # Empêche apt de démarrer les services pendant l'installation (le démon système ne doit jamais tourner).
  POLICY=/usr/sbin/policy-rc.d; CREATED_POLICY=false
  if [ ! -e "$POLICY" ]; then printf '#!/bin/sh\nexit 101\n' > "$POLICY"; chmod 755 "$POLICY"; CREATED_POLICY=true; fi
  trap '$CREATED_POLICY && rm -f /usr/sbin/policy-rc.d' EXIT
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
    docker-ce docker-ce-cli containerd.io docker-compose-plugin docker-ce-rootless-extras uidmap dbus-user-session slirp4netns
  $CREATED_POLICY && rm -f "$POLICY"; trap - EXIT
fi
systemctl disable --now docker.service docker.socket containerd.service >/dev/null 2>&1 || true
systemctl mask docker.service docker.socket >/dev/null 2>&1 || true
rm -f /var/run/docker.sock
echo "Démon Docker système : désactivé (seul le Docker de l'utilisateur altair est utilisé)"

# Ubuntu 24.04+ restreint les espaces de noms utilisateur. Ubuntu fournit déjà un profil AppArmor « rootlesskit »
# (/etc/apparmor.d/rootlesskit) qui les autorise pour ce seul programme : on l'utilise tel quel.
# Un second profil pour le même chemin crée un conflit d'attachement (exec refusé) : celui d'une version
# précédente de ce script est donc retiré s'il existe.
if [ -f /etc/apparmor.d/usr.bin.rootlesskit ] && grep -q 'local/usr.bin.rootlesskit' /etc/apparmor.d/usr.bin.rootlesskit; then
  apparmor_parser -R /etc/apparmor.d/usr.bin.rootlesskit 2>/dev/null || true
  rm -f /etc/apparmor.d/usr.bin.rootlesskit
  echo "Profil AppArmor en double (version précédente du script) retiré."
fi
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ]; then
  UBU_PROFILE=$(grep -lE '^[[:space:]]*profile[[:space:]]+rootlesskit[[:space:]]+/usr/bin/rootlesskit' /etc/apparmor.d/* 2>/dev/null | head -1 || true)
  if [ -n "$UBU_PROFILE" ]; then
    apparmor_parser -r "$UBU_PROFILE"   # recharge ce seul profil, sans redémarrer AppArmor
    echo "Profil AppArmor d'Ubuntu utilisé : $UBU_PROFILE"
  else
    cat > /etc/apparmor.d/usr.bin.rootlesskit <<'EOT'
abi <abi/4.0>,
include <tunables/global>

/usr/bin/rootlesskit flags=(unconfined) {
  userns,
  include if exists <local/usr.bin.rootlesskit>
}
EOT
    apparmor_parser -r /etc/apparmor.d/usr.bin.rootlesskit
  fi
fi

# ---------------------------------------------------------------- 2. Utilisateur altair et plafonds
log "2. Utilisateur système « altair » et plafonds de ressources"
id altair >/dev/null 2>&1 || adduser --disabled-password --gecos "ALTAIR" altair
chmod 750 /home/altair
if ! grep -q '^altair:' /etc/subuid; then
  start=$(awk -F: 'BEGIN{m=100000} {e=$2+$3; if(e>m)m=e} END{print m}' /etc/subuid /etc/subgid); usermod --add-subuids "$start-$((start+65535))" --add-subgids "$start-$((start+65535))" altair
fi
UIDN=$(id -u altair)
# Délégation cgroup (nécessaire aux limites CPU/mémoire des conteneurs sans root) — fichier ajouté, aucun existant modifié.
if [ ! -f /etc/systemd/system/user@.service.d/delegate.conf ]; then
  install -d /etc/systemd/system/user@.service.d
  printf '[Service]\nDelegate=cpu cpuset io memory pids\n' > /etc/systemd/system/user@.service.d/delegate.conf
  systemctl daemon-reload
fi
systemctl set-property "user-$UIDN.slice" CPUQuota=300% MemoryMax=6G MemoryHigh=5G >/dev/null
loginctl enable-linger altair
for _ in $(seq 1 30); do [ -S "/run/user/$UIDN/bus" ] && break; sleep 1; done
[ -S "/run/user/$UIDN/bus" ] || die "session systemd de l'utilisateur altair non démarrée"
as_altair() { runuser -u altair -- env HOME=/home/altair XDG_RUNTIME_DIR="/run/user/$UIDN" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$UIDN/bus" "$@"; }

# ---------------------------------------------------------------- 3. Docker sans root pour altair
log "3. Docker sans droits root (utilisateur altair)"
as_altair bash -c 'install -d -m 700 ~/.config/docker && [ -f ~/.config/docker/daemon.json ] || cat > ~/.config/docker/daemon.json <<JSON
{ "ip": "127.0.0.1", "log-driver": "local", "log-opts": { "max-size": "10m", "max-file": "3" } }
JSON'
diag_rootless() {   # diagnostic en lecture seule, affiché uniquement en cas d'échec
  echo "--- Diagnostic Docker sans root (lecture seule)"
  ls -l /etc/apparmor.d/ | grep -i rootless || true
  aa-status 2>/dev/null | grep -iE 'rootless' || true
  dmesg 2>/dev/null | grep -iE 'apparmor.*(rootless|userns)' | tail -10 || true
  as_altair journalctl --user -u docker --no-pager -n 30 2>&1 | tail -30 || true
}
if ! as_altair systemctl --user is-active --quiet docker; then
  as_altair dockerd-rootless-setuptool.sh install || { diag_rootless; die "installation de Docker sans root en échec (diagnostic ci-dessus)"; }
fi
as_altair systemctl --user enable --now docker >/dev/null 2>&1
grep -q DOCKER_HOST /home/altair/.profile 2>/dev/null || echo 'export DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock' >> /home/altair/.profile
as_altair env DOCKER_HOST="unix:///run/user/$UIDN/docker.sock" docker info --format 'Docker {{.ServerVersion}} — options : {{.SecurityOptions}}' \
  | grep rootless || { diag_rootless; die "Docker sans root non opérationnel"; }

# ---------------------------------------------------------------- 4. Dossier, secrets générés sur place, clé de déploiement
log "4. Dossier /opt/altair, fichier .env (généré ici, jamais affiché), clé de déploiement"
install -d -m 750 -o altair -g altair /opt/altair
install -d -m 700 -o altair -g altair /opt/altair/backups
if [ ! -f /opt/altair/.env ]; then
  umask 077
  cat > /opt/altair/.env <<EOF
ALTAIR_MODE=shared
ALTAIR_PORT=$PORT
ALTAIR_DOMAIN=$DOMAIN
ACME_EMAIL=non-utilise@altair.invalid
POSTGRES_USER=altair
POSTGRES_DB=altair_prod
POSTGRES_PASSWORD=$(openssl rand -hex 32)
SESSION_TTL_HOURS=12
ALTAIR_SETUP_TOKEN=$(openssl rand -hex 24)
ALTAIR_APP_WORKERS=3
ALTAIR_APP_MEM=3g
ALTAIR_APP_CPUS=2.5
ALTAIR_DB_MEM=2g
ALTAIR_DB_CPUS=1.0
EOF
  umask 022
  chown altair:altair /opt/altair/.env; chmod 600 /opt/altair/.env
fi
grep -qx "ALTAIR_DOMAIN=$DOMAIN" /opt/altair/.env || sed -i "s|^ALTAIR_DOMAIN=.*|ALTAIR_DOMAIN=$DOMAIN|" /opt/altair/.env
install -d -m 700 -o altair -g altair /home/altair/.ssh
AK=/home/altair/.ssh/authorized_keys; touch "$AK"
KEYBODY=$(echo "$PUBKEY" | awk '{print $2}')
grep -q "$KEYBODY" "$AK" || echo "restrict $PUBKEY" >> "$AK"   # restrict : ni tunnel, ni redirection, ni agent
chown altair:altair "$AK"; chmod 600 "$AK"
CRON_CUR=$(crontab -u altair -l 2>/dev/null || true)   # aucune crontab au premier passage : pas une erreur
{ printf '%s\n' "$CRON_CUR" | grep -v -e 'altair/backup.sh' -e '^$' || true
  echo "0 3 * * * /opt/altair/backup.sh daily >> /opt/altair/backups/backup.log 2>&1"; } | crontab -u altair -
if sshd -T 2>/dev/null | grep -Eqi '^(allowusers|allowgroups) '; then
  sshd -T | grep -Ei '^(allowusers|allowgroups) ' | grep -qw altair || echo "ATTENTION : sshd limite les comptes autorisés (AllowUsers/AllowGroups) ; « altair » n'y figure pas. Non modifié : à voir avec le mainteneur."
fi

# ---------------------------------------------------------------- 5. Site Nginx (ajout) et certificat
log "5. Site Nginx pour $DOMAIN"
SITE=/etc/nginx/sites-available/altair
if [ -f "$SITE" ] && ! grep -q 'ALTAIR-SITE' "$SITE"; then die "$SITE existe déjà et n'a pas été créé par ALTAIR"; fi
if [ -f "$SITE" ] && ! grep -Eq "server_name[[:space:]]+$DOMAIN;" "$SITE"; then
  # Changement d'adresse (ex. .com → .fr) : possible tant qu'aucun certificat n'a été posé sur l'ancienne.
  grep -q 'listen 443' "$SITE" && die "le site ALTAIR a déjà un certificat pour une autre adresse : changement à faire avec le mainteneur"
  echo "Adresse modifiée : site ALTAIR régénéré pour $DOMAIN"; rm -f "$SITE"
fi
if [ ! -f "$SITE" ]; then
  cat > "$SITE" <<EOF
# ALTAIR-SITE — ajouté par install-shared.sh. Ne concerne que $DOMAIN (pas de default_server).
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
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
}
EOF
fi
ln -sfn "$SITE" /etc/nginx/sites-enabled/altair
if ! nginx -t 2>"$STATE/nginx-t.txt"; then rm -f /etc/nginx/sites-enabled/altair; cat "$STATE/nginx-t.txt"; die "nginx -t en échec : site ALTAIR retiré, Nginx non rechargé"; fi
systemctl reload nginx

if grep -q 'listen 443' "$SITE"; then echo "Certificat déjà en place."
elif ! command -v certbot >/dev/null; then echo "certbot absent : HTTPS d'ALTAIR à mettre en place avec le mainteneur (Klencio non touché)."
else
  MYIPS=$(ip -o addr show scope global | awk '{print $4}' | cut -d/ -f1 || true)
  DNSIP=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)
  if [ -z "$DNSIP" ] || ! grep -qx "$DNSIP" <<< "$MYIPS"; then
    echo "DNS : $DOMAIN ne pointe pas encore sur ce serveur (${DNSIP:-aucune adresse}). Certificat reporté : relancer ce script une fois le DNS actif."
  else
    ACCOUNT=$(ls /etc/letsencrypt/accounts/*/directory/ 2>/dev/null | grep -c . || true)
    MAIL=(); if [ -n "${CERTBOT_EMAIL:-}" ]; then MAIL=(-m "$CERTBOT_EMAIL"); elif [ "$ACCOUNT" = 0 ]; then MAIL=(--register-unsafely-without-email); fi
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${MAIL[@]}"
    nginx -t && systemctl reload nginx
  fi
fi

# ---------------------------------------------------------------- 6. Contrôle final : rien n'a changé pour les autres
log "6. Contrôle de cohabitation"
snapshot > "$STATE/apres.txt"; site_codes $(awk '{print $1}' "$STATE/sites-avant.txt") > "$STATE/sites-apres.txt"
if diff -u "$STATE/avant.txt" "$STATE/apres.txt" > "$STATE/diff.txt"; then echo "Pare-feu, ports 80/443, configuration Nginx existante et crontabs : inchangés."
else cat "$STATE/diff.txt"; die "différence détectée par rapport à l'état initial (détail ci-dessus, fichiers dans $STATE)"; fi
if diff -q "$STATE/sites-avant.txt" "$STATE/sites-apres.txt" >/dev/null; then echo "Sites surveillés : mêmes réponses qu'avant."; cat "$STATE/sites-apres.txt"
else paste "$STATE/sites-avant.txt" "$STATE/sites-apres.txt"; die "un site surveillé ne répond plus comme avant"; fi
for d in /var/www/klencio /var/klencio; do
  [ -e "$d" ] || continue
  if runuser -u altair -- test -r "$d"; then echo "Info : l'utilisateur altair peut lister $d (droits actuels du dossier, non modifiés ; les conteneurs n'y ont pas accès)."; fi
done
echo; echo "Installation terminée. Prochaine étape : le déploiement automatique depuis GitHub Actions."
