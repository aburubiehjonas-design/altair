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

### Avis Google (v0.132, seulement après l'accord de Google)
Aucune variable propre : la lecture des avis et la publication des réponses utilisent l'**unique application Google d'ALTAIR** (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, retour `https://<ALTAIR_DOMAIN>/connect/oauth/google/retour`, ADR-142) et le compte Google relié par chaque restaurant avec « Se connecter avec Google » ; `ALTAIR_ENCRYPTION_KEY` est requise (jetons chiffrés). Étapes côté Google (porteur), dans le **même** projet Google Cloud : formulaire « Application for Basic API Access » (fiche vérifiée depuis plus de 60 jours, site web renseigné ; quota 0 jusqu'à l'accord, 300 requêtes par minute ensuite), activation des API My Business Account Management, Business Information et Google My Business, scope `https://www.googleapis.com/auth/business.manage` sur l'écran de consentement. Voir INTEGRATION_REGISTRY.md (K-221).

## Variante : VPS partagé avec Klencio (`ALTAIR_MODE=shared`) — https://altair.paris depuis le 12/12/2026 (https://altair.klencio.fr en service depuis le 28/11/2026, renvoie vers altair.paris)
Serveur : OVH VPS-4 (8 vCores, 24 Go, 200 Go), Ubuntu 26.04 LTS, Klencio sans Docker (Nginx → PHP-FPM → MariaDB).
Détail complet et règles de Klencio : [`deploy/KLENCIO-COHABITATION.md`](deploy/KLENCIO-COHABITATION.md).

- **Installation unique** : `deploy/install-shared.sh` (sudo). Docker *rootless* pour l'utilisateur `altair` (aucun démon
  système, aucune règle de pare-feu ajoutée), site Nginx ajouté + certbot pour le seul sous-domaine, `.env` généré sur place,
  contrôle avant/après (pare-feu, ports 80/443, configuration Nginx, crontabs, réponse de klencio.com et app.klencio.com).
- **Mises à jour** : GitHub Actions → SSH `altair@` → `deploy.sh` (sauvegarde, migrations, santé, retour arrière,
  `check-coexistence.sh`). Jeton GHCR transmis sur l'entrée standard.
- **Premier compte** : `/installation#jeton=…` (jeton `ALTAIR_SETUP_TOKEN` du `.env`), désactivée dès qu'un compte existe.
- **Retour arrière** : `deploy/uninstall-shared.sh`.
- Secrets GitHub à créer : `VPS_HOST`, `VPS_SSH_KEY` (clé privée de déploiement, générée hors conversation),
  `VPS_KNOWN_HOSTS` (clé publique d'hôte lue via une connexion SSH déjà de confiance) ; variable `DEPLOY_ENABLED=true`.

## Application Canva d'ALTAIR (v0.279 : « Modifier dans Canva » dans Ma carte et Affichage)
Une seule application Canva sert à tous les restaurants ; chaque établissement y relie ensuite **son propre** compte Canva (gratuit possible). Gratuit, à faire une fois par le porteur :
1. Sur canva.com, ouvrir le compte Canva qui « possède » l'application (celui d'ALTAIR) et activer la double vérification (MFA) dans les réglages de sécurité : Canva l'exige pour créer une application.
2. Aller sur le portail développeur Canva (canva.com/developers) › **Your integrations** › **Create an integration** › **Public** (ouverte à tous les comptes Canva) ; nom : ALTAIR.
3. Page **Configuration** : copier le **Client ID**, cliquer **Generate secret** et copier le secret (il n'est montré qu'une fois).
4. **Scopes** : cocher `design:meta:read` (lecture), `design:content` (lecture **et** écriture) et `profile:read` (lecture). Rien d'autre.
5. **Authentication** › Authorized redirects : `https://altair.paris/connect/oauth/canva/retour` (et l’ancienne `https://altair.klencio.fr/…` tant qu’elle sert).
6. **Return navigation** : activer, adresse de retour `https://altair.paris/canva/retour`.
7. Dans GitHub : dépôt › Settings › Secrets and variables › Actions › New repository secret, deux secrets `CANVA_CLIENT_ID` et `CANVA_CLIENT_SECRET`. Au déploiement suivant, `deploy.sh` les reçoit par l'entrée standard, contrôle leur forme et les écrit dans `/opt/altair/.env` (comme pour Google) ; les boutons Canva apparaissent alors dans Ma carte et Affichage.
8. Tester avec le compte Canva du porteur, puis **Submit for review** (page App status du portail) : avant la validation par Canva, l'application ne sert qu'au compte qui l'a créée (à confirmer sur la page App status). La revue demande un nom public, au moins une adresse de redirection non locale, un compte de test pour le relecteur, une courte documentation et le respect des règles de marque Canva.
Sans ces secrets, Ma carte et Affichage affichent « La liaison avec Canva arrive bientôt » : rien n'est cassé.

