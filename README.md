# ALTAIR — Restaurant Operating System

> Tout voir. Tout comprendre. Tout anticiper.

Plateforme SaaS de pilotage des restaurants, brasseries, cafés, bars et groupes de restauration.
État actuel : **fondations Phase 0 + Phase 1** (voir [ROADMAP.md](ROADMAP.md) et [TASKS.md](TASKS.md)).

## Ce qui fonctionne aujourd'hui

| Fonction | État |
|---|---|
| Authentification (argon2id, sessions serveur, verrouillage après 5 échecs) | Opérationnel |
| Rôles et permissions (8 rôles, périmètre par établissement) | Opérationnel |
| Organisation → sociétés → participations → établissements | Opérationnel |
| Moteur financier déterministe (Decimal, TVA, arrondis, répartition, prorata) | Opérationnel |
| Import CSV des ventes (format ALTAIR v1), anti-doublons, tout-ou-rien | Opérationnel |
| Saisie des charges, suppression tracée avec motif | Opérationnel |
| Résultat opérationnel **estimé** + food/beverage/labor/prime cost | Opérationnel |
| Centre de commande (chiffres traçables : source, formule, période, statut) | Opérationnel |
| ALTAIR Connect (registre des intégrations, état réel) | Opérationnel (aucune connexion réelle) |
| Pennylane, Cashpad API, Gmail, etc. | **Non connectés** — voir [INTEGRATION_REGISTRY.md](INTEGRATION_REGISTRY.md) |
| Double authentification | **Non fait** — bloquant avant production |

## Démarrage local

Prérequis : Node.js 24 (voir .nvmrc), pnpm 10, PostgreSQL 16 (ou Docker).

```bash
pnpm install
cp .env.example .env.local          # puis renseigner les valeurs LOCALEMENT
docker compose --env-file .env.local up -d db            # ou un PostgreSQL local (créer altair_dev et altair_test)
pnpm db:migrate && pnpm db:migrate:test
pnpm db:seed-demo                   # organisation de DÉMONSTRATION (données fictives, isolées)
pnpm dev                            # http://localhost:3000
```

Base neuve : toutes les migrations passent dans une seule transaction et dépassent les 64 verrous par défaut de PostgreSQL
(« out of shared memory »). `docker-compose.yml` et `deploy/docker-compose.prod.yml` démarrent PostgreSQL avec
`max_locks_per_transaction=512` ; avec un PostgreSQL installé à la main, l'ajouter une fois :
`ALTER SYSTEM SET max_locks_per_transaction = 512;` puis redémarrer PostgreSQL (TECH-001).

Le seed affiche une seule fois le mot de passe généré des comptes de démonstration
(ou utilise `DEMO_PASSWORD` de `.env.local`). Pour créer un compte réel et son organisation :
`pnpm db:create-admin` (mot de passe saisi dans le terminal, jamais écrit dans un fichier).

## Tests

```bash
pnpm typecheck
pnpm test                 # unitaires + intégration (base altair_test, réinitialisée)
pnpm build && pnpm start  # puis, dans un autre terminal :
DEMO_PASSWORD=... pnpm test:e2e
```

## Documentation

Vision : [PRODUCT_VISION.md](PRODUCT_VISION.md) · Cahier des charges : [MASTER_SPECIFICATION.md](MASTER_SPECIFICATION.md) ·
Architecture : [ARCHITECTURE.md](ARCHITECTURE.md) · Données : [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md), [DATA_DICTIONARY.md](DATA_DICTIONARY.md) ·
Finance : [FINANCIAL_RULES.md](FINANCIAL_RULES.md) · Sécurité : [SECURITY.md](SECURITY.md) · IA : [AI_GOVERNANCE.md](AI_GOVERNANCE.md) ·
Design : [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) · Modules : [MODULE_REGISTRY.md](MODULE_REGISTRY.md), [docs/modules/](docs/modules) ·
Décisions : [DECISIONS.md](DECISIONS.md) · Exploitation : [DEPLOYMENT.md](DEPLOYMENT.md), [RUNBOOK.md](RUNBOOK.md) ·
Suivi : [TASKS.md](TASKS.md), [CHANGELOG.md](CHANGELOG.md), [KNOWN_ISSUES.md](KNOWN_ISSUES.md), [TEST_STRATEGY.md](TEST_STRATEGY.md)
