# ALTAIR — logiciel de gestion de restaurant

> Tout voir. Tout comprendre. Tout anticiper.

ALTAIR est un logiciel gratuit pour les restaurants : HACCP, planning et RH, pointeuse, achats et stocks, finance
(lue dans Pennylane), marketing. Il tourne en production sur <https://altair.paris> et dans cinq applications des
stores (HACCP, Planning, Pointeuse, Commande, Marketing). Version et nouveautés : [CHANGELOG.md](CHANGELOG.md).

**Nouveau sur le projet ?** Lisez dans l'ordre : ce README → [ARCHITECTURE.md](ARCHITECTURE.md) (carte du code) →
[CONTRIBUTING.md](CONTRIBUTING.md) (comment livrer) → [CLAUDE.md](CLAUDE.md) (règles non négociables). Les mêmes
repères, mesurés sur la version en ligne, sont dans Admin ALTAIR › Développeurs (`/plateforme/developpeurs`).

## Pile technique

Next.js 16 (App Router, rendu serveur, actions serveur) · React 19 · TypeScript strict · Tailwind CSS 4 ·
PostgreSQL 16 avec isolation par organisation (RLS) · Drizzle ORM · Vitest + parcours Playwright · Capacitor pour les
applications des stores · Docker sur un VPS, déploiement automatique à chaque fusion sur `main`.

## Démarrer en local

Prérequis : Node.js 24 (`.nvmrc`), pnpm 10, PostgreSQL 16 (ou Docker).

```bash
pnpm install
cp .env.example .env.local          # puis renseigner les valeurs LOCALEMENT (jamais commitées)
docker compose --env-file .env.local up -d db   # ou un PostgreSQL local (bases altair_dev et altair_test)
pnpm db:migrate && pnpm db:migrate:test
pnpm db:seed-demo                   # organisation de DÉMONSTRATION (données fictives, isolées, refusée en production)
pnpm dev                            # http://localhost:3000
```

Base neuve : toutes les migrations passent dans une seule transaction et dépassent les 64 verrous par défaut de
PostgreSQL. `docker-compose.yml` règle `max_locks_per_transaction=512` ; avec un PostgreSQL installé à la main :
`ALTER SYSTEM SET max_locks_per_transaction = 512;` puis redémarrer (TECH-001).

Le seed affiche une seule fois le mot de passe des comptes de démonstration (ou utilise `DEMO_PASSWORD`). Compte réel :
`pnpm db:create-admin` (mot de passe saisi dans le terminal, jamais écrit dans un fichier).

## Commandes

| Commande | Rôle |
|---|---|
| `pnpm typecheck` | TypeScript strict, zéro erreur |
| `pnpm lint` | ESLint (règles Next.js et React), zéro avertissement |
| `pnpm lint:dead` | knip : fichiers, exports et dépendances inutilisés |
| `pnpm test` | tests unitaires + intégration (base `altair_test` réinitialisée) |
| `pnpm build` | build de production (`.next/standalone`) |
| `pnpm test:coverage` | mêmes tests avec la couverture (`coverage/`) |
| `pnpm test:e2e` | parcours de bout en bout sur un serveur lancé (`DEMO_PASSWORD=…`) ; un module : `E2E_ONLY=06-haccp` |
| `pnpm db:generate` | nouvelle migration après une modification de `src/lib/db/schema/<domaine>.ts` |
| `pnpm code:map` | carte du code (`code-map.json`) affichée dans Admin ALTAIR › Développeurs |

La CI (`.github/workflows/ci.yml`) lance tout cela à chaque pull request ; une fusion sur `main` construit l'image et
la déploie (procédure : [docs/exploitation/DEPLOYMENT.md](docs/exploitation/DEPLOYMENT.md)).

## Où trouver quoi

| Sujet | Document |
|---|---|
| Architecture, couches, dossiers | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Contribuer, versions, mise en ligne | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Décisions techniques (ADR) | [DECISIONS.md](DECISIONS.md) |
| Limites connues | [KNOWN_ISSUES.md](KNOWN_ISSUES.md) |
| Base de données | [docs/donnees/DICTIONNAIRE.md](docs/donnees/DICTIONNAIRE.md) (généré), schémas [docs/donnees/erd/](docs/donnees/erd/) |
| Modules et leur état | [MODULE_REGISTRY.md](MODULE_REGISTRY.md), [docs/modules/](docs/modules) |
| Intégrations (Pennylane, Google…) | [INTEGRATION_REGISTRY.md](INTEGRATION_REGISTRY.md) |
| Sécurité | [SECURITY.md](SECURITY.md) |
| Design | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Applications des stores | [mobile/README.md](mobile/README.md) |
| Produit, règles métier, exploitation, historique | [docs/](docs/README.md) |
| Travail en cours | [ROADMAP.md](ROADMAP.md), [TASKS.md](TASKS.md) |
