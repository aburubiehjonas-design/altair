# Audit ALTAIR v0.177.0 — Volet FINANCE (préfixe FIN)

Auditeur : agent « finance » (regard expert-comptable / contrôleur de gestion HCR). Date : 01/12/2026. Dépôt en lecture seule.

## 0. Méthode et preuves

- **Lecture** : `src/lib/finance/*` (moteur), `src/lib/services/{reporting,profit,pre-bilan,payroll,payroll-cost,expenses,purchases,planning,team,cash-position,group-dashboard,menu-engineering,fixed-assets}.ts`, `src/lib/pennylane/categories.ts`, `src/lib/team/{payroll,salary,leave,day-hours}.ts`, `src/lib/group/*`, `src/lib/investments/rules.ts`, `src/lib/finance/strategy.ts`, migrations `drizzle/0001…0007` (déclencheurs d'immuabilité), `FINANCIAL_RULES.md`, `KNOWN_ISSUES.md`.
- **Tests existants exécutés (TESTÉ)** :
  `pnpm vitest run tests/unit/{money,vat,allocation,operating-result,cost-of-goods,double-count,profit,payroll-cost,payroll-rules,payroll-tracking,dish-profit,group-consolidation,exact-sum,shift-cost,investment-rules,strategy,forecast,budget-growth,pennylane-categories,valuation,intercompany,explain,fee-estimates,leave,minimum-wage,report-period,bank-rules,stock}.test.ts` → **28 fichiers, 214 tests, tous verts** (8,3 s).
- **Simulations écrites par l'audit (TESTÉ)**, sur une base dédiée `altair_audit_finance_test` (créée par `createdb`, migrée par le helper de test) :
  - `scratchpad/audit/finance/sim.test.ts` (intégration : services réels, base réelle) → sorties dans `scratchpad/audit/finance/sim.out` ;
  - `scratchpad/audit/finance/pure.test.ts` (moteur pur, sans base) → `scratchpad/audit/finance/pure.out`.
  - Le runner n'acceptant que `tests/**`, chaque fichier a été **copié temporairement** sous `tests/integration/zz-audit-finance-sim.test.ts` / `tests/unit/zz-audit-finance-pure.test.ts`, exécuté, puis **supprimé immédiatement** (vérifié : `ls tests/... | grep -c zz` → 0). Commande type : `TEST_DATABASE_URL=postgres://altair:audit-local@127.0.0.1:5432/altair_audit_finance_test pnpm vitest run tests/integration/zz-audit-finance-sim.test.ts`.
- Recherche de flottants : `grep -rnE "parseFloat\(|Number\(|\* ?1\.2\b|/ ?100\b|toFixed\(|Math\.round"` sur les chemins financiers, puis `Number(...)` appliqué à des montants dans `src/lib` et `src/app`.

## 1. Périmètre

**Couvert** : représentation et arrondis (Money/Decimal), TVA, résultat opérationnel estimé, coût des marchandises, double comptage, masse salariale estimée (résultat), suivi prévu/réel, préparation de paie (majorations HCR), conversions mensuel ⇄ horaire, congés (lecture), charges récurrentes et prorata, Pennylane (rangement des factures fournisseurs), bénéfice avant/après IS, pré-bilan, seuil de rentabilité, simulations d'investissement/stratégie, consolidation groupe, historisation (contrats, shifts, factures, paramètres), affichage `Figure`.

**Non couvert / partiellement** : pages React une à une (seuls `components/finance/figure.tsx` et `finance/pre-bilan/page.tsx` lus) ; menu engineering et stock théorique (survol) ; rapprochements bancaires détaillés (`bank/cash-rules.ts` survolé) ; `sales-csv-v2` (import) non relu ; aucune donnée Pennylane réelle (format v2 supposé par le code, non vérifié ici) ; Cashpad non connecté (hors sujet). Aucun appel à la production.

## 2. Constats positifs (vérifiés)

1. **Aucun flottant dans le moteur** (LU + TESTÉ) : `toDecimal` refuse tout `number` non entier (`src/lib/finance/decimal.ts:42-47`), Decimal cloné à 40 chiffres, arrondi demi-haut symétrique ; `Money.of(0.1)` lève une erreur (test `money.test.ts`). Les `Number(...)` trouvés dans `src/lib`/`src/app` portent sur des compteurs, heures ou affichages (ex. `ventes/analyse/page.tsx:95` pour une intensité de couleur), jamais sur un montant agrégé. `ExactSum` (BigInt à 10⁻⁴) donne le même total que `Money.sum` (test).
2. **TVA correcte** (LU + TESTÉ) : TTC→HT avec TTC encaissé intangible, HT+TVA=TTC garanti, taux limités à 20/10/5,5/2,1/0 % (`vat.ts`), usages corrects (10 % sur place et boissons sans alcool, 20 % alcool). Contrainte SQL `amount_ttc = amount_ht + vat_amount`.
3. **Traçabilité exemplaire** : chaque indicateur est une `Figure` (formule, sources, période, statut, fiabilité, justificatifs, avertissements) ; le résultat est **toujours « estimé »** ; « Donnée manquante » sans ventes ; cartes avec badge de statut (`components/finance/figure.tsx`), `FigureInline` affiche « Donnée manquante ».
4. **Immuabilité des pièces** (LU) : déclencheurs SQL sur `sales_entries` (UPDATE interdit), `expense_entries` (montants/périodes/catégorie), `purchase_invoice_lines` et montants/dates des factures, inventaires validés figés, journal d'audit en ajout seul (`drizzle/0001`, `0003`, `0004`). Annulation d'import de ventes avec motif obligatoire (`services/sales.ts:181`).
5. **Paramètres de paie versionnés** par date d'effet (`payroll_parameters.effective_from`, `chargeRateAt`), **aucune valeur par défaut** du coefficient patronal, mention « à valider par l'expert-comptable », audit avant/après.
6. **Majorations HCR justes** : 36e-39e +10 %, 40e-43e +20 %, 44e+ +50 % (`team/payroll.ts:21-27`) ; mensualisation 39 h = 170,73 h, 42 h = 186,33 h (`team/salary.ts`) ; temps partiel +10 %/+25 % dans le suivi prévu/réel (`shift-cost.ts`). Congés : acquisition 2,5 j ouvrables, période 1/06-31/05, maladie non pro 2 j/mois (loi 2024-364) — cohérent.
7. **Pas de confusion capital/intérêts dans le résultat** : aucune catégorie « emprunt » dans le résultat ; Pennylane range « emprunt / remboursement / capital » en « ignorer » (`pennylane/categories.ts:75`) ; opérations bancaires jamais ajoutées au résultat (FIN-PENNY-003) ; tableau d'amortissement d'emprunt qui sépare intérêts et capital, dernière échéance ajustée au centime (`investments/rules.ts:60-79`, TESTÉ par `investment-rules.test.ts`). Le test « double-count » (`tests/unit/double-count.test.ts`, 10 cas) porte sur charge saisie ↔ facture d'achat et est correct.
8. **Prorata et récurrences** (TESTÉ par simulation) : énergie trimestrielle 900 € → octobre 303,26 € (= 900 × 31/92) ; loyer mensuel 3 000 € → dimanche 96,77 € (1/31).
9. **Cohérence jour/semaine/mois** (TESTÉ, (d) ci-dessous) : écart de quelques centimes seulement, documenté (arrondi par tranche).

## 3. Simulations demandées — ce qui se passe réellement (TESTÉ, `sim.out`)

| Cas | Scénario | Résultat observé |
|---|---|---|
| (a) | Eva, CDI 35 h à 12 €/h, semaine 05-11/10 validée. Le 01/12, avenant à 14 €/h **daté du 01/10** | Brut semaine 420,00 → **490,00** ; chargé 596,40 → 695,80 ; résultat 5 657,70 → 5 558,30. Accepté sans contrôle de date, **sans motif** (audit `contract.amend` : avant/après présents, aucun champ motif), aucun avertissement « période passée recalculée ». |
| (b) | Correction d'un shift validé du 05/10 (dévalidation puis 10h-20h) ; modification des horaires planifiés d'un shift validé ; suppression d'un shift validé | Recalcul immédiat du passé (490 → 532) ; `updateShift` sur shift validé **accepté** ; `deleteShift` sur shift validé **accepté** → heures réelles perdues (532 → 434). Aucun motif exigé. |
| (c) | Facture fournisseur de 4 000 € HT datée du 15/09, saisie le 01/12 | Résultat de septembre 26 706,52 → **22 706,52** sans verrou, sans avertissement, sans trace dans le rapport de septembre. |
| (d) | Octobre : Σ jours / Σ semaines / mois | Avant impôt : 27 080,36 / 27 080,45 / 27 080,46 ; impôt : 6 409,11 / 6 409,15 / 6 409,16 ; « autres charges » 3 303,36 / 3 303,27 / 3 303,26. Écarts ≤ 0,10 € (arrondi par tranche, documenté FIN-PROFIT-001). |
| conso | Salarié planifié en A (semaine publiée), muté en B et pointé en B le même jour | Masse chargée A seul = 168,00 ; B seul = 168,00 ; **groupe A+B = 168,00** → Σ établissements (336) ≠ groupe (168). |

## 4. Anomalies

### FIN-001 — Une seule facture d'achat ALTAIR efface silencieusement toutes les factures Pennylane du même poste
- Gravité : 🔴 P0 (dès que Pennylane est relié)
- Module : Finance › Résultat / Bénéfice / Pré-bilan · Profils : propriétaire, comptable, directeur
- Description : `pennylaneChargeLines` écarte toute facture Pennylane d'un poste dès que l'établissement a **au moins une** facture d'achat ALTAIR de ce poste dans la fenêtre lue (clé `établissement|catégorie`), motif `altair_purchases`. Ce motif n'est **jamais** remonté dans les avertissements (`pennylaneWarnings` ne traite que uncategorized/unmapped/no_category/no_ht/payroll).
- Reproduction : 3 factures Pennylane « Food » de 3 000 € HT en février + 1 facture ALTAIR « food » de 50 € (bon de livraison du boulanger saisi par OCR).
- Comportement actuel : coût des marchandises = **50,00 €** au lieu de 9 050 € ; aucun avertissement (seul « Estimation de gestion… »). Food cost, marge brute, bénéfice, IS et pré-bilan surestimés de 9 000 €.
- Attendu : ne dédoublonner que les **mêmes pièces** (fournisseur + numéro + montant), ou n'écarter Pennylane que pour les jours/pièces effectivement couverts ; afficher le montant écarté et son motif.
- Fichiers : `src/lib/pennylane/categories.ts:200-203`, `src/lib/services/steering/reporting.ts:127-133,182-197`.
- Preuve : **TESTÉ** (`pure.out` : « food février — Pennylane seul : 9000.00 | + 1 facture ALTAIR de 50 € : 50.00 »).
- Impact : résultat faux de plusieurs milliers d'euros par mois, sans signal. Même mécanisme pour les commissions de plateforme estimées : une facture d'achat du poste neutralise l'estimation **du mois entier** (`reporting.ts:156-160`, `monthOf(p.date)`), alors qu'Uber Eats/Deliveroo facturent à la semaine (LU, SUPPOSÉ pour la fréquence de facturation).
- Solution : rapprochement pièce à pièce (numéro, fournisseur, HT) ; sinon somme des deux sources avec signalement des doublons probables (comme FIN-RESULT-002). Complexité M. Dépendances : format Pennylane réel (K-074). Tests : facture ALTAIR partielle + Pennylane complet → total = Pennylane ; même pièce dans les deux → une seule fois.

### FIN-002 — Facture Pennylane non mensuelle (trimestrielle) + charge saisie mensuelle : double comptage
- Gravité : 🟠 P1
- Module : Finance › Résultat · Profils : propriétaire, comptable
- Description : une facture Pennylane hors marchandises est imputée sur **le mois civil de sa date**, et ne remplace la charge saisie que si les périodes se chevauchent (`replacedByPennylane`). Un loyer trimestriel facturé en janvier remplace la saisie de janvier seulement ; février et mars gardent la saisie.
- Reproduction : loyer saisi récurrent 3 000 €/mois + facture Pennylane « Loyers » 9 000 € HT du 05/01 (T1).
- Actuel : janvier 9 000 ; février 3 000 ; mars 3 000 ; **T1 = 15 000 € au lieu de 9 000 €**.
- Attendu : 9 000 € sur le trimestre (3 000 par mois).
- Fichiers : `src/lib/pennylane/categories.ts:150-154,204-218`.
- Preuve : **TESTÉ** (`pure.out`, lignes « loyer … »).
- Impact : double comptage de 6 000 € par trimestre ; mois de facture fortement dégradé.
- Solution : période de service lue dans Pennylane (dates de début/fin si exposées) ou paramètre « périodicité » par catégorie/fournisseur ; remplacement de la saisie sur toute la période couverte par la pièce. Complexité M. Tests : trimestriel, annuel, mensuel.

### FIN-003 — Charges annuelles Pennylane (assurance, CFE, contrats annuels) concentrées sur un mois
- Gravité : 🟠 P1
- Description : même règle `monthOf(inv.date)` : une assurance annuelle de 6 000 € HT facturée le 10/01 pèse 6 000 € en janvier et 0 en février.
- Preuve : **TESTÉ** (`pure.out` : « assurance annuelle 2026-01-01 : 6000.00 / 2026-02-01 : absente ») ; LU `categories.ts:150-154,213`.
- Impact : bénéfices mensuels et comparaisons N-1 incohérents (CFE de décembre, assurance de janvier), alertes masse salariale/CA et objectifs faussés ; en plus « assurance » sera signalée manquante les autres mois.
- Solution : étalement paramétrable (mensuel/trimestriel/annuel) par catégorie ou par pièce, comme les charges récurrentes (FIN-ALLOC-003). Complexité M.

### FIN-004 — Aucun verrouillage de période : le passé change silencieusement (facture tardive, avenant rétroactif, correction d'heures)
- Gravité : 🟠 P1
- Module : Finance, Équipe, Achats · Profils : propriétaire, comptable, gérant
- Description : il n'existe ni clôture de période, ni instantané (snapshot) des résultats publiés, ni avertissement « ce mois a déjà été consulté/exporté ». Toute écriture datée dans le passé (facture, avoir, charge, avenant de contrat, validation/dévalidation de shift, pointage manuel) recalcule rétroactivement résultat, masse salariale, IS et pré-bilan.
- Reproduction / Actuel : voir §3 (a), (b), (c) — septembre perd 4 000 € le 01/12 sans trace côté rapport ; la semaine du 05/10 coûte 70 € de plus après un avenant rétroactif ; la préparation de paie d'octobre change après export.
- Attendu (contrôle de gestion) : clôture mensuelle (verrou ou au minimum « écritures postérieures à la clôture » listées et chiffrées), instantané des chiffres communiqués, motif obligatoire pour toute écriture dans une période close, recalcul rétroactif **explicite** (« ce changement modifie septembre de −4 000 € »).
- Fichiers : absence de table de clôture dans `src/lib/db/schema.ts` ; `services/purchases.ts:176` (aucun contrôle de date), `services/team.ts:176-201` (avenant sans borne de date ni motif), `services/planning.ts:88-145,417-444`.
- Preuve : **TESTÉ** (`sim.out` a, b, c) + **LU**.
- Impact : chiffres communiqués au banquier, à l'associé ou au cabinet non reproductibles ; litiges de paie possibles.
- Solution : table `period_closes` (établissement, mois, clos par, date) ; refus ou motif + audit spécifique au-delà ; instantané JSON des `Figure` principales à la clôture ; bandeau « N écritures postérieures à la clôture ». Complexité L. Tests : écriture dans un mois clos refusée/tracée ; instantané inchangé.

### FIN-005 — Un shift validé (heures réelles de paie) peut être modifié ou supprimé sans dévalidation ni motif
- Gravité : 🟠 P1
- Module : Planning / Pointeuse › Paie · Profils : gérant, RH
- Description : `moveShift` refuse un shift validé, mais `deleteShift` et `updateShift` ne le vérifient pas ; `deleteShifts` (en masse) protège les validés, `deleteShift` (unitaire) non. `unvalidateShift` n'exige aucun motif.
- Preuve : **TESTÉ** (`sim.out` b : « updateShift sur shift VALIDÉ : accepté » ; « deleteShift sur shift VALIDÉ du 07/10 : accepté → brut 434.00 ») ; **LU** `services/planning.ts:88-110,436-444`.
- Impact : heures payées qui disparaissent du résultat et de la préparation de paie ; incohérence avec la règle déjà appliquée à `moveShift`/`deleteShifts`.
- Solution : refuser modification/suppression d'un shift validé (dévalider d'abord) ; motif obligatoire pour dévalider ; audit dédié. Complexité S. Tests : `deleteShift`/`updateShift` sur validé → erreur.

