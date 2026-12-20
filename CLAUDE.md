# Instructions pour les agents de développement ALTAIR

Langue de travail avec le porteur du projet : **français**.

## Règles non négociables
- Aucun flottant JavaScript dans un calcul financier : utiliser `src/lib/finance` (`Money`, `toDecimal`). `toDecimal(0.1)` lève une erreur, c'est voulu.
- Toute valeur affichée provient d'un `Figure` (source, formule, période, statut, fiabilité). Une donnée absente s'affiche « Donnée manquante », jamais 0 ni une valeur inventée.
- Une estimation n'est jamais présentée comme un résultat comptable. Pennylane reste la comptabilité officielle ; Cashpad la caisse officielle (données fiscales jamais modifiées).
- Ne jamais supposer qu'une API externe est accessible : mettre à jour `INTEGRATION_REGISTRY.md` et `src/lib/integrations/registry.ts` avec la source et la date de vérification.
- Chaque service métier : `assertPermission` + filtrage `organization_id` + `requireEstablishment`, et `writeAudit` pour toute écriture.
- Isolation RLS (ADR-180) : toute migration qui crée une table avec `organization_id` se termine par `SELECT altair_enable_tenant_rls();` (un test l'impose). Un traitement qui traverse volontairement plusieurs organisations depuis une page passe par `withoutTenant` (`src/lib/db/tenant.ts`).
- Pas de bouton inutilisable : un module non commencé passe par `/modules/[slug]` (statut issu de `src/lib/modules/registry.ts`).
- Secrets : uniquement dans `.env.local` (jamais commité, jamais demandés en conversation).
- Données de démonstration : uniquement dans une organisation `is_demo = true` créée par `scripts/seed-demo.ts` (base de test CI et locale, refusée en production). Le bouton « Démonstration » a été retiré (v0.199) : ne pas le réintroduire.
- Aucun achat, envoi réel, déploiement public ou création de dépôt distant sans accord explicite du porteur.

## Commandes
`pnpm typecheck` · `pnpm test` · `pnpm build` · `pnpm test:e2e` · `pnpm db:generate` (après modification de `src/lib/db/schema/<domaine>.ts`) · `pnpm db:migrate`

## Finir un lot vite (v0.611.3)
1. `pnpm prep` au début : PostgreSQL démarré, verrous réglés, bases de test, `.env.local` de test, dépendances (une commande, idempotente).
2. Pendant le travail : `pnpm test:touche` (seulement les tests liés aux fichiers modifiés depuis `origin/main`) + `pnpm typecheck`. Pas la suite complète en local : la CI la lance (5 morceaux de tests + 4 morceaux e2e, ~6 min).
3. Numéro de la file attribué : `pnpm renumeroter <provisoire> <attribué>` (package.json, fiche `versions/`, suivi). Migrations : `when` du journal toujours croissant.
4. Mettre la branche à jour avec `main` juste avant de fusionner (même contenu = pas de tests refaits sur main, en ligne ~8 min), puis activer la fusion automatique en squash : GitHub fusionne dès que `verify` (qui inclut les e2e) est vert. Ne pas lancer de workflow_dispatch en plus du passage pull_request.
5. Jusqu'à 6 lots prêts par mise en ligne (règle de Jonas du 19/12) ; un lot avec migration part seul.

## Fin de session
Mettre à jour ROADMAP.md, TASKS.md, CHANGELOG.md, KNOWN_ISSUES.md (et DECISIONS.md si décision technique).
À chaque nouvelle version : `package.json` et une fiche `versions/<version>.md` (note en langage simple pour la page « Nouveautés » + détail technique, format dans `versions/README.md` ; un test l'impose). `CHANGELOG.md` et `src/lib/releases/archive.ts` sont figés à la v0.643.1 : ne plus y écrire.
