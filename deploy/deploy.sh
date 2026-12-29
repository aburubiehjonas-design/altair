#!/usr/bin/env bash
# Déploiement d'une version sur le serveur. Appelé par GitHub Actions via SSH :
#   deploy.sh <image_app> <image_tools>
# 1) sauvegarde de la base  2) migrations  3) redémarrage de l'app  4) contrôle de santé
# En cas d'échec du contrôle de santé, l'image précédente est relancée.
set -euo pipefail
# Docker sans droits root (mode partagé) : socket propre à l'utilisateur altair.
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
cd "$(dirname "$(readlink -f "$0")")"
APP_IMAGE="$1"; TOOLS_IMAGE="$2"
[[ "$APP_IMAGE" =~ ^ghcr\.io/[a-z0-9._/-]+(:[A-Za-z0-9._-]+|@sha256:[a-f0-9]{64})$ ]] || { echo "Image invalide"; exit 2; }
[[ "$TOOLS_IMAGE" =~ ^ghcr\.io/[a-z0-9._/-]+(:[A-Za-z0-9._-]+|@sha256:[a-f0-9]{64})$ ]] || { echo "Image invalide"; exit 2; }

# Jeton GHCR (lecture des images) reçu sur l'entrée standard : jamais en argument ni dans les journaux.
# Lignes suivantes (facultatives) : identifiants de l'application Google d'ALTAIR (puis 2 lignes vides) (secrets GitHub), écrits dans .env,
# puis clés des notifications des applications des stores (v0.414) : compte de service Firebase et clé APNs (base64 sur une
# ligne), identifiant de la clé APNs, équipe Apple ; la clé de ping Healthchecks (v0.415) ; enfin l'application Meta (v0.449).
GOOGLE_ID=""; GOOGLE_SECRET=""; FCM_SA=""; APNS_P8=""; APNS_KID=""; APNS_TEAM=""; HC_KEY=""; META_ID=""; META_SECRET=""; OFF_END=""; OFF_BUCKET=""; OFF_KEY=""; OFF_SECRET=""; DPAE_SIRET=""; DPAE_NOM=""; DPAE_PRENOM=""; DPAE_MDP=""; DPAE_MODE=""
AW_PASS=""; AW_TEAM=""; AW_P12=""; AW_PWD=""; AW_WWDR=""; GW_ISSUER=""; GW_SA=""; SENTRY=""
if [ ! -t 0 ]; then
  STDIN_DATA=$(cat)
  GHCR_TOKEN=$(printf '%s\n' "$STDIN_DATA" | sed -n 1p)
  GOOGLE_ID=$(printf '%s\n' "$STDIN_DATA" | sed -n 2p)
  GOOGLE_SECRET=$(printf '%s\n' "$STDIN_DATA" | sed -n 3p)
  # Lignes 4 et 5 : ancienne application Canva (retirée, audit APP-12), laissées vides pour garder l'ordre.
  FCM_SA=$(printf '%s\n' "$STDIN_DATA" | sed -n 6p)
  APNS_P8=$(printf '%s\n' "$STDIN_DATA" | sed -n 7p)
  APNS_KID=$(printf '%s\n' "$STDIN_DATA" | sed -n 8p)
  APNS_TEAM=$(printf '%s\n' "$STDIN_DATA" | sed -n 9p)
  HC_KEY=$(printf '%s\n' "$STDIN_DATA" | sed -n 10p)
  META_ID=$(printf '%s\n' "$STDIN_DATA" | sed -n 11p)
  META_SECRET=$(printf '%s\n' "$STDIN_DATA" | sed -n 12p)
  # Copie de la base hors serveur (OPS-03, Jonas 17/12/2026) : stockage compatible S3 (Cloudflare R2), facultative.
  OFF_END=$(printf '%s\n' "$STDIN_DATA" | sed -n 13p)
  OFF_BUCKET=$(printf '%s\n' "$STDIN_DATA" | sed -n 14p)
  OFF_KEY=$(printf '%s\n' "$STDIN_DATA" | sed -n 15p)
  OFF_SECRET=$(printf '%s\n' "$STDIN_DATA" | sed -n 16p)
  # DPAE par l'API de l'URSSAF (facultative) : SIRET, puis nom, prénom et mot de passe en base64, puis le mode.
  DPAE_SIRET=$(printf '%s\n' "$STDIN_DATA" | sed -n 17p)
  DPAE_NOM=$(printf '%s\n' "$STDIN_DATA" | sed -n 18p)
  DPAE_PRENOM=$(printf '%s\n' "$STDIN_DATA" | sed -n 19p)
  DPAE_MDP=$(printf '%s\n' "$STDIN_DATA" | sed -n 20p)
  DPAE_MODE=$(printf '%s\n' "$STDIN_DATA" | sed -n 21p)
  # Cartes de fidélité dans les Wallet (v0.571, facultatives) : Apple (lignes 22 à 26) puis Google (27 et 28).
  AW_PASS=$(printf '%s\n' "$STDIN_DATA" | sed -n 22p)
  AW_TEAM=$(printf '%s\n' "$STDIN_DATA" | sed -n 23p)
  AW_P12=$(printf '%s\n' "$STDIN_DATA" | sed -n 24p)
  AW_PWD=$(printf '%s\n' "$STDIN_DATA" | sed -n 25p)
  AW_WWDR=$(printf '%s\n' "$STDIN_DATA" | sed -n 26p)
  GW_ISSUER=$(printf '%s\n' "$STDIN_DATA" | sed -n 27p)
  GW_SA=$(printf '%s\n' "$STDIN_DATA" | sed -n 28p)
  # Suivi des erreurs (v0.806, facultatif) : adresse d'envoi du projet Sentry d'ALTAIR.
  SENTRY=$(printf '%s\n' "$STDIN_DATA" | sed -n 29p)
  unset STDIN_DATA
  if [ -n "$GHCR_TOKEN" ]; then
    printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USER:-github-actions}" --password-stdin >/dev/null
    trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT
  fi
  unset GHCR_TOKEN
