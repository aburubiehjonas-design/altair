# AUDIT ALTAIR — Audit intégral de préproduction à 360°

> Audit demandé par le porteur du projet le 1er décembre 2026. Version auditée : **0.177.0** (commit `c4f630a`, `main`).
> Ce document est le **point de reprise** de l'audit : synthèse, notes, anomalies, verdicts et plan d'action.
> Le détail de chaque phase (preuves, reproductions, sources) est dans les annexes `docs/audit/*.md`.
> L'annexe sécurité n'est **pas** publiée dans le dépôt, qui est public : elle décrit des failles exploitables
> non corrigées. Elle est conservée dans les fichiers privés du projet (`altair-audit/securite.md`).

## Sommaire

1. [Règles et méthode](#règles-et-méthode)
2. [État d'avancement](#état-davancement)
3. [Résumé exécutif](#1-résumé-exécutif)
4. [Note globale et notes par domaine](#2-note-globale-et-3-notes-par-domaine)
5. [Fonctionnalités : opérationnelles, partielles, manquantes, redondantes](#4-à-7-état-réel-des-fonctionnalités)
6. [Registre des anomalies P0 à P3](#8-à-13-registre-des-anomalies)
7. [Simulations de contrôle et mode « Contrôle administratif »](#17-simulations-de-contrôle-administratif)
8. [Simulation d'une journée](#simulation-dune-journée-démo)
9. [Intégrations, IA et automatisations](#13-et-15-intégrations-automatisations-et-ia)
10. [Recommandations par profil](#16-recommandations-par-profil)
11. [Tests techniques et preuves](#18-et-19-tests-techniques-preuves-et-références)
12. [Plan d'action priorisé](#20-plan-daction-priorisé)
13. [Verdict de mise en production](#verdict-de-mise-en-production)
14. [Reprise de l'audit](#reprise-de-laudit)

---

## Règles et méthode

- **Lecture seule** : aucun code de production modifié, aucune donnée réelle touchée, aucune migration lancée en
  production. Cette PR n'ajoute que de la documentation.
- **Environnement isolé** : PostgreSQL 16 local dans un conteneur de travail jetable, une base par phase, données de
  démonstration (`scripts/seed-demo.ts`) et données de test générées (jusqu'à 15 établissements × 1 an de ventes,
  2,6 millions de lignes). Application lancée localement (`next start` / `next dev`) et parcourue avec Playwright.
  **Aucune connexion à la production** : les rares requêtes GET passives prévues sur `altair.klencio.fr` ont été
  bloquées par le réseau du conteneur, donc **l'état réel de la production n'a pas été observé**.
- **Six expertises en parallèle** : finance et comptabilité, cybersécurité et traçabilité, intégrations et IA,
  réglementaire, architecture et performance, métier HCR et UX. Chaque constat porte un niveau de preuve :
  - **TESTÉ** : exécuté, commande et résultat cités dans l'annexe ;
  - **LU** : lu dans le code, `fichier:ligne` cité ;
  - **SUPPOSÉ** : déduction non vérifiée.
- **Réglementaire** : uniquement des sources officielles réellement consultées (Légifrance, Service-Public, URSSAF,
  CNIL, DGCCRF, BOFiP…), listées dans `docs/audit/reglementaire.md` §10. Quelques textes n'ont pas pu être relus
  (convention HCR complète, décret 2015-447, arrêtés ERP) : ils sont marqués « non vérifié ».
- **Intégrations** : aucune clé n'étant disponible, **aucune API externe n'a été appelée**. L'existence des API a été
  vérifiée sur leur documentation publique (URL et date dans `docs/audit/integrations.md` §6).
- **Limites honnêtes** : la démonstration ne compte que 2 établissements ; la tenue à 15 restaurants a été mesurée sur
  des données générées, pas sur un vrai groupe. Aucun vrai export Cashpad ni vraie donnée Pennylane n'a été disponible.
  Les notes reflètent l'avis de l'équipe d'audit à partir de ces preuves, pas une certification.

### Gravité

- 🔴 **P0 — Critique** : empêche la mise en production ou présente un risque majeur.
- 🟠 **P1 — Important** : à corriger avant un déploiement généralisé.
- 🟡 **P2 — Amélioration** : gain opérationnel significatif.
- 🟢 **P3 — Évolution** : amélioration complémentaire ou future.

## État d'avancement

| Phase | Contenu | État | Annexe |
|---|---|---|---|
| 0 | Cartographie du projet | ✅ Terminée | ci-dessous |
| 1 | Environnement isolé, typage, suite de tests, build | ✅ Terminée | ci-dessous |
| 2 | Fiabilité financière (prioritaire) | ✅ Terminée | `docs/audit/finance.md` |
| 3 | Cybersécurité, isolation, traçabilité | ✅ Terminée | privée : `altair-audit/securite.md` |
| 4 | Intégrations, IA et automatisations | ✅ Terminée | `docs/audit/integrations.md` |
| 5 | Réglementaire, contrôles, mode « Contrôle administratif » | ✅ Terminée | `docs/audit/reglementaire.md` |
| 6 | Technique, performance, montée en charge | ✅ Terminée | `docs/audit/technique.md` |
| 7 | Profils métier, journée simulée, UX, concurrence | ✅ Terminée | `docs/audit/metier-ux.md` |
| 8 | Synthèse : notes, anomalies, verdicts, plan d'action | ✅ Terminée | ce document |
| 9 | **Validation du porteur, puis corrections par priorité** | ⏳ En attente de Jonas | — |

### Phase 0 — Cartographie (TESTÉ : comptages sur le dépôt)

| Élément | Volume |
|---|---|
| Fichiers sous `src/` | 1 044 |
| Lignes TypeScript/TSX | ≈ 120 500 (dont `src/lib/services` ≈ 40 500, `src/lib/finance` ≈ 6 400) |
| Pages (`page.tsx`) | 293 |
| Routes API (`route.ts`) | 62 |
| Fichiers d'actions serveur (`"use server"`) | 116 (547 actions inventoriées) |
| Tables PostgreSQL | 228 (RLS active sur 209 des 213 tables portant une organisation) |
| Migrations SQL | 129, toutes additives |
| Fichiers de tests | 317 (309 fichiers Vitest + e2e Playwright) |
| Modules déclarés | 51 : 1 « production », 9 « developed », 34 « in_development », 4 « awaiting_api », 1 « awaiting_regulatory », 1 « not_developed » |
| Tâches automatiques | ≈ 25 dans `src/lib/scheduler.ts`, passe toutes les 15 min dans le processus web |

**Pile** : Next.js 16.4, React 19.3, TypeScript strict, Tailwind 4, Drizzle 0.45 + PostgreSQL 16, decimal.js, argon2id,
Vitest, Playwright. Hébergement : un conteneur Docker (mémoire limitée à 1 Go) sur un VPS OVH partagé avec un autre
site, déploiement automatique à chaque fusion sur `main` avec contrôle de rendu et retour arrière.

### Phase 1 — Environnement isolé et tests

- `pnpm install --frozen-lockfile` : OK. Migrations sur bases neuves : OK. `pnpm typecheck` : 0 erreur. (TESTÉ)
- `pnpm test` : **309 fichiers, 2 111 tests réussis, 1 ignoré (OCR Tesseract absent du conteneur), 0 échec**, 7 min 23 s. (TESTÉ)
- `pnpm build` : réussi en 1 min 55 s, 255 pages, 2,6 Mo de JavaScript client, 1 avertissement. (TESTÉ)
- `pnpm audit --prod` : aucune vulnérabilité connue. (TESTÉ)
- e2e en CI sur cette PR : 3 scénarios en dépassement de délai (réservations téléphone, horaires de réservation,
  documents téléphone), verts sur `main` avec le même code : instabilité des tests e2e, pas une régression (TESTÉ, journal CI).
- **Ce que ces tests ne prouvent pas** : que les règles métier sont justes, ni que les intégrations externes
  fonctionnent. La plupart des tests utilisent des transports simulés (Pennylane, IA, OCR, Meta, Gmail, plateformes de
  réservation). Il n'y a ni mesure de couverture, ni test de volume, et l'e2e ne bloque pas le déploiement.

---

## 1. Résumé exécutif

**ALTAIR n'est pas terminé au sens d'un produit commercialisable, mais c'est une base sérieuse et honnête.**
La surface fonctionnelle est très large (293 pages, 51 modules) et le code est soigné : montants en décimal exact,
« Donnée manquante » plutôt que des chiffres inventés, registres HACCP et caisse non modifiables en base, CSP, argon2id,
2 111 tests verts. Peu de concurrents relient dans un seul outil planning, ventes, coûts, HACCP, maintenance et
conformité. C'est le vrai différenciateur d'ALTAIR.

Mais l'audit a trouvé **6 anomalies critiques (P0)** et **33 anomalies importantes (P1)**. Les plus graves :

1. **Le bénéfice peut être faux de plusieurs milliers d'euros sans avertissement** dès que Pennylane sera relié :
   une seule facture saisie dans ALTAIR fait disparaître toutes les factures Pennylane du même poste
   (testé : 9 050 € d'achats deviennent 50 €). Il n'existe pas non plus de clôture de période : une facture tardive,
   un avenant rétroactif ou une correction de pointage changent le passé sans trace visible.
2. **Le serveur tombe pour tout le monde** si un groupe de 15 restaurants ouvre ses ventes sur l'année
   (testé : 3 à 7 Go de mémoire pour un conteneur limité à 1 Go).
3. **Deux failles de sécurité faciles à exploiter** : la double authentification obligatoire peut être contournée, et
   une tablette en libre accès dans la cuisine peut sortir de son mode restreint et afficher le compte de la personne
   qui l'a appairée. La seconde barrière d'isolation en base (RLS) n'est en pratique presque jamais active.
   L'isolation entre établissements et entre organisations tient cependant au niveau de l'application (testé).
4. **Un risque vital pour les clients** : la page publique des allergènes affiche « Convient » pour un plat dont un
   ingrédient n'a jamais eu ses allergènes renseignés.
5. **Un risque CNIL** : la photo obligatoire à chaque pointage est une pratique que la CNIL a déjà jugée excessive
   (mises en demeure de 2020). Ce choix a été demandé par le porteur ; il doit être revu avec un conseil.
6. **Commercialisation impossible en l'état** : CGU et politique de confidentialité incomplètes, pas de mentions
   légales, pas de contrat de sous-traitance RGPD (article 28).

Côté intégrations, **seul l'envoi d'e-mails Gmail fonctionne réellement en production**. Pennylane, Google, Meta,
la lecture Gmail et l'IA sont codés proprement, mais n'ont jamais été appelés pour de vrai. Cashpad, TheFork et
OpenTable passent par des imports de fichiers. Combo, Traqfood, Yokitup, Sunday, les grossistes, les fournisseurs
d'énergie et les logiciels de paie ne sont pas intégrés du tout. L'interface le dit honnêtement, sauf la
démonstration, qui affiche tout comme « relié et synchronisé ».

**Verdicts** : pilote dans le restaurant du porteur **GO SOUS CONDITIONS** (après les P0 de sécurité et d'allergènes,
et la décision sur la photo de pointage) ; groupe de 15 restaurants **NO GO** ; commercialisation **NO GO**.
Le chemin vers un GO est court pour les P0 (environ 2 à 3 semaines de travail), plus long pour les P1 (6 à 10 semaines).

## 2. Note globale et 3. Notes par domaine

### Note globale : **54 / 100**

Moyenne simple des 25 domaines ci-dessous. Lecture : **excellent pour un pilote mono-site accompagné, insuffisant
pour un groupe ou une vente à des clients externes.**

| Domaine | Note | Justification (preuves dans les annexes) | Preuve |
|---|---|---|---|
| Direction générale | 62 | Accueil riche avec sources et statuts ; pas de flash intrajournalier ; période par défaut trompeuse en début de mois (UX-002) ; 54 entrées de menu | TESTÉ |
| Gestion multi-établissements | 55 | Consolidation financière et avis ; rien d'opérationnel par site (MET-012) ; écart Σ sites ≠ groupe (FIN-006) ; plantage à l'échelle (TEC-001) | TESTÉ |
| Exploitation | 55 | Service du jour, cahier de liaison, incidents, pannes ; pas de briefing, ni de rupture de plat ; incidents sans alerte | TESTÉ |
| Salle | 48 | Réservations, plan de salle, fichier clients ; le serveur ne voit ni réservations ni allergies du service ; caisse dépendante de Cashpad | TESTÉ |
| Cuisine | 60 | HACCP terrain excellent ; le chef est noyé dans la finance (28 entrées refusées) sans accès au food cost | TESTÉ |
| Ressources humaines | 50 | Fonctions très complètes (DPAE, contrats, entretiens, formations), mais rôle RH sans menu (MET-001), clauses de contrats fausses (REG-005 à 007) | TESTÉ |
| Planning | 65 | Contrôles HCR, budget heures/CA, publication ; pas de remplaçant ; mineurs, pauses et nuit non contrôlés ; « dernier qui enregistre gagne » | TESTÉ |
| Paie | 56 | Majorations HCR exactes ; masse salariale du résultat sans majorations, congés payés ni primes (FIN-011) ; shift validé modifiable (FIN-005) ; SMIC périmé (REG-004) | TESTÉ |
| Finance | 60 | Calculs exacts au centime, TVA juste, capital et intérêts distincts ; mais FIN-001, pas de clôture, prime cost à 0 % | TESTÉ |
| Comptabilité | 40 | « Résultat net (compte 12) » sans dotations ni intérêts, IS appliqué à tort, immobilisations en charges, charges annuelles concentrées (FIN-002/003/008/009) | TESTÉ |
| Hygiène | 70 | Le module le plus complet : relevés non modifiables, dossier scellé, lots, rappels ; mais température non conforme sans alerte et saisie perdue en réseau dégradé | TESTÉ |
| Maintenance | 68 | Panne en 2 gestes avec notification, devis, coûts ; pas de rôle maintenance ni de lien relevé → panne | TESTÉ |
| Stocks | 55 | Inventaires, pertes, DLC, transferts ; coût matière recalculé aux prix actuels (FIN-014) ; non démontrable avec la démo | TESTÉ / LU |
| Achats | 55 | Commandes, demandes de prix, avoirs ; rôle Achats sans menu ; lecture des BL fragile (INT-002) | TESTÉ |
| Marketing | 42 | Module masqué, réseaux sociaux en attente d'API, pas de rôle marketing | TESTÉ / LU |
| Intelligence artificielle | 52 | Règles déterministes honnêtes, validation humaine partout ; assistant seulement avec clé payante ; lecture IA des BL cassée sur le modèle actuel (INT-001) | LU |
| Automatisations | 60 | Planificateur riche ; une étape en erreur annule les suivantes (TEC-002) ; accident et température non conforme ne préviennent personne | TESTÉ |
| Conformité réglementaire | 48 | Sanitaire bien couvert ; URSSAF et inspection du travail non préparés ; contrats générés fautifs ; 3 P0 | TESTÉ / LU |
| Traçabilité | 64 | Journal en ajout seul, 54 déclencheurs d'immuabilité ; mais journal vidable par la base, sans établissement ni motif structurés | TESTÉ |
| Expérience utilisateur | 58 | Design soigné et cohérent, 0 erreur sur 215 pages ; menu non filtré par droits, sous-menus surchargés | TESTÉ |
| Sécurité | 55 | Bonnes bases (argon2id, CSRF, CSP, SQL paramétré, 100 % des routes contrôlées) ; 2 failles faciles, NIR exposé, anciens salariés encore connectés, base en superutilisateur, sauvegardes non externalisées | TESTÉ |
| Architecture technique | 60 | Code structuré, migrations additives, déploiement avec retour arrière ; planificateur dans le processus web sans verrou ; erreurs avalées | TESTÉ / LU |
| Performance | 30 | Ventes agrégées en JavaScript (TEC-001) ; 1 485 requêtes pour la liste des alertes ; 471 clés étrangères sans index | TESTÉ |
| Fiabilité des données | 50 | Calculs justes mais passé modifiable sans clôture ni instantané ; dédoublonnage Pennylane destructeur | TESTÉ |
| Capacité de déploiement à grande échelle | 25 | 1 restaurant : oui ; 15 : non en l'état ; 50 à 100 : travaux lourds ; 500 : autre architecture | TESTÉ |

## 4 à 7. État réel des fonctionnalités

### Réellement opérationnelles (testées en local)
- **HACCP terrain** : relevés de température (y compris hors ligne quand le téléphone le sait), contrôle à réception
  avec non-conformité, nettoyage, huiles, refroidissement, lots, rappels RappelConso, dossier PDF scellé (SHA-256 + QR).
- **Maintenance** : signalement de panne en 2 gestes avec notification immédiate des responsables, devis à valider, coûts.
- **Planning** : création, publication, alertes HCR (durées, repos), budget heures/CA, préparation de paie et export CSV.
- **Espace salarié et compte cuisine** : menus réduits (9 à 12 entrées), pointage, messages.
- **Rapport de fermeture** (PDF), centre d'alertes, tableau de bord groupe (volet financier).
- **Calculs financiers unitaires** : TVA, arrondis, majorations HCR, passage mensuel ⇄ horaire, capital/intérêts.
- **Contrôle d'accès applicatif** : salarié refusé sur la finance, gérant A refusé sur l'établissement B, organisation
  B refusée sur A (testé). 0 erreur de rendu sur 215 pages.
- **E-mails Gmail sortants** (seule intégration réellement en service) et **notifications push**.

### Partiellement opérationnelles
- **Résultat / bénéfice / pré-bilan** : calculs exacts mais périmètre incomplet ou trompeur (voir FIN-001 à 011).
- **Mode hors ligne** : températures seulement ; saisie perdue si le serveur est injoignable alors que le téléphone se
  croit en ligne (MET-005).
- **Notifications** : pannes, planning et absences oui ; incidents, accidents, températures et écarts de caisse non.
- **Préparation des contrôles** : très bonne pour la DDPP ; dossiers URSSAF et inspection du travail incomplets.
- **Fiches techniques, stocks, pertes** : présents et testés unitairement, non démontrables avec la démo actuelle.
- **Vue groupe** : finance et avis uniquement. **Accueil par fonction** : existe mais n'est pas appliqué par défaut.
- **Connecteurs « réels non vérifiés »** : Pennylane, Google Business Profile, Meta, lecture Gmail, IA Anthropic,
  météo, INSEE (codés, jamais appelés en conditions réelles).

### Manquantes
Menu calculé à partir des droits ; rôles métier fins (salle, cuisine, maintenance, marketing, paie) ; clôture de
période et instantanés ; remplacement d'un absent ; briefing de service ; plat épuisé vers la salle ; flash
intrajournalier (CA de midi, flash de 16 h : dépend de Cashpad) ; alerte accident ou incident grave ; alerte écart de
caisse ; verrou d'édition concurrente du planning ; origine des viandes et « fait maison » ; registre des contrôles
reçus ; génération du PMS, du registre de sécurité et du registre d'accessibilité ; intégrations Combo, Traqfood,
Yokitup, Sunday, grossistes, énergie, logiciels de paie ; prestataire SMS.

### Inutiles ou redondantes
4 vues d'historique HACCP et 2 pages « Relevés de température » ; 13 entrées Finance ; « Mon planning » et « Pointer »
dans le menu du propriétaire ; pages de modules masqués toujours accessibles par leur adresse (`/intelligence`,
`/marketing`, `/taches`) ; 18 à 19 onglets HACCP.

---

## 8 à 13. Registre des anomalies

Total : **6 P0**, **33 P1**, **49 P2**, **21 P3**. Les gravités ont été harmonisées par l'auditeur principal :
SEC-002 passe de P1 à **P0** (exploitation triviale depuis une tablette en libre accès) et MET-001 de P0 à **P1**
(contournable en tapant l'adresse). Chaque fiche complète (reproduction, comportement actuel/attendu, preuve, tests de
validation) est dans l'annexe indiquée par le préfixe : FIN → finance, SEC/TRA → sécurité (privée), INT/IA →
intégrations, REG/CTL → réglementaire, TEC → technique, MET/UX → métier-ux.

### 🔴 P0 — Critiques

#### FIN-001 — Une facture ALTAIR efface toutes les factures Pennylane du même poste
- **Module** : Finance (résultat, bénéfice, pré-bilan) · **Profils** : propriétaire, DAF, expert-comptable, directeur.
- **Description** : dès qu'un établissement a au moins une facture d'achat ALTAIR d'une catégorie sur la période, toutes
  ses factures Pennylane de cette catégorie sont écartées. Le motif n'est jamais affiché.
- **Reproduction** : 3 factures Pennylane « alimentaire » de 3 000 € HT en février, puis 1 facture ALTAIR « alimentaire »
  de 50 € (bon de livraison du boulanger lu par OCR).
- **Actuel** : coût des marchandises = 50,00 €. **Attendu** : 9 050,00 €, ou rapprochement pièce à pièce.
- **Fichiers** : `src/lib/pennylane/categories.ts:200-203`, `src/lib/services/reporting.ts:127-133,182-197` (même
  mécanisme pour les commissions de plateformes, `reporting.ts:156-160`).
- **Preuve** : TESTÉ (`docs/audit/finance.md`, script `pure.test.ts`).
- **Impact** : food cost, marge, bénéfice, IS et pré-bilan surestimés de plusieurs milliers d'euros par mois, sans signal.
- **Solution** : rapprochement par pièce (fournisseur, numéro, montant HT) ; à défaut, additionner les deux sources et
  signaler les doublons probables ; toujours afficher le montant écarté et le motif.
- **Complexité** : M · **Dépendances** : format réel des données Pennylane du porteur.
- **Tests** : facture ALTAIR partielle + Pennylane complet → total = Pennylane ; même pièce dans les deux → comptée une fois.

#### TEC-001 — Les écrans Ventes et le Centre de commande font tomber le serveur à l'échelle d'un groupe
- **Module** : Ventes, Centre de commande, productivité des serveurs · **Profils** : président, DG, DAF, directeurs.
- **Description** : toutes les lignes de vente de la période sont chargées dans la mémoire de Node puis agrégées en
  JavaScript, même pour afficher 50 tickets.
- **Reproduction** : base locale de 15 établissements × 1 an (2,6 millions de lignes), ouvrir les ventes sur l'année.
- **Actuel** : 23 à 110 s et 3 à 7 Go de mémoire, pour un conteneur de production limité à 1 Go : le processus
  s'arrête pour tous les clients. Au mois : 4 à 6 s. PostgreSQL lit la même année en 0,6 s.
  **Attendu** : agrégats calculés en SQL, réponse en moins de 2 s, mémoire inférieure à 200 Mo.
- **Fichiers** : `src/lib/services/sales.ts:128-150`, `reporting.ts:80-…,222-245`, `sales-detail.ts:40-67`,
  `server-productivity.ts:33`, `src/lib/web/scope.ts:7`, `deploy/docker-compose.shared.yml` (`mem_limit`).
- **Preuve** : TESTÉ (mesures dans `docs/audit/technique.md`).
- **Impact** : indisponibilité totale du service dès qu'un groupe consulte un historique long.
- **Solution** : agrégats SQL (`SUM … GROUP BY`) en `numeric`, pagination côté base, tables de cumuls journaliers.
- **Complexité** : L · **Dépendances** : règles de calcul au centime (`FINANCIAL_RULES.md`).
- **Tests** : non-régression « agrégat SQL = calcul JS » sur la démo ; test de volume avec plafond de mémoire et de durée.

#### SEC-002 — Contournement de la double authentification et sortie du mode tablette
- **Module** : authentification, tablettes · **Profils** : tout compte soumis à la 2FA obligatoire ; toute personne
  ayant accès à une tablette appairée (cuisine, borne de pointage).
- **Description** : une information interne utilisée par les contrôles d'accès peut être fournie par le navigateur
  dans certaines requêtes. Les détails de reproduction sont volontairement **absents de ce dépôt public** (annexe privée).
- **Actuel** : la 2FA obligatoire peut être ignorée ; depuis une tablette, on peut afficher le profil, les sessions
  ouvertes et le formulaire de mot de passe de la personne qui a appairé la tablette. Le journal des consultations
  sensibles enregistre un chemin falsifiable. **Attendu** : aucune information interne ne doit venir du client.
- **Fichiers** : `src/proxy.ts`, `src/lib/auth/session.ts`, `src/lib/services/tablets.ts`.
- **Preuve** : TESTÉ en local. **Complexité** : S.
- **Solution et tests** : décrits dans l'annexe privée ; test e2e dédié avant fusion.

#### REG-002 — La page publique des allergènes affiche « Convient » à tort
- **Module** : Menus, allergènes (page publique) · **Profils** : clients allergiques, directeur, chef.
- **Description** : un plat contenant un produit dont les allergènes n'ont jamais été renseignés s'affiche « Convient »
  lorsqu'un client filtre par allergène. L'information « non déclaré » est calculée puis retirée avant l'affichage.
- **Attendu** : « Information incomplète, demandez au personnel », et jamais « Convient » sans donnée.
- **Fichiers** : `src/lib/services/allergen-matrix.ts:43-44,110`, `src/app/allergenes/[jeton]/filter.tsx:38,42`.
- **Preuve** : LU, avec démonstration dans l'annexe. **Impact** : risque vital pour un client, responsabilité du restaurant.
- **Complexité** : S/M · **Tests** : produit sans allergènes déclarés → plat jamais « Convient ».

#### REG-001 — Photo et signature obligatoires à chaque pointage
- **Module** : Pointeuse, émargement · **Profils** : tous les salariés, employeur.
- **Description** : la borne impose une photo à chaque pointage. La CNIL considère la photographie systématique des
  salariés à chaque pointage comme disproportionnée (mises en demeure de 2020 ; page CNIL « contrôle des horaires »
  consultée, références dans l'annexe réglementaire).
- **Contexte** : ce fonctionnement a été **expressément demandé par le porteur** le 1er décembre 2026 (« exactement
  comme Combo »). L'audit ne le supprime pas, il signale le risque : c'est une décision à reprendre avec un conseil.
- **Solution** : photo facultative ou aléatoire et justifiée, information des salariés, consultation du CSE le cas
  échéant, durée de conservation courte (31 jours déjà en place), analyse d'impact.
- **Complexité** : M (dont décision juridique).

#### REG-003 — ALTAIR éditeur : CGU, confidentialité et sous-traitance RGPD incomplètes
- **Module** : site public, inscription · **Profils** : ALTAIR (éditeur), clients restaurateurs.
- **Description** : 6 rubriques des CGU et 7 de la politique de confidentialité sont « à compléter » (identité de
  l'éditeur, prix, responsabilité, transferts vers Google et Anthropic, durées) ; pas de page de mentions légales ;
  pas de contrat de sous-traitance (article 28 RGPD) alors qu'ALTAIR traite NIR, IBAN, santé, photos et signatures.
- **Fichiers** : `src/app/cgu/page.tsx`, `src/app/confidentialite/page.tsx`.
- **Preuve** : LU. **Gravité** : P0 pour toute commercialisation (pas pour le pilote interne).
- **Solution** : rédaction et validation par un juriste ; DPA type ; registre des sous-traitants ultérieurs.

### 🟠 P1 — À corriger avant un déploiement généralisé

| ID | Module · Profils | Problème (actuel → attendu) | Fichiers | Preuve | Cx |
|---|---|---|---|---|---|
| FIN-002 | Finance · DAF | Loyer Pennylane trimestriel + loyer mensuel saisi : 15 000 € au lieu de 9 000 € sur le trimestre → périodicité de la pièce respectée | `pennylane/categories.ts:150-154,204-218` | TESTÉ | M |
| FIN-003 | Finance · DAF | Assurance, CFE, contrats annuels entièrement sur un mois → étalement par périodicité | `pennylane/categories.ts` | TESTÉ | M |
| FIN-004 | Finance · tous | Aucune clôture de période : facture tardive (−4 000 € sur septembre), avenant rétroactif et correction d'heures changent le passé sans trace → clôture par mois, motif obligatoire, instantanés | `db/schema.ts`, `services/purchases.ts:176`, `services/team.ts:176-201`, `services/planning.ts` | TESTÉ | L |
| FIN-005 | Paie · RH | Un shift validé peut être modifié ou supprimé, les heures payées disparaissent → dévalidation motivée obligatoire | `services/planning.ts:88-145,417-444` | TESTÉ | S |
| FIN-007 | Finance · direction | Prime cost « 0,00 % » sans aucune charge → « Donnée manquante » (règle CLAUDE.md) | `src/lib/finance` | TESTÉ | S |
| FIN-008 | Finance · DAF | Achat d'équipement passé en charge du mois, dotations absentes → exclure les immobilisations, injecter les dotations | `services/reporting.ts`, investissements | TESTÉ | M |
| FIN-009 | Finance · propriétaire | « Résultat net (compte 12) » sans intérêts ni dotations ; IS appliqué même si la société n'y est pas soumise ; exercice supposé civil → renommer, lire les paramètres de la société | `src/lib/finance` | TESTÉ | M |
| FIN-011 | Paie · DAF | Masse salariale du résultat sans majorations, congés payés, primes ni repas (sous-estimation ≈ 10 % ou plus) | `src/lib/team`, `reporting.ts` | TESTÉ | M |
| SEC-001 | Sécurité · tous | Seconde barrière RLS presque jamais active : 34 requêtes isolées contre 1 367 sans isolation, aucune action serveur isolée | `db/tenant.ts`, `db/pool.ts`, `auth/session.ts` | TESTÉ | M |
| SEC-003 | RH · salariés | Un gérant sans droit « données sensibles » obtient le numéro de sécurité sociale en clair dans le contrat PDF | `services/hr-documents.ts:121-124,202-205` | TESTÉ | S |
| SEC-004 | RH · ancien salarié | Un CDD sorti automatiquement (ou un acheteur sorti par un gérant) garde son accès et sa session | `services/employee-exit.ts:44-56,108-153` | TESTÉ | S |
| SEC-006 | Infrastructure | L'application se connecte à PostgreSQL en superutilisateur en production | `deploy/docker-compose.prod.yml` | LU | M |
| SEC-009 | Infrastructure | Copie des sauvegardes hors serveur inactive, sauvegardes locales non chiffrées sur le même serveur | `deploy/backup.sh` | LU | S (+ achat) |
| TRA-001 | Traçabilité | Le journal d'audit peut être vidé en base (TRUNCATE), sans empreinte chaînée | `drizzle/0001_append_only_guards.sql` | TESTÉ | M |
| INT-001 | IA · achats | La lecture IA des bons de livraison impose un outil, ce que le modèle Claude Opus 5.5 refuse (erreur 400 documentée) ; pas de repli sur l'OCR local | `src/lib/ai/provider.ts:149,207` | LU (doc officielle) | S |
| INT-002 | Achats · réception | L'OCR gratuit ignore les lignes commençant par un code article numérique court (BL type Metro : 0 ligne lue) | `src/lib/ocr` | TESTÉ | S |
| INT-003 | Ventes · direction | Deux lignes identiques légitimes (deux cafés) bloquent tout l'import de ventes, seul chemin d'entrée avant Cashpad | `imports/sales-csv-v2.ts:407-415`, `imports/sales-csv.ts:196-198` | TESTÉ | S |
| REG-004 | RH · employeur | SMIC codé à 12,31 € (12,51 € selon Service-Public, décret 2026-1082) ; contrôle aveugle au-delà de 35 h et pour les mineurs | `team/minimum-wage.ts:13-17,33-43` | TESTÉ | S |
| REG-005 | RH · employeur | Contrats : clause de vidéosurveillance même sans caméra, données personnelles fondées sur le consentement, faute grave décidée d'avance | `team/templates.ts:232-340` | LU | S + relecture |
| REG-006 | RH · temps partiel | Répartition des heures renvoyée au planning (contraire à L3123-6) | `team/templates.ts:195-196` | LU | M |
| REG-007 | RH · extras | CDD d'usage sans caisse de retraite complémentaire (L1242-12), dispense de mutuelle pré-rédigée | `team/templates.ts:281-350` | LU | S |
| REG-008 | Contrôles | Registre du personnel remis au contrôleur sans titres de travail, sans stagiaires ni intérimaires | `compliance-sos.ts:154`, `register-csv.ts` | LU | S/M |
| REG-009 | Conformité | Supprimer un établissement efface des registres à conservation légale (HACCP, personnel, DUERP 40 ans) | `services/establishment-deletion.ts` | LU | M |
| REG-010 | Planning | Pas de contrôle des mineurs (P1), ni de la pause, du travail de nuit, des jours fériés et du 1er mai (P2) | `team/planning.ts:82-118` | LU | M |
| CTL-001 | Contrôles | Dossiers URSSAF et inspection du travail sans DPAE, contrats, bulletins, relevés d'heures, alors qu'ALTAIR les détient | `compliance-sos.ts:36-48,130-160` | LU | L |
| TEC-002 | Automatisations | Une étape du planificateur en erreur annule toutes les suivantes (e-mails, rapports, sorties de salariés) | `src/lib/scheduler.ts` | TESTÉ | S |
| TEC-003 | Exploitation | L'interrupteur d'urgence RLS et le signal de vie du RUNBOOK ne sont pas transmis au conteneur | `deploy/docker-compose.prod.yml` | TESTÉ | S |
| TEC-004 | Performance | Aucun délai maximal de requête, pool de 10 connexions partagé, PostgreSQL non réglé | `db/pool.ts`, déploiement | LU | S/M |
| MET-001 | RH, Achats | Les rôles « RH et planning » et « Achats » n'ont aucun accès à leurs modules depuis le menu | `src/app/(app)/layout.tsx:39-40`, `components/shell/sidebar.tsx` | TESTÉ | S |
| MET-002 | Tous | Menu non filtré par droits : 28 des 54 entrées du chef mènent à « Accès refusé » | `components/shell/sidebar.tsx:85-110`, `modules/registry.ts` | TESTÉ | S |
| MET-003 | Exploitation | Accident du travail ou incident grave : aucune notification, aucune alerte | services incidents, `notify` | TESTÉ | M |
| MET-004 | HACCP | Température non conforme saisie à la main : personne n'est prévenu, aucune action corrective ouverte | `recordReadings` | TESTÉ | S/M |
| MET-005 | HACCP | Saisie perdue si le serveur est injoignable alors que le téléphone se croit en ligne | `/haccp/releves`, file hors ligne | TESTÉ | M |


### 🟡 P2 — Améliorations (résumé, détail en annexe)

- **Finance** : FIN-006 Σ établissements ≠ groupe (mutation le même jour) ; FIN-010 taux d'IS dépendant de la fenêtre ;
  FIN-012 heures complémentaires non ventilées 10 %/25 % ; FIN-013 avenant sans motif ; FIN-014 coût matière aux prix
  actuels ; FIN-015 commissions classées en charges fixes ; FIN-020 aucun test d'invariant transverse.
- **Sécurité et traçabilité** : SEC-005 existence d'un compte devinable à la connexion ; SEC-007 téléchargements hors
  2FA obligatoire ; SEC-008 2FA non imposée au super-administrateur ni au gérant ; SEC-010 clé de chiffrement sans
  rotation ; TRA-002 téléchargements et pointages non protégés en base ; TRA-003 journal sans établissement ni motif,
  écran limité à 30 lignes ; TRA-004 fiches salariés complètes copiées sans limite de durée dans le journal ; TRA-005
  journal des consultations partiel.
- **Intégrations** : INT-004 démonstration « tout relié » trompeuse ; INT-005 planificateur (= TEC-002) ; INT-006 aucun
  compteur du quota Gmail (≈ 500/jour) alors qu'une campagne peut viser 400 destinataires ; INT-009 Combo, Traqfood,
  Yokitup, Sunday, grossistes, énergie, Silae et PayFit absents du registre, Zenchef marqué « inconnu » alors qu'il a
  une API.
- **Réglementaire** : REG-011 seuil des huiles attribué à tort à un décret, plats cuisinés acceptés à 4 °C au lieu de
  3 °C ; REG-012 actions correctives et nuisibles modifiables malgré la mention « aucune modification possible » ;
  REG-013 référentiel de 32 obligations entièrement inactif ; REG-014 libellé « attestation » de caisse périmé ;
  REG-015 origine des viandes (décret 2025-141) et « fait maison » ; REG-016 modèles RGPD incomplets ; CTL-002 dossier
  non scellé ni filtrable ; CTL-003 pas de registre des contrôles reçus.
- **Technique** : TEC-005 N+1 (1 485 requêtes pour les alertes) ; TEC-006 deux pointages « arrivée » simultanés
  acceptés ; TEC-007 classement de challenge figé vide ; TEC-008 erreurs avalées ; TEC-009 requêtes concurrentes sur une
  même connexion (cassera avec pg 9) ; TEC-010 planificateur sans verrou ; TEC-011 471 clés étrangères sans index ;
  TEC-013 volumétrie et sauvegardes ; TEC-015 ni couverture, ni test de volume, e2e non bloquant.
- **Métier et UX** : MET-006 remplacement d'un absent ; MET-007 planning « dernier qui écrit gagne » ; MET-008 flash de
  mi-journée ; MET-009 briefing et plat épuisé ; MET-010 démo trop pauvre ; MET-011 rôles métier fins ; MET-012 vue
  groupe opérationnelle ; UX-001 à UX-006 (accès refusé technique, période par défaut, accueil par fonction, onglets
  mobiles, HACCP surchargé, menu de 54 entrées).

### 🟢 P3 — Évolutions
FIN-016 à 019, SEC-011 à 013, TRA-006, INT-007, INT-008, INT-010 (`AI_GOVERNANCE.md` obsolète), IA-001 (briefing et
débriefing générés), IA-002 (assistant par poste), REG-017, CTL-004, TEC-012, TEC-014, TEC-016, UX-007, UX-008, MET-013.

### Incohérences de données (synthèse)
- Pennylane et saisies ALTAIR mal rapprochées : effacement (FIN-001) ou double comptage (FIN-002).
- Charges non mensuelles concentrées sur un mois (FIN-003) ; immobilisations en charges (FIN-008).
- Passé modifiable sans clôture ni instantané (FIN-004, FIN-005, FIN-013).
- Somme des établissements différente du total groupe (FIN-006).
- Démonstration incohérente : 5 tickets pour 199 couverts ; marge du groupe à −95 % en début de mois (MET-010, UX-002).

---

## 17. Simulations de contrôle administratif

Ce qu'ALTAIR permet de présenter en moins de 5 minutes lors d'un contrôle inopiné (détail : `docs/audit/reglementaire.md` §5).

| Organisme | Présentable | Manquant |
|---|---|---|
| DDPP (sanitaire) | Dossier HACCP PDF scellé (températures, réceptions, lots, refroidissements, huiles, nettoyage, nuisibles, actions correctives) ; recherche par lot ; rappels | PMS non généré ; formations hygiène et matrice allergènes absentes du dossier ; dossier SOS non scellé |
| DGCCRF | Affiches préparées (prix, allergènes, origine) | Page allergènes trompeuse (REG-002) ; origine des viandes ; « fait maison » |
| URSSAF | Registre unique (CSV) ; pièces « contrat » et « fiscal » | DPAE, contrats signés, bulletins, plannings, pointages, avantages repas (CTL-001) |
| Inspection du travail | Registre, DUERP | Décompte du temps de travail (D3171-16), plannings, visites médicales, affichages, titres de travail |
| DGFiP | Pièces « fiscal », « juridique », « banque » | FEC, Z de caisse et certificat : hors ALTAIR (Pennylane, Cashpad) |
| Sécurité incendie / accessibilité | Échéances des contrôles à l'écran | Registre de sécurité, registre public d'accessibilité, exercices d'évacuation |
| CNIL | Pièces « contrat » | Registre des traitements ; risque photo de pointage (REG-001) |

**Le statut d'ALTAIR face à la loi anti-fraude TVA** : ALTAIR n'enregistre aucun paiement client et reste donc, en
principe, hors du champ de la certification des logiciels de caisse. Cette qualification doit être confirmée par un
professionnel avant toute fonctionnalité d'encaissement (REG-014).

### Mode « Contrôle administratif »
L'existant est un bon début : page « SOS contrôle » par organisme, lien contrôleur à durée limitée, tracé et sécurisé,
dossier HACCP scellé. Il manque : la sélection pièce par pièce, le filtre de période, le scellement de tous les
dossiers, les générateurs URSSAF et inspection du travail, la détection des pièces manquantes ou expirées (le
référentiel de 32 obligations est inactif), et un registre des contrôles reçus et de leurs suites.
**Conception cible** (annexe §7) : fiche de contrôle en ajout seul, générateur par organisme, PDF scellés, partage
pièce par pièce en lecture seule et limité dans le temps, journal des consultations et exports. Aucune donnée ne peut
être créée, antidatée ou modifiée depuis ce mode.

## Simulation d'une journée (démo)

Résumé du tableau complet (`docs/audit/metier-ux.md` §4) : **les parcours existent** pour la livraison non conforme,
le nettoyage oublié, la panne (notification testée), l'erreur de pointage (motif tracé), la modification de planning,
l'avis négatif, l'incident en salle et le rapport de fermeture. **Il n'y a aucun parcours** pour la rupture d'un plat,
le briefing de 11 h 45, le CA avant midi, le flash de 16 h ni le remplacement d'un absent. **Personne n'est prévenu**
d'un accident du travail, d'un incident grave, d'une température non conforme saisie à la main ou d'un écart de
caisse. Deux utilisateurs simultanés sur le planning : le dernier écrase l'autre. Les températures acceptent les doublons.

## 13 et 15. Intégrations, automatisations et IA

| Intégration | État réel | API officielle (vérifiée le 01/12/2026) |
|---|---|---|
| Gmail (envoi) | **Réelle, en service** | — |
| Web push | **Réelle** | Standard W3C |
| Pennylane | Codée, jamais appelée réellement | API v2 publique |
| Google Business Profile | Codée, accès non accordé | Accès sur demande, fiche active depuis 60 jours |
| Meta (Instagram, Facebook) | Codée, jamais appelée réellement | App Review pour un éditeur multi-clients |
| Gmail (lecture) | Codée, en attente de validation Google | Scope restreint, audit de sécurité annuel |
| IA Anthropic | Codée, pas de clé ; lecture des BL cassée (INT-001) | Disponible |
| Cashpad | Import de fichier | Pas d'API publique ; agrégateur Chift possible ; RDV le 04/12 |
| TheFork, OpenTable | Simulation + import | Non vérifiable publiquement |
| Zenchef | Lien | **API existante** (offre Grow) |
| Combo | Absent | API partenaire, surtout en lecture |
| Traqfood, Yokitup, Sunday | Absent | Aucune API publique trouvée |
| Grossistes, Enedis/GRDF | Absent | EDI côté fournisseurs ; Enedis Data Connect (non vérifié en détail) |
| Silae, PayFit | Export CSV générique | PayFit : nouvelles intégrations partenaires suspendues |
| DPAE | Préparation + dépôt manuel | API à habilitation |
| SMS | Simulé | Aucun prestataire choisi |

**IA** : les recommandations, prévisions et automatisations sont des règles déterministes, sans donnée inventée, avec
validation humaine. C'est conforme à la demande « pas de clé IA payante ». Il n'y a pas encore de briefing ou de
débriefing générés, d'assistant par poste, de prévision de commandes ni d'analyse du gaspillage. **Opportunités** sans
clé : briefing de service généré par règles (réservations, allergies, ruptures, objectifs) ; alertes intelligentes
(température non conforme, accident, écart de caisse) ; prévision de commandes par consommation théorique ;
préparation automatique des dossiers de contrôle ; détection d'anomalies sur les factures.

**Saisies manuelles évitables** : l'import quotidien des ventes (Cashpad), le dépôt DPAE, les relevés de températures
(sondes connectées), les commandes fournisseurs (EDI ou e-mail structuré), l'export de paie au format du cabinet.

## 16. Recommandations par profil

- **Tous** : menu et onglets calculés depuis les droits (MET-001/002) ; c'est le premier correctif.
- **Président, DG** : vue « exploitation du jour » du groupe, top 3 des sites à risque, période par défaut sur des
  jours clos, Finance regroupée.
- **DAF, expert-comptable** : clôture mensuelle avec instantanés ; libellés « estimation » partout ; rapprochement
  Pennylane par pièce ; dotations et intérêts dans le résultat.
- **RH, paie** : entrée « Équipe » complète ; rôle « gestionnaire de paie externe » ; contrats relus par un juriste ;
  SMIC daté et à jour.
- **Directeur de restaurant** : alertes incidents graves, accidents, températures ; briefing ; remplaçant suggéré.
- **Salle** : réservations et allergies du service visibles par le serveur ; plat épuisé en temps réel.
- **Chef** : accueil cuisine (HACCP du jour, DLC, réceptions attendues, food cost) ; bouton « plat épuisé ».
- **Cuisinier, plongeur** : file locale sur tout échec réseau ; planning personnel avec le compte cuisine.
- **Maintenance, marketing** : rôles dédiés.
- **Commercial** : démonstration enrichie et cohérente (fiches, pertes, lots, semaine publiée).

## 18 et 19. Tests techniques, preuves et références

- Tests exécutés : voir Phase 1. Tests ciblés ajoutés par l'audit : 214 tests financiers relancés, scripts de
  simulation (avenant, correction de pointage, facture tardive, cohérence des périodes), sondes réglementaires (SMIC,
  allergènes), mesures de volume (2,6 millions de lignes, `EXPLAIN ANALYZE`), parcours Playwright de 215 pages et
  11 rôles sur ordinateur, tablette et téléphone, vérifications d'accessibilité sur 40 écrans, journalisation des rôles
  SQL réellement utilisés. Aucun test n'a été ajouté au dépôt (scripts copiés temporairement puis supprimés).
- Annexes : `docs/audit/finance.md`, `docs/audit/integrations.md`, `docs/audit/reglementaire.md` (sources officielles
  §10), `docs/audit/technique.md` (commandes en annexe), `docs/audit/metier-ux.md` (sources concurrentielles §6).
  Annexe sécurité et scripts : fichiers privés du projet (`altair-audit/`).

### Concurrence (synthèse)
ALTAIR est **plus large** que Skello ou Combo (RH et planning), Traqfood (HACCP), Yokitup ou Inpulse (stocks et achats)
et Zenchef (réservations) pris séparément, et unique par le lien entre ces domaines. Il est **moins profond** sur :
l'application mobile et le hors ligne, les intégrations de caisse (Inpulse en revendique plus de 60), la prévision des
ventes et des commandes, le remplacement d'un absent (Skello), les alertes de sondes (Traqfood), la formation en ligne
(MAPAL) et le paiement anti no-show (Zenchef). La différenciation à cultiver : **un seul outil, des chiffres sourcés et
jamais inventés, et la préparation des contrôles.**

---

## 20. Plan d'action priorisé

Ordre proposé, chaque lot dans une PR séparée avec tests de non-régression. Estimations en jours de développement.

| Lot | Contenu | Anomalies | Estimation |
|---|---|---|---|
| **1. Sécurité urgente** | En-tête interne, NIR, sorties de salariés, téléchargements hors 2FA, 2FA obligatoire pour la direction | SEC-002, SEC-003, SEC-004, SEC-007, SEC-008 | 2 à 3 j |
| **2. Sécurité des consommateurs et des salariés** | Allergènes ; décision et correctif photo de pointage ; SMIC daté | REG-002, REG-001, REG-004 | 2 à 3 j + décision |
| **3. Fiabilité financière** | Rapprochement Pennylane par pièce ; périodicités ; prime cost ; shifts validés verrouillés | FIN-001, 002, 003, 005, 007 | 5 à 7 j |
| **4. Tenue en charge** | Agrégats SQL pour les ventes ; délais maximaux ; réglage PostgreSQL ; planificateur robuste | TEC-001, 002, 003, 004 | 5 à 8 j |
| **5. Rôles et navigation** | Menu par droits ; rôles RH et Achats ; rôles métier fins | MET-001, 002, 011 | 2 à 4 j |
| **6. Alertes terrain** | Accident, incident grave, température non conforme, hors ligne robuste | MET-003, 004, 005 | 3 à 5 j |
| **7. Clôture et historique** | Clôture mensuelle, motifs, instantanés, impact des recalculs | FIN-004, 013, TRA-003 | 6 à 10 j |
| **8. Base et sauvegardes** | Rôle SQL non superutilisateur, RLS réellement active, journal inviolable, sauvegardes hors site chiffrées | SEC-001, 006, 009, TRA-001 | 4 à 6 j (+ achat de stockage, accord requis) |
| **9. Comptabilité de gestion** | Immobilisations et dotations, intérêts, IS selon la société, masse salariale complète | FIN-008, 009, 011 | 5 à 7 j |
| **10. Contrats et registres RH** | Clauses, temps partiel, extras, registre, conservation légale, contrôles du planning | REG-005 à 010 | 4 à 6 j + relecture juridique |
| **11. Mode Contrôle administratif** | Dossiers URSSAF et inspection du travail, référentiel actif, scellement, registre des contrôles | CTL-001 à 003, REG-013 | 8 à 12 j |
| **12. Intégrations** | Import ventes (doublons), OCR, lecture IA, registre à jour, Cashpad après le 04/12 | INT-001 à 004, INT-009 | 3 à 5 j + Cashpad |
| **13. Éditeur et commercialisation** | Mentions légales, CGU, confidentialité, DPA, démo enrichie | REG-003, MET-010 | juriste + 2 à 3 j |
| **14. P2 et P3 restants** | UX, performance secondaire, évolutions | voir registre | au fil de l'eau |

## Verdict de mise en production

| Question | Réponse |
|---|---|
| ALTAIR est-il réellement terminé ? | **Non.** La surface fonctionnelle est très large et de bonne facture, mais 34 modules sur 51 sont encore « en développement » selon son propre registre, les intégrations principales n'ont jamais tourné en conditions réelles et 6 anomalies critiques restent ouvertes. |
| Peut-on le déployer demain dans un restaurant ? | **GO SOUS CONDITIONS** pour le restaurant du porteur, en pilote accompagné : après les lots 1 et 2 (environ une semaine), avec des comptes direction, directeur, cuisine et salarié uniquement, l'import de ventes vérifié sur un vrai export Cashpad, et une lecture des chiffres financiers comme estimations. |
| Peut-on le déployer dans un groupe de 15 restaurants ? | **NO GO** aujourd'hui. **GO SOUS CONDITIONS** après les lots 1 à 8 (plantage à l'échelle, chiffres non clôturés, rôles inutilisables, sécurité de la base, sauvegardes). |
| Peut-on commercialiser ALTAIR auprès de clients externes ? | **NO GO.** Il faut en plus les lots 9 à 13 : documents juridiques et RGPD de l'éditeur, comptabilité de gestion fiable, contrats relus, au moins une intégration de caisse réelle, sauvegardes externalisées et une infrastructure dédiée. |
| Les données financières sont-elles fiables ? | **Les calculs oui, les résultats pas encore.** Les opérations sont exactes au centime, mais le périmètre de certains résultats est faux ou trompeur (FIN-001, 002, 003, 008, 009, 011), et le passé peut changer sans trace (FIN-004). Utilisables comme estimations de gestion, pas pour décider seul. |
| Les données des salariés sont-elles suffisamment protégées ? | **Pas encore** : NIR visible par un gérant sans droit, anciens salariés encore connectés, données personnelles copiées sans limite de durée dans le journal, sauvegardes en clair sur le même serveur, photo de pointage à risque. |
| Les établissements sont-ils correctement isolés ? | **Oui au niveau de l'application** (testé : salarié, gérant A face à B, organisation B face à A, tous refusés). **Non au niveau de la base** : la seconde barrière (RLS) n'est presque jamais active, et l'application se connecte en superutilisateur. |
| L'application permet-elle de préparer efficacement les contrôles ? | **Oui pour un contrôle sanitaire**, c'est son point fort. **Non pour l'URSSAF et l'inspection du travail**, alors qu'ALTAIR détient les données. Partiellement pour la DGCCRF, et pas du tout pour la commission de sécurité. |
| Quels logiciels peut-il remplacer aujourd'hui ? | **Traqfood** (HACCP) et **Combo ou Skello** pour le planning et la pointeuse, la paie restant chez le cabinet par export. Les registres papier, cahiers de liaison et classeurs de documents. |
| Quels logiciels ne peut-il pas encore remplacer ? | **Cashpad** (et ne doit pas : caisse officielle), **Pennylane** (comptabilité officielle), **Yokitup ou Inpulse** (lecture automatique des ventes et prévisions de commandes), **TheFork, Zenchef, OpenTable** (canaux de réservation), **Sunday** (paiement à table), le logiciel de paie et le dépôt DPAE, la publication sur Google et les réseaux sociaux tant que les accès ne sont pas accordés. |
| Principaux risques avant commercialisation | Responsabilité sur les allergènes ; responsabilité RGPD de l'éditeur sans DPA ; chiffres financiers faux présentés comme fiables ; indisponibilité à l'échelle ; failles de sécurité ; contrats de travail fautifs générés pour les clients ; absence d'intégration de caisse réelle ; hébergement partagé sans sauvegarde hors site. |
| Corrections indispensables | Les 6 P0, puis les P1 des lots 3 à 8 pour un groupe. |
| Que manque-t-il pour 100/100 ? | Les P1 et P2 corrigés ; intégrations réelles (Cashpad, Pennylane, une plateforme de réservation, un logiciel de paie) éprouvées sur des données réelles ; clôture et instantanés ; mode Contrôle administratif complet ; rôles métier fins et accueil par poste ; hors ligne généralisé ; tests de volume, de couverture et e2e bloquants ; infrastructure dédiée avec sauvegardes hors site et restauration testée ; validation juridique des contrats et des documents RGPD ; une démonstration riche et cohérente. |

**Synthèse des verdicts** : restaurant pilote du porteur **GO SOUS CONDITIONS** · groupe de 15 restaurants **NO GO**
(GO sous conditions après les lots 1 à 8) · commercialisation **NO GO**.

---

## Reprise de l'audit

- **Statut** : audit terminé le 1er décembre 2026, **en attente de la validation de Jonas** avant toute correction.
- **Pour reprendre** : partir de ce document et des annexes ; refaire l'environnement (`pnpm install`,
  `.env.local` d'après `.env.example`, `pnpm db:migrate`, `pnpm db:seed-demo`) ; l'annexe sécurité se trouve dans les
  fichiers privés du projet (`altair-audit/securite.md`).
- **Ensuite** : corriger lot par lot (plan ci-dessus), chaque correction avec un test qui reproduit d'abord l'anomalie,
  puis mettre à jour la colonne « État » d'un tableau de suivi à ajouter ici.