### FIN-006 — Σ des établissements ≠ total groupe pour la masse salariale (mutation le même jour)
- Gravité : 🟡 P2
- Module : Groupe, Finance › Résultat · Profils : propriétaire multi-sites
- Description : la règle « heures réelles d'un salarié dans un établissement priment sur ses heures seulement planifiées ailleurs le même jour » n'est appliquée qu'entre les établissements **chargés dans la requête** (`real` calculé sur `chosen`). Vu seul, l'établissement d'origine compte encore les heures planifiées.
- Preuve : **TESTÉ** (`sim.out` : « chargé A 168.00 B 168.00 groupe A+B 168.00 ») ; LU `services/payroll-cost.ts:37-89`.
- Impact : le tableau groupe affiche des lignes par site dont la somme dépasse le total ; labor cost du site d'origine surestimé.
- Solution : charger les heures réelles du salarié tous établissements confondus (organisation) pour décider, puis filtrer. Complexité S. Test : Σ sites = groupe.

### FIN-007 — Prime cost affiché « 0,00 % » (ou partiel) quand les composantes manquent, sans avertissement
- Gravité : 🟠 P1 (règle CLAUDE.md « jamais 0 pour une donnée absente »)
- Description : `mkRatio(…,"prime",…)` calcule toujours la valeur dès qu'il y a des ventes ; aucune vérification que food, beverage et payroll existent ; tableau d'avertissements vide pour « prime ».
- Preuve : **TESTÉ** — ventes sans aucune charge : `{"value":"0.00","status":"estimated","reliability":"low","warnings":[]}` ; seulement « food » : prime cost 30,00 % alors que labor cost est « Donnée manquante » (`pure.out`). LU `finance/operating-result.ts:239-258`.
- Impact : un prime cost artificiellement bas (indicateur clé HCR, repère 65 %) rassure à tort.
- Solution : prime cost = « Donnée manquante » si payroll manque ou si ni food ni beverage ; fiabilité faible + avertissement « composante manquante » sinon. Complexité S. Idem `operatingMargin` dont `warnings: []` alors qu'elle affiche 100 % sans charges.

