# Audit métier, exploitation et expérience utilisateur — ALTAIR v0.177.0 (préfixes MET / UX)

Auditeur : agent « metier-ux » (posture : directeur d'exploitation HCR, expert métier, RH, designer UX). Date : 01-02/12/2026.
Dossier de travail : `(dossier de travail de l'audit)/metier-ux/` (scripts, journaux, 75 captures dans `shots/`).

---

## 1. Périmètre réellement couvert / non couvert

### Instance locale montée (TESTÉ)
- Base `altair_audit_metier_ux` créée et migrée (`scripts/migrate.ts`, 129 migrations), démo créée par `pnpm tsx scripts/seed-demo.ts` (organisation `is_demo`, 2 établissements : Brasserie Démo, Café Démo ; 5 salariés ; 3 comptes démo).
- 8 comptes de rôle ajoutés dans l'organisation démo par `metier-ux/roles.ts` : `audit.{director,rh,controller,purchasing,accountant,chef,staff,cuisine}@altair.local` (chef/staff/cuisine limités à la Brasserie ; staff relié à la fiche « Camille »).
- `next dev -p 3200` sur cette base (le serveur a été tué une fois par un processus extérieur pendant l'audit puis relancé ; arrêté en fin d'audit).
- Effets de bord sur le dépôt (signalés) : `next dev` a **créé `/home/user/altair/AGENTS.md`** (bloc « nextjs-agent-rules », Next 16.4) — je l'ai supprimé en fin d'audit ; il a aussi alimenté `.next/` (ignoré par `.gitignore`, laissé en place). Aucun autre fichier du dépôt modifié.

### Tests exécutés (Playwright, chromium.launch() sans option, deviceScaleFactor 1)
| Script | Ce qu'il fait | Résultat |
|---|---|---|
| `crawl.cjs` (+ reprise) | Propriétaire, 1440×900 : **215 pages statiques authentifiées** (293 `page.tsx` au total, 61 dynamiques non parcourues, 17 publiques exclues) | 215/215 en HTTP 200, 0 page d'erreur, 0 redirection, 0 erreur console (`crawl-part1.log`, `crawl.jsonl`) |
| `roles.cjs` | Pour 11 comptes : page d'atterrissage, liens du menu, ouverture de chaque lien, captures ordinateur/tablette 1024×768/téléphone 390×844, débordement horizontal | `roles.json`, `roles.log` (détail §3) |
| `scenario.cjs`, `scenario2.cjs` | Journée simulée : relevé de température non conforme, saisie hors ligne, serveur injoignable, double saisie simultanée, accident grave, panne bloquante ; contrôle en base (notifications, actions correctives) | `scenario.log` + requêtes SQL (détail §3) |
| `tests/e2e/a11y.mjs` (du dépôt, sans modification) | axe-core WCAG 2.1 A/AA, 21 pages, propriétaire, ordinateur | **0 violation critique/sérieuse** (`a11y.log`) |
| `a11y-mobile.cjs` | axe + cibles tactiles < 32 px + débordement, 19 écrans terrain, salarié et chef, 390×844 tactile | 3 violations « serious » (`a11y-mobile.log`) |
| Recherches web | Skello, Combo, Traqfood, Inpulse, Yokitup, MAPAL, Zenchef (pages officielles ou fiches éditeurs lues) | §6 |

### Non couvert (honnête)
- Pas de groupe de 15 restaurants : la démo n'a que 2 établissements et 5 salariés ; je n'ai pas généré 15 sites (pas de script prévu pour cela) → le passage à l'échelle 15 sites est **SUPPOSÉ** à partir du code et de la largeur des tableaux.
- Les temps de réponse mesurés sont ceux de `next dev` (compilation à la volée) : **non représentatifs**, aucune conclusion de performance n'en est tirée.
- Pages dynamiques (`[id]`) non parcourues ; formulaires stocks/achats/fiches techniques/inventaires ouverts mais **pas exécutés de bout en bout** (la démo ne contient ni fiche technique, ni perte, ni lot, ni huile : voir MET-010).
- Envoi réel d'e-mail/push/SMS non testé (transport de développement) ; planificateur 15 min non observé.
- Pas de test sur appareil réel (iOS/Android), ni lecteur d'écran.
- Profils « marketing », « maintenance », « expert-comptable externe », « gestionnaire de paie » : aucun rôle dédié n'existe ; analysés via les rôles les plus proches (LU).

---

## 2. Constats positifs (avec preuve)

1. **Stabilité de surface** — 215 pages authentifiées ouvertes sans erreur ni 500 (TESTÉ, `crawl-part1.log` + `crawl.jsonl`). États de chargement squelette présents (TESTÉ, capture `owner_haccp.png` prise pendant le chargement ; `src/app/(app)/loading.tsx`).
2. **Aucun module « non commencé » exposé** : aucun appel `ns(` dans `src/lib/modules/registry.ts` (LU), donc aucun bouton factice dans le menu.
3. **Écran HACCP terrain très bon** : compte « Cuisine » → atterrit sur `/haccp` (TESTÉ, `role-cuisine-phone.png`), gros champs 56 px, signe +/− pour les négatifs, zones, saisie en 2 gestes ; hors plage → champ « Hors plage : que faites-vous ? » **obligatoire** avec liste d'actions (TESTÉ : relevé 14 °C refusé sans action, accepté avec, stocké `conform=false` + action, `scn-releve-nc-*.png`) ; un relevé ne se modifie pas, il s'annule avec motif (`src/lib/services/haccp/haccp.ts:4`).
4. **File hors ligne HACCP fonctionnelle quand le navigateur se sait hors ligne** : relevé gardé en `localStorage` puis envoyé au retour du réseau, sans doublon (`client_ref`) et à l'heure de saisie (TESTÉ : « 1 relevé(s) saisi(s) hors ligne envoyé(s) », ligne `3.0 | client_ref` en base).
5. **Panne bloquante → notification immédiate** aux responsables de l'établissement (TESTÉ : 3 notifications `panne_signalee` — direction, directeur, chef ; le gérant du Café, hors périmètre, non prévenu : filtrage correct ; `src/lib/services/compliance/maintenance.ts:154`).
6. **Contrôles HCR du planning** (48 h/semaine, 11 h de repos, 2 jours de repos, IDCC 1979 cité) affichés comme alertes d'aide (LU `src/lib/team/planning.ts:4-117` ; TESTÉ « 4 alerte(s) HCR » sur `rh_planning.png`).
7. **Rapport de fermeture honnête** : journée en cours signalée « chiffres provisoires », ventes absentes = « Donnée manquante » avec explication Cashpad (TESTÉ, `owner_rapports_fermeture.png`) — conforme à la règle CLAUDE.md.
8. **Centre d'alertes riche** (≈ 35 situations : HACCP, nettoyage, DLC, stock, écarts fournisseur, masse salariale, DPAE, registres, avis, tâches…) (LU `src/lib/services/core/alerts.ts` ; TESTÉ `owner_alertes.png`) et **automatisations** « SI situation ALORS prévenir » incluant retard, départ non pointé, heures sup (LU `src/lib/automations/rules.ts:19-46`).
9. **Accessibilité de base** : 0 violation critique/sérieuse sur 21 pages ordinateur (TESTÉ `a11y.log`) ; aucun débordement horizontal sur téléphone/tablette pour les 11 comptes (TESTÉ `roles.json`, `overflow: 0`).
10. **Préparation de paie** sérieuse : heures validées > pointées > planifiées (signalé), tranches HCR, repas, absences, export CSV ; « ce n'est pas un bulletin » assumé (LU `src/lib/services/team/payroll.ts:1-5`, TESTÉ page `/pointeuse/paie` pour RH).
11. **Espace salarié et compte cuisine épurés** (12 et 9 entrées de menu, barre d'onglets dédiée) (TESTÉ `roles.log`).
12. Étendue fonctionnelle rare pour un seul produit : HACCP complet (réceptions, huiles, T° produit, traçabilité lot, étiquettes, rappels RappelConso, nuisibles, dossier PDF scellé), RH (DPAE, entretiens, formations, recrutement, intégration), maintenance avec devis à valider, conformité (DUERP, registres, affichages), groupe multi-sociétés.

---

## 3. Anomalies

### MET-001 — Les rôles « RH et planning » et « Achats » n'ont aucun accès à leurs modules depuis le menu
- Gravité : 🔴 P0 (pour tout déploiement avec ces rôles)
- Module : navigation · Profils : RH, gestionnaire de paie (via RH), responsable achats, réceptionnaire, responsable stock
- Description : `limited = !dashboard.view` (`src/app/(app)/layout.tsx:39`). Les rôles `rh` et `purchasing` n'ont pas `dashboard.view` (`src/lib/auth/permissions.ts`), donc le menu ne propose que « Mon espace » (`src/components/shell/sidebar.tsx:74`, `:85`). Ils ont pourtant les droits `team.manage`, `clock.manage` (RH) et `purchases.manage`, `stock.manage` (Achats).
- Reproduction : se connecter `audit.rh@…` → atterrit sur `/moi` ; menu : Nouveautés · Mon planning · Pointer · L'équipe · Mon service · Messages · HACCP · Tâches du jour · Signaler une panne · Idées · Mon profil. Aucune entrée Équipe/Planning/Pointeuse/Paie. Idem `audit.purchasing@…` : aucune entrée Achats/Stocks/Fournisseurs. En tapant l'URL `/planning`, `/equipe`, `/pointeuse/paie`, `/achats`, `/stocks` : pages accessibles.
- Actuel : la RH doit connaître les URL ; sur téléphone, la barre d'onglets est celle d'un salarié (`tab-bar.tsx:35`). La RH voit en plus « HACCP » dans son menu, qui mène à « Accès refusé ».
- Attendu : menu construit à partir des permissions réelles.
- Fichiers : `src/app/(app)/layout.tsx:39-40`, `src/components/shell/sidebar.tsx:31-32,74,85-92`, `src/components/shell/tab-bar.tsx:35`.
- Preuve : TESTÉ (`roles.log` : « rh /moi menu 12 refusés 1 », « purchasing /moi menu 12 » ; `check1.cjs` : `/planning -> /planning | Planning` pour RH ; capture `rh_planning.png` où aucun élément du menu n'est actif).
- Impact : rôles inutilisables en pratique ; contournement par « propriétaire/directeur » = sur-attribution de droits (le DAF verrait la RH et inversement).
- Solution : filtrer `visibleModules()` par une permission « d'entrée » par module (ex. `rh → team.view`, `achats → purchases.view`) et ne plus déduire `limited` de `dashboard.view` seul. Complexité S. Tests : test unitaire « chaque rôle voit au moins les modules dont il a la permission d'entrée » + e2e par rôle.

### MET-002 — Le menu n'est pas filtré par droits : jusqu'à 52 % des entrées mènent à « Accès refusé »
- Gravité : 🟠 P1
- Module : navigation · Profils : chef, second, contrôleur de gestion, expert-comptable, lecture seule, responsable, directeur
- Description : `visibleModules().filter((m) => m.group === g)` (`sidebar.tsx:92`) affiche les 45 modules à tout rôle ayant `dashboard.view`.
- Reproduction / mesures (TESTÉ, `roles.json`, redirection suivie après chargement) : propriétaire 54 entrées ; **chef 54 entrées dont 28 refusées** (Finance, Bénéfice, Catégories Pennylane, Pré-bilan, Commissions, Budget, Prévisions, Simulations, Abonnements, Masse salariale, Comptabilité, Banque, Ventes, Investissements, Challenges, Boîte mail, Commercial, Devis, Studio, Réseaux sociaux, Réputation, Référencement, Documents, Conformité, Automatisations, Configuration guidée, Intégrations, Administration) ; contrôleur 12 refusées ; comptable 9 ; lecture seule 9 (dont Équipe, Planning) ; responsable 5 ; directeur 1 (Configuration guidée).
- Actuel : le chef de cuisine a l'interface d'un DAF ; la page s'affiche en squelette puis bascule sur « Accès refusé ».
- Attendu : un chef ne voit que Cuisine/Stocks/Achats/HACCP/Maintenance/Planning (lecture).
- Fichiers : `src/components/shell/sidebar.tsx:85-110`, `src/lib/modules/registry.ts` (ajouter `permission` par module).
- Impact : confusion, perte de confiance, impression d'outil « pas fait pour moi », appels support.
- Solution : idem MET-001 (même correctif). Complexité S. Test : e2e « 0 lien du menu ne redirige vers /acces-refuse » pour les 12 rôles.

### UX-001 — Page « Accès refusé » technique
- Gravité : 🟡 P2 · Tous profils non-direction
- `src/app/acces-refuse/page.tsx:11` affiche « Permission requise : `finance.view` ». Jargon technique, sans le nom de la personne à contacter ni le libellé humain (qui existe : `permissionLabel()` dans `src/lib/auth/permission-catalog.ts:100`). TESTÉ (titre relevé par le crawl). Solution : libellé humain + nom des administrateurs. Complexité S.

### MET-003 — Accident du travail / incident grave : aucune alerte, aucune notification
- Gravité : 🟠 P1
- Module : Service du jour › Incidents · Profils : directeur, DRH, président, serveur, commis
- Description : `src/lib/services/haccp/incidents.ts` n'appelle ni `dispatchNotification` ni le centre d'alertes ; `alerts.ts` n'a aucune situation « incident ». Le seul garde-fou est un texte (`ACCIDENT_NOTICE`, `src/lib/ops/service.ts:208`).
- Reproduction (TESTÉ) : salarié → `/service/incidents` → Type « Accident ou blessure », Gravité « Grave », « Commis brûlé à la main (friteuse) » → enregistré (`incidents` : `accident|grave`) ; **0 notification** créée (requête `notifications` hors connexions = uniquement les pannes). La direction ne l'apprend qu'en ouvrant Service du jour › Incidents (`owner_service_incidents.png`).
- Attendu : notification immédiate (push + e-mail) au responsable et à la RH pour « grave » et tout « accident » ; alerte tant que non clos ; champs témoins, lésion, soins, arrêt, rappel « déclaration à faire » (sans inventer de délai : renvoyer vers l'expert-comptable comme le texte actuel) ; lien vers la fiche salarié.
- Impact : risque juridique et humain (déclaration tardive), aucune traçabilité de qui a été prévenu.
- Solution : catégorie de notification « incidents », situation d'alerte « incident grave ouvert », déclencheur d'automatisation. Complexité M.

### MET-004 — Température non conforme saisie à la main : personne n'est prévenu, aucune action corrective ouverte
- Gravité : 🟠 P1
- Module : HACCP · Profils : chef, second, directeur, responsable qualité groupe
- Description : la saisie impose un texte d'action corrective (bien) mais n'ouvre pas d'« action corrective » suivie (les sources de `haccp_corrective_actions` : sonde, relevés manquants, nettoyage, DLC, rappel, nuisibles, `manuel` — `schema.ts:1815`) et n'envoie rien. La catégorie « hygiene » du centre de notifications ne couvre que RappelConso et nuisibles (`src/lib/notify/catalog.ts`).
- Reproduction (TESTÉ) : chef, `/haccp/releves`, Frigo cuisine 14 °C + action → enregistré non conforme ; `select count(*) from haccp_corrective_actions` → **0** ; aucune notification. Seule trace : alerte « non-conformité HACCP » dans le centre d'alertes (pull) et, si une règle d'automatisation « haccp » a été créée, une notification au passage suivant du planificateur (≤ 15 min, K-294).
- Scénario « frigo en panne » : le cuisinier doit en plus aller déclarer la panne dans Maintenance (2 parcours séparés, sans lien entre le relevé et la panne).
- Attendu : relevé hors plage → action corrective ouverte (à clôturer avec vérification de retour en plage) + notification immédiate au chef/directeur + bouton « déclarer une panne de cet équipement » prérempli.
- Solution : réutiliser `openCorrectiveActionTx` (déjà utilisé pour sondes/rappels) dans `recordReadings`. Complexité S/M.

### MET-005 — Saisie HACCP perdue si le serveur est injoignable alors que le téléphone se croit « en ligne »
- Gravité : 🟠 P1
- Module : HACCP hors ligne · Profils : cuisinier, commis, plongeur en chambre froide/sous-sol
- Description : la mise en file locale n'a lieu que si `navigator.onLine === false` (`src/app/(app)/haccp/round-form.tsx:34`). Cas fréquent en cuisine : Wi-Fi connecté sans Internet, 4G saturée, serveur en redémarrage.
- Reproduction (TESTÉ, `scenario2.cjs`) : requêtes POST coupées (`route.abort`), navigateur en ligne → saisie « 3 » → **page entière remplacée par « Une erreur est survenue… Réessayer »**, champ disparu, file locale `null`, rien en base (`scn-liefi2.png`).
- Aussi (TESTÉ) : hors ligne, la page ne peut pas être rechargée (`ERR_INTERNET_DISCONNECTED`) — aucun cache de page (`public/sw.js` : « Aucune mise en cache de pages » ; K-304 documenté).
- Attendu : en cas d'échec réseau de l'action, basculer la tournée dans la file locale et afficher « gardé sur l'appareil » ; mettre en cache la page de tournée.
- Solution : `try/catch` autour de l'action serveur → `offline.keep()` ; service worker « network-first » pour `/haccp/releves`. Complexité M.

### MET-006 — Pas de parcours « absence imprévue → remplacement »
- Gravité : 🟡 P2 · Directeur, manager, RH
- Description : `setAbsence` remplace le shift (`src/lib/services/team/planning.ts:111-112`) mais aucune fonction ne propose de remplaçant (disponibles, même équipe, heures restantes avant 48 h, repos de 11 h). LU (grep « remplaç » : aucune occurrence fonctionnelle). Les shifts « à pourvoir » existent (`resolveShift`). Skello met en avant cette suggestion ([skello.io/activite/restauration](https://www.skello.io/activite/restauration)).
- Solution : bouton « Trouver un remplaçant » sur le shift libéré, réutilisant `checkEmployeeWeek`, puis message à la personne. Complexité M.

### MET-007 — Modifications concurrentes du planning : dernier qui enregistre gagne, sans avertissement
- Gravité : 🟡 P2 · Manager + RH sur la même semaine
- `updateShift` met à jour sans contrôle de version (`src/lib/services/team/planning.ts:88-99`) ; même constat probable pour les autres écrans d'édition (LU). Double saisie HACCP simultanée de deux personnes : 2 relevés enregistrés à 55 ms d'écart (TESTÉ `scenario2.cjs`) — acceptable métier mais gonfle le compteur « Aujourd'hui 2/2 ». Solution : `updatedAt` attendu dans le formulaire, refus « modifié entre-temps par X ». Complexité M.

### MET-008 — Flash de mi-journée (CA 12 h, flash 16 h, affluence) impossible aujourd'hui
- Gravité : 🟡 P2 (dépend de Cashpad, RDV 04/12)
- Rapports programmés : veille / semaine / mois uniquement (`src/lib/services/steering/reports.ts:298`), envoi 05:00–22:45 ; les ventes ne viennent que d'imports (pas de flux caisse). Le rapport de fermeture de la journée en cours affiche « Donnée manquante » (TESTÉ). À prévoir dès Cashpad : « flash à l'heure H » (CA, couverts, vs N-1 même heure). LU + TESTÉ.

### MET-009 — Pas de briefing de service, pas de « rupture de plat » (86) vers la salle
- Gravité : 🟡 P2 · Maître d'hôtel, chef de rang, serveur, chef
- Aucun objet « briefing » (grep : aucune occurrence) ni « plat épuisé » ; seul le cahier de liaison (`/service/liaison`) peut servir de contournement. Le briefing de 11 h 45 (réservations, allergies, VIP, plats du jour, ruptures, effectif) est pourtant dérivable des données existantes (réservations du jour, `allergen-matrix`, planning, liaison). Solution : page « Briefing du service » générée + bouton « Plat épuisé » diffusé en notification à la salle. Complexité M.

### MET-010 — Démo trop pauvre pour les métiers cuisine/stocks : la démonstration dessert la vente
- Gravité : 🟡 P2 (commercial) · Chef, achats, contrôleur
- Après `seed-demo.ts` (TESTÉ, `pg_stat_user_tables`) : 0 fiche technique (`recipes`), 0 perte, 0 lot DLC, 0 contrôle huile, 1 article acheté, 1 inventaire, 2 fournisseurs, 3 relevés de température, planning de la semaine **non publié** (le salarié voit « Planning pas encore publié », `role-staff-phone.png`). Le chef ouvre « Fiches techniques » : « Aucune fiche technique » (`m_menus.png`).
- Incohérences visibles à l'accueil propriétaire (TESTÉ `role-owner-desktop.png`, période par défaut 01–02/12) : « Nombre de tickets 5 » pour « 199 couverts », « Ticket moyen TTC 1 643,50 € » ; tableau groupe : marge opérationnelle −95 %, masse salariale 82 % du CA (`owner_groupe.png`).
- Solution : enrichir `src/lib/demo/build.ts` (10–20 fiches, pertes, lots, huiles, semaine publiée, tickets cohérents). Complexité M.

### UX-002 — Période par défaut « mois en cours » : comparaisons absurdes en début de mois
- Gravité : 🟡 P2 · Président, DG, DAF
- Le 1er/2 du mois, l'accueil et le groupe comparent 1 jour entamé à une période pleine : CA −55 %, couverts −58 %, marge −95 % (TESTÉ captures ci-dessus). La journée en cours n'est pas exclue alors que le rapport de fermeture, lui, la signale « provisoire ». Solution : par défaut « 7 derniers jours clos » ou mois précédent jusqu'au 5 du mois, ou exclure le jour courant des comparaisons, avec mention « période incomplète ». Complexité S.

### UX-003 — Accueil « par fonction » non appliqué par défaut ; tuiles hors sujet
- Gravité : 🟡 P2 · Chef, RH, DAF
- `resolveLayout(null)` renvoie « Complet » pour tous (`src/lib/dashboard/layouts.ts:47,65`) ; la fonction suggérée n'est qu'une suggestion. Chef (TESTÉ `role-chef-desktop.png`) : bandeau « Indicateurs financiers non accessibles avec votre rôle », tuile « Équipe : 0 candidat », sélecteur de période ; ni food cost (le chef n'a pas `finance.view`, alors que c'est **son** indicateur clé), ni HACCP du jour, ni DLC du jour, ni livraisons détaillées. Solution : appliquer la fonction suggérée au premier passage ; bloc cuisine dédié (HACCP du jour, DLC, réceptions attendues, food cost théorique via `recipes.view`). Complexité S/M.

### UX-004 — Barre d'onglets mobile identique pour tous les rôles « bureau »
- Gravité : 🟡 P2 · DAF, contrôleur, comptable, marketing, président
- `TABS` = Accueil, Stock, Inventaire, Commandes, HACCP pour tout rôle ayant `dashboard.view` (`src/components/shell/tab-bar.tsx:7-13,35`). Un DAF ou un président sur téléphone a « Inventaire / Commandes » à portée de pouce, pas « Groupe / Alertes / Rapports ». TESTÉ (`role-controller-phone.png`, `role-owner-phone.png`). Solution : onglets selon la fonction choisie. Complexité S.

### UX-005 — Navigation HACCP surchargée (18-19 onglets) et pages en doublon
- Gravité : 🟡 P2 · Cuisinier, chef
- Sous-menu HACCP : 18 onglets + Tablette (`src/app/(app)/haccp/layout.tsx`). Deux pages portent le même titre « Relevés de température » (`/haccp/releves` saisie, `/haccp/temperatures` historique) (TESTÉ crawl) ; quatre vues d'historique proches (Températures, Suivi par jour, Historique, Dossier PDF). Sur téléphone, les onglets défilent hors écran (`m_haccp.png`). Solution : 5 entrées terrain (Aujourd'hui, Relevés, Réceptions, Nettoyage, Étiquettes) + « Registres » regroupant le reste ; renommer l'historique. Complexité S.

### UX-006 — Menu propriétaire de 54 entrées ; modules masqués encore vivants
- Gravité : 🟡 P2 · Président, DG
- 54 liens dans la barre latérale du propriétaire (TESTÉ). Finance seule : 13 entrées (Finance, Bénéfice, Catégories Pennylane, Pré-bilan, Commissions, Budget, Prévisions, Simulations, Abonnements, Masse salariale, Charges, Comptabilité, Banque) + Investissements dans un autre groupe. « Mon planning » et « Pointer » proposés au propriétaire de 15 restaurants. Pages hors menu mais actives et atteignables par URL : `/intelligence/*` (module masqué), `/marketing/*` (masqué), `/taches/*` (masqué) (TESTÉ, pages chargées par le crawl). Solution : regrouper Finance en 4 entrées (Résultat, Trésorerie, Budget & prévisions, Paramètres comptables) ; masquer l'espace personnel si aucune fiche salarié reliée. Complexité S/M.

### UX-007 — Violations d'accessibilité sur mobile non couvertes par le test officiel
- Gravité : 🟢 P3
- `scrollable-region-focusable` (serious) sur `/haccp`, `/service/caisse`, `/planning` en 390 px ; `/planning` : 20 cibles tactiles < 32 px (TESTÉ `a11y-mobile.log`). `tests/e2e/a11y.mjs` ne teste que l'ordinateur et le propriétaire. Solution : `tabindex=0` + `aria-label` sur les conteneurs défilants ; ajouter le format téléphone et les rôles terrain au test. Complexité S.

### UX-008 — Vocabulaire et libellés
- Gravité : 🟢 P3
- Rôle « Cuisine (HACCP seulement) » alors qu'il a aussi tâches, pannes, cahier de liaison, borne (`permissions.ts:20`). Anglicismes : « Menu engineering », « Shifts prédéfinis », « Check-lists ». Page `/decouvrir` a pour titre le slogan. « Donnée manquante » utilisé pour un serveur qui n'a simplement pas le droit de voir les montants (`waiter-closings.ts:145`, TESTÉ `m_service_caisse.png`) → devrait être « non visible avec votre rôle ». Aucune faute d'orthographe relevée dans les 215 titres de page (TESTÉ, liste `crawl*.log`) ; mélange « e-mail » (186) / « email » (176) dans le code, mais les occurrences visibles vérifiées sont « e-mail » (LU partiel).

### MET-011 — Pas de rôles métier fins (salle, cuisine, maintenance, marketing, paie)
- Gravité : 🟡 P2
- 12 rôles (`permissions.ts:6`) : aucun « maître d'hôtel », « barman », « réceptionnaire », « responsable maintenance », « marketing », « gestionnaire de paie externe ». Les accès personnalisés par membre existent (`effectivePermissions`) mais doivent être réglés un par un — ingérable sur 15 sites × 30 salariés. `staff` a `cash.count` par défaut (un plongeur peut ouvrir le comptage de caisse). Solution : modèles de rôle personnalisables au niveau organisation. Complexité M.

### MET-012 — Vue groupe : finance et avis seulement, rien d'opérationnel
- Gravité : 🟡 P2 · Président, DG, directeur des opérations, qualité
- `group-dashboard.ts` agrège résultat, avis, conformité, alertes (nombre) ; pas de taux de relevés HACCP faits, pannes bloquantes, incidents ouverts, effectif présent/absent, retards de pointage, heures vs budget par site (LU `src/lib/services/steering/group-dashboard.ts:1-11`). Tableau à 10+ colonnes déjà en défilement horizontal à 1440 px avec 2 sites (TESTÉ `owner_groupe.png`, K-306). Pour 15 restaurants : SUPPOSÉ lisible en tableau, mais sans classement « sites à risque aujourd'hui ». Solution : onglet « Exploitation du jour » par site (feu tricolore). Complexité M.

### MET-013 — Feuille de caisse / écart de caisse : pas d'alerte
- Gravité : 🟢 P3 (dépend de Cashpad)
- Le comptage existe (`/service/caisse`, à l'aveugle) mais aucune situation d'alerte « écart de caisse » dans `alerts.ts` ni déclencheur d'automatisation (LU `src/lib/automations/rules.ts:19-46`). À ajouter quand les ventes caisse seront reliées.

---

## 4. Simulation d'une journée (démo 2 établissements) — existe-t-il un parcours ?

| Événement | Parcours | Alerte / qui est prévenu | Preuve conservée | Niveau |
|---|---|---|---|---|
| Absence imprévue | Planning › absence (remplace le shift) | Salarié notifié si semaine republiée (catégorie planning) ; pas de suggestion de remplaçant (MET-006) | Audit `shift.delete`/absence | LU |
| Retard | Pointeuse (écart planning) | Automatisation « retard » si règle créée, ≤ 15 min | Pointage horodaté, photo/signature borne | LU |
| Remplacement | Manuel (déplacer/copier shift) | Planning republié → notification | Audit, PDF publié (1 version, K-255) | LU |
| Livraison + produit non conforme | HACCP › Contrôler une livraison : non-conformité ⇒ action obligatoire, décision « refusée/réserves » ; lot non créé | Alerte « écart de réception » ; automatisation → brouillon de demande d'avoir | Contrôle horodaté, lignes, photo BL | LU (`haccp.ts:301-325`) |
| Rupture d'un plat | Aucun (cahier de liaison) | — | — | LU (MET-009) |
| Frigo en panne + T° non conforme | Relevé (action obligatoire) + Signaler une panne (séparé) | Panne : notification immédiate ✔ ; T° : aucune (MET-004) | Relevé non modifiable, panne | TESTÉ |
| Nettoyage oublié | Plan de nettoyage | Alerte « nettoyage en retard » + action corrective `nettoyage_manquant` | Horodatage, photo si exigée | LU |
| Erreur de pointage | Pointeuse › correction avec motif (`clock.manage`) | — | Motif tracé | LU |
| Modification de planning | Planning (marqueur « modifié depuis publication ») | Notification au salarié à la republication | 1 PDF publié/semaine | LU |
| Briefing 11 h 45 | Aucun | — | — | LU (MET-009) |
| CA avant midi / flash 16 h | Aucun (Cashpad non relié, rapports « veille ») | — | — | LU/TESTÉ (MET-008) |
| Feuille de caisse | Service › Caisse (comptage, clôture serveurs) | Pas d'alerte d'écart | Comptage horodaté | TESTÉ (affichage) |
| Affluence | Réservations › Service en direct, liste d'attente | Notification réservation en ligne | — | LU |
| Avis négatif | Réputation (règles de réponse) | Automatisation « avis_negatif » | Historique | LU |
| Incident salle | Service › Incidents (photo, mesures, clôture) | **Aucune** (MET-003) | Registre non supprimable | TESTÉ |
| Accident du travail | Même registre + texte d'avertissement | **Aucune** (MET-003) | Registre | TESTÉ |
| Panne matériel | Signaler une panne (2 gestes) | Notification immédiate responsables ✔ ; devis à valider | Panne, devis, coûts | TESTÉ |
| Écart de caisse | Comptage | Aucune alerte (MET-013) | Comptage | LU |
| Débrief de fermeture | Rapport de fermeture (PDF, envoi programmé veille) | E-mail programmé | PDF | TESTÉ |
| Validation HACCP réelle | Dossier PDF scellé, suivi par jour | — | Empreinte du PDF (K-305) | LU |
| Masse salariale réelle vs prévue | Finance › Masse salariale (estimation) ; alerte seuil % CA | Alerte « masse salariale » | — ; « réelle » = charges Pennylane | TESTÉ (alerte) |
| Rapport de direction | Rapports programmés, résumé groupe e-mail/SMS simulé | E-mail | PDF | LU |
| Hors connexion | File HACCP températures seulement ; rien d'autre hors ligne | — | — | TESTÉ (MET-005) |
| Données manquantes | « Donnée manquante » systématique | — | — | TESTÉ |
| Synchro échouée | Journal de synchronisation, notification « boîte mail en échec » | in-app | `integration_sync_runs` | LU |
| Deux utilisateurs simultanés | Relevés : doublons acceptés ; planning : dernier gagne | — | Audit before/after | TESTÉ/LU (MET-007) |

---

## 5. Profils : ce qu'ils voient, ce qui manque, ce qu'ils ne devraient pas voir

Rôles réels testés et correspondance (TESTÉ `roles.json`).

| Profil | Rôle utilisé | Atterrissage / menu | Trop | Manque | Clics tâches clés |
|---|---|---|---|---|---|
| Président 15 sites, DG | owner/director | `/` « Centre de commande », 54 entrées | Mon planning, Pointer, 13 entrées Finance | Vue exploitation groupe du jour (MET-012), top 3 sites à risque | CA groupe : 1 (Groupe) ; alertes : 1 |
| DAF | accountant/controller | `/`, 54 entrées dont 9–12 refusées | Réservations, Studio, Réseaux sociaux… | Onglets mobiles finance | Masse salariale : 1 |
| RH / gestionnaire de paie | rh | `/moi`, 12 entrées, **aucune RH** | HACCP (refusé), Mon service | Tout le module RH dans le menu (MET-001) | Planning/paie : URL à taper |
| Achats / réceptionnaire / resp. stock | purchasing | `/moi`, 12 entrées, **aucun achat** | Mon service | Achats, Stocks (MET-001) | Commande : URL à taper |
| Maintenance | aucun rôle (chef/manager) | — | — | Rôle dédié (MET-011) | Panne : 2 |
| Marketing | aucun rôle | — | — | Rôle dédié ; module Marketing masqué | — |
| Expert-comptable | accountant | finances + RH sensibles (`team.sensitive`) | Données de santé/IBAN salariés via `team.sensitive` (à questionner) | — | — |
| Directeur de restaurant | director/manager | 54 entrées, 1–5 refusées | — | Briefing, flash midi | Incident : 3 |
| Maître d'hôtel, chef de rang, serveur, runner, barman, hôte | staff | `/moi` : planning, pointer, service, messages | Comptage de caisse pour tous (`cash.count`) | Briefing, plats épuisés, réservations du service, allergies du jour | Pointer : 1 ; incident : 3 |
| Nouvel embauché, extra | staff | idem ; planning vide si non publié | — | Parcours d'intégration côté salarié (existe côté RH `/equipe/integration`) | — |
| Chef, second | chef | `/`, 54 entrées, **28 refusées** | Toute la finance | Food cost sur l'accueil, HACCP du jour sur l'accueil (UX-003) | Relevés : 2 ; réception : 2 |
| Commis, pâtissier, plongeur | cuisine (compte partagé) | `/haccp`, 9 entrées, onglets cuisine | — | Son propre planning (le rôle cuisine n'a pas `self.view`) | Relevé : 2 ; panne : 2 |

---

## 6. Concurrence (fonctionnel)

Sources lues : [Skello restauration](https://www.skello.io/activite/restauration) · [Combo restauration traditionnelle](https://combohr.com/fr/secteur/restauration-traditionnelle) · [Traqfood features](https://www.traqfood.com/en/features/features) · [Inpulse](https://www.inpulse.ai/en) · [Yokitup (La Fabrique du Net)](https://www.lafabriquedunet.fr/logiciel/yokitup) · [MAPAL operations](https://mapal-os.com/en/solutions/restaurant-operations-software) · [Zenchef guest profiles](https://www.zenchef.com/solution/guest-profiles-restaurant). Non lus en détail (résultats de recherche seulement, donc SUPPOSÉ) : SafetyCulture (l'URL testée redirige vers mitti.com), Lightspeed, Notion/Monday.

| Concurrent | Ce qu'il a et qu'ALTAIR n'a pas (ou moins bien) | Avantage ALTAIR |
|---|---|---|
| Skello / Combo (RH-planning) | Suggestion de remplaçant (Skello), application salarié mature, export paie vers logiciels de paie, DPAE (Combo), photo aléatoire au pointage (Combo), multi-sites salarié | Planning + coût + CA + HACCP + paie dans un même outil ; alertes HCR comparables |
| Traqfood (HACCP) | Alertes SMS/e-mail sur T° hors plage des sondes, impression étiquettes sur imprimante connectée | Plus large (réceptions liées aux commandes, rappels RappelConso, nuisibles, dossier scellé), mais **pas d'alerte immédiate sur relevé manuel** (MET-004) |
| Inpulse / Yokitup (stocks-achats) | Prévision IA des ventes et commandes, 60+ intégrations caisse, EDI fournisseurs, appli mobile hors ligne, labo/cuisine centrale | Lien direct avec Pennylane, HACCP réception, coût de revient ; prévision simple (CA moyen même jour, K-299) |
| MAPAL | E-learning / formation, enquêtes d'engagement, playbooks multi-sites | Gestion financière et HACCP intégrées |
| Zenchef | CRM, SMS de rappel, paiement/empreinte anti no-show, avis authentifiés | Réservations + plan de salle + clients + devis + réputation internes |
| SafetyCulture / Notion / Monday (SUPPOSÉ) | Check-lists et audits libres, hors ligne natif | Spécifique HCR, données chiffrées |

Différenciation réelle : **un seul outil reliant planning ↔ ventes ↔ coûts ↔ HACCP ↔ maintenance ↔ conformité, avec la règle « Donnée manquante plutôt qu'un chiffre inventé »** — rare. Faiblesses vs spécialistes : profondeur mobile/hors ligne, intégrations caisse (Cashpad seul prévu), prévision, ergonomie par rôle.

---

## 7. Fonctionnalités : opérationnelles / partielles / manquantes / redondantes

- **Opérationnelles (testées ou vues fonctionner)** : relevés de température (dont hors ligne « vrai »), signalement de panne + notification, registre des incidents (sans alerte), planning avec contrôles HCR, préparation de paie (page), rapport de fermeture, centre d'alertes, tableau de bord groupe (finance), espace salarié, compte cuisine, comptage de caisse (saisie), 215 pages chargeant sans erreur.
- **Partielles** : hors ligne (températures seulement, pas de cache de page, perte si « faux en ligne »), notifications (pannes/planning/absences oui ; incidents, T° non, écarts de caisse non), fiches techniques/stocks/pertes (présents, non démontrables avec la démo), vue groupe (pas d'opérationnel), accueil par fonction (non appliqué), marketing (module masqué, réseaux sociaux en attente d'API).
- **Manquantes** : menu par droits, rôles métier fins, remplacement d'absent, briefing, plat épuisé, flash intrajournalier (Cashpad), alerte accident/incident grave, alerte écart de caisse, verrou d'édition concurrente.
- **Redondantes / inutiles** : 4 vues d'historique HACCP ; deux pages « Relevés de température » ; 13 entrées Finance ; espace personnel (Mon planning/Pointer) chez le propriétaire ; pages de modules masqués toujours actives (`/intelligence`, `/marketing`, `/taches`).

---

## 8. Notes /100 (éléments vérifiables)

| Domaine | Note | Justification courte |
|---|---|---|
| Direction générale | 62 | Accueil riche et honnête (sources, statut) ; période par défaut trompeuse en début de mois (UX-002) ; 54 entrées ; pas de flash intrajournalier |
| Gestion multi-établissements | 55 | Groupe finance/avis/conformité ; rien d'opérationnel par site (MET-012) ; démo à 2 sites seulement ; rôles par site OK (filtrage panne testé) |
| Exploitation | 55 | Service du jour, liaison, incidents, pannes ; pas de briefing, pas de rupture, incidents sans alerte |
| Salle | 48 | Réservations, plan de salle, clients ; serveur sans réservations/allergies du service ; caisse dépendante de Cashpad |
| Cuisine | 60 | HACCP terrain excellent ; chef noyé dans la finance et privé du food cost ; démo sans fiches |
| Ressources humaines | 50 | Fonctions très complètes (DPAE, entretiens, formations, recrutement) mais **rôle RH sans menu** (MET-001) |
| Planning | 65 | HCR, budget heures/CA, publication, proposition ; pas de remplaçant ; dernier qui écrit gagne |
| Paie (fonctionnel) | 58 | Préparation et export CSV sérieux ; pas de connecteur logiciel de paie vérifié ; pas d'accès menu pour la RH |
| Hygiène | 72 | Couverture la plus complète du produit ; manque alerte immédiate et file locale en cas d'échec réseau (MET-004/005) |
| Maintenance | 68 | Panne en 2 gestes, notification testée, devis à valider, coûts ; pas de lien relevé→panne ; pas de rôle maintenance |
| Stocks | 55 | Inventaires, pertes, DLC, transferts, seuils présents ; non démontrables (démo quasi vide) ; achats/stock invisibles du rôle Achats |
| Achats | 55 | Commandes, commandes du jour, groupées, demandes de prix, avoirs, comparatif ; rôle Achats sans menu |
| Marketing | 42 | Module masqué, réseaux sociaux en attente d'API, pas de rôle marketing ; réputation et référencement partiels |
| Expérience utilisateur | 58 | Design soigné, cohérent, accessible sur ordinateur, sans débordement mobile ; mais navigation non filtrée par droits (28/54 refus pour le chef), RH/Achats bloqués, onglets mobiles uniformes, sous-menus surchargés |

---

## 9. Réponses aux questions de verdict (périmètre métier/UX)

- **Prêt pour un groupe de 15 restaurants ?** Non en l'état pour un déploiement multi-rôles : MET-001 (RH/Achats inutilisables) et MET-002 (menu non filtré) doivent être corrigés d'abord (complexité S). Utilisable en pilote avec des comptes direction/directeur/cuisine/salarié.
- **Un plongeur a-t-il l'interface d'un DAF ?** Non s'il a le compte « Cuisine » ou « Salarié » (menus de 9–12 entrées, testé). **Oui pour un chef de cuisine** (54 entrées, 28 refusées).
- **Le terrain peut-il travailler sans papier ?** Pour les températures, réceptions, nettoyage, pannes : oui (2 gestes) — à condition de corriger la perte de saisie en réseau dégradé (MET-005).
- **La direction est-elle prévenue des événements graves ?** Panne : oui (testé). Accident, incident grave, température non conforme : non (testé), sauf règle d'automatisation créée à la main et au passage du planificateur.

## 10. Recommandations par profil (priorisées)
1. **Tous** : menu et onglets calculés depuis les permissions (MET-001/002, UX-004) — 1er correctif.
2. **RH/paie** : entrée « Équipe » complète dans le menu ; rôle « gestionnaire de paie externe » (lecture préparation paie + export).
3. **Chef** : accueil cuisine (HACCP du jour, DLC, réceptions attendues, food cost théorique), bouton « plat épuisé ».
4. **Cuisinier/plongeur** : file locale sur tout échec réseau + cache de la tournée ; planning personnel pour le compte cuisine (badge personnel).
5. **Directeur** : notifications incidents graves/accidents et T° hors plage ; briefing de service ; « trouver un remplaçant ».
6. **Président/DG** : onglet groupe « exploitation du jour » ; période par défaut sur jours clos ; regroupement Finance.
7. **Démo** : enrichir `src/lib/demo/build.ts` (fiches, pertes, lots, semaine publiée, tickets cohérents) avant toute présentation commerciale.
8. **Qualité** : ajouter au test a11y le format téléphone et les rôles terrain ; e2e « aucun lien de menu vers /acces-refuse » pour les 12 rôles.
