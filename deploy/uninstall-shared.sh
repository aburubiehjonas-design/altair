#!/usr/bin/env bash
# Retour arrière complet d'install-shared.sh (en root). Sauvegarde d'abord la base d'ALTAIR dans /root/altair-install/.
# Ne touche à rien d'autre : le site Nginx d'ALTAIR est retiré (nginx -t avant rechargement), les sites existants restent.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "à lancer avec sudo"; exit 1; }
UIDN=$(id -u altair 2>/dev/null || true)
if [ -n "$UIDN" ] && [ -x /opt/altair/backup.sh ]; then runuser -u altair -- /opt/altair/backup.sh uninstall || true; cp -a /opt/altair/backups /root/altair-install/ 2>/dev/null || true; fi
rm -f /etc/nginx/sites-enabled/altair
nginx -t && systemctl reload nginx
if [ -n "$UIDN" ]; then
  runuser -u altair -- env XDG_RUNTIME_DIR="/run/user/$UIDN" systemctl --user disable --now docker 2>/dev/null || true
  loginctl disable-linger altair || true
  rm -f "/etc/systemd/system.control/user-$UIDN.slice.d/"*.conf && systemctl daemon-reload
  deluser --remove-home altair
fi
rm -rf /opt/altair
echo "ALTAIR retiré. Restent (sans effet, à supprimer si souhaité) : paquets Docker, /etc/nginx/sites-available/altair, certificat $(ls /etc/letsencrypt/live 2>/dev/null | grep altair || true), sauvegardes dans /root/altair-install."
