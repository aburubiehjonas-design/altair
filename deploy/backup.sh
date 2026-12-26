#!/usr/bin/env bash
# Sauvegarde PostgreSQL compressée : 7 jours de quotidiennes, 3 dernières d'avant mise en ligne — cron : 0 3 * * * /opt/altair/backup.sh daily
# Format « custom » de pg_dump (-Fc, TEC-013) : compressé, plus rapide que gzip -9, restauration sélective possible
# (pg_restore). Les anciennes sauvegardes .sql.gz restent lisibles par restore-test.sh et backup-decrypt.sh.
#
# Copie hors serveur (K-012, ADR-184), activée seulement si .env contient BACKUP_REMOTE_* (aucun stockage n'est acheté
# sans l'accord du porteur) :
#   - chiffrement hybride AVANT l'envoi : clé AES-256 aléatoire par sauvegarde, elle-même chiffrée (RSA-OAEP) avec la clé
#     publique backup-public.pem. La clé privée n'est PAS sur le serveur : un vol du stockage ou du serveur ne livre rien ;
#   - le fichier .env (clé de chiffrement des secrets d'ALTAIR, mots de passe) part aussi, chiffré de la même façon :
#     un serveur perdu se reconstruit entièrement (docs/exploitation/RUNBOOK.md, « Reprise après sinistre ») ;
#   - envoi par rclone (image Docker officielle, version figée) vers tout stockage compatible S3 ; 14 jours gardés là-bas.
# Signal de vie facultatif : BACKUP_HEARTBEAT_URL (ex. Healthchecks.io), appelé en cas de succès, /fail en cas d'échec.
set -euo pipefail
# Docker sans droits root (mode partagé) : socket propre à l'utilisateur altair.
[ -z "${DOCKER_HOST:-}" ] && [ -S "/run/user/$(id -u)/docker.sock" ] && export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
cd "$(dirname "$(readlink -f "$0")")"
LABEL="${1:-manual}"
env_get() { grep "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- || true; }
HEARTBEAT=$(env_get BACKUP_HEARTBEAT_URL)
ping_hb() { [[ "$HEARTBEAT" =~ ^https:// ]] && curl -fsS -m 10 --retry 3 -o /dev/null "$HEARTBEAT$1" || true; }
# Relevé lu par Admin ALTAIR › Site › Santé du site (C14-156) : résultat de la nuit dans le volume des fichiers, jamais bloquant.
releve() { # $1 nom, $2 ok (true|false), $3 suite du JSON
  printf '{"ok":%s,"at":"%s"%s}' "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${3:-}" \
    | timeout 30 docker compose -f docker-compose.prod.yml --env-file .env exec -T app sh -c "cat > /data/fichiers/$1.tmp && mv /data/fichiers/$1.tmp /data/fichiers/$1.json" >/dev/null 2>&1 || true
}
fail() { echo "$1" >&2; [ "$LABEL" = daily ] && { ping_hb /fail; releve etat-sauvegarde false; }; exit 1; }

mkdir -p backups && chmod 700 backups
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="backups/altair-$STAMP-$LABEL.dump"
DB_EXEC="docker compose -f docker-compose.prod.yml --env-file .env exec -T db"
# Compression zstd niveau 3 (test de charge 20 restaurants, base d'un an de 3,9 Go, 18/12/2026) : 40 s au lieu de 4 min 26 d'un
# cœur plein et 0,8 Go au lieu de 2,4 Go avec gzip 6, qui recompressait pour rien les photos JPEG pendant le service.
# Si le pg_dump du conteneur ne connaît pas zstd, repli sur gzip 1 (1 min 30, 2,5 Go).
$DB_EXEC sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner -Fc --compress=zstd:3' > "$FILE" \
  || $DB_EXEC sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner -Fc -Z 1' > "$FILE" || { rm -f "$FILE"; fail "pg_dump en échec"; }
[ -s "$FILE" ] || { rm -f "$FILE"; fail "Sauvegarde vide : échec"; }
# Contrôle : l'archive est relue et décompressée en entier par pg_restore (fichier illisible ou corrompu = échec).
# Le statut de pg_dump, vérifié juste au-dessus, couvre l'écriture incomplète (disque plein) ; restore-test.sh restaure chaque semaine.
$DB_EXEC sh -c 'pg_restore -f /dev/null' < "$FILE" > /dev/null || { rm -f "$FILE"; fail "Sauvegarde corrompue : échec"; }
chmod 600 "$FILE"
# Fichiers gardés hors de la base (C12-010), copiés APRÈS elle : tout ce que la base désigne est dans l'archive (un fichier devenu
# inutile reste 36 h). Pas avant une mise en ligne : elle ne touche pas à ce dossier. Une archive contient tous les fichiers
# encore utiles, les 2 dernières suffisent.
FILES=""
if [ "$LABEL" != pre-deploy ]; then
  APP_EXEC="docker compose -f docker-compose.prod.yml --env-file .env exec -T app"
  HAS=$($APP_EXEC sh -c '[ -d /data/fichiers/pointage ] && echo oui || echo non') || HAS=inconnu
  if [ "$HAS" = oui ]; then
    FILES="backups/altair-$STAMP-$LABEL.fichiers.tar"
    # Code 1 de tar : un fichier a été ajouté ou effacé pendant la copie, sans conséquence.
    $APP_EXEC sh -c "tar -C /data/fichiers --exclude='*.tmp' -cf - pointage || [ \$? -eq 1 ]" > "$FILES" || { rm -f "$FILES"; fail "Copie des fichiers en échec"; }
    tar -tf "$FILES" > /dev/null || { rm -f "$FILES"; fail "Copie des fichiers illisible : échec"; }
    chmod 600 "$FILES"
    { ls -1t backups/altair-*.fichiers.tar 2>/dev/null || true; } | tail -n +3 | xargs -r rm -f --
    echo "Fichiers : $FILES"
  elif [ "$HAS" != non ] && [ "$(env_get ALTAIR_FILE_STORAGE)" = dossier ]; then
    fail "Application arrêtée : fichiers de pointage non sauvegardés"
  fi
fi
# Conservation (test de charge 18 restaurants, 2026-12-13) : une sauvegarde complète par mise en ligne gardée 14 jours
# remplissait le disque (22 Go pour une base de 0,5 Go). Désormais : les 3 dernières d'avant mise en ligne, les quotidiennes
# 7 jours, les manuelles et anciennes (.sql.gz) 14 jours.
# « || true » : sans aucune sauvegarde d'avant mise en ligne (15 jours sans déploiement, serveur neuf), « ls » échoue et le script
# s'arrêtait ici sans un mot, avant la copie hors serveur et le signal de vie (audit du 23/12/2026).
{ ls -1t backups/altair-*-pre-deploy.dump 2>/dev/null || true; } | tail -n +4 | xargs -r rm -f --
find backups -name 'altair-*-daily.dump' -mtime +6 -delete
# Les photos et signatures de pointage suivent la même durée : si elles reviennent dans la base, les 2 dernières copies ne
# doivent pas rester pour toujours (C12-133). Durée annoncée dans la politique de confidentialité (BACKUP_KEEP_DAYS).
find backups \( -name '*.sql.gz' -o -name '*.dump' -o -name '*.fichiers.tar' \) -mtime +14 -delete
echo "Sauvegarde : $FILE"

# ── Copie chiffrée hors serveur (seulement les sauvegardes quotidiennes et manuelles, pas celles d'avant déploiement) ──
REMOTE_TYPE=$(env_get BACKUP_REMOTE_TYPE)
if [ -n "$REMOTE_TYPE" ] && [ "$LABEL" != "pre-deploy" ]; then
  [ -s backup-public.pem ] || fail "backup-public.pem absent : copie hors serveur impossible"
  WORK=$(mktemp -d backups/.offsite.XXXXXX); trap 'rm -rf "$WORK"' EXIT
  # Empreinte HMAC-SHA256 du fichier $1 avec la clé $2, la même que « openssl dgst -hmac », sans mettre la clé sur une ligne de
  # commande (C13-190). Même fonction dans backup.sh et backup-decrypt.sh, qui ne tournent pas sur la même machine.
  empreinte() {
    local h i int="" ext=""
    h=$(printf '%s' "$2" | openssl dgst -sha256 -r)   # clé plus longue que 64 octets : c'est son empreinte qui sert
    for ((i = 0; i < 64; i++)); do
      local o=0; [ "$i" -ge 32 ] || o=$((16#${h:i*2:2}))
      int+=$(printf '\\x%02x' $((o ^ 0x36))); ext+=$(printf '\\x%02x' $((o ^ 0x5c)))
    done
    h=$({ printf "$int"; cat "$1"; } | openssl dgst -sha256 -r)
    h=$(for ((i = 0; i < 32; i++)); do printf '\\x%s' "${h:i*2:2}"; done)
    h=$({ printf "$ext"; printf "$h"; } | openssl dgst -sha256 -r)
    printf '%s\n' "${h%% *}"
  }
  encrypt() { # $1 fichier source, $2 nom dans l'archive
    local key; key=$(openssl rand -hex 32)
    printf '%s' "$key" | openssl pkeyutl -encrypt -pubin -inkey backup-public.pem -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -out "$WORK/$2.key.enc"
    CLE_SAUVEGARDE="$key" openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -pass env:CLE_SAUVEGARDE -in "$1" -out "$WORK/$2.enc"
    # Audit ChatGPT SEC-14 (v0.566) : chiffré puis authentifié (HMAC-SHA256 avec une clé tirée de la même clé secrète,
    # connue seulement de qui a la clé privée) ; vérifié AVANT tout déchiffrement par backup-decrypt.sh.
    empreinte "$WORK/$2.enc" "altair-mac:$key" > "$WORK/$2.mac"
    unset key
  }
  encrypt "$FILE" "base.dump"
  encrypt .env "env"
  PARTS="base.dump.enc base.dump.key.enc base.dump.mac env.enc env.key.enc env.mac"
  if [ -n "$FILES" ]; then
    encrypt "$FILES" "fichiers.tar"
    PARTS="$PARTS fichiers.tar.enc fichiers.tar.key.enc fichiers.tar.mac"
  fi
  { sha256sum "$FILE" | awk '{print $1"  base.dump"}'; sha256sum .env | awk '{print $1"  env"}'; if [ -n "$FILES" ]; then sha256sum "$FILES" | awk '{print $1"  fichiers.tar"}'; fi; } > "$WORK/SHA256SUMS"
  date -u +%Y-%m-%dT%H:%M:%SZ > "$WORK/CREATED_AT"
  ARCHIVE="altair-$STAMP-$LABEL.tar"
  # shellcheck disable=SC2086 (liste de noms fixes)
  tar -C "$WORK" -cf "backups/$ARCHIVE" $PARTS SHA256SUMS CREATED_AT
  chmod 600 "backups/$ARCHIVE"
  BUCKET=$(env_get BACKUP_REMOTE_BUCKET)
  [[ "$BUCKET" =~ ^[a-z0-9][a-z0-9._/-]{1,200}$ ]] || fail "BACKUP_REMOTE_BUCKET invalide"
  RCLONE_IMAGE="rclone/rclone:1.68.2"
  # Les clés du stockage passent par l'environnement, jamais par la ligne de commande (C13-190).
  rclone() (
    RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=$(env_get BACKUP_REMOTE_ACCESS_KEY)
    RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=$(env_get BACKUP_REMOTE_SECRET_KEY)
    export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY
    docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/backups:/data" \
      -e RCLONE_CONFIG_OFFSITE_TYPE=s3 -e RCLONE_CONFIG_OFFSITE_PROVIDER="$REMOTE_TYPE" \
      -e RCLONE_CONFIG_OFFSITE_ENDPOINT="$(env_get BACKUP_REMOTE_ENDPOINT)" -e RCLONE_CONFIG_OFFSITE_REGION="$(env_get BACKUP_REMOTE_REGION)" \
      -e RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID -e RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY \
      -e RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true "$RCLONE_IMAGE" "$@"
  )
  rclone copyto "/data/$ARCHIVE" "offsite:$BUCKET/$ARCHIVE" --retries 3 || { rm -f "backups/$ARCHIVE"; fail "Copie hors serveur en échec"; }
  rclone delete "offsite:$BUCKET" --min-age 14d --include 'altair-*.tar' || echo "Nettoyage distant : échec (non bloquant)" >&2
  rm -f "backups/$ARCHIVE"
  echo "Copie chiffrée hors serveur : $BUCKET/$ARCHIVE"
fi
if [ "$LABEL" = daily ]; then
  ping_hb ""
  releve etat-sauvegarde true ",\"octets\":$(stat -c %s "$FILE"),\"distante\":$([ -n "$REMOTE_TYPE" ] && echo true || echo false)"
fi
exit 0