fi

PREVIOUS_IMAGE=$(grep '^ALTAIR_IMAGE=' .env | cut -d= -f2- || true)
# Outils (migrations, création d'administrateur) remis avec l'application en cas de retour arrière (audit OPS-09).
PREVIOUS_TOOLS=$(grep '^ALTAIR_TOOLS_IMAGE=' .env | cut -d= -f2- || true)
# Images de cette version exportées pour Docker Compose (indispensable au premier déploiement, quand .env ne les contient pas encore).
export ALTAIR_IMAGE="$APP_IMAGE" ALTAIR_TOOLS_IMAGE="$TOOLS_IMAGE"
# Écrit NOM=valeur dans .env, telle quelle et sans programme extérieur : une valeur ne passe jamais par une ligne de commande
# (C13-190). Fichier remplacé d'un coup, mêmes droits.
set_var() {
  local ligne vu=0 neuf; neuf=$(mktemp .env.XXXXXX)
  { while IFS= read -r ligne || [ -n "$ligne" ]; do
      case "$ligne" in "$1="*) ligne="$1=$2"; vu=1 ;; esac
      printf '%s\n' "$ligne"
    done < .env
    [ "$vu" = 1 ] || printf '%s=%s\n' "$1" "$2"
  } > "$neuf" && chmod --reference=.env "$neuf" && mv -f "$neuf" .env || { rm -f "$neuf"; return 1; }
}
# 2 copies de l'application (test de charge 18 restaurants, 2026-12-13) : les anciennes valeurs d'installation (1 Go, 1 vCPU)
# passent à 2 Go et 2 vCPU ; une valeur choisie à la main est gardée. Reste dans le plafond de 3 vCPU / 6 Go d'ALTAIR.
grep -q '^ALTAIR_APP_MEM=1g$' .env && set_var ALTAIR_APP_MEM 2g && echo "Mémoire de l'application : 2 Go (2 copies)"
# Panne du 13/12/2026 (ADR-283) : 1,5 Go laissait trop peu de marge hors du tas JavaScript (photos, rendu) ; passage à 2 Go.
grep -q '^ALTAIR_APP_MEM=1536m$' .env && set_var ALTAIR_APP_MEM 2g && echo "Mémoire de l'application : 2 Go"
grep -q '^ALTAIR_APP_CPUS=1.0$' .env && set_var ALTAIR_APP_CPUS 2.0 && echo "Processeur de l'application : 2 vCPU (2 copies)"
# 3 copies (C12-337, 28/12/2026) : 2,5 vCPU et 3 Go, toujours dans le plafond de 3 vCPU / 6 Go. Fait une seule fois, tant que le
# nombre de copies n'est pas écrit dans .env et que les deux autres valeurs sont celles d'avant. Retour arrière : ALTAIR_APP_WORKERS=2,
# ALTAIR_APP_CPUS=2.0 et ALTAIR_APP_MEM=2g dans .env, gardés ensuite.
if grep -q '^ALTAIR_MODE=shared$' .env && ! grep -q '^ALTAIR_APP_WORKERS=' .env \
  && ! grep '^ALTAIR_APP_CPUS=' .env | grep -qv '=2.0$' && ! grep '^ALTAIR_APP_MEM=' .env | grep -qv '=2g$'; then
  set_var ALTAIR_APP_CPUS 2.5; set_var ALTAIR_APP_MEM 3g; set_var ALTAIR_APP_WORKERS 3
  echo "Application : 3 copies, 2,5 vCPU, 3 Go"
