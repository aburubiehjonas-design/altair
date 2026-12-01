# Audit technique ALTAIR v0.177.0 (préfixe TEC)

Auditeur : architecte logiciel / QA. Date : 01/12/2026. Dépôt lu en lecture seule (aucun fichier source modifié).
Scripts et sorties de mesure : `(dossier de travail de l'audit)/technique/`
(`load.sql` = jeu de charge, `bench/perf.test.ts.done` + `bench/perf-run1.log` + `bench/perf.log` = mesures, `bench/race.test.ts` + `bench/race.log` = course au pointage, `build.log` = construction).

## 1. Périmètre

**Couvert (avec preuve)**
- Construction de production `pnpm build` (TESTÉ), audit des dépendances `pnpm audit --prod` (TESTÉ), résultats de la suite vitest déjà lancée par l'orchestrateur (lus dans `audit/vitest.log`, non relancée).
- Base : schéma Drizzle (228 tables), 129 migrations + journal, index, clés étrangères, types monétaires, politiques RLS — vérifiés sur une base locale migrée `altair_audit_technique` (TESTÉ).
- **Jeu de charge local** : organisation démo + 15 établissements « Charge » × 1 an (01/12/2025 → 30/11/2026) : 2 628 000 lignes de ventes (120 tickets × 4 lignes / jour), 657 000 paiements, 131 400 relevés HACCP, 438 000 pointages, 109 500 shifts, 500 000 lignes d'audit (TESTÉ, `load.sql`).
- Mesure directe des services appelés par les pages clés (temps, nombre de requêtes SQL, mémoire du processus) via un test vitest hors dépôt pointé sur ma base (TESTÉ). EXPLAIN ANALYZE des requêtes ventes (TESTÉ).
- Planificateur (`src/instrumentation.ts`, `src/lib/scheduler.ts`), pool PostgreSQL, isolation RLS (`src/lib/db/tenant.ts`, `pool.ts`), verrous / transactions / numérotations, gestion des erreurs, caches globaux, code mort, TODO, statut des modules.
- Déploiement : Dockerfile, `deploy/*.sh`, `docker-compose.prod.yml` + `.shared.yml` (rendu réel par `docker compose config`, TESTÉ), CI GitHub (`.github/workflows/ci.yml`), sauvegardes.