## Application Google d'ALTAIR (connexion « Se connecter avec Google »)
Une seule application Google sert à tous les restaurants. Ses identifiants se déposent dans GitHub, jamais sur le serveur à la main ni dans une conversation :
dépôt › Settings › Secrets and variables › Actions › New repository secret, deux secrets `GOOGLE_OAUTH_CLIENT_ID` (forme `123…-xxx.apps.googleusercontent.com`) et `GOOGLE_OAUTH_CLIENT_SECRET`.
Au déploiement suivant, `deploy.sh` les reçoit par l'entrée standard (jamais en argument ni dans les journaux), contrôle leur forme et les écrit dans `/opt/altair/.env` ; l'application les lit avec `ALTAIR_DOMAIN`, qui fixe l'adresse de retour `https://<domaine>/connect/oauth/google/retour` à déclarer dans la console Google. Sans ces secrets, rien ne change (bouton « en attente »).

## Surveillance extérieure (secret `HEALTHCHECKS_PING_KEY`)
Une seule clé de ping d'un projet Healthchecks.io (gratuit), déposée comme secret GitHub comme celles de Google et Canva. `deploy.sh`
la reçoit par l'entrée standard, contrôle sa forme et en déduit les trois signaux de vie du serveur ; la sonde
`.github/workflows/surveillance.yml` l'utilise pour le contrôle du site. Étapes et périodes : RUNBOOK.md, « Supervision ».

## Sauvegardes
- Automatique avant chaque déploiement et chaque nuit à 3 h (cron de l'utilisateur `altair`) : 7 quotidiennes et les 3 dernières d'avant mise en ligne (v0.406). Copie chiffrée quotidienne tirée par le PC de Jonas (`backup-export.sh`, 10/12/2026) ; copie hors serveur sur stockage objet prête, inactive sans accord (TECH-007).
- Restauration : toujours dans une base **neuve et vide**, jamais par-dessus la base en service. Créer la base (`… exec -T db createdb -U altair altair_restore`), puis `docker compose -f docker-compose.prod.yml --env-file .env exec -T db pg_restore --no-owner --exit-on-error -U altair -d altair_restore < backups/<fichier>.dump` (ancien format : `gunzip -c backups/<fichier>.sql.gz | … psql -v ON_ERROR_STOP=1 -U altair -d altair_restore`). Vérifier l'application sur cette base, puis basculer en réglant `POSTGRES_DB=altair_restore` dans `.env` et en relançant `docker compose -f docker-compose.prod.yml --env-file .env up -d` (l'adresse de connexion de l'application en est déduite) ; l'ancienne base est gardée intacte comme retour arrière (remettre `POSTGRES_DB=altair_prod`). Ne jamais utiliser `--clean` sur `altair_prod`.
  (sur une base vide ; tester régulièrement sur une copie).

## Avant d'y mettre des données réelles (KNOWN_ISSUES)
K-001 double authentification, K-002 CSP, K-004 limitation de débit, K-003 RLS (recommandé). Sans ces points, l'instance peut servir de
préproduction avec des données fictives, accès restreint.

## Test local de la pile de production
Construire les images (`docker build --target app -t altair-local:app .` et `--target tools`), copier `deploy/` dans un dossier,
créer `.env` avec `ALTAIR_DOMAIN=localhost` et les images locales, puis `docker compose ... up` (certificat interne Caddy).
