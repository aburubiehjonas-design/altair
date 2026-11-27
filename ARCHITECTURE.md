# Architecture

## Choix : monolithe modulaire (ADR-001)
Une seule application Next.js (App Router) en TypeScript strict, découpée en couches et modules.
Les services peuvent être extraits plus tard (workers de synchronisation, IA) sans changer le domaine.

```
Navigateur ──HTTPS──▶ Next.js (React Server Components + Server Actions)
                         │  src/app/            pages, actions serveur, gardes d'accès
                         │  src/components/     design system (ui/, brand/, finance/, shell/)
                         ▼
                      src/lib/services/       cas d'usage : permission → tenant → validation → transaction → audit
                         │      │
                         │      └─▶ src/lib/finance/   ALTAIR FINANCIAL ENGINE (pur, sans E/S, testé)
                         │          src/lib/imports/   analyse CSV (pur)
                         ▼
                      src/lib/db/ (Drizzle ORM) ──▶ PostgreSQL 16
```

## Pile technique (versions vérifiées le 27/11/2026)
| Domaine | Choix | Version |
|---|---|---|
| Framework | Next.js (App Router, Server Actions) | 16.4.6 |
| UI | React | 19.3.1 |
| Langage | TypeScript strict (`noUncheckedIndexedAccess`) | 5.9.3 (TS 7 écarté : trop récent pour l'outillage) |
| Styles | Tailwind CSS v4 + composants maison style shadcn | 4.3.5 |
| Base | PostgreSQL | 16 |
| ORM / migrations | Drizzle ORM / drizzle-kit | 0.45.4 / 0.31.11 |
| Décimaux | decimal.js (instance clonée, 40 chiffres) | 10.6.0 |
| Validation | Zod | 4.6.7 |
| Mots de passe | argon2id (@node-rs/argon2) | 2.2.2 |
| CSV | PapaParse | 5.7.1 |
| Tests | Vitest + Playwright | 5.1.0 / 1.63.0 |
| Gestionnaire de paquets | pnpm (npm 10.9 plante sur la résolution des pairs de Vitest) | 10.28 |

## Multi-tenant
Organisation (tenant / client SaaS) → Sociétés (personnes morales, participations) → Établissements.
Chaque table métier porte `organization_id`. Les services filtrent systématiquement sur le tenant du contexte
d'accès et vérifient le périmètre d'établissement. Étape suivante prévue : Row Level Security PostgreSQL
en défense en profondeur (KNOWN_ISSUES K-003).

## Flux principaux
- **Import des ventes** : fichier → décodage UTF-8 (repli Windows-1252) → analyse et validation pure → contrôle doublons (fichier SHA-256 + lignes) → transaction unique (lot + lignes + audit).
- **Résultat estimé** : lecture ventes + charges du périmètre → `computeOperatingResult` (pur, déterministe) → `Figure` traçables → rendu serveur.

## Environnements
`ALTAIR_ENV` = development | test | staging | production, chacun avec sa propre base. Les données de démonstration
sont dans une organisation `is_demo` et le seed refuse de s'exécuter en production.

## Évolutions prévues
File de tâches (pg-boss ou BullMQ/Redis) pour les synchronisations ; OpenTelemetry + Sentry (ou équivalent UE) ;
stockage documentaire chiffré (S3 compatible, hébergement UE) ; API REST publique documentée (OpenAPI) ; couche
d'abstraction des fournisseurs IA.