### FIN-008 — Achats d'équipement (immobilisations) passés intégralement en charge du jour, dotations absentes
- Gravité : 🟠 P1
- Module : Finance › Résultat/Bénéfice/Pré-bilan, Administration › Immobilisations
- Description : toute ligne de facture d'achat hors food/beverage devient une charge à la date de facture (`cost-of-goods.ts:171-177`), y compris un four à 10 000 € que le registre des immobilisations propose ensuite d'inscrire (`services/fixed-assets.ts:1-8`, seuil 500 € HT). Aucune exclusion des factures immobilisées ; les dotations calculées par le registre n'entrent pas dans le résultat.
- Preuve : **LU** (aucune référence à `fixed_assets` dans `reporting.ts`/`expenses.ts`/`cost-of-goods.ts`, vérifié par `grep`).
- Impact : mois d'achat effondré, autres mois surestimés ; « Résultat net estimé (compte 12) » du pré-bilan faux dans les deux sens.
- Solution : exclure du résultat les factures rattachées à une immobilisation et injecter la dotation mensuelle (ligne « Dotations aux amortissements estimées », statut estimé). Complexité M. Dépendances : K-276.

### FIN-009 — « Bénéfice après impôt » / « Résultat net (compte 12) » sans intérêts ni dotations, IS appliqué même à une société non soumise
- Gravité : 🟠 P1 (présentation)
- Description : le bénéfice est en réalité un **excédent d'exploitation proche de l'EBE** (hors intérêts d'emprunt, dotations, exceptionnel — mention en avertissement), mais il est libellé « Bénéfice avant/après impôt » et, dans le pré-bilan, « Résultat net estimé » rattaché au compte **12**. L'IS est calculé dessus avec les taux par défaut 15 %/25 % même si la société a déclaré `corporateTax: false` (IR) dans son calendrier fiscal (`companies.calendar_settings`), qui n'est pas lu par `services/profit.ts`. L'exercice est supposé civil alors que `fiscalYearEndMonth` existe (K-250).
- Preuve : **LU** `finance/profit.ts:170`, `services/pre-bilan.ts:52-61`, `grep calendarSettings` → seuls `admin-calendar.ts` et `fixed-assets.ts` le lisent.
- Impact : un restaurant endetté (intérêts) et équipé (dotations) voit un bénéfice net et un IS surestimés ; une EI/EURL à l'IR voit un IS fictif.
- Solution : renommer (« Résultat d'exploitation estimé avant dotations ») tant que dotations/intérêts ne sont pas injectés ; lire `corporateTax` (pas d'IS si false) et `fiscalYearEndMonth` ; injecter les intérêts du tableau d'emprunt et les dotations du registre. Complexité M.

### FIN-010 — Taux d'IS dépendant de la fenêtre affichée
- Gravité : 🟡 P2 (connu, K-246, mais impact chiffré)
- Description : taux effectif = IS du bénéfice de la période **annualisé**. Le même jour a un impôt différent selon qu'on regarde le jour, le mois ou l'année.
- Preuve : **TESTÉ** (`pure.out`) : 2 000 € sur 1 jour → 24,42 % ; 50 000 € sur l'année → 16,50 % ; octobre de la simulation → 23,67 %.
- Solution : taux issu du bénéfice de l'exercice en cours (réalisé + prévision) ou du dernier exercice ; afficher le taux réduit/normal retenu. Complexité S.

### FIN-011 — Masse salariale du résultat sous-estimée (majorations, congés payés, primes, repas) et coefficient unique
- Gravité : 🟠 P1 (connu K-107/K-239, mais sous-estimation structurelle ≈ 10 % ou plus)
- Description : le résultat valorise heures × taux du contrat × (1 + coefficient). Non inclus : majorations (alors qu'elles sont calculées pour le suivi prévu/réel), indemnités de congés payés (≈ 10 % de la rémunération : les jours de CP n'ont pas de shift, donc 0 €), primes et repas (pourtant saisis : `payroll_bonuses`, `shifts.meals`). Pour un mensualisé 39 h, le taux = mensuel ÷ 170,73 h puis × 39 h/semaine, soit 169 h/mois valorisées au lieu de 170,73 (−1 %) ; 42 h : −2,3 %. Coefficient patronal **unique par établissement** alors que la réduction générale rend le taux très variable (bas salaires vs cadres, apprentis, extras).
- Preuve : **LU** `finance/payroll-cost.ts:121` (`PAYROLL_NOT_INCLUDED`), `services/payroll-cost.ts:72-86`, `team/salary.ts`.
- Impact : labor cost et prime cost optimistes, bénéfice surestimé ; avertissement présent mais en 2e ligne.
- Solution : réutiliser `premiumSegments` dans le résultat, ajouter CP (provision 10 % ou jours de CP posés × taux), primes et repas ; coefficient par catégorie de contrat ; à terme import des bulletins (K-108). Complexité M.

### FIN-012 — Préparation de paie : heures complémentaires non ventilées 10 %/25 %, heures sup calculées par établissement
- Gravité : 🟡 P2
- Description : `splitWeek` renvoie un seul compteur `complementary` pour un temps partiel (ex. contrat 24 h, 30 h faites → 360 min, sans distinguer les 2 h 24 à +10 % des 3 h 36 à +25 %), alors que `shift-cost.ts` fait la distinction. La semaine est calculée sur les heures **de l'établissement** (`payrollMonth` filtre `establishmentId`) : un salarié qui travaille 20 h en A et 25 h en B n'a aucune heure sup dans aucun export. Les semaines sont rattachées au mois de leur lundi (le mois de paie ≠ le mois du résultat).
- Preuve : **TESTÉ** (`pure.out` : `splitWeek(30h, contrat 24h)` → `{"complementary":360,...}`) ; **LU** `team/payroll.ts:23-28`, `services/payroll.ts:41-43`.
- Impact : export cabinet incomplet → risque d'erreur de bulletin (le cabinet fait foi, mais l'aide est trompeuse).
- Solution : deux compteurs complémentaires ; agrégation hebdomadaire tous établissements de la même société. Complexité S/M.

