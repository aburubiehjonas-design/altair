#!/usr/bin/env bash
# Déchiffre une archive de sauvegarde hors serveur (ADR-184) : à lancer HORS du serveur, là où se trouve la clé privée.
#   backup-decrypt.sh altair-AAAAMMJJTHHMMSSZ-daily.tar backup-private.pem [dossier_de_sortie]
# Produit base.dump (format custom de pg_dump ; base.sql.gz pour les archives d'avant TEC-013), vérifiée par SHA-256,
# et env (le fichier .env du serveur, avec ALTAIR_ENCRYPTION_KEY).
set -euo pipefail
ARCHIVE="$1"; KEY="$2"; OUT="${3:-restauration}"
mkdir -p "$OUT" && chmod 700 "$OUT"
tar -C "$OUT" -xf "$ARCHIVE"
BASE=base.dump; [ -f "$OUT/base.sql.gz.enc" ] && BASE=base.sql.gz
for f in "$BASE" env; do
  k=$(openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in "$OUT/$f.key.enc")
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass "pass:$k" -in "$OUT/$f.enc" -out "$OUT/$f"
  unset k; rm -f "$OUT/$f.enc" "$OUT/$f.key.enc"
done
chmod 600 "$OUT/env" "$OUT/$BASE"
(cd "$OUT" && sha256sum -c SHA256SUMS)
echo "Déchiffré dans $OUT : $BASE (restaurer avec docs/exploitation/RUNBOOK.md, « Reprise après sinistre ») et env (copie du .env du serveur)."
