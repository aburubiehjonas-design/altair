# Déploiement — VPS OVH

**État : préparé et testé localement, rien n'est déployé.** Le premier déploiement nécessite l'accord explicite du porteur du projet.

## Architecture de production (un seul VPS)

```
Internet ──443/80──▶ Caddy (HTTPS Let's Encrypt automatique, HSTS)
                        │ réseau Docker interne
                        ▼
                     app  (image ghcr.io/<owner>/altair, Next.js autonome, utilisateur non root, système de fichiers en lecture seule)
                        │
                        ▼
                     db   (PostgreSQL 16, aucun port exposé, volume persistant)
migrate (image ghcr.io/<owner>/altair-tools) : migrations Drizzle à chaque déploiement, création d'administrateur
```

Fichiers : `Dockerfile` (cibles `app` et `tools`), `deploy/docker-compose.prod.yml`, `deploy/Caddyfile`,
`deploy/deploy.sh`, `deploy/backup.sh`, `deploy/bootstrap-server.sh`, `deploy/.env.production.example`, `.github/workflows/ci.yml`.

## Déploiement automatique (chaque push sur `main`)
1. **verify** : typecheck, 62 tests sur PostgreSQL 16, build. Un échec arrête tout.
2. **images** : construction et publication des images `app` et `tools` sur GitHub Container Registry, étiquetées par commit.
3. **deploy** (seulement si la variable de dépôt `DEPLOY_ENABLED` = `true`, environnement GitHub `production`) :
   copie de la configuration sur le VPS par SSH, puis `deploy.sh` :
   sauvegarde de la base → migrations → redémarrage de l'application → contrôle `/api/health` pendant 60 s →
   **retour automatique à la version précédente** si le contrôle échoue.

Testé localement le 28/11/2026 : HTTPS, en-têtes de sécurité, cookie `__Host-` sécurisé, migrations, création d'administrateur,
sauvegarde, déploiement réussi, retour arrière sur image défectueuse, refus du seed de démonstration en production.

## Mise en place (une seule fois)
### Sur OVH
1. Commander un VPS : Debian 12 ou Ubuntu 24.04, **au moins 2 vCPU, 4 Go de RAM, 40 Go de disque**, centre de données en France.
2. Activer la sauvegarde automatique du VPS proposée par OVH (option) et, idéalement, un conteneur Object Storage pour copier les sauvegardes hors du serveur.
3. Domaine : créer un enregistrement DNS `A` (et `AAAA` si IPv6) de `altair.<domaine>` vers l'IP du VPS.

### Sur le serveur (connexion root initiale fournie par OVH)
```bash
# 1. Préparer le serveur (lire le script avant de l'exécuter)
bash bootstrap-server.sh
# 2. Ajouter la clé publique de déploiement GitHub dans /home/altair/.ssh/authorized_keys
# 3. Créer /opt/altair/.env depuis deploy/.env.production.example (chmod 600), avec un mot de passe généré sur place :
openssl rand -base64 36 | tr -d '/+='
```

### Sur GitHub (dépôt privé)
- Secrets de l'environnement `production` : `VPS_HOST` (IP ou nom), `VPS_SSH_KEY` (clé privée dédiée au déploiement, générée pour l'occasion),
  `VPS_KNOWN_HOSTS` (sortie de `ssh-keyscan -t ed25519 <IP>` vérifiée).
- Variable de dépôt `DEPLOY_ENABLED=true` quand on est prêt.
- Recommandé : règle de protection sur `main` et « Required reviewers » sur l'environnement `production` si l'on veut valider chaque mise en ligne.

### Premier compte administrateur (sur le serveur)
```bash
cd /opt/altair
docker compose -f docker-compose.prod.yml --env-file .env --profile tools run --rm migrate node_modules/.bin/tsx scripts/create-admin.ts
```

## Variante : VPS partagé avec Klencio (`ALTAIR_MODE=shared`)
Serveur existant : OVH VPS-4, 8 vCores, 24 Go de RAM, 200 Go de disque — largement suffisant pour les deux projets.

Principe : **ALTAIR ne touche à rien de ce qui fait tourner Klencio.**
- Pas de port 80/443 : l'application écoute uniquement sur `127.0.0.1:3100` (configurable `ALTAIR_PORT`), invisible depuis Internet.
- Le reverse proxy déjà en place pour Klencio (Nginx, Caddy ou Traefik) ajoute un sous-domaine `altair.<domaine>` → `127.0.0.1:3100`
  (exemples prêts dans `deploy/proxy-examples/`). Le Caddy d'ALTAIR n'est pas démarré.
- Projet Docker `altair` : conteneurs, réseau privé et volumes préfixés `altair-`, base PostgreSQL dédiée sans port exposé.
- Limites de ressources : 1 vCPU / 1 Go pour l'app, 1 vCPU / 2 Go pour la base (ajustables dans `.env`).
- Utilisateur système dédié `altair` et clé SSH dédiée : la clé de déploiement d'ALTAIR n'est pas celle de Klencio.
  Attention : appartenir au groupe `docker` donne des droits équivalents à root sur le serveur ; la clé doit rester réservée à GitHub Actions.
- Préparation : `bash bootstrap-server.sh --shared` (ne modifie ni pare-feu, ni SSH, ni paquets ; Docker installé seulement s'il est absent).

Testé localement le 28/11/2026 : déploiement en mode partagé, ports 80/443 non utilisés, application joignable sur 127.0.0.1:3100 uniquement,
limites mémoire appliquées, sauvegarde avant déploiement.

À connaître avant la mise en place : ce qui gère aujourd'hui le HTTPS de Klencio (Nginx + certbot, Caddy, Traefik, autre), si Klencio
tourne dans Docker, le système (Debian/Ubuntu et version), le nom de domaine voulu pour ALTAIR, et si le port 3100 est libre (`ss -ltnp`).

## Sauvegardes
- Automatique avant chaque déploiement et chaque nuit à 3 h (cron de l'utilisateur `altair`), conservation 14 jours, fichiers chiffrables à copier hors serveur.
- Restauration : `gunzip -c backups/<fichier>.sql.gz | docker compose -f docker-compose.prod.yml --env-file .env exec -T db psql -U altair -d altair_prod`
  (sur une base vide ; tester régulièrement sur une copie).

## Avant d'y mettre des données réelles (KNOWN_ISSUES)
K-001 double authentification, K-002 CSP, K-004 limitation de débit, K-003 RLS (recommandé). Sans ces points, l'instance peut servir de
préproduction avec des données fictives, accès restreint.

## Test local de la pile de production
Construire les images (`docker build --target app -t altair-local:app .` et `--target tools`), copier `deploy/` dans un dossier,
créer `.env` avec `ALTAIR_DOMAIN=localhost` et les images locales, puis `docker compose ... up` (certificat interne Caddy).
