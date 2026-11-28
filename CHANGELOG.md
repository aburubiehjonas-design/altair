# Journal des modifications

## [0.3.1] — 28/11/2026 — Mise en ligne sur altair.klencio.fr
### Ajouté
- `pnpm db:reset-password` (`scripts/reset-password.ts`) : nouveau mot de passe et, en option, nouvel e-mail d'un compte existant, lus sur l'entrée standard (jamais en argument) ; déverrouille le compte, ferme ses sessions, trace dans l'audit.
### Corrigé
- `install-shared.sh` : utilise le profil AppArmor `rootlesskit` fourni par Ubuntu (un second profil bloquait Docker sans root) ; crontab vide et DNS non résolu ne sont plus des erreurs ; ligne affichée en cas d'échec ; changement d'adresse possible avant certificat.
- `deploy.sh` : images exportées pour Docker Compose au premier déploiement et lors du retour arrière.
### Mise en service
- ALTAIR déployé sur le VPS de Klencio (Ubuntu 26.04, Docker sans root), https://altair.klencio.fr, certificat valable jusqu'au 26/02/2027. Déploiement automatique actif (GitHub Actions, run 46140710616 réussi). Klencio vérifié inchangé avant/après.

## [0.3.0] — 28/11/2026 — Installation sur le serveur de Klencio
### Ajouté
- `deploy/install-shared.sh` : installation unique sur un serveur partagé (Ubuntu 26.04) — Docker sans droits root pour l'utilisateur `altair`, aucun démon Docker système ni règle de pare-feu, site Nginx ajouté et certificat pour le seul sous-domaine, `.env` généré sur place, plafonds CPU/RAM, contrôle avant/après de tout ce qui appartient à Klencio. `uninstall-shared.sh` pour le retour arrière.
- `deploy/check-coexistence.sh`, exécuté à chaque déploiement partagé : arrêt d'ALTAIR si un conteneur écoute hors de 127.0.0.1 ou sur 80/443.
- Page `/installation` : création du premier compte propriétaire avec un jeton généré sur le serveur (fragment d'URL, comparaison à temps constant, verrou transactionnel), fermée dès qu'un compte existe.
- `deploy/KLENCIO-COHABITATION.md` : règles de Klencio et leur mise en œuvre.
### Modifié
- `deploy.sh` reçoit le jeton GHCR sur l'entrée standard et gère lui-même la connexion au registre ; scripts compatibles Docker sans root.
- `bootstrap-server.sh --shared` remplacé par `install-shared.sh`.
- `create-admin` utilise le même service que la page d'installation.

## [0.2.1] — 28/11/2026
### Ajouté
- Variante de déploiement « VPS partagé » (`ALTAIR_MODE=shared`) pour cohabiter avec Klencio derrière son reverse proxy ; exemples Nginx, Caddy, Traefik.
### Corrigé
- Premier déploiement : la base est démarrée avant la sauvegarde préalable.
- Utilisateur système dédié `altair` (au lieu de `deploy`) pour ne pas interférer avec un utilisateur existant.

## [0.2.0] — 28/11/2026 — Préparation de la mise en production (VPS OVH)
### Ajouté
- Dockerfile multi-étapes (cibles `app` autonome et `tools`), sonde `/api/health`.
- Pile `deploy/` : Docker Compose (PostgreSQL privé, Caddy HTTPS automatique), sauvegardes, préparation du serveur, script de déploiement avec retour arrière.
- GitHub Actions : tests → images GHCR → déploiement SSH automatique sur push `main` (activable par `DEPLOY_ENABLED`).
### Modifié
- Connexion base créée à la première utilisation (le build ne requiert plus de base).
- `create-admin` accepte une entrée redirigée (usage en conteneur).

## [0.1.0] — 27/11/2026 — Fondations
### Ajouté
- Socle applicatif Next.js 16, TypeScript strict, PostgreSQL 16, Drizzle, pnpm.
- Identité ALTAIR : emblème aigle SVG, favicon, design system (thèmes sombre et clair).
- Authentification sécurisée, sessions, RBAC à 8 rôles, périmètres par établissement.
- Structure organisation / sociétés / participations / établissements.
- ALTAIR Financial Engine : Money décimal, TVA FR, répartition au centime, prorata, résultat opérationnel estimé, chiffres traçables.
- Import CSV des ventes (format ALTAIR v1), saisie et suppression tracée des charges.
- Centre de commande, Résultat estimé, ALTAIR Connect, Administration avec journal d'audit.
- Organisation de démonstration isolée ; scripts de migration, seed et création d'administrateur.
- Tests Vitest (unitaires + intégration) et Playwright (e2e).
- Documentation permanente.
