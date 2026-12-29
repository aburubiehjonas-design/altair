# ALTAIR sur le serveur de Klencio (altair.klencio.fr)

Serveur : Ubuntu 26.04 LTS, Klencio sans Docker (Nginx 80/443 → PHP-FPM → MariaDB). Ce document décrit ce que
l'installation d'ALTAIR fait et ne fait pas, pour le mainteneur de Klencio.

## Règles de Klencio et comment elles sont respectées
| Règle | Mise en œuvre |
|---|---|
| Ne toucher à rien de Klencio (fichiers, Nginx, base, crontab, scripts) | Aucun fichier existant modifié. Empreintes avant/après de `nginx.conf`, des sites actifs et des crontabs : le script s'arrête en erreur si l'une change. |
| Pas de Coolify, Traefik ou Caddy sur 80/443 | Aucun proxy installé. Le Caddy d'ALTAIR n'est jamais démarré en mode partagé. Contrôle à chaque déploiement (`check-coexistence.sh`) : si un conteneur écoute sur 80/443 ou hors de 127.0.0.1, ALTAIR est arrêté. |
| Conteneurs uniquement sur 127.0.0.1, derrière Nginx | Application sur `127.0.0.1:3100`, base PostgreSQL sans port publié. `daemon.json` : `"ip": "127.0.0.1"` par défaut. |
| Son propre bloc Nginx, `server_name altair.klencio.fr`, sans `default_server` | Fichier ajouté `/etc/nginx/sites-available/altair` (marqué `ALTAIR-SITE`). |
| `nginx -t` avant chaque rechargement | Systématique. En cas d'erreur, le lien du site ALTAIR est retiré et Nginx n'est pas rechargé. |
| Durcissement d'ALTAIR seulement (v0.538) | `deploy/durcir-nginx.sh` (sudo) : fichier ajouté `/etc/nginx/conf.d/altair-limites.conf` (zones `altair_*`, sans effet sur les autres sites) et lignes marquées `# ALTAIR-DURCI` dans les seuls sites `ALTAIR-SITE` : version cachée, limite par IP, limite stricte des envois de connexion. Sauvegarde, `nginx -t`, codes de réponse de tous les sites comparés avant/après, retour automatique sinon ; `--retirer` revient en arrière. À relancer après `add-domain.sh`. |
| HTTP/2 pour ALTAIR seulement (v0.745, accord de Jonas du 21/12) | `deploy/activer-http2.sh` (sudo, copié dans `/opt/altair/` à chaque mise en ligne) : ligne `http2 on; # ALTAIR-HTTP2` dans les seuls blocs 443 des sites `ALTAIR-SITE` (directive par site, Nginx 1.25.1 et plus ; refus sinon, car HTTP/2 toucherait l'écoute 443 de Klencio). Sauvegarde, `nginx -t`, code de réponse et protocole de tous les sites comparés avant/après, retour automatique si un site change de code ou si un site hors ALTAIR change de protocole ; `--retirer` revient en arrière. Pas encore lancé : l'utilisateur `altair` n'a pas sudo. |
| Son propre utilisateur, sa propre base, sans accès aux fichiers de Klencio | Utilisateur `altair`, **sans sudo et sans groupe docker**. Docker « rootless » : le démon tourne avec les droits de `altair`, le root d'un conteneur n'est qu'un utilisateur ordinaire du serveur, et aucun dossier du serveur n'est monté dans les conteneurs. Base PostgreSQL propre à ALTAIR (MariaDB n'est pas utilisée). |
| Pare-feu inchangé | Aucun démon Docker système (installé désactivé, masqué). Le réseau des conteneurs vit dans l'espace de l'utilisateur : aucune règle iptables/nftables ajoutée, `ip_forward` inchangé. Vérifié par comparaison avant/après. |
| Certificat pour altair.klencio.fr seul | `certbot --nginx -d altair.klencio.fr` : ne modifie que le fichier `altair`, renouvellement par le timer certbot existant. |
| Sauvegardes séparées | `pg_dump` quotidien à 3 h (crontab de `altair`) dans `/opt/altair/backups`, conservation 14 jours, plus une sauvegarde avant chaque mise à jour. |
| Jamais de mot de passe, de clé ni de fichier de configuration dans une conversation | Mot de passe de la base et jeton d'installation générés sur le serveur dans `/opt/altair/.env` (600, jamais affiché). La clé de déploiement est créée sur le PC de Jonas et rangée directement dans les secrets GitHub. |

Ressources : tout ce que lance `altair` est plafonné à 3 vCPU et 6 Go de RAM (tranche systemd `user-<uid>.slice`),
sur 8 vCPU / 24 Go. Dans ce plafond : application 2,5 vCPU / 3 Go au plus (3 copies du serveur depuis le 28/12/2026, 1,9 Go utilisés à 300 personnes), base 1 vCPU / 2 Go. Conteneur facultatif des tâches planifiées (`./worker.sh on`, ARC-25) : 0,5 vCPU / 768 Mo de plus, dans le même plafond, sans port publié. Antivirus facultatif (`./antivirus.sh on`, K-703) : 1 vCPU / 1,5 Go de plus (environ 1 Go utilisé), dans le même plafond.

## Ce que l'installation ajoute au serveur (liste exhaustive)
- Paquets du dépôt officiel Docker : `docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-compose-plugin`,
  `docker-ce-rootless-extras`, plus `uidmap`, `dbus-user-session`, `slirp4netns`. Démarrage bloqué pendant l'installation,
  puis `docker.service` et `docker.socket` désactivés et masqués.
- `/etc/apt/keyrings/docker.asc` et `/etc/apt/sources.list.d/docker.list`.
- AppArmor : le profil `rootlesskit` fourni par Ubuntu est utilisé tel quel (rechargé seul avec `apparmor_parser -r`, sans redémarrer AppArmor) ; aucun profil ajouté sauf s'il manque.
- `/etc/systemd/system/user@.service.d/delegate.conf` (délégation cgroup) et le plafond de `user-<uid>.slice`.
- L'utilisateur `altair` (sans mot de passe, connexion par clé uniquement, option `restrict`), `/opt/altair`, sa crontab.
- `/etc/nginx/sites-available/altair` et son lien dans `sites-enabled`, et le certificat Let's Encrypt de `altair.klencio.fr`.

## Déroulé
1. **DNS** (là où `klencio.com` est géré) : enregistrement `A`, nom `altair`, valeur `57.131.146.132`.
2. **Installation unique** : `deploy/install-shared.sh`, lancé avec sudo. Relançable sans risque, chaque étape déjà faite est sautée.
   Si le DNS n'est pas encore actif, le certificat est reporté : il suffit de relancer le script plus tard.
3. **Mises à jour** : automatiques à chaque envoi sur la branche `main` de GitHub, après réussite des tests :
   sauvegarde, migrations, redémarrage, contrôle de santé, retour à la version précédente en cas d'échec, contrôle de cohabitation.
4. **Premier compte** : page `https://altair.klencio.fr/installation`, ouverte une seule fois avec le jeton généré sur le serveur.
   Elle se ferme d'elle-même dès qu'un compte existe.

## Retour arrière
`sudo bash /opt/altair/uninstall-shared.sh` (ou depuis le dépôt) : sauvegarde la base dans `/root/altair-install/`, retire le site
Nginx (avec `nginx -t`), arrête Docker pour `altair`, supprime l'utilisateur et `/opt/altair`.

## Points à confirmer par le mainteneur
- `klencio-maj.sh` ne réécrit pas `/etc/nginx/sites-enabled/` (sinon le site ALTAIR disparaîtrait à la mise à jour de Klencio).
- Le port SSH accepte les connexions depuis GitHub Actions, et `sshd` n'a pas de `AllowUsers` excluant `altair`
  (le script le signale sans rien modifier).

## Deuxième adresse : altair.paris (12/12/2026)
- DNS (zone OVH d'altair.paris) : `A` pour `@` et `www` vers `57.131.146.132`, sans `AAAA`.
- `sudo bash deploy/add-domain.sh` : **ajoute** `/etc/nginx/sites-available/altair-altair.paris` (marqué `ALTAIR-SITE`, sans `default_server`),
  certificat pour `altair.paris` et `www.altair.paris` seuls (`certbot certonly --nginx`, aucun fichier Nginx modifié par certbot),
  `nginx -t` avant chaque rechargement, empreintes Nginx hors ALTAIR et réponses de klencio.com / app.klencio.com comparées avant/après.
  Écrit `APP_URL=https://altair.paris` dans `/opt/altair/.env`. Retour arrière : `sudo bash deploy/add-domain.sh --retirer`.
- Le site `altair` (altair.klencio.fr) reste tel quel : l'application renvoie les visiteurs de navigateur vers altair.paris (v0.342).
