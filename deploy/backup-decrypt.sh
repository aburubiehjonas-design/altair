#!/usr/bin/env bash
# Déchiffre une archive de sauvegarde hors serveur (ADR-184) : à lancer HORS du serveur, là où se trouve la clé privée.
#   backup-decrypt.sh [--ancienne] altair-AAAAMMJJTHHMMSSZ-daily.tar backup-private.pem [dossier_de_sortie]
# Produit base.dump (format custom de pg_dump ; base.sql.gz pour les archives d'avant TEC-013), vérifiée par SHA-256,
# et env (le fichier .env du serveur, avec ALTAIR_ENCRYPTION_KEY).
set -euo pipefail
ANCIENNE=non; [ "${1:-}" != --ancienne ] || { ANCIENNE=oui; shift; }
ARCHIVE="${1:?Usage : backup-decrypt.sh [--ancienne] archive.tar cle-privee.pem [dossier]}"; KEY="${2:?Clé privée manquante}"; OUT="${3:-restauration}"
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
# L'archive revient d'un stockage extérieur : elle ne contient que des fichiers simples aux noms attendus,
# écrits dans un dossier neuf (C13-191).
if [ -e "$OUT" ] && [ -n "$(ls -A "$OUT")" ]; then echo "Le dossier $OUT n'est pas vide : en choisir un autre." >&2; exit 1; fi
NOMS=$(tar -tf "$ARCHIVE")
# Liste lue en entier avant le contrôle : avec « tar | grep -q », grep s'arrêtait au premier fichier suspect, tar échouait à son
# tour et, sous pipefail, l'archive passait parfois ce contrôle.
DETAIL=$(tar -tvf "$ARCHIVE")
if grep -qvxE '(base\.dump|base\.sql\.gz|env|fichiers\.tar)(\.key)?\.enc|(base\.dump|base\.sql\.gz|env|fichiers\.tar)\.mac|SHA256SUMS|CREATED_AT' <<< "$NOMS" \
  || [ -n "$(sort <<< "$NOMS" | uniq -d)" ] || grep -qv '^-' <<< "$DETAIL"; then
  echo "Archive refusée : elle contient autre chose que les fichiers d'une sauvegarde." >&2; exit 1
fi
mkdir -p "$OUT" && chmod 700 "$OUT"
umask 077
tar -C "$OUT" -xf "$ARCHIVE"
BASE=base.dump; [ -f "$OUT/base.sql.gz.enc" ] && BASE=base.sql.gz
PARTS=("$BASE" env); [ -f "$OUT/fichiers.tar.enc" ] && PARTS+=(fichiers.tar)
refuser() { for f in "${PARTS[@]}"; do rm -f "$OUT/$f"; done; echo "$1" >&2; exit 1; }
for f in "${PARTS[@]}"; do
  k=$(openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in "$OUT/$f.key.enc") || refuser "Clé privée refusée pour $f."
  # SEC-14 (v0.566, 18/12/2026) : l'empreinte authentifiée est vérifiée avant de déchiffrer ; archive modifiée = arrêt. Absente =
  # arrêt aussi ; --ancienne pour une archive gardée d'avant cette date.
  if [ -f "$OUT/$f.mac" ]; then
    [ "$(empreinte "$OUT/$f.enc" "altair-mac:$k")" = "$(cat "$OUT/$f.mac")" ] || refuser "Archive modifiée ou abîmée ($f) : déchiffrement refusé."
    rm -f "$OUT/$f.mac"
  elif [ "$ANCIENNE" = oui ]; then
    echo "Archive d'avant la v0.566 : pas d'empreinte authentifiée pour $f (seule la somme SHA-256 est vérifiée)." >&2
  else
    refuser "Archive sans empreinte pour $f : déchiffrement refusé (--ancienne si elle date d'avant le 18/12/2026)."
  fi
  CLE_SAUVEGARDE="$k" openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass env:CLE_SAUVEGARDE -in "$OUT/$f.enc" -out "$OUT/$f" || refuser "Déchiffrement impossible ($f)."
  unset k; rm -f "$OUT/$f.enc" "$OUT/$f.key.enc"
done
chmod 600 "${PARTS[@]/#/$OUT/}"
[ "$(awk '{print $2}' "$OUT/SHA256SUMS" | sort)" = "$(printf '%s\n' "${PARTS[@]}" | sort)" ] || refuser "Liste des sommes de contrôle incomplète : archive refusée."
(cd "$OUT" && sha256sum -c SHA256SUMS) || refuser "Contenu différent de la sauvegarde d'origine : fichiers effacés."
[ -f "$OUT/CREATED_AT" ] && echo "Sauvegarde du $(cat "$OUT/CREATED_AT") (UTC)."
echo "Déchiffré dans $OUT : $BASE (restaurer avec docs/exploitation/RUNBOOK.md, « Reprise après sinistre ») et env (copie du .env du serveur)."
if [ -f "$OUT/fichiers.tar" ]; then echo "Fichiers de pointage : $OUT/fichiers.tar (second argument de restore.sh)."; fi
