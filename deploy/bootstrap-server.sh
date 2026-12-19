#!/usr/bin/env bash
# Préparation initiale d'un VPS OVH Debian 12 / Ubuntu 24.04. À lancer UNE fois, en root :
#   curl -fsSL <fichier> -o bootstrap.sh && less bootstrap.sh && bash bootstrap.sh
# Effets : mises à jour de sécurité automatiques, pare-feu (22, 80, 443), Docker, utilisateur « altair »,
# connexion SSH par clé uniquement, dossier /opt/altair, sauvegarde quotidienne.
# Serveur DÉJÀ en service (ex. Klencio) : ne pas utiliser ce script, voir install-shared.sh.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "À exécuter en root"; exit 1; }
SHARED=false
if [ "${1:-}" = "--shared" ]; then
  echo "Serveur partagé : utiliser install-shared.sh (Docker sans droits root, aucun changement de pare-feu ni de Nginx existant)." >&2
  exit 1
fi

if ! $SHARED; then

apt-get update && apt-get -y upgrade
apt-get install -y ca-certificates curl ufw fail2ban unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades

ufw default deny incoming && ufw default allow outgoing
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw --force enable

fi

if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; fi

id altair >/dev/null 2>&1 || adduser --disabled-password --gecos "" altair
usermod -aG docker altair
install -d -m 700 -o altair -g altair /home/altair/.ssh
touch /home/altair/.ssh/authorized_keys && chown altair:altair /home/altair/.ssh/authorized_keys && chmod 600 /home/altair/.ssh/authorized_keys
install -d -m 750 -o altair -g altair /opt/altair
install -d -m 700 -o altair -g altair /opt/altair/backups

if ! $SHARED; then
# SSH : clés uniquement, pas de root. Vérifier qu'une clé fonctionne pour « altair » AVANT de fermer la session.
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
# Pas de transfert X11 (audit sécurité 18/12, lot 2) : réglage à part, gardé par les mises à jour d'OpenSSH.
echo 'X11Forwarding no' > /etc/ssh/sshd_config.d/10-altair-durci.conf
sshd -t
systemctl reload ssh || systemctl reload sshd
fi

( crontab -u altair -l 2>/dev/null | grep -v altair/backup.sh; echo "0 3 * * * /opt/altair/backup.sh daily >> /opt/altair/backups/backup.log 2>&1" ) | crontab -u altair -
echo "Serveur prêt. Ajouter la clé publique de déploiement dans /home/altair/.ssh/authorized_keys."