### FIN-013 — Avenant de contrat : date d'effet libre dans le passé, sans motif ni alerte de recalcul
- Gravité : 🟡 P2
- Description : `addContract` n'impose ni borne (un avenant peut remonter de plusieurs mois) ni motif ; seul l'audit avant/après existe. Le changement de taux réécrit tous les coûts passés couverts (§3 a). Pas de visualisation « ancien taux / nouveau taux / impact ».
- Preuve : **TESTÉ** (`sim.out` a) ; LU `services/team.ts:176-201`.
- Solution : motif obligatoire si date d'effet < aujourd'hui, message « recalcule X semaines (+Y €) », lien avec la clôture (FIN-004). Complexité S.

### FIN-014 — Coût matière des plats vendus recalculé aux prix d'achat actuels
- Gravité : 🟡 P2
- Description : `menuEngineering` (base du bénéfice par plat) chiffre les fiches avec `recipeCostItemsUnchecked(ctx)` (prix connus aujourd'hui), même pour des ventes passées ; la version de fiche est datée, pas le prix.
- Preuve : **LU** `services/menu-engineering.ts:26-41`.
- Impact : marge par plat de juin modifiée par une hausse de prix de novembre ; comparaisons N-1 non reproductibles.
- Solution : prix à la date de vente (historique `priceHistory` existe) ou instantané à la clôture. Complexité M.

### FIN-015 — Seuil de rentabilité : commissions de plateformes et redevances classées en charges fixes
- Gravité : 🟡 P2
- Description : `VARIABLE_CATEGORIES = ["food","beverage","bank_fees"]` ; `platform_commissions` et `franchise_royalties` (pourcentage du CA par construction, cf. `fee-estimates.ts`) sont « fixes ». La masse salariale est entièrement fixe ici mais entièrement variable dans `budget-growth.ts` (K-248) : deux conventions contradictoires.
- Preuve : **LU** `finance/forecast.ts:31,250-257`.
- Impact : seuil de rentabilité surestimé pour un restaurant qui livre beaucoup ou franchisé. Solution : classer ces deux postes en variables ; part fixe du personnel paramétrable commune. Complexité S.

### FIN-016 — Charges « prévisionnelles » (forecast) mélangées au résultat réalisé
- Gravité : 🟢 P3
- Description : une charge saisie avec le statut `forecast` compte comme les autres dans le résultat « estimé » (seul le statut agrégé des charges devient « prévisionnel », le résultat reste « estimé »).
- Preuve : **TESTÉ** (`pure.out` : « charge forecast : 3000.00 forecast | résultat 7000.00 estimated »).
- Solution : afficher séparément la part prévisionnelle du résultat, ou statut du résultat = le plus faible. Complexité S.

### FIN-017 — Simulations stratégiques : hypothèses par défaut silencieuses et « résultat après remboursement »
- Gravité : 🟢 P3
- Description : taux 4 %, durée 7 ans, part de remboursement 60 % appliqués par défaut sans avertissement (`finance/strategy.ts:170-172`) ; « Résultat mensuel après remboursement » = résultat − mensualité (capital + intérêts) : mélange un flux de trésorerie (capital) et un résultat, sans IS ni dotation du projet (K-291).
- Preuve : **LU**. Solution : avertir « hypothèse par défaut » ; renommer « Trésorerie disponible après échéance ». Complexité S.

### FIN-018 — Pré-bilan : valorisation des stocks par défaut au « dernier prix d'achat »
- Gravité : 🟢 P3
- Description : la méthode par défaut est `dernier_prix` (`finance/valuation.ts:19`). Pour les comptes annuels, les biens fongibles s'évaluent en principe au CUMP ou en PEPS (à faire confirmer par l'expert-comptable) ; la ligne « 60-603 achats consommés » du pré-bilan peut donc diverger de la comptabilité.
- Preuve : **LU** (règle comptable citée de mémoire : **SUPPOSÉ**, à valider). Solution : proposer CUMP par défaut ou signaler l'écart dans le pré-bilan. Complexité S.