**Non couvert / limites**
- Aucun accès à la production : la taille réelle de la base, la charge réelle du VPS et l'activation effective des sauvegardes hors serveur ne sont pas vérifiées (SUPPOSÉ d'après KNOWN_ISSUES K-012).
- Je n'ai pas rendu les pages Next.js sous un vrai serveur avec session (mesures faites au niveau des services appelés par les pages ; le rendu React ajoute du temps, non mesuré).
- Pas de test de charge HTTP concurrent (plusieurs utilisateurs simultanés) : extrapolé depuis la mémoire mesurée par requête.
- Les volumes de ventes de mon jeu (≈ 480 lignes/jour/établissement) sont une hypothèse réaliste pour une brasserie, mais **supérieurs** à l'hypothèse écrite dans le code (« 20 000 lignes par mois et par groupe », `src/lib/services/sales.ts:134`). Les ordres de grandeur restent linéaires : diviser par 3 ne change pas les conclusions.
- Boutons sans action / écrans « visuellement branchés » : vérification seulement par recherche textuelle (le sujet est approfondi par l'agent metier-ux).
- Sécurité applicative (CSRF, XSS, authentification) : laissée à l'agent sécurité, sauf ce qui touche l'exploitation (RLS d'urgence, variables d'environnement).

## 2. Constats positifs (vérifiés)

- **Construction OK** : `pnpm build` → EXIT 0 en 1 min 55 s (TypeScript 60 s), 255 pages statiques générées, ≈ 360 routes, 1 seul avertissement (voir TEC-012). JavaScript client total `.next/static/chunks` = 2,6 Mo, plus gros fragment 229 Ko (TESTÉ, `build.log`).
- **Dépendances** : `pnpm audit --prod` → « No known vulnerabilities found » (TESTÉ). Versions de production presque toutes figées (sauf `@anthropic-ai/sdk ^1.14.0`). La CI bloque sur faille haute/critique (`ci.yml`, job `checks`).
- **SDK Anthropic** : présent mais facultatif ; aucune clé n'est requise, un transport simulé existe (`src/lib/ai/provider.ts:1-20`) (LU). Conforme au principe « pas de clé IA payante obligatoire ».
- **Types monétaires** : aucune colonne `real`/`double precision`/`float` dans le schéma ni dans les 129 migrations ; montants en `numeric` (grep, TESTÉ). Contraintes métier en base (ex. `sales_ttc_consistency_ck : amount_ttc = amount_ht + vat_amount`) (TESTÉ via `pg_constraint`).
- **Migrations** : 129 fichiers = 129 entrées de journal ; aucune `DROP TABLE`/`DROP COLUMN`/`RENAME`/`DELETE`/`TRUNCATE` ; aucune colonne `NOT NULL` ajoutée sans `DEFAULT` (227 `ADD COLUMN` contrôlés) → migrations additives compatibles avec l'image précédente, ce qui rend le retour arrière d'image réaliste (TESTÉ par grep).
- **Déclencheurs « append-only »** sur journal d'audit, relevés HACCP, inventaires validés, bons de commande, etc. (`drizzle/0001…`, `0016…`) (LU).
- **RLS** : 209 politiques `tenant_isolation` sur 213 tables portant `organization_id` (les 4 restantes : `audit_log, sessions, account_invites, memberships`, cohérent avec le besoin d'y accéder hors organisation) (TESTÉ, requête `pg_policies`).
- **Numérotations** robustes : index uniques (`purchase_orders_number_uq`, `credit_requests_number_uq`, `stock_transfers_number_uq`, `employees_registry_uq`) + réessai sur conflit (`orders.ts:153-170`) ou verrou consultatif (`team.ts:137`, `quotes.ts:89`, `forum.ts:48`) (LU).
- **File d'e-mails** : `FOR UPDATE SKIP LOCKED` (`mail.ts:207`) ; rapports programmés à réservation idempotente (`lastPeriodFrom`) ; HACCP automatique dédoublonné par index unique `haccp_corrective_actions_dedup_uq` (LU).
- **Pas de fuite mémoire évidente** : un seul `setInterval` (planificateur, protégé par `globalThis`), aucun cache mutable de module (`new Map()` globaux = tables constantes) ; limitation de débit en base (LU).
- **Déploiement soigné pour un VPS unique** : sauvegarde avant migration, conteneur candidat avec contrôle d'affichage avant bascule, sonde `/api/health` qui vérifie migrations appliquées, retour à l'image précédente, test de restauration hebdomadaire, conteneur `read_only`, `no-new-privileges`, utilisateur non root (LU `deploy/deploy.sh`, Dockerfile).
- **Tests** : 309 fichiers, **2 111 tests réussis / 1 ignoré**, 7 min 22 s (lu dans `audit/vitest.log`) ; tests d'intégration sur un vrai PostgreSQL ; 169/177 services importés par au moins un test ; 14 fichiers testent des cas simultanés ; CI répartie en 4 morceaux ; parcours e2e Playwright de 3 216 lignes / 285 navigations.
- Pas de `TODO`/`FIXME`/`HACK` dans `src` (0 occurrence).

## 3. Anomalies

### TEC-001 — Les écrans Ventes et le Centre de commande chargent toutes les lignes de vente en mémoire Node : 6 à 7 Go pour 15 restaurants × 1 an → arrêt brutal du serveur (conteneur limité à 1 Go)
- Gravité : 🔴 P0 (bloque l'usage multi-établissements ; déni de service involontaire par un simple utilisateur)
- Module : Ventes, Centre de commande, Résultat estimé, Rapports · Profils : direction, gérant, tout titulaire de `sales.view`
- Description : `getSalesMetrics`, `getSalesDetail`, `listTickets`, `getServerProductivity`, `getOperatingResult` lisent **chaque ligne** de `sales_entries` de la période (`listSales` = `SELECT *` sans agrégat, `src/lib/services/sales.ts:128-132`) puis agrègent en JavaScript (Decimal). `listTickets`, pourtant paginé à 50 tickets, charge et reconstruit **tous** les tickets de la période avant de paginer (`src/lib/services/sales-detail.ts:57-67`). La période peut atteindre 3 ans (`MAX_PERIOD_DAYS = 366 * 3`, `src/lib/web/scope.ts:7`). Le Centre de commande appelle `getOperatingResult` et `getSalesMetrics` pour **3 périodes** en parallèle (N, N-1, N-2) (`src/app/(app)/page.tsx`, bloc `Promise.all`).
- Reproduction (TESTÉ, `bench/perf-run1.log`, `bench/perf.log`) sur la base chargée :

| Appel (service d'une page) | 1 établissement, mois | 1 étab., année | 17 étab., mois | 17 étab., année |
|---|---|---|---|---|
| getOperatingResult | 225 ms | 1,2 s | 1,5 s | **23,7 s**, RSS 2,9 Go |
| getSalesMetrics | 384 ms | 4,4 s | 4,3 s | **88,7 s**, RSS 6,3 Go |
| getSalesDetail (Analyse) | 487 ms | 5,6 s | 5,7 s | **110,8 s**, RSS 7,3 Go |
| listTickets (50 tickets affichés) | 269 ms | 4,2 s | 6,0 s | **67,3 s**, RSS 6,5 Go |
| getServerProductivity | 199 ms | 2,6 s | 3,4 s | — |

  La première exécution complète a été tuée par le noyau faute de mémoire (SIGKILL). La lecture SQL elle-même est rapide : EXPLAIN ANALYZE de la même lecture sur un an = 615 ms (2,63 M lignes, scan séquentiel), sur un mois = 202 ms (216 000 lignes). **Le coût est dans le transfert et l'agrégation JavaScript, pas dans PostgreSQL.**
- Comportement actuel : en production (conteneur `mem_limit 1g`, rendu par `docker compose config`, TESTÉ), une seule consultation « année, tous établissements » d'un groupe de 15 restaurants fait dépasser la mémoire → processus tué → redémarrage du conteneur, coupure pour tous les clients, passe du planificateur perdue. Même au mois, le Centre de commande d'un groupe de 15 restaurants prend plusieurs secondes et plusieurs centaines de Mo.
- Comportement attendu : agrégats calculés en SQL (`SUM`, `COUNT(DISTINCT ticket_ref)`, `GROUP BY` jour / famille / service / serveur, en `numeric` donc sans perte de précision) ; tickets paginés en SQL (`LIMIT/OFFSET` ou curseur sur `(business_date, ticket_ref)`) ; mémoire bornée quelle que soit la période.
- Fichiers : `src/lib/services/sales.ts:128-150`, `src/lib/services/reporting.ts:80-…, 222-245`, `src/lib/services/sales-detail.ts:40-67`, `src/lib/services/server-productivity.ts:33`, `src/lib/web/scope.ts:7`, `deploy/docker-compose.shared.yml` (`mem_limit`).
- Impact : rend ALTAIR inutilisable pour un groupe dès quelques mois d'historique détaillé (Cashpad détaillé) ; risque de panne générale déclenchée par un utilisateur légitime.
- Solution : (1) immédiat : limiter la période des écrans de détail (ex. 3 mois tous établissements) et passer `listTickets` en pagination SQL ; (2) réécrire `computeSalesMetrics`/`computeSalesDetail` sur des agrégats SQL (ou tables d'agrégats journaliers `sales_daily` alimentées à l'import — les ventes sont importées, donc figées) ; (3) `statement_timeout` et garde mémoire. Garder les fonctions pures existantes comme oracle de test (même résultat au centime).
- Complexité : L · Dépendances : FINANCIAL_RULES (calcul au centime), tests d'intégration ventes · Validation : test de non-régression « agrégat SQL = calcul JS » sur le jeu démo ; test de volume (1 M lignes) avec plafond de mémoire (< 200 Mo) et de temps (< 2 s).

### TEC-002 — Une erreur dans une étape du planificateur annule toutes les étapes suivantes de la passe (e-mails, rapports, push, sorties de salariés…)
- Gravité : 🟠 P1
- Module : Planificateur · Profils : tous (envois automatiques)
- Description : `tick()` enchaîne ≈ 25 traitements. Huit seulement sont dans un `try/catch` local ; les autres (`runHaccpAutomation`, `runAllAutomations`, `runGoogleReviews`, `expireStaleDrafts`, `runPartnerBookingSyncs`, `runReservationReminders`, `runMessageReminders`, `runAutoSyncs`, `runSignatureReminders`, `deliverAllPending`, `deliverPendingPush`, `purgeOldDeliveries`, `purgeUnverifiedSignups`, `runEmployeeExits`, `runClockAutoApply`, `runDueSchedules`) sont dans le seul `try` global (`src/lib/scheduler.ts:55-150`). Une exception persistante dans l'un d'eux (ex. donnée inattendue dans `runHaccpAutomation`, ligne 1 de la passe, qui n'a pas de `try` par élément : `haccp-corrective.ts:122-138`) bloque **à chaque passe** l'envoi de la file d'e-mails, des rapports, des rappels et la sortie des salariés.
- Reproduction : (SUPPOSÉ, non provoqué) lever une erreur dans `runHaccpAutomation` → `deliverAllPending` et `runDueSchedules` ne s'exécutent plus. Visible par lecture (LU `scheduler.ts:55-150`).
- Attendu : chaque étape isolée (`step(name, fn)` avec `try/catch`, durée et compteur d'échecs dans la supervision).
- Impact : panne silencieuse d'une grande partie des automatismes (la supervision voit une passe « en échec » mais tout le reste est bloqué).
- Solution : envelopper chaque étape, journaliser l'étape fautive dans `noteSchedulerTick`. Complexité : S · Validation : test unitaire où une étape lève → les suivantes s'exécutent.

### TEC-003 — L'interrupteur d'urgence RLS et le signal de vie du planificateur décrits dans le RUNBOOK ne sont pas transmis au conteneur
- Gravité : 🟠 P1
- Module : Exploitation · Profil : porteur / exploitant
- Description : `docker-compose.prod.yml` liste explicitement les variables de l'application (`environment:`), sans `env_file`. `ALTAIR_RLS`, `ALTAIR_HEARTBEAT_URL`, `ALTAIR_SCHEDULER` (et les `*_TRANSPORT`) ajoutés dans `/opt/altair/.env` ne servent qu'à la substitution Compose et **n'atteignent pas** le processus. Or RUNBOOK.md:38 prescrit « ajouter `ALTAIR_RLS=off` dans `/opt/altair/.env` puis `up -d app` » et RUNBOOK.md:48 `ALTAIR_HEARTBEAT_URL=…`.
- Reproduction (TESTÉ) : `.env` factice contenant `ALTAIR_RLS=off` et `ALTAIR_HEARTBEAT_URL=…` → `docker compose -f docker-compose.prod.yml -f docker-compose.shared.yml --env-file .env config` : le bloc `environment` du service `app` ne contient ni l'un ni l'autre (seulement les 10 variables listées).
- Impact : en incident RLS (page vide après mise à jour), la procédure d'urgence documentée n'a aucun effet ; la surveillance externe du planificateur ne peut pas être activée comme indiqué.
- Solution : ajouter `ALTAIR_RLS: ${ALTAIR_RLS:-on}`, `ALTAIR_HEARTBEAT_URL: ${ALTAIR_HEARTBEAT_URL:-}`, `ALTAIR_SCHEDULER: ${ALTAIR_SCHEDULER:-on}` au service `app` ; test CI qui rend `docker compose config` et vérifie leur présence. Complexité : S.

### TEC-004 — Aucun délai maximal de requête ni réglage PostgreSQL ; pool de 10 connexions partagé par les pages et le planificateur
- Gravité : 🟠 P1
- Module : Base / exploitation
- Description : pool `max: 10` sans `statement_timeout`, `idle_in_transaction_session_timeout`, `connectionTimeoutMillis` (`src/lib/db/pool.ts:39` ; grep vide dans `src`, `scripts`, `deploy`). PostgreSQL 16 tourne avec la configuration par défaut (aucun `shared_buffers`/`work_mem` dans `deploy/`, conteneur 2 Go). Une requête longue (TEC-001, export, période de 3 ans) monopolise une connexion sans limite ; le Centre de commande lance à lui seul une dizaine de lectures parallèles.
- Preuve : LU + TESTÉ (requêtes de 23 à 110 s sans interruption sur ma base).
- Solution : `statement_timeout` (ex. 15 s pour le rôle web, plus pour le planificateur via `SET LOCAL`), `connectionTimeoutMillis`, réglage PostgreSQL adapté (shared_buffers ≈ 512 Mo, `work_mem`), journal des requêtes lentes (`log_min_duration_statement`, `pg_stat_statements`). Complexité : S/M.

### TEC-005 — Requêtes en cascade (N+1) sur la liste des alertes et les tuiles du Centre de commande
- Gravité : 🟡 P2
- Module : Centre de commande / Alertes
- Description : `listAlerts` parcourt les établissements **un par un** (`for … await`) et appelle `routineStats`, `traceStats`, `openCorrectiveCount`, `openedProductsWatch`, `taskStats`, `maintenanceStats`, `pendingQuotes` (`src/lib/services/alerts.ts:51-110`). Chaque service refait aussi `requireEstablishment` par établissement (`reporting.ts:224`).
- Reproduction (TESTÉ) : `listAlerts` 1 établissement = **114 requêtes SQL** (331 ms) ; 17 établissements = **1 485 requêtes** (1,6 s, base locale sans latence réseau). `dashboardTiles` 17 établissements = 252 requêtes. `runAllAutomations` (planificateur, 1 organisation de 17 établissements) = 1 489 requêtes, 1,3 s.
- Impact : linéaire en nombre d'établissements et d'organisations ; à 500 restaurants le planificateur fera de l'ordre de 40 000+ requêtes par passe (extrapolation, SUPPOSÉ).
- Solution : requêtes groupées par `establishment_id IN (…)` + `GROUP BY`, ou au minimum `Promise.all` borné ; vérification d'accès en une requête. Complexité : M.

### TEC-006 — Course au pointage : deux pointages « arrivée » simultanés sont enregistrés pour le même salarié
- Gravité : 🟡 P2
- Module : Pointeuse · Profils : salariés, gérants (paie)
- Description : `record()` lit le dernier pointage **hors transaction et sans verrou**, vérifie l'enchaînement, puis insère dans une transaction séparée (`src/lib/services/clock.ts:173-188`). Aucun index unique ne protège.
- Reproduction (TESTÉ, `bench/race.test.ts`) : 3 appels `punch(kind: "in")` simultanés, même salarié, même minute → résultats `fulfilled | rejected | fulfilled` et **2 événements `in`** en base.
- Impact : double appui sur la borne + téléphone (ou réseau lent) → journée incohérente (in, in), heures pointées et report au planning faussés.
- Solution : `pg_advisory_xact_lock(hashtext('clock:'||employee_id))` et relecture du dernier événement **dans** la transaction. Complexité : S · Validation : le test de course doit donner 1 seul `in`.

### TEC-007 — Clôture d'un challenge : une erreur passagère fige définitivement un classement vide
- Gravité : 🟡 P2
- Module : Ventes › Challenges
- Description : `runChallengeClosing` remplace toute erreur du calcul par `results = []` (`catch { results = []; }`, `src/lib/services/challenges.ts:140`) puis clôture le challenge (`closedAt`) et notifie « Aucune vente correspondante sur la période ». Une coupure de base de quelques secondes suffit à perdre le résultat, sans réessai.
- Preuve : LU. Solution : en cas d'erreur, ne pas clôturer (réessai à la passe suivante) et journaliser. Complexité : S.

### TEC-008 — Erreurs avalées sans trace
- Gravité : 🟡 P2
- Description : 37 `.catch(() => null|[]|{}|undefined|false)` et ~30 `catch {}` commentés. La plupart sont légitimes (décodage, nettoyage de fichiers). À revoir : `runMailboxSyncs` compte l'échec sans journaliser l'erreur (`mailbox.ts:359`) ; `finance/masse-salariale/page.tsx:47` remplace une erreur de lecture des primes par une liste vide (donnée présentée comme « aucune prime » au lieu de « Donnée manquante », contraire à la règle CLAUDE.md) ; `groupe/page.tsx:99` (`intercompanyOverview … .catch(() => null)`), `development-card.tsx:10`.
- Preuve : LU (grep). Solution : journaliser systématiquement ; afficher « Donnée manquante » quand une lecture échoue. Complexité : S.

### TEC-009 — Requêtes concurrentes sur une même connexion (avertissement pg, cassera avec pg@9)
- Gravité : 🟡 P2
- Description : la suite vitest affiche à plusieurs reprises « DeprecationWarning: Calling client.query() when the client is already executing a query is deprecated and will be removed in pg@9.0 » (lu dans `audit/vitest.log`). Cause probable : `Promise.all` de requêtes dans une même transaction `tx` (SUPPOSÉ, non localisé précisément).
- Impact : une montée de version de `pg` cassera ces transactions ; aujourd'hui les requêtes sont sérialisées implicitement (aucun gain).
- Solution : `node --trace-deprecation` en test pour localiser, puis requêtes séquentielles dans les transactions ; figer `pg` < 9 en attendant. Complexité : S/M.

### TEC-010 — Planificateur dans le processus web, sans verrou distribué
- Gravité : 🟡 P2 (🟠 P1 dès qu'on veut 2 instances)
- Description : un `setInterval` par processus (`scheduler.ts:164-171`), garde `running` en mémoire seulement. Plusieurs étapes ne sont pas idempotentes entre processus (synchronisations, rappels « vérifier puis insérer », ouverture HACCP qui lève sur l'index unique et — voir TEC-002 — interrompt la passe). Reconnu par l'équipe (KNOWN_ISSUES K-177). Le travail lourd du planificateur (HACCP, automatisations, rendu d'images `@napi-rs/canvas`, OCR) partage le même CPU (1 cœur) et la même mémoire (1 Go) que les pages.
- Preuve : LU. Solution : verrou `pg_try_advisory_lock` global en tête de `tick()` (S) ; à terme, processus « worker » séparé (même image, `ALTAIR_ROLE=worker`) et pages sans planificateur (M).

### TEC-011 — 471 clés étrangères sans index (dont 77 vers `establishments`, 58 vers `organizations`, 230 vers `users`)
- Gravité : 🟡 P2
- Description : sur 773 clés étrangères, 471 n'ont aucun index dont c'est la première colonne (TESTÉ, requête `pg_constraint`/`pg_index` sur ma base). 56 tables n'ont aucun index commençant par `organization_id` (alors que la RLS filtre dessus). Les grosses tables (ventes, paiements, pointages, relevés, shifts, audit) sont, elles, correctement indexées (`sales_entries_period_idx (organization_id, establishment_id, business_date)`, etc.).
- Impact : suppression d'un établissement / d'une organisation / d'un utilisateur (RGPD) = parcours séquentiel de dizaines de tables à chaque `ON DELETE` ; lent à grande échelle, verrous longs.
- Solution : ajouter les index manquants sur `establishment_id` et `organization_id` en priorité (les `created_by → users` peuvent rester). Complexité : S.

### TEC-012 — L'image de production embarque tout le dépôt (sources, tests, documents, scripts de déploiement)
- Gravité : 🟢 P3
- Description : avertissement de construction « Dynamic filesystem access causes tracing of the whole project » sur `src/lib/social/render.ts:35` ; `.next/standalone` = 337 Mo et contient `src/`, `tests/`, `deploy/`, `docs/`, tous les `.md`, `drizzle/` (75 Mo) (TESTÉ, `ls .next/standalone`). `.env*` est bien exclu (`.dockerignore`).
- Impact : image plus lourde, surface d'information (code source, scripts d'exploitation) dans le conteneur. Solution : chemin statique ou `/*turbopackIgnore: true*/`. Complexité : S.

### TEC-013 — Volumétrie et sauvegardes non dimensionnées pour plusieurs dizaines de restaurants
- Gravité : 🟡 P2 (🟠 P1 au-delà de 50 restaurants)
- Description : mesure : `sales_entries` = 1 097 Mo pour 2,63 M lignes (≈ 420 o/ligne avec index) ; total ≈ 100 Mo par restaurant et par an au volume du jeu de charge (TESTÉ, `pg_stat_user_tables`). Sauvegarde = `pg_dump | gzip -9` complet chaque nuit sur le même VPS ; copie hors serveur codée mais inactive (K-012) ; pas d'archivage WAL (perte possible ≤ 24 h). Migrations exécutées dans une transaction par le migrateur Drizzle : un `CREATE INDEX`/`ADD CONSTRAINT CHECK` sur une grosse table bloquera les écritures pendant le déploiement (pas de `CONCURRENTLY` possible).
- Solution : activer la copie hors serveur (décision du porteur), `pg_dump -Fc` (compression rapide, restauration sélective), puis WAL/PITR (pgBackRest) au-delà de ~50 restaurants ; politique de migration « index en CONCURRENTLY hors transaction » pour les grosses tables. Complexité : M.

### TEC-014 — Code mort et duplications mineures
- Gravité : 🟢 P3
- Description : 38 fonctions exportées de `src/lib` ne sont référencées nulle part ailleurs dans `src`/`scripts`, dont 20 utilisées seulement par les tests (ex. `kioskRoster`, `reorderRooms`, `activeSensorsForScan`, `previewInvoice`, `strategySimulations`, `waitlistCounts`) (TESTÉ, script d'occurrences). Doublons dans KNOWN_ISSUES (K-107 deux fois, lignes 77 et 141). Lignes de code très longues (souvent > 200 caractères) qui nuisent à la relecture.
- Solution : supprimer ou relier ; outil `knip`/`ts-prune` en CI. Complexité : S.

### TEC-015 — Tests : pas de mesure de couverture, pas de test de volume, e2e non bloquant
- Gravité : 🟡 P2
- Description : aucun outil de couverture installé (`@vitest/coverage-*` absent) ; aucun test ne charge un volume réaliste (TEC-001 aurait été détecté) ; le job e2e ne conditionne pas le déploiement (`ci.yml`, job `e2e` indépendant, `deploy needs: verify`) ; 1 test ignoré. Un fichier de test avec une seule assertion (`tests/unit/mail-rules.test.ts`).
- Solution : couverture v8 avec seuil sur `src/lib/services` ; un test « volume » (≥ 500 000 lignes) avec plafond de temps et de mémoire ; rendre le e2e bloquant ou au minimum bloquant pour la bascule. Complexité : M.

### TEC-016 — 34 modules sur 50 encore « en développement » dans le registre
- Gravité : 🟢 P3 (information de maturité)
- Description : `src/lib/modules/registry.ts` : 1 `production`, 9 `developed`, 34 `in_development`, 4 `awaiting_api`, 1 `awaiting_regulatory`, 1 `not_developed` (TESTÉ, grep). Les écrans existent, mais l'équipe elle-même ne les déclare pas finis ; à aligner avec ce qui est vendu aux premiers clients.

## 4. Notes /100

| Domaine | Note | Justification vérifiable |
|---|---|---|
| **Architecture technique** | **60/100** | + Couche services cohérente (permission + organisation + établissement + audit), RLS 209/213 tables, numeric partout, déclencheurs append-only, migrations additives, numérotations sûres, file d'e-mails SKIP LOCKED, pas de fuite mémoire. − Agrégations financières faites en JavaScript sur des lignes brutes (TEC-001), planificateur monolithique non isolé dans le processus web (TEC-002/010), aucun délai de requête (TEC-004), courses ponctuelles (TEC-006). |
| **Performance** | **30/100** | Bon au mois sur 1 restaurant (0,2-0,5 s), mais 4-6 s pour 1 restaurant sur un an, 4-6 s pour 17 établissements sur un mois, 23-110 s et 3-7 Go sur un an (TESTÉ). N+1 : 1 485 requêtes pour les alertes de 17 établissements. Aucun cache, aucun agrégat pré-calculé. |
| **Capacité de déploiement à grande échelle** | **25/100** | Une seule instance possible (planificateur sans verrou), conteneur 1 Go/1 CPU sur VPS partagé, sauvegarde quotidienne locale sans PITR ni copie hors serveur active, interrupteurs d'urgence non câblés (TEC-003), pas de métriques ni de traces. Le processus de déploiement lui-même est bon (candidat, santé, retour arrière). |
| **Qualité des tests** | **70/100** | 2 111 tests verts sur vrai PostgreSQL, 169/177 services testés, tests de concurrence, CI répartie, e2e large. − Pas de couverture mesurée, aucun test de volume ni de charge, e2e non bloquant, une course non couverte (pointage). |

## 5. Réponses aux questions de verdict

**Scalabilité (hébergement actuel : 1 VPS OVH partagé, 1 conteneur app 1 Go / 1 CPU, PostgreSQL 2 Go)**

| Restaurants | Verdict | Conditions |
|---|---|---|
| **1** | ✅ Oui | Écrans au mois < 0,5 s. Attention : une analyse sur un an consomme ≈ 400 Mo par requête (TESTÉ) ; deux personnes en même temps sur « l'année » approchent la limite de 1 Go. Brider la période de détail suffit. |
| **15** (un groupe ou 15 clients) | ⚠️ Pas en l'état si c'est **un groupe** de 15 avec ventes détaillées : la vue « année, tous établissements » fait tomber le serveur (TEC-001, TESTÉ). 15 clients indépendants d'un restaurant : oui, avec limitation de période. | Corriger TEC-001 (au minimum : borne de période + pagination SQL des tickets), TEC-002, TEC-003, TEC-004. |
| **50** | ❌ Non sans travaux | TEC-001 réécrit en SQL, N+1 corrigés (TEC-005), planificateur isolé (TEC-010), sauvegarde hors serveur active, PostgreSQL réglé ; ≈ 5 Go de données/an (extrapolé). VPS dédié recommandé (pas partagé avec un autre site). |
| **100** | ❌ Non sans travaux | En plus : worker séparé, `pg_stat_statements` + alertes, PITR, 2 instances web derrière le proxy (exige le verrou du planificateur), tables d'agrégats journaliers. ≈ 10 Go/an. |
| **500** | ❌ Non (architecture à faire évoluer) | Base managée ou serveur dédié avec réplique, partitionnement de `sales_entries`/`audit_log` par date, file de tâches (pg-boss/BullMQ) au lieu d'un `setInterval`, observabilité (traces, erreurs), plusieurs instances. ≈ 50 Go/an, planificateur à ~40 000+ requêtes par passe s'il reste tel quel (extrapolé). |

**Risques liés aux mises à jour**
- Bien maîtrisés : sauvegarde avant migration, contrôle de l'image candidate avant bascule, sonde de santé incluant les migrations, retour arrière d'image, migrations additives (aucune destructive, aucune colonne NOT NULL sans défaut) → l'ancienne image reste compatible avec le nouveau schéma (LU/TESTÉ).
- Risques résiduels : (1) les migrations sont appliquées **avant** le contrôle du candidat : si le candidat échoue, la base reste migrée (sans danger tant que la règle « additive » est tenue, mais aucun test CI ne l'impose) ; (2) à grande volumétrie, un index ou une contrainte sur une grosse table verrouille l'écriture pendant le déploiement (TEC-013) ; (3) la procédure d'urgence RLS documentée ne fonctionne pas (TEC-003) ; (4) le contrôle d'affichage ne visite que `/` par défaut (`RENDER_CHECK_PAGES=/`) : une régression sur une autre page passe ; (5) le parcours e2e n'est pas bloquant ; (6) déploiement automatique à chaque push sur `main` (si `DEPLOY_ENABLED`) : pas de fenêtre de maintenance ni de validation humaine.

## Annexe — commandes exécutées
- `pnpm build` → EXIT 0, 1 min 55 s (`technique/build.log`).
- `pnpm audit --prod` → aucune faille connue.
- `createdb altair_audit_technique` + `scripts/migrate.ts` + `scripts/seed-demo.ts` + `psql -f load.sql` (chargement 2,6 M ventes en 47 s).
- `pnpm vitest run --config technique/bench/vitest.audit.mts` (tests hors dépôt, base `altair_audit_technique`) : `perf.test.ts` (mesures), `race.test.ts` (course au pointage).
- `docker compose … config` sur une copie des fichiers compose avec `.env` factice (`technique/composetest/`).
- La base `altair_audit_technique` (≈ 1,6 Go) est conservée pour contre-vérification ; la supprimer avec `dropdb -h 127.0.0.1 -U altair altair_audit_technique`.
