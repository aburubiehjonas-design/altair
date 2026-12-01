# AUDIT ALTAIR — Audit intégral de préproduction à 360°

> Document de suivi de l'audit demandé par le porteur du projet le 1er décembre 2026.
> Il sert de **point de reprise** : chaque phase indique son état, ses preuves et ses anomalies.
> Version auditée : **0.177.0** (commit `c4f630a`, branche `main`).

## Règles de l'audit

- **Lecture seule** : aucun code de production modifié, aucune donnée réelle touchée, aucune migration destructive.
  Ce document est le seul fichier ajouté au dépôt (PR documentaire).
- **Environnement isolé** : PostgreSQL 16 local dans un conteneur de travail jetable, bases `altair_dev`, `altair_test`
  et une base par phase, données de démonstration générées par `scripts/seed-demo.ts`. Aucune connexion à
  `altair.klencio.fr` en dehors de requêtes GET passives sur des pages publiques (en-têtes).
- **Niveau de preuve** indiqué pour chaque constat :
  - **TESTÉ** : exécuté (commande et résultat cités) ;
  - **LU** : lu dans le code (fichier:ligne cité) ;
  - **SUPPOSÉ** : déduction non vérifiée.
- **Réglementaire** : uniquement des sources officielles citées (Légifrance, Service-Public, URSSAF, CNIL, DGCCRF,
  DGFiP, ministères). Une obligation non vérifiée est marquée comme telle.
- **Intégrations** : une API n'est déclarée existante que si sa documentation officielle a été consultée.

## Gravité des anomalies

- 🔴 **P0 — Critique** : empêche la mise en production ou présente un risque majeur.
- 🟠 **P1 — Important** : à corriger avant un déploiement généralisé.
- 🟡 **P2 — Amélioration** : gain opérationnel significatif.
- 🟢 **P3 — Évolution** : amélioration complémentaire ou future.

## État d'avancement

| Phase | Contenu | État |
|---|---|---|
| 0 | Cartographie du projet | ✅ Terminée |
| 1 | Environnement isolé, typage, suite de tests | ✅ Terminée |
| 2 | Fiabilité financière (prioritaire) | 🔄 En cours |
| 3 | Cybersécurité, isolation, traçabilité | 🔄 En cours |
| 4 | Intégrations, IA et automatisations | 🔄 En cours |
| 5 | Réglementaire, simulation des contrôles, mode « Contrôle administratif » | 🔄 En cours |
| 6 | Technique, performance, montée en charge | 🔄 En cours |
| 7 | Profils métier, journée simulée, UX, concurrence | 🔄 En cours |
| 8 | Synthèse : notes, anomalies P0–P3, verdicts, plan d'action | ⏳ À faire |

## Phase 0 — Cartographie (TESTÉ : comptages par commandes sur le dépôt)

| Élément | Volume |
|---|---|
| Fichiers sous `src/` | 1 044 |
| Lignes TypeScript/TSX | ≈ 120 500 |
| Pages (`page.tsx`) | 293 |
| Routes API (`route.ts`) | 62 |
| Fichiers d'actions serveur (`"use server"`) | 116 |
| Tables PostgreSQL (`pgTable`) | 228 |
| Migrations SQL (`drizzle/`) | 129 |
| Fichiers de tests (unitaires + intégration + e2e) | 317 |
| Modules déclarés (`src/lib/modules/registry.ts`) | 51 : 1 « production », 9 « developed », 34 « in_development », 4 « awaiting_api », 1 « awaiting_regulatory », 1 « not_developed » |

**Pile** : Next.js 16.4, React 19.3, TypeScript strict, Tailwind 4, Drizzle ORM 0.45 + PostgreSQL 16, decimal.js,
argon2, Vitest, Playwright. Hébergement : un conteneur Docker sur un VPS OVH partagé, déploiement automatique à chaque
fusion sur `main`.

**Organisation du code** : `src/app/(app)/` (espace connecté : achats, administration, alertes, automatisations,
banque, boîte mail, clients, commercial, configuration, conformité, connect, devis, documents, équipe, finance,
fournisseurs, groupe, HACCP, idées, intelligence, investissements, maintenance, marketing, menus, messages, planning,
pointeuse, rapports, référencement, réputation, réseaux sociaux, réservations, salle, service, stocks, studio,
tableau de bord, tablettes, tâches, ventes…), pages publiques (`controle`, `signer`, `tablette`, `reserver`,
`ma-reservation`, `devis-client`, `demande-de-prix`, `nuisibles`, `allergenes`, `inscription`…), services métier dans
`src/lib/services` (≈ 40 500 lignes), calculs financiers dans `src/lib/finance` (≈ 6 400 lignes), planificateur interne
`src/lib/scheduler.ts` (≈ 25 tâches automatiques : rapports, e-mails, automatisations, synchronisations, rappels,
HACCP, sorties de salariés, avis Google, réseaux sociaux…).

## Phase 1 — Environnement isolé et tests

- `pnpm install --frozen-lockfile` : OK. Migrations appliquées sur bases locales neuves : OK. (TESTÉ)
- `pnpm typecheck` : 0 erreur. (TESTÉ)
- Suite Vitest complète (`pnpm test`, base locale `altair_test`) : **309 fichiers, 2 111 tests réussis, 1 ignoré, 0 échec**, en 7 min 23 s. (TESTÉ)
- Signal à suivre : 23 avertissements `pg` « client.query() appelé alors que le client exécute déjà une requête » pendant la suite (dépréciation pg@9 ; à rapprocher du changement de rôle par connexion de l'isolation RLS, voir phase technique).
- Rappel : des tests verts prouvent que le code fait ce que ses tests vérifient, pas que les règles métier sont justes ni que les intégrations externes fonctionnent (la plupart des tests utilisent des transports simulés : Pennylane, IA, OCR, Meta, Gmail, réservations partenaires).

<!-- Les sections suivantes sont complétées au fil des phases. -->
