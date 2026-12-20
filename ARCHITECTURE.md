# Architecture

Mise à jour le 20/12/2026 (v0.644). Les tailles de chaque bloc, mesurées sur la version en ligne, sont dans
Admin ALTAIR › Développeurs ; l'historique des choix est dans [DECISIONS.md](DECISIONS.md).

## Choix : monolithe modulaire (ADR-001)

Une seule application Next.js (App Router) en TypeScript strict, découpée en couches. Les écrans ne parlent jamais à la
base : ils appellent des services, qui portent les règles (un test d'architecture l'impose,
`tests/unit/architecture.test.ts`).

```
Navigateur / appli des stores ──HTTPS──▶ Nginx ──▶ Next.js (serveur autonome, 2 processus)
   src/proxy.ts                 en-têtes de sécurité (CSP à nonce), garde des applis des stores, choix du restaurant
   src/app/(app)/<module>/      écrans connectés : page.tsx (serveur), actions.ts (actions serveur), composants client
   src/app/<page publique>/     site vitrine, connexion, liens envoyés (devis, signature, désabonnement), /api
        │
        ▼
   src/lib/services/            cas d'usage : assertPermission → organization_id → requireEstablishment → transaction → writeAudit
        │        └──▶ src/lib/<domaine>/   règles pures et testées (finance, haccp, purchasing, planning…)
        ▼
   src/lib/db/                  Drizzle ORM (schema/, un fichier par domaine), pool, RLS par organisation (tenant.ts) ──▶ PostgreSQL 16
   src/lib/integrations/ …      Pennylane, Google, Meta, WhatsApp, Gmail : registre des API vérifiées
   src/lib/scheduler.ts         tâches de fond (rappels, synchronisations, purges), lancé par src/instrumentation.ts
```

## Carte des dossiers

| Dossier | Contenu | Règle |
|---|---|---|
| `src/app/(app)/` | Un dossier par module (`haccp`, `achats`, `planning`, `equipe`, `finance`, `plateforme`…) | `requirePage("permission")` en tête de page ; jamais de `db` |
| `src/app/` (hors `(app)`) | Pages publiques, liens à jeton, routes `/api` | Jeton lu dans le fragment d'URL (`useUrlToken`) |
| `src/components/ui/` | Design system : `primitives.tsx`, `Img`, formulaires | Composants sans accès aux données |
| `src/components/shell/` | Coquille : menu, en-tête, barre d'onglets mobile, pages d'erreur par module | |
| `src/lib/services/<domaine>/` | services métier en 11 domaines (core, account, haccp, purchasing, team, finance, marketing, reservations, compliance, steering, platform) | Permission + organisation + établissement + journal |
| `src/lib/finance/` | Moteur financier : `Money`, `toDecimal`, TVA, prorata, `Figure` | Jamais de flottant JavaScript |
| `src/lib/react/` | Hooks partagés (`useStored`, `useChanged`, `useUrlToken`…) | Pas de `setState` en cascade dans un effet |
| `src/lib/db/` | `schema/<domaine>.ts` (socle → achats → rh → finance → haccp → clients → outils, imports dans ce sens seulement), migrations dans `drizzle/` | Toute table avec `organization_id` passe par la RLS |
| `src/lib/auth/` | Sessions, permissions, rôles par module, chiffrement des secrets | |
| `src/lib/log.ts` | Journal serveur en une ligne JSON par message (production) | |
| `tests/unit/`, `tests/integration/` | Vitest ; l'intégration tourne sur une vraie base | |
| `tests/e2e/` | Parcours de bout en bout sur le serveur construit | |
| `mobile/` | Applications des stores (Capacitor), voir [mobile/README.md](mobile/README.md) | Même Node 24 que le site |
| `versions/` | Une fiche par version (page « Nouveautés » + détail technique), lue au démarrage ; voir [versions/README.md](versions/README.md) | Jamais deux lots dans le même fichier |
| `deploy/`, `Dockerfile` | Image de production, déploiement, sauvegardes | Voir [docs/exploitation/](docs/exploitation) |

### Module ↔ dossiers (v0.621, ARC-23)

Où chercher le code d'un module. Les règles pures (sans base) sont dans `src/lib/<sujet>/`, testées en unitaire.

