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
- Données de démonstration : uniquement dans une organisation `is_demo = true` créée par `scripts/seed-demo.ts` (base de test CI et locale, refusée en production). Le bouton « Démonstration » a été retiré (v0.197) : ne pas le réintroduire.
- Aucun achat, envoi réel, déploiement public ou création de dépôt distant sans accord explicite du porteur.

## Commandes
`pnpm typecheck` · `pnpm test` · `pnpm build` · `pnpm test:e2e` · `pnpm db:generate` (après modification de `src/lib/db/schema.ts`) · `pnpm db:migrate`

## Fin de session
Mettre à jour ROADMAP.md, TASKS.md, CHANGELOG.md, KNOWN_ISSUES.md (et DECISIONS.md si décision technique).
À chaque nouvelle version : `package.json`, `CHANGELOG.md` et une note en langage simple dans `src/lib/releases.ts` (page « Nouveautés » ; un test l'impose).
