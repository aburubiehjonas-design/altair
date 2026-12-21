#!/usr/bin/env bash
# HTTP/2 sur les sites Nginx d'ALTAIR seulement (accord de Jonas du 21/12/2026). À lancer en root sur le serveur partagé :
#   sudo bash /opt/altair/activer-http2.sh            active
#   sudo bash /opt/altair/activer-http2.sh --retirer  revient à l'état d'avant
# Ne touche QUE les sites marqués « ALTAIR-SITE » : une ligne `http2 on; # ALTAIR-HTTP2` dans chacun de leurs blocs
# server qui écoutent en 443. La directive `http2 on` (Nginx 1.25.1 et plus) ne vaut que pour ce bloc : Klencio garde
# son protocole. Klencio n'est ni lu ni modifié (deploy/KLENCIO-COHABITATION.md).
# Sécurités : copie de sauvegarde, `nginx -t` avant tout rechargement, code de réponse ET protocole de chaque site du
# serveur relevés avant et après ; retour automatique à l'état d'avant si le test échoue, si un site change de code de
# réponse, ou si un site hors ALTAIR change de protocole.
set -euo pipefail
die() { echo "ERREUR : $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "à lancer avec sudo"
command -v nginx >/dev/null || die "Nginx introuvable"
MARK="# ALTAIR-HTTP2"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=/root/altair-install/nginx-http2-$STAMP; install -d -m 700 "$BACKUP"

# `http2 on` par site n'existe qu'à partir de Nginx 1.25.1. Avant, HTTP/2 se règle sur l'écoute 443 et toucherait aussi
# Klencio : refus.
NV=$(nginx -v 2>&1 | sed -n 's|.*nginx/\([0-9.]*\).*|\1|p')
[ -n "$NV" ] || die "version de Nginx illisible"
[ "$(printf '%s\n1.25.1\n' "$NV" | sort -V | head -1)" = "1.25.1" ] || die "Nginx $NV : HTTP/2 par site demande 1.25.1 ou plus (rien n'a été changé)"

mapfile -t SITES < <(grep -l 'ALTAIR-SITE' /etc/nginx/sites-available/* 2>/dev/null || true)
[ "${#SITES[@]}" -gt 0 ] || die "aucun site ALTAIR (marqué ALTAIR-SITE) trouvé"
for f in "${SITES[@]}"; do cp -p "$f" "$BACKUP/"; done
echo "Sauvegarde : $BACKUP"

# Tous les domaines servis par Nginx sur ce serveur : code de réponse et protocole (1.1 ou 2), mesurés sur la machine.
etat() { for d in $(grep -ho 'server_name[^;]*' /etc/nginx/sites-enabled/* 2>/dev/null | awk '{for(i=2;i<=NF;i++)print $i}' | grep -v '^_$' | sort -u); do
  printf '%s %s\n' "$d" "$(curl -s -o /dev/null -m 10 --http2 -w '%{http_code} http/%{http_version}' --resolve "$d:443:127.0.0.1" "https://$d/" || echo erreur)"; done; }
altair_domains() { grep -ho 'server_name[^;]*' "${SITES[@]}" | awk '{for(i=2;i<=NF;i++)print $i}' | sort -u; }
restore() {
  for f in "${SITES[@]}"; do cp -p "$BACKUP/$(basename "$f")" "$f"; done
  nginx -t >/dev/null 2>&1 && systemctl reload nginx
}
etat > "$BACKUP/avant.txt"
echo "Avant :"; cat "$BACKUP/avant.txt"

for f in "${SITES[@]}"; do
  sed -i "/$MARK/d" "$f"
  [ "${1:-}" = "--retirer" ] && continue
  # Bloc par bloc (accolades comptées) : la ligne va juste après le server_name des seuls blocs qui écoutent en 443.
  awk -v mark="$MARK" '
    function flush(   i, done) { done = 0
      for (i = 1; i <= n; i++) { print buf[i]
        if (has443 && !done && buf[i] ~ /^[[:space:]]*server_name[[:space:]]/) { print "    http2 on; " mark; done = 1 } }
      n = 0; has443 = 0 }
    { line = $0
      if (depth == 0 && line ~ /^[[:space:]]*server[[:space:]]*\{/) inblock = 1
      if (inblock) { buf[++n] = line; if (line ~ /^[[:space:]]*listen[[:space:]][^;]*443/) has443 = 1 } else print line
      o = gsub(/\{/, "{", line); c = gsub(/\}/, "}", line); depth += o - c
      if (inblock && depth == 0) { flush(); inblock = 0 } }
    END { if (n) flush() }' "$f" > "$f.http2" && mv "$f.http2" "$f"
done

if ! nginx -t 2>"$BACKUP/nginx-t.txt"; then cat "$BACKUP/nginx-t.txt" >&2; restore; die "nginx -t en échec : état d'avant remis"; fi
systemctl reload nginx; sleep 2
etat > "$BACKUP/apres.txt"
echo "Après :"; cat "$BACKUP/apres.txt"

# Les codes de réponse ne doivent changer pour aucun site ; le protocole ne doit changer que pour les sites d'ALTAIR.
mapfile -t OURS < <(altair_domains)
bad=""
while read -r d code proto; do
  read -r _ code2 proto2 < <(grep "^$d " "$BACKUP/apres.txt" || echo "$d absent absent")
  [ "$code" = "$code2" ] || bad="$bad $d (code $code → $code2)"
  if ! printf '%s\n' "${OURS[@]}" | grep -qx "$d"; then [ "$proto" = "$proto2" ] || bad="$bad $d (protocole $proto → $proto2, hors ALTAIR)"; fi
done < "$BACKUP/avant.txt"
[ -z "$bad" ] || { restore; die "changement inattendu :$bad ; état d'avant remis"; }

if [ "${1:-}" != "--retirer" ]; then
  for d in "${OURS[@]}"; do grep -q "^$d .* http/2$" "$BACKUP/apres.txt" || echo "Attention : $d ne répond pas encore en HTTP/2 (bloc 443 absent ?)"; done
fi
echo "Terminé. Retour arrière : sudo bash /opt/altair/activer-http2.sh --retirer"
