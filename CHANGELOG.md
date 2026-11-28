# Journal des modifications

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
