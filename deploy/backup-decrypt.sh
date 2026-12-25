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
PARTS=("$BASE" env); [ -f "$OUT/fichiers.tar.enc" ] && PARTS+=(fichiers.tar)
for f in "${PARTS[@]}"; do
  k=$(openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in "$OUT/$f.key.enc")
  # SEC-14 (v0.566) : l'empreinte authentifiée est vérifiée avant de déchiffrer ; archive modifiée = arrêt.
  if [ -f "$OUT/$f.mac" ]; then
    mac=$(openssl dgst -sha256 -hmac "altair-mac:$k" -r "$OUT/$f.enc" | awk '{print $1}')
    [ "$mac" = "$(cat "$OUT/$f.mac")" ] || { echo "Archive modifiée ou abîmée ($f) : déchiffrement refusé." >&2; exit 1; }
    rm -f "$OUT/$f.mac"
  else
    echo "Archive d'avant la v0.566 : pas d'empreinte authentifiée pour $f (seule la somme SHA-256 est vérifiée)." >&2
  fi
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass "pass:$k" -in "$OUT/$f.enc" -out "$OUT/$f"
  unset k; rm -f "$OUT/$f.enc" "$OUT/$f.key.enc"
done
chmod 600 "${PARTS[@]/#/$OUT/}"
(cd "$OUT" && sha256sum -c SHA256SUMS)
[ -f "$OUT/CREATED_AT" ] && echo "Sauvegarde du $(cat "$OUT/CREATED_AT") (UTC)."
echo "Déchiffré dans $OUT : $BASE (restaurer avec docs/exploitation/RUNBOOK.md, « Reprise après sinistre ») et env (copie du .env du serveur)."
if [ -f "$OUT/fichiers.tar" ]; then echo "Fichiers de pointage : $OUT/fichiers.tar (second argument de restore.sh)."; fi
