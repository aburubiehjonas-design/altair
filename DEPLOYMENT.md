# Déploiement

**Aucun déploiement public n'a été effectué.** Tout déploiement nécessite l'accord explicite du porteur du projet (coût, hébergeur, données).

## Cible recommandée (à valider)
Hébergement dans l'Union européenne : application Node 22 en conteneur (Docker) + PostgreSQL 16 managé avec sauvegardes chiffrées et PITR,
stockage objet UE pour les documents, TLS obligatoire. Exemples à comparer : Scaleway, OVHcloud, Clever Cloud (non choisis, non évalués en coût).

## Pré-requis avant production
1. KNOWN_ISSUES K-001 à K-004 résolus.
2. CI verte (typecheck, tests, build, e2e) sur la branche déployée.
3. Variables : `ALTAIR_ENV=production`, `DATABASE_URL`, `SESSION_TTL_HOURS` ; secrets dans le gestionnaire de secrets de l'hébergeur.
4. `pnpm db:migrate` exécuté avant le démarrage de la nouvelle version.
5. Sauvegarde vérifiée et restauration testée.
6. Le seed de démonstration ne doit jamais être lancé (il refuse en production).

## Commandes
```bash
pnpm install --frozen-lockfile
pnpm build
pnpm db:migrate
pnpm start   # port 3000 derrière un reverse proxy TLS
```