| Module (menu) | Écrans `src/app/(app)/` | Services `src/lib/services/` | Règles pures `src/lib/` |
|---|---|---|---|
| Accueil, alertes, recherche | `page.tsx`, `alertes`, `recherche`, `notifications` | `core` (dont `alerts*.ts`, une famille d'alertes par fonction), `steering/home-todo` | `home`, `search` |
| Finance, banque, ventes | `finance`, `banque`, `ventes`, `investissements` | `finance` | `finance`, `pennylane`, `bank`, `forecast`, `investments` |
| Achats, fournisseurs | `achats`, `fournisseurs`, `produits` | `purchasing` (commandes, offres, contrôle fournisseur) | `purchasing` |
| Stocks | `stocks` | `purchasing/stock.ts` (inventaires), `purchasing/theoretical-stock.ts`, `purchasing/valuation.ts` | `stock`, `finance` (valorisation) |
| Menus, fiches techniques | `menus`, `commercial/menus` | `purchasing/recipes.ts` (fiches, coût matière, versions), `purchasing/set-menus.ts`, `purchasing/menu-engineering.ts` | `recipes`, `set-menus` |
| Équipe, RH, planning, pointeuse | `equipe`, `rh`, `planning`, `pointeuse`, `moi` | `team` | `team` |
| HACCP, service | `haccp`, `service` | `haccp` | `haccp` |
| Tâches, maintenance, conformité, documents | `taches`, `maintenance`, `conformite`, `documents` | `steering/tasks.ts`, `compliance` | `maintenance`, `compliance`, `business-docs` |
| Marketing, avis, réseaux | `marketing`, `reputation`, `reseaux-sociaux`, `studio`, `referencement`, `groupes` | `marketing` | `marketing`, `reputation`, `social`, `seo`, `groups` (groupes du Club) |
| Réservations, salle, clientèle | `reservations`, `salle`, `clients`, `reservations-google` | `reservations` | `reservations`, `floor`, `customers` |
| Groupe de sociétés | `groupe` | `steering/group-dashboard.ts`, `account/establishment-groups.ts` | `group` (consolidation, intercompany) |
| Pilotage, rapports, automatisations, IA | `tableau-de-bord`, `rapports`, `automatisations`, `intelligence` | `steering` | `dashboard`, `reports`, `automations`, `ai` |
| Configuration, compte | `configuration`, `profil`, `tablettes` | `account` | `structure`, `etablissement` |
| Plateforme (éditeur) | `plateforme`, `administration` | `platform` | `platform`, `admin` |

`src/lib/group` (consolidation d'un groupe de sociétés) et `src/lib/groups` (groupes de convives apportés par le Club) portent deux sujets différents : ils ne sont pas fusionnés.

## Pile technique (versions du 20/12/2026, vérifiées par `tests/unit/docs-versions.test.ts`)

| Domaine | Choix | Version |
|---|---|---|
| Framework | Next.js (App Router, actions serveur, sortie autonome) | 16.5.3 |
| UI | React (règles du compilateur React actives dans ESLint) | 19.3.1 |
| Langage | TypeScript strict (`noUncheckedIndexedAccess`) | 5.9.3 |
| Styles | Tailwind CSS v4 + composants maison | 4.3.5 |
| Base | PostgreSQL, RLS par organisation (ADR-180) | 16 |
| ORM / migrations | Drizzle ORM / drizzle-kit | 0.45.4 / 0.31.11 |
| Décimaux | decimal.js (instance clonée, 40 chiffres) | 10.6.0 |
| Validation | Zod | 4.6.7 |
| Mots de passe | argon2id (@node-rs/argon2) | 2.2.2 |
| Tests | Vitest + Playwright | 5.1.2 / 1.63.0 |
| Qualité | ESLint (zéro avertissement), knip (code mort), Prettier (format) | 9.39.5 / 6.56.2 / 3.10.3 |
| Exécution | Node.js 24 (`.nvmrc`, image `node:24-bookworm-slim`), pnpm | 24 / 10.28 |

## Multi-organisation

Organisation (compte client) → sociétés → établissements. Chaque table métier porte `organization_id` :
les services filtrent dessus, et PostgreSQL l'impose en plus par la Row Level Security (ADR-180). Un traitement qui
traverse volontairement plusieurs organisations (Admin ALTAIR, tâches de fond) passe par `withoutTenant`
(`src/lib/db/tenant.ts`). Chaque écriture est inscrite dans `audit_log` (chaîné, vérifié chaque nuit).

## Flux d'une requête

1. `src/proxy.ts` pose les en-têtes de sécurité, signe le chemin et garde une appli des stores dans son module.
2. La page serveur appelle `requirePage("permission")` : session, organisation, établissement retenu.
3. Elle lit ses données par un service (`getX(ctx, …)`), qui vérifie la permission et le périmètre.
4. Un formulaire appelle une action serveur (`actions.ts`), qui valide avec Zod puis appelle un service d'écriture.
5. Le service écrit dans une transaction et ajoute la ligne de journal. Une erreur est contenue par l'`error.tsx` du module.

## Environnements

`ALTAIR_ENV` = development | test | staging | production, chacun avec sa base. Les données de démonstration vivent dans
une organisation `is_demo` créée par `scripts/seed-demo.ts`, refusée en production.
