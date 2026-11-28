#!/usr/bin/env bash
# Préparation initiale d'un VPS OVH Debian 12 / Ubuntu 24.04. À lancer UNE fois, en root :
#   curl -fsSL <fichier> -o bootstrap.sh && less bootstrap.sh && bash bootstrap.sh
# Effets : mises à jour de sécurité automatiques, pare-feu (22, 80, 443), Docker, utilisateur « deploy »,
# connexion SSH par clé uniquement, dossier /opt/altair, sauvegarde quotidienne.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "À exécuter en root"; exit 1; }

apt-get update && apt-get -y upgrade
apt-get install -y ca-certificates curl ufw fail2ban unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades

ufw default deny incoming && ufw default allow outgoing
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw --force enable

if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; fi

id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
touch /home/deploy/.ssh/authorized_keys && chown deploy:deploy /home/deploy/.ssh/authorized_keys && chmod 600 /home/deploy/.ssh/authorized_keys
install -d -m 750 -o deploy -g deploy /opt/altair
install -d -m 700 -o deploy -g deploy /opt/altair/backups

# SSH : clés uniquement, pas de root. Vérifier qu'une clé fonctionne pour « deploy » AVANT de fermer la session.
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
systemctl reload ssh || systemctl reload sshd

( crontab -u deploy -l 2>/dev/null | grep -v altair/backup.sh; echo "0 3 * * * /opt/altair/backup.sh daily >> /opt/altair/backups/backup.log 2>&1" ) | crontab -u deploy -
echo "Serveur prêt. Ajouter la clé publique de déploiement dans /home/deploy/.ssh/authorized_keys."