### FIN-019 — Répartition des charges fixes sur jours calendaires (jours de fermeture inclus)
- Gravité : 🟢 P3
- Description : loyer/énergie répartis au jour calendaire : un jour de fermeture porte 1/31 du loyer (TESTÉ : dimanche 11/10 = 96,77 € de loyer, bénéfice négatif) ; le détail horaire répartit à parts égales sur les heures ouvertes. Convention défendable mais non paramétrable (jours d'ouverture).
- Solution : option « répartir sur les jours d'ouverture ». Complexité S.

### FIN-020 — Couverture de tests financiers : bonne sur les règles, absente sur les invariants transverses
- Gravité : 🟡 P2
- Description : 214 tests unitaires verts, mais aucun test sur : Σ établissements = groupe (FIN-006), Pennylane + ALTAIR partiel (FIN-001), facture Pennylane trimestrielle (FIN-002), prime cost sans payroll (FIN-007), modification d'un shift validé (FIN-005), avenant rétroactif, écriture dans une période passée. `group-consolidation.test.ts` (7 cas) teste la mise en forme et les classements, pas la consolidation des montants ; `dish-profit.test.ts` n'a que 2 cas ; `payroll-rules.test.ts` 4 cas (pas de temps partiel 10/25 %). Les cas limites arithmétiques (négatifs, arrondis, bissextiles, dates invalides) sont, eux, bien couverts.
- Solution : tests d'invariants (somme des tranches, somme des sites, idempotence des sources) et tests de « non-régression rétroactive ». Complexité M.

## 5. Notes

| Domaine | Note /100 | Justification |
|---|---|---|
| **Finance (contrôle de gestion)** | **60** | Moteur arithmétique très rigoureux (Decimal, arrondis, prorata, TVA, traçabilité `Figure`, test 214/214). Mais trois défauts de source chiffrés en milliers d'euros (FIN-001 à 003), immobilisations passées en charge (FIN-008), prime cost 0 % (FIN-007), consolidation non additive (FIN-006). |
| **Comptabilité** | **40** | ALTAIR ne prétend pas tenir la comptabilité (bien), mais le pré-bilan affiche un « Résultat net (compte 12) » sans dotations ni intérêts, exercice civil forcé, IS même hors IS (FIN-009), aucune clôture de période (FIN-004), valorisation de stock par défaut discutable (FIN-018). |
| **Paie (volet calcul)** | **55** | Majorations HCR et mensualisation exactes, coefficient versionné sans valeur inventée, congés conformes aux textes cités. Mais masse du résultat sans majorations/CP/primes (FIN-011), coefficient unique, complémentaires non ventilées et heures sup par établissement (FIN-012), shifts validés modifiables/supprimables (FIN-005), avenants rétroactifs sans motif (FIN-013). |
| **Fiabilité des données** | **50** | Immuabilité SQL des ventes, charges, factures et inventaires + audit en ajout seul = très bonne base. Mais pas de clôture ni d'instantané, recalculs rétroactifs silencieux, données écartées sans signal (FIN-001), coûts de plats aux prix du jour (FIN-014). |

## 6. Verdict — « Les données financières sont-elles fiables ? »

**Les calculs, oui ; les résultats, pas encore sans conditions.**
- L'arithmétique est fiable (aucun flottant, arrondis maîtrisés, TVA juste, somme jour = semaine = mois au centime près) et chaque chiffre dit d'où il vient et s'il est estimé : c'est au-dessus de la moyenne des outils du marché.
- En revanche, le **bénéfice estimé n'est pas encore fiable pour décider seul** : (1) relié à Pennylane, il peut perdre ou doubler des milliers d'euros sans avertissement (FIN-001 à 003) ; (2) il ignore dotations et intérêts tout en s'appelant « bénéfice/résultat net » (FIN-008, FIN-009) ; (3) la masse salariale est structurellement sous-estimée (≈ 10 % au moins, FIN-011) ; (4) rien n'est figé : un mois « présenté » peut changer le lendemain (FIN-004, FIN-005).
- Conditions minimales avant un usage décisionnel généralisé : corriger FIN-001, FIN-002/003, FIN-005, FIN-007 ; renommer ou compléter le « bénéfice » (FIN-009) ; introduire une clôture mensuelle avec instantané (FIN-004) ; faire valider par l'expert-comptable le coefficient de charges, la méthode de valorisation et la présentation du pré-bilan.
- En l'état : utilisable comme **tableau de bord de gestion indicatif** sur une organisation sans Pennylane relié, avec saisie disciplinée (charges récurrentes, paie réelle saisie) ; **pas** comme base d'un échange bancaire ou d'une décision d'investissement sans revue du cabinet.