fi

# Application Google d'ALTAIR (connexion en un clic) : écrite seulement si les deux valeurs ont la forme attendue.
if [[ "$GOOGLE_ID" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] && [[ "$GOOGLE_SECRET" =~ ^[A-Za-z0-9_-]{10,100}$ ]]; then
  set_var GOOGLE_OAUTH_CLIENT_ID "$GOOGLE_ID"; set_var GOOGLE_OAUTH_CLIENT_SECRET "$GOOGLE_SECRET"; echo "Application Google : identifiants à jour dans .env"
elif [ -n "$GOOGLE_ID$GOOGLE_SECRET" ]; then
  echo "Application Google : identifiants ignorés (forme inattendue)" >&2
fi
unset GOOGLE_ID GOOGLE_SECRET


# Application Meta d'ALTAIR (v0.449, Instagram et Facebook) : identifiant numérique et clé hexadécimale, même règle.
if [[ "$META_ID" =~ ^[0-9]{5,25}$ ]] && [[ "$META_SECRET" =~ ^[a-f0-9]{20,64}$ ]]; then
  set_var META_APP_ID "$META_ID"; set_var META_APP_SECRET "$META_SECRET"; echo "Application Meta : identifiants à jour dans .env"
elif [ -n "$META_ID$META_SECRET" ]; then
  echo "Application Meta : identifiants ignorés (forme inattendue)" >&2
fi
unset META_ID META_SECRET
# Suivi des erreurs (v0.806) : seulement un projet Sentry hébergé en Allemagne (« ingest.de ») ; une autre région est refusée,
# car les textes juridiques d'ALTAIR annoncent l'Union européenne. Secret retiré de GitHub : la dernière valeur reste dans .env ;
# pour éteindre, vider SENTRY_DSN dans .env (RUNBOOK).
if [[ "$SENTRY" =~ ^https://[a-f0-9]{32}@o[0-9]+\.ingest\.de\.sentry\.io/[0-9]+$ ]]; then
  set_var SENTRY_DSN "$SENTRY"; echo "Suivi des erreurs : Sentry réglé"
elif [ -n "$SENTRY" ]; then
  echo "Suivi des erreurs : adresse Sentry ignorée (forme ou région inattendue)" >&2
fi
unset SENTRY
# Copie hors serveur (OPS-03) : backup.sh l'envoie chaque nuit, chiffrée avec backup-public.pem (la clé privée n'est jamais
# sur le serveur). Cloudflare R2 : fournisseur « Cloudflare », région « auto ». Backblaze B2 : région lue dans l'adresse.
if [[ "$OFF_END" =~ ^https://[a-z0-9.-]+$ ]] && [[ "$OFF_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,62}$ ]] \
  && [[ "$OFF_KEY" =~ ^[A-Za-z0-9]{16,128}$ ]] && [[ "$OFF_SECRET" =~ ^[A-Za-z0-9/+=_-]{16,128}$ ]]; then
  if [[ "$OFF_END" == *.r2.cloudflarestorage.com ]]; then set_var BACKUP_REMOTE_TYPE Cloudflare; set_var BACKUP_REMOTE_REGION auto
  elif [[ "$OFF_END" =~ ^https://s3\.([a-z0-9-]+)\.backblazeb2\.com$ ]]; then
    # Backblaze B2 (Jonas 18/12/2026, sans moyen de paiement) : la signature S3 doit porter la région de l'adresse.
    set_var BACKUP_REMOTE_TYPE Other; set_var BACKUP_REMOTE_REGION "${BASH_REMATCH[1]}"
  else set_var BACKUP_REMOTE_TYPE Other; set_var BACKUP_REMOTE_REGION ""; fi
  set_var BACKUP_REMOTE_ENDPOINT "$OFF_END"; set_var BACKUP_REMOTE_BUCKET "$OFF_BUCKET"
  set_var BACKUP_REMOTE_ACCESS_KEY "$OFF_KEY"; set_var BACKUP_REMOTE_SECRET_KEY "$OFF_SECRET"
  echo "Copie hors serveur : réglages à jour dans .env"
elif [ -n "$OFF_END$OFF_BUCKET$OFF_KEY$OFF_SECRET" ]; then
  echo "Copie hors serveur : réglages ignorés (forme inattendue)" >&2
fi
unset OFF_END OFF_BUCKET OFF_KEY OFF_SECRET

# Contrôle d'une valeur base64 longue SANS expression régulière à répétition bornée : `[[ =~ ^[…]{100,12000}$ ]]` a bloqué
# le bash du serveur et saturé le VPS aux déploiements du 13/12/2026 (19 h 09 et 19 h 50 UTC, K-482, ADR-283).
# Longueur comptée par bash, caractères vérifiés par `tr` (temps linéaire).
b64_ok() { local v=$1; [ "${#v}" -ge "$2" ] && [ "${#v}" -le "$3" ] && [ -z "$(printf '%s' "$v" | tr -d 'A-Za-z0-9+/=')" ]; }
# Notifications des applications des stores (v0.414, APP-003) : Firebase (Android) et APNs (iPhone), même règle.
if b64_ok "$FCM_SA" 100 12000; then
  set_var ALTAIR_FCM_SERVICE_ACCOUNT "$FCM_SA"; echo "Notifications Android (Firebase) : clé à jour dans .env"
elif [ -n "$FCM_SA" ]; then echo "Notifications Android : clé ignorée (forme inattendue)" >&2; fi
if b64_ok "$APNS_P8" 100 2000 && [[ "$APNS_KID" =~ ^[A-Z0-9]{10}$ ]] && [[ "$APNS_TEAM" =~ ^[A-Z0-9]{10}$ ]]; then
  set_var ALTAIR_APNS_KEY_P8 "$APNS_P8"; set_var ALTAIR_APNS_KEY_ID "$APNS_KID"; set_var ALTAIR_APNS_TEAM_ID "$APNS_TEAM"; echo "Notifications iPhone (APNs) : clé à jour dans .env"
elif [ -n "$APNS_P8$APNS_KID" ]; then echo "Notifications iPhone : clé ignorée (forme inattendue)" >&2; fi
unset FCM_SA APNS_P8 APNS_KID APNS_TEAM
# DPAE par l'API de l'URSSAF : valeurs gardées en base64 dans .env (accents, espaces et signes du mot de passe sans risque).
# Mode « essai » tant que le secret DPAE_URSSAF_MODE ne vaut pas « reel ».
if [[ "$DPAE_SIRET" =~ ^[0-9]{14}$ ]] && b64_ok "$DPAE_NOM" 2 400 && b64_ok "$DPAE_PRENOM" 2 400 && b64_ok "$DPAE_MDP" 4 400; then
  set_var DPAE_URSSAF_SIRET "$DPAE_SIRET"; set_var DPAE_URSSAF_NOM_B64 "$DPAE_NOM"; set_var DPAE_URSSAF_PRENOM_B64 "$DPAE_PRENOM"
  set_var DPAE_URSSAF_MOTDEPASSE_B64 "$DPAE_MDP"
  if [ "$DPAE_MODE" = "reel" ]; then set_var DPAE_URSSAF_TEST non; echo "DPAE URSSAF : identifiants à jour dans .env (envoi réel)"
  else set_var DPAE_URSSAF_TEST oui; echo "DPAE URSSAF : identifiants à jour dans .env (essai)"; fi
elif [ -n "$DPAE_SIRET$DPAE_NOM$DPAE_PRENOM$DPAE_MDP" ]; then
  echo "DPAE URSSAF : identifiants ignorés (forme inattendue)" >&2
fi
unset DPAE_SIRET DPAE_NOM DPAE_PRENOM DPAE_MDP DPAE_MODE
# Cartes de fidélité Apple Wallet et Google Wallet (v0.571) : même règle, valeurs longues en base64 vérifiées sans regex bornée.
if [[ "$AW_PASS" =~ ^pass\.[A-Za-z0-9.-]{3,100}$ ]] && [[ "$AW_TEAM" =~ ^[A-Z0-9]{10}$ ]] && b64_ok "$AW_P12" 500 20000 && b64_ok "$AW_WWDR" 500 10000 \
  && { [ -z "$AW_PWD" ] || b64_ok "$AW_PWD" 2 400; }; then
  set_var APPLE_WALLET_PASS_TYPE_ID "$AW_PASS"; set_var APPLE_WALLET_TEAM_ID "$AW_TEAM"; set_var APPLE_WALLET_P12 "$AW_P12"
  set_var APPLE_WALLET_P12_PASSWORD "$AW_PWD"; set_var APPLE_WALLET_WWDR "$AW_WWDR"; echo "Apple Wallet : certificat à jour dans .env"
elif [ -n "$AW_PASS$AW_P12$AW_WWDR" ]; then echo "Apple Wallet : identifiants ignorés (forme inattendue)" >&2; fi
if [[ "$GW_ISSUER" =~ ^[0-9]{10,25}$ ]] && b64_ok "$GW_SA" 500 12000; then
  set_var GOOGLE_WALLET_ISSUER_ID "$GW_ISSUER"; set_var GOOGLE_WALLET_SERVICE_ACCOUNT "$GW_SA"; echo "Google Wallet : émetteur à jour dans .env"
elif [ -n "$GW_ISSUER$GW_SA" ]; then
  # Dire lequel des deux secrets cloche (jamais sa valeur) : ID d'émetteur = chiffres seuls ; compte de service = JSON entier.
  if ! [[ "$GW_ISSUER" =~ ^[0-9]{10,25}$ ]]; then echo "Google Wallet : identifiants ignorés (GOOGLE_WALLET_ISSUER_ID : chiffres seuls attendus, ${#GW_ISSUER} caractères reçus)" >&2
  else echo "Google Wallet : identifiants ignorés (GOOGLE_WALLET_SERVICE_ACCOUNT vide ou illisible, ${#GW_SA} caractères reçus)" >&2; fi
fi
unset AW_PASS AW_TEAM AW_P12 AW_PWD AW_WWDR GW_ISSUER GW_SA

# Surveillance extérieure (TECH-003, ADR-281) : clé de ping du projet Healthchecks.io (secret GitHub HEALTHCHECKS_PING_KEY).
# Les 3 signaux de vie du serveur (planificateur, sauvegarde quotidienne, test de restauration) en sont déduits et écrits dans
# .env ; chaque contrôle est créé chez Healthchecks au premier appel (?create=1). Une adresse réglée à la main est remplacée.
if [[ "$HC_KEY" =~ ^[A-Za-z0-9_-]{16,64}$ ]]; then
  for pair in ALTAIR_HEARTBEAT_URL:altair-planificateur BACKUP_HEARTBEAT_URL:altair-sauvegarde RESTORE_HEARTBEAT_URL:altair-restauration SITE_HEARTBEAT_URL:altair-site; do
    url="https://hc-ping.com/$HC_KEY/${pair#*:}"
    if [ "$(grep "^${pair%%:*}=" .env | cut -d= -f2- || true)" != "$url" ]; then
      set_var "${pair%%:*}" "$url"
      curl -fsS -m 10 --retry 2 -o /dev/null "$url?create=1" || echo "Surveillance : contrôle ${pair#*:} non créé (réessayé au prochain déploiement)" >&2
    fi
  done
  echo "Surveillance extérieure : signaux de vie réglés"
elif [ -n "$HC_KEY" ]; then
  echo "Surveillance extérieure : clé ignorée (forme inattendue)" >&2
fi
unset HC_KEY

# Clé de chiffrement des secrets applicatifs (double authentification…) : créée une seule fois, jamais remplacée.
if ! grep -q '^ALTAIR_ENCRYPTION_KEY=[0-9a-f]\{64\}$' .env; then
  if grep -q '^ALTAIR_ENCRYPTION_KEY=' .env; then echo "ALTAIR_ENCRYPTION_KEY invalide dans .env : corrigez-la à la main (ne pas la régénérer si des secrets existent)" >&2; exit 1; fi
  [ -n "$(tail -c1 .env)" ] && echo >> .env
  echo "ALTAIR_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env; echo "Clé de chiffrement créée dans .env"
fi

# Seuils de protection de la connexion (audit sécurité du 17/12/2026, ADR-314) : tirés au hasard une seule fois dans des
# plages sûres et gardés dans .env, pour qu'ils ne se lisent pas dans le dépôt public. Une valeur réglée à la main est gardée.
login_var() { # nom min max
  grep -q "^$1=[0-9][0-9]*$" .env && return 0
  local v=$(( $2 + $(od -An -N2 -tu2 /dev/urandom | tr -d ' ') % ($3 - $2 + 1) ))
  [ -n "$(tail -c1 .env)" ] && echo >> .env
  set_var "$1" "$v"; echo "Seuil de connexion $1 créé dans .env"
}
login_var ALTAIR_LOGIN_MAX_FAILURES 4 6
login_var ALTAIR_LOGIN_LOCK_MINUTES 15 30
login_var ALTAIR_LOGIN_IP_MAX_FAILURES 8 12
login_var ALTAIR_LOGIN_IP_WINDOW_MINUTES 15 30
login_var ALTAIR_LOGIN_IP_DAY_MAX_FAILURES 30 50

# Rôle de connexion de l'application (SEC-006) : ses droits sont remis à jour à chaque migration. Le compte propriétaire
# (POSTGRES_USER) ne sert plus qu'aux migrations et aux sauvegardes.
# Interrupteur d'urgence PERSISTANT : ALTAIR_APP_DB=off dans .env => l'application reprend le compte propriétaire, et
# aucun déploiement ne recrée le rôle tant que la ligne reste (RUNBOOK).
# Les lignes ALTAIR_APP_DB_USER / _PASSWORD ne sont écrites dans .env qu'APRÈS une migration réussie (le rôle existe
# alors) : un `up -d app` lancé après un échec garde l'ancien compte.
APP_DB_NEW=0
if grep -q '^ALTAIR_APP_DB=off$' .env; then
  sed -i '/^ALTAIR_APP_DB_USER=/d; /^ALTAIR_APP_DB_PASSWORD=/d' .env
  unset ALTAIR_APP_DB_USER ALTAIR_APP_DB_PASSWORD
  echo "Compte applicatif de la base désactivé (ALTAIR_APP_DB=off) : l'application utilise le compte propriétaire"
elif grep -q '^ALTAIR_APP_DB_PASSWORD=[0-9a-f]\{48\}$' .env; then
  export ALTAIR_APP_DB_USER=altair_app ALTAIR_APP_DB_PASSWORD="$(grep '^ALTAIR_APP_DB_PASSWORD=' .env | cut -d= -f2-)"
else
  export ALTAIR_APP_DB_USER=altair_app ALTAIR_APP_DB_PASSWORD="$(openssl rand -hex 24)"; APP_DB_NEW=1
fi

MODE=$(grep '^ALTAIR_MODE=' .env | cut -d= -f2- || true)
COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"
SERVICES="app caddy"
if [ "$MODE" = "shared" ]; then
  COMPOSE="docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env"
  EDGE_PORT=$(grep '^ALTAIR_PORT=' .env | cut -d= -f2- || true); EDGE_PORT=${EDGE_PORT:-3100}
  SERVICES="app edge"   # le reverse proxy existant du serveur gère le HTTPS ; « edge » = relais local (PERF-05)
fi
# Tâches planifiées d'ALTAIR (utilisateur altair seulement, jamais celles de Klencio) : sauvegarde quotidienne et
# test de restauration hebdomadaire (ADR-184). Ajoutées une fois, sans toucher aux autres lignes.
ensure_cron() {
  command -v crontab >/dev/null || return 0
  local cur; cur=$(crontab -l 2>/dev/null || true)
  local want=("0 3 * * * $PWD/backup.sh daily >> $PWD/backups/backup.log 2>&1" "30 4 * * 0 $PWD/restore-test.sh >> $PWD/backups/restore-test.log 2>&1" "* * * * * $PWD/watchdog.sh >/dev/null 2>&1")
  local changed=0 line
  for line in "${want[@]}"; do
    local script; script=$(awk '{print $6}' <<< "$line")
    if ! grep -qF "$script" <<< "$cur"; then cur=$(printf '%s\n%s' "$cur" "$line"); changed=1; fi
  done
  [ "$changed" = 1 ] && printf '%s\n' "$cur" | sed '/^$/d' | crontab - && echo "Tâches planifiées d'ALTAIR à jour (sauvegarde, test de restauration, relance automatique)"
  return 0
}
docker pull -q "$APP_IMAGE"; docker pull -q "$TOOLS_IMAGE"
$COMPOSE up -d --wait db
./backup.sh pre-deploy
$COMPOSE --profile tools run --rm migrate
if [ "$APP_DB_NEW" = 1 ]; then
  [ -n "$(tail -c1 .env)" ] && echo >> .env
  set_var ALTAIR_APP_DB_USER "$ALTAIR_APP_DB_USER"; set_var ALTAIR_APP_DB_PASSWORD "$ALTAIR_APP_DB_PASSWORD"; echo "Compte applicatif de la base créé (écrit dans .env)"
fi

# Contrôle d'affichage AVANT mise en service : la nouvelle image tourne à côté de l'ancienne (conteneur candidat,
# aucun port publié, planificateur coupé) et ouvre la page d'accueil connectée de chaque société avec ses vraies données.
# En cas d'échec, l'ancienne version reste en ligne sans coupure et les journaux du candidat sont imprimés CHIFFRÉS
# (dépôt public) avec diag-public.pem ; la clé privée n'est pas sur le serveur.
CANDIDATE="altair-candidate-$$"
$COMPOSE run -d --no-deps --name "$CANDIDATE" -e ALTAIR_SCHEDULER=off app >/dev/null
cleanup_candidate() { docker rm -f "$CANDIDATE" >/dev/null 2>&1 || true; }
ready=0
for i in $(seq 1 45); do
  if docker exec "$CANDIDATE" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then ready=1; break; fi
  sleep 2
done
check=1
if [ "$ready" = 1 ]; then
  set +e; docker exec -i -e RENDER_CHECK_PAGES="${RENDER_CHECK_PAGES:-/}" "$CANDIDATE" node - < render-check.js; check=$?; set -e
else
  echo "Contrôle d'affichage : la nouvelle version ne démarre pas" >&2
fi
if [ "$check" != 0 ]; then
  if [ -f diag-public.pem ]; then
    D=$(mktemp -d); docker logs --tail 600 "$CANDIDATE" > "$D/log" 2>&1 || true
    openssl rand -hex 32 > "$D/k"
    openssl enc -aes-256-cbc -pbkdf2 -salt -pass file:"$D/k" -in "$D/log" -out "$D/log.enc"
    openssl pkeyutl -encrypt -pubin -inkey diag-public.pem -pkeyopt rsa_padding_mode:oaep -in "$D/k" -out "$D/k.enc"
    echo "--- DIAGNOSTIC CHIFFRÉ ---"; base64 -w0 "$D/k.enc"; echo; base64 -w0 "$D/log.enc"; echo; echo "--- FIN ---"
    rm -rf "$D"
  fi
  cleanup_candidate
  echo "Contrôle d'affichage en échec : la version en ligne reste $PREVIOUS_IMAGE" >&2
  exit 1
fi
cleanup_candidate
# .env ne désigne la nouvelle image qu'une fois le contrôle passé (les variables exportées suffisent jusque-là).
set_var ALTAIR_IMAGE "$APP_IMAGE"; set_var ALTAIR_TOOLS_IMAGE "$TOOLS_IMAGE"
# Tâches planifiées dans un conteneur à part (ARC-25) : l'application démarre déjà sans planificateur si ALTAIR_WORKER=on.
if [ "$(grep '^ALTAIR_WORKER=' .env | cut -d= -f2- || true)" = "on" ]; then set_var ALTAIR_APP_SCHEDULER off; else sed -i '/^ALTAIR_APP_SCHEDULER=/d' .env; fi
$COMPOSE up -d $SERVICES

for i in $(seq 1 30); do
  if $COMPOSE exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    # Mode partagé : le chemin de Nginx (relais « edge » sur 127.0.0.1:ALTAIR_PORT) doit répondre aussi (PERF-05).
    if [ "$MODE" = "shared" ] && ! curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${EDGE_PORT}/api/health"; then
      $COMPOSE up -d edge >/dev/null 2>&1 || true; sleep 2; continue
    fi
    if [ "$MODE" = "shared" ] && ! ./check-coexistence.sh; then
      echo "Cohabitation non respectée : arrêt d'ALTAIR par précaution" >&2; $COMPOSE stop app; exit 1
    fi
    # Conteneur des tâches planifiées sur la nouvelle image (ou arrêté sans ALTAIR_WORKER=on) ; un échec ici ne défait pas la
    # mise en ligne : sans worker, le planificateur repasse dans l'application (ALTAIR_WORKER reste tel quel dans .env).
    if [ -x ./worker.sh ] && ! ./worker.sh; then
      echo "Tâches planifiées : worker non démarré, planificateur remis dans l'application" >&2
      sed -i '/^ALTAIR_APP_SCHEDULER=/d' .env; $COMPOSE up -d app || true
    fi
    # Antivirus des fichiers reçus : seulement avec ALTAIR_ANTIVIRUS=on. Un échec ne défait pas la mise en ligne : les fichiers
    # sont alors acceptés sans analyse et la supervision le dit.
    if [ -x ./antivirus.sh ] && ! ./antivirus.sh; then echo "Antivirus : ne répond pas (voir docker compose logs antivirus)" >&2; fi
    # PERF-24 (audit performance du 19/12) : les pages principales sont ouvertes une fois tout de suite (code chargé à
    # la demande), pour que le premier vrai utilisateur ne paie pas 1 à 1,4 s d'attente. Sans effet sur le résultat.
    timeout 90 docker exec -i -e RENDER_CHECK_WARM=1 -e RENDER_CHECK_MAX=1 -e RENDER_CHECK_PAGES="${WARM_PAGES:-/,/haccp,/planning,/achats/catalogue,/rh,/moi,/finance/benefice,/finance/mon-argent}" \
      "$($COMPOSE ps -q app | head -1)" node - < render-check.js >/dev/null 2>&1 || true
    echo "Déploiement réussi : $APP_IMAGE"; ./prune-images.sh 5 || true; ensure_cron || true; exit 0
  fi
  sleep 2
done
echo "Contrôle de santé en échec : retour à $PREVIOUS_IMAGE" >&2
if [ -n "$PREVIOUS_IMAGE" ]; then
  set_var ALTAIR_IMAGE "$PREVIOUS_IMAGE"; export ALTAIR_IMAGE="$PREVIOUS_IMAGE"
  if [ -n "$PREVIOUS_TOOLS" ]; then set_var ALTAIR_TOOLS_IMAGE "$PREVIOUS_TOOLS"; export ALTAIR_TOOLS_IMAGE="$PREVIOUS_TOOLS"; fi
  $COMPOSE up -d app
fi
exit 1
