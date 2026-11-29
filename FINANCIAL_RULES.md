# ALTAIR FINANCIAL ENGINE — règles de calcul

Code : `src/lib/finance/`. Tests : `tests/unit/{money,vat,allocation,operating-result,cost-of-goods,double-count,sales-metrics}.test.ts`.
Statut des règles : **à valider par l'expert-comptable** avant tout usage décisionnel hors démonstration.

## 1. Représentation
- `Money` immuable sur decimal.js cloné (précision 40 chiffres significatifs, arrondi ROUND_HALF_UP).
- Entrées acceptées : chaînes décimales, bigint, entiers sûrs. **Les flottants sont refusés** (`FinancialInputError`).
- Stockage : `NUMERIC(19,4)` ; taux de TVA `NUMERIC(6,4)` ; jamais de `real`/`double precision`.

## 2. Arrondis
- Aucun arrondi intermédiaire. Arrondi explicite au centime (`round()`), demi vers le haut, symétrique pour les négatifs (−2,345 → −2,35).
- Affichage toujours à partir d'une valeur arrondie (`formatEUR`).

## 3. TVA
| Sens | Règle | Garantie |
|---|---|---|
| HT → TTC (charges) | TVA = arrondi(HT × taux) ; TTC = HT + TVA | HT + TVA = TTC |
| TTC → HT (ventes) | HT = arrondi(TTC ÷ (1 + taux)) ; TVA = TTC − HT | Le TTC encaissé n'est jamais modifié |
- Si la source fournit un HT différent du HT recalculé de 0,01 € : le HT source est conservé (avertissement). Au-delà : ligne rejetée.
- Contrainte base : `amount_ttc = amount_ht + vat_amount` (CHECK).

## 4. Taux de TVA reconnus (France métropolitaine)
20 % (normal), 10 % (intermédiaire — restauration sur place), 5,5 % (réduit), 2,1 % (particulier), 0 %.
Source à re-vérifier : CGI art. 278 et s., BOFiP TVA-LIQ-TAUX. Tout autre taux est rejeté. Versionnement par date d'effet prévu.

## 5. Répartition analytique (FIN-ALLOC-002)
Méthode du plus fort reste au centime : la somme des parts égale exactement le total ; égalités départagées par ordre d'entrée.

## 6. Prorata temporel (FIN-ALLOC-001)
Part imputée = montant HT × jours de chevauchement ÷ jours de la période de la charge (jours calendaires inclusifs, années bissextiles gérées).

## 6 bis. Charges fixes récurrentes (FIN-ALLOC-003, `src/lib/finance/recurrence.ts`)
- Une charge récurrente est saisie une fois : montant HT **par échéance**, première échéance, fréquence (mensuelle, trimestrielle, annuelle), fin facultative (dernier jour couvert, incluse).
- Échéance k = [ancre + k × pas, ancre + (k + 1) × pas − 1 jour], toujours calculée depuis l'ancre (31/01 → 28/02 → 31/03, sans dérive). `period_end` stocké = fin de la première échéance.
- Chaque échéance passe ensuite par le prorata FIN-ALLOC-001 (jours calendaires, K-007) : un loyer mensuel de 3 000 € (échéance du 1er au 30 juin) compte 1 500 € sur 15 jours de juin.
- Échéance coupée par la date de fin : montant × jours couverts ÷ jours de l'échéance, transmis au moteur à pleine précision de calcul (40 chiffres significatifs, aucun arrondi intermédiaire à 4 décimales) ; seul l'arrondi final au centime reste.
- Double comptage (K-020) : une charge « achats alimentaires » ou « boissons » recoupe les factures d'Achats ; la saisie affiche un avertissement, renforcé quand des factures de la même catégorie existent sur la période, et le résultat estimé exclut la charge suspecte tant que l'utilisateur ne l'a pas gardée (FIN-RESULT-002, §7 bis).

## 7. Résultat opérationnel estimé
- CA HT = Σ HT des ventes de la période (lots importés).
- Charges = Σ charges actives proratisées (les charges supprimées sont exclues mais conservées ; les charges suspectes de double comptage sont exclues sans suppression, FIN-RESULT-002).
- Coût des marchandises (food + beverage) = consommation entre inventaires validés (FIN-RESULT-001) ou, à défaut, achats nets à la date de facture (FIN-PURCH-001) ; la méthode et son motif sont affichés.
- Résultat = CA HT − charges. **Statut toujours « estimé »** (ou « manquant » s'il n'y a aucune vente). Sa fiabilité (et celle de la marge opérationnelle) est plafonnée par celle du coût des marchandises, et sa formule nomme la méthode du coût des marchandises.
- Ratios : food, beverage, labor = charge de la catégorie ÷ CA HT ; prime cost = (food + beverage + payroll) ÷ CA HT. Ratio « manquant » si la catégorie n'a aucune charge. La formule des ratios food et beverage nomme la méthode (consommation ou achats à la date de facture) ; les justificatifs citent les inventaires utilisés.
- Panier moyen = CA TTC ÷ couverts, calculé seulement si toutes les lignes portent des couverts.
- Fiabilité : aucune (pas de ventes) / faible (≥ 3 catégories essentielles manquantes) / moyenne (manques ou jours sans ventes) / élevée.
- Catégories essentielles : achats alimentaires, boissons, salaires, loyer, énergie.
- Statut d'un agrégat = statut le moins fiable de ses composants.

## 7 bis. Résultat estimé fiable (v0.81, `src/lib/finance/{cost-of-goods,double-count,sales-metrics}.ts`)
### FIN-RESULT-001 — consommation par variation de stock (K-019)
- Par établissement et par catégorie du coût des marchandises (`food`, `beverage`).
- Chaîne d'inventaires **validés** I0 < I1 < … < In : I0 = dernier compté au plus tard la veille du début, In = premier compté le dernier jour ou après, plus les inventaires intermédiaires. Un comptage vaut fin de journée (comme `consumptionBetween`) : les achats d'un segment sont datés dans ]Ik ; Ik+1].
- Segment (Ik, Ik+1) : consommation = stock initial + achats nets (factures − avoirs, pièces non annulées) − stock final. Elle devient une charge synthétique couvrant [Ik + 1 jour ; Ik+1], proratisée sur la fenêtre (FIN-ALLOC-001) : facteur 1 quand les inventaires encadrent exactement la période (31/10 → 30/11 pour novembre), méthode « proratisée » et fiabilité moyenne sinon.
- Une catégorie n'utilise la méthode que si **chaque** inventaire de la chaîne a au moins une ligne de cette catégorie ; sinon elle reste aux achats à la date de facture, motif affiché.
- Pas de chaîne complète : repli sur FIN-PURCH-001 pour tout l'établissement, avec le motif (« aucun inventaire validé avant le JJ/MM/AAAA », « aucun inventaire validé le JJ/MM/AAAA ou après »).
- Consommation négative : conservée, alerte « vérifier les inventaires ou les avoirs », fiabilité faible.
- Statut toujours `estimated` ; fiabilité = la plus faible de la chaîne. Les sources citent les inventaires validés et la méthode de valorisation ; les justificatifs listent `inventaire:<id>`.
- Valeur d'inventaire = valeur figée à la validation (FIN-STOCK-001, FIN-STOCK-003), sommée par catégorie d'article. Lecture avec le droit « finance.view » (la page Résultat ne dépend pas du droit Stocks).

### FIN-RESULT-002 — double comptage charge / facture d'achat (K-020)
- Suspecte : charge active « achats alimentaires » ou « boissons » quand au moins une facture non annulée (montant positif) du même établissement et de la même catégorie est datée dans la période de la charge (et non son intersection avec la fenêtre affichée : le signalement ne dépend pas du filtre de dates, les moitiés d'un mois s'additionnent au mois). Une charge récurrente est examinée échéance par échéance. L'avertissement à la saisie applique le même critère (avoirs et pièces nettes nulles exclus).
- Recoupement « certain » si une facture a le même HT de catégorie que la charge et le même fournisseur (espaces, casse et accents ignorés) ; « probable » sinon.
- Sans décision : la charge est **exclue du résultat estimé, jamais supprimée** ; elle figure dans `excludedExpenses` avec sa part proratisée à la fenêtre, son motif et les factures concernées ; alerte sur les charges et le résultat (« N charge(s) exclue(s)… : X € HT »).
- Décision de l'utilisateur (droit « expenses.create », audit `expense.double_count_decision`) : « garder » la remet dans le résultat, « exclure » confirme. Les montants ne changent jamais (trigger 0001).
- Avec FIN-RESULT-001, même règle : la consommation inclut déjà les factures.

### FIN-MARGIN-001 — marge brute
- Marge brute = CA HT − coût des marchandises (food + beverage, FIN-RESULT-001 ou FIN-PURCH-001, après FIN-RESULT-002). Taux = marge ÷ CA HT × 100, arrondi à 0,01.
- « Donnée manquante » sans ventes, ou si ni food ni beverage n'a de donnée (ni facture, ni inventaire, ni charge). Une seule des deux catégories : calculée, fiabilité faible, alerte « marge surestimée ». Statut toujours `estimated` : ce n'est pas la marge comptable (Pennylane fait foi).

### FIN-SALES-001 — indicateurs de ventes (format actuel `csv_altair_v1`)
- TVA collectée par taux : Σ HT, TVA et TTC des lignes par `vat_rate` (`vatByRate`). Contrôle de gestion, jamais la déclaration de TVA (Pennylane et Cashpad font foi).
- Tickets = couples (établissement, date, référence) distincts ; fiabilité moyenne (la référence peut être un identifiant de ligne, K-103).
- Ticket moyen TTC (et HT) = CA ÷ tickets, sans arrondi intermédiaire, arrondi au centime à la fin. Le panier moyen par couvert (§7) est inchangé.
- Modes de paiement : Σ TTC par mode normalisé (espaces, casse), libellé d'origine conservé, case « Non renseigné » pour les lignes sans mode ; parts au centième par le plus fort reste (FIN-ALLOC-002) sur 100,00 ; parts « Donnée manquante » si un mode ou le total est négatif. Fiabilité élevée si 100 % des lignes ont un mode, moyenne dès 80 %, faible sinon. Aucune ligne avec un mode : répartition « Donnée manquante ». Un ticket à plusieurs paiements n'est pas représentable (K-104).
- Statut = le plus faible des lignes ; aucune vente : toutes les valeurs « Donnée manquante » (jamais 0).
- Heure, service, canal, serveur, remises, offerts : absents du format actuel, « Donnée manquante » avec le motif « format de ventes enrichi (v0.84) » ; rien n'est calculé.

### FIN-COMPARE-002 — N-2
- Même période deux ans avant (`sameYearsBack(p, 2)`), même règle que N-1 : un mois entier reste un mois entier, un 29 février devient le 28. « Donnée manquante » si les ventes N-2 ne sont pas importées.

## 9. Factures d'achat (FIN-PURCH-001, `src/lib/finance/purchase.ts`)
- HT de ligne = quantité × prix unitaire HT (prix stocké à 6 décimales, quantité à 4), arrondi au centime, demi vers le haut.
- TVA : calculée **par taux** sur la somme des HT de ce taux puis arrondie (présentation des factures françaises, CGI art. 242 nonies A). Elle peut différer d'un centime de la somme des TVA de ligne arrondies : c'est voulu et testé.
- TTC = HT + TVA (contrainte en base). Le TTC imprimé sur la pièce est saisi pour contrôle ; un écart est affiché, jamais corrigé automatiquement.
- Avoir : mêmes règles, montants stockés positifs, déduits des achats et du résultat.
- Une pièce n'est jamais modifiée (trigger PostgreSQL) : annulation avec motif, puis nouvelle saisie.
- Résultat estimé : chaque pièce non annulée devient une charge datée du jour de la facture, par catégorie de ligne, **sauf** pour les catégories food et beverage d'un établissement dont deux inventaires validés encadrent la période : la consommation les remplace (FIN-RESULT-001, §7 bis). Sans ces inventaires, achats ≠ consommation : la méthode « achats à la date de facture » est affichée avec son motif.
- Variation de prix = (dernier − précédent) ÷ précédent × 100, arrondie à 0,1 ; alerte à partir de +5 %.

## 10. Stocks et fiches techniques (FIN-STOCK-001, `src/lib/finance/stock.ts`)
- Unités convertibles : g ↔ kg, cl ↔ L. Toute autre unité doit être identique à l'unité d'achat de l'article.
- Valeur d'une ligne d'inventaire = quantité × dernier prix unitaire HT d'achat à la date du comptage (établissement de l'inventaire, factures non annulées), arrondie au centime. Pas de prix connu = validation refusée.
- Consommation d'une période = stock initial + achats nets (factures − avoirs, datés après l'inventaire initial et jusqu'au final inclus) − stock final, par catégorie. Statut : estimation de gestion.
- Coût d'une fiche = Σ quantité convertie × dernier prix HT (tous établissements accessibles), sans arrondi intermédiaire ; coût par portion = total ÷ portions. Un ingrédient sans prix rend le total « Donnée manquante ».
- Prix de vente HT = TTC ÷ (1 + TVA). Food cost = coût par portion ÷ prix HT × 100, arrondi à 0,1 ; alerte à partir de 32 %. Coefficient = prix HT ÷ coût par portion, arrondi à 0,01.

## 11. Stock en continu et pertes (FIN-STOCK-002, `src/lib/services/products.ts`)
- Stock d'un produit dans un établissement à une date = quantité du dernier inventaire validé à cette date (0 si le produit n'y a pas été compté) + quantités des factures − quantités des avoirs liés au produit, datées après l'inventaire, hors pièces annulées − pertes non annulées datées après l'inventaire. Sans inventaire validé : « Donnée manquante ».
- Prix retenu : dernière facture de l'établissement à la date ; à défaut, prix catalogue de la fiche produit (daté de sa saisie) ; sinon « Donnée manquante ». Ce prix sert aussi aux inventaires et aux fiches techniques.
- Perte : quantité convertie dans l'unité de stock (4 décimales), valeur = quantité × prix retenu à la date de la perte, arrondie au centime. Une perte n'est pas une charge supplémentaire (l'achat est déjà compté) : c'est une information de gestion.
- Quantité à commander = max(stock cible − stock, 0).

## 12. Commandes et réceptions (FIN-PURCH-002, `src/lib/finance/purchase.ts`, `src/lib/services/orders.ts`)
- Ligne de commande = quantité (en unité de stock) × prix HT, arrondie au centime. Avec un conditionnement : quantité = colis × contenance ; colis proposés = ⌈(cible − stock − en cours de livraison) ÷ contenance⌉.
- Frais de port : fixes ; ou pourcentage du total des lignes arrondi au centime ; ou paliers (le palier dont le seuil est le plus haut atteint, seuil inclus ; seuils strictement croissants). Le minimum de commande est comparé au total des lignes, hors frais.
- Réception : montant livré = Σ quantité reçue × prix reçu, arrondi au centime. Les quantités reçues entrent dans le stock à la date de réception ; la facture liée à la commande ne les recompte pas (seules ses lignes servent à la comptabilité d'achat).
- Prix retenu : la réception remplace la facture si elle est plus récente.

## 13. Demandes d'avoir (FIN-PURCH-003, `src/lib/services/credit-requests.ts`)
- Ligne = quantité × prix unitaire HT, arrondie au centime ; total = somme des lignes. Écarts proposés depuis une réception : manquant = (commandé − reçu) × prix commandé ; erreur de prix = reçu × (prix livré − prix commandé), si positif.
- Une demande n'est ni un achat ni un avoir : elle n'entre ni dans les achats ni dans le résultat estimé. Seul l'avoir saisi (pièce du fournisseur) réduit les achats ; l'écart obtenu = avoir HT − demandé HT.
- Stock : une demande ne le modifie pas, sauf option « retirer du stock » (perte « retour fournisseur », valorisée au dernier prix connu à la date de la demande). Un avoir lié à une livraison réceptionnée ne modifie pas le stock (la réception porte les quantités) ; un avoir sans réception diminue le stock de ses quantités.

## 14. Sous-recettes et prix conseillé (FIN-RECIPE-002, `src/lib/finance/recipe-graph.ts`)
- Coût d'une ligne « préparation » : quantité × (coût total de la préparation ÷ portions) en portions, ou quantité convertie dans l'unité de rendement × (coût total ÷ rendement). Aucun arrondi intermédiaire.
- Une préparation dont un ingrédient n'a pas de prix rend la fiche « Donnée manquante » ; une boucle ou plus de 5 niveaux rendent le coût non calculable.
- Part d'une ligne = coût de la ligne ÷ coût total × 100, arrondi à 0,1.
- Prix conseillé HT = coût par portion ÷ (1 − marge minimum) ; TTC = HT × (1 + TVA), arrondi aux 10 centimes supérieurs. Marge minimum par défaut : 70 %.

## 15. Valorisation du stock et mercuriales (FIN-STOCK-003, `src/lib/finance/valuation.ts`, `src/lib/services/price-import.ts`)
- Méthode choisie par l'organisation (dernier prix par défaut). Stock de départ = dernier inventaire validé (quantité et coût unitaire figé) ; entrées = réceptions (prix livré) et factures hors commande datées après lui, jusqu'à la date ; les avoirs ne sont pas des entrées.
- Dernier prix : quantité × dernier prix d'achat connu à la date.
- CUMP : coût = (Qd × Cd + Σ q × p) ÷ (Qd + Σ q) ; sans entrée valorisable, le dernier prix. Valeur = quantité × coût, arrondie au centime.
- FIFO : la quantité restante est valorisée aux entrées les plus récentes, puis au stock de départ, puis au dernier prix pour le surplus. Entrée sans prix : dernier prix.
- Prix inconnu : « Donnée manquante » (jamais 0). Stock nul ou négatif : valeur 0. Inventaire validé : coût unitaire = valeur ÷ quantité (6 décimales), figé ; changer de méthode ne le modifie pas.
- Estimation de gestion : la valeur comptable du stock reste celle de Pennylane.
- Mercuriale : prix HT par unité de stock (ou prix du colis ÷ contenu du colis), 6 décimales. Variation = (nouveau − ancien) ÷ ancien × 100, arrondie à 0,1 ; ancien = dernier prix connu. Alerte au-delà de +20 %. Le coût des fiches techniques retient un prix catalogue plus récent que le dernier achat ; la valorisation du stock reste aux prix payés.

## 8. Ce que le moteur ne fait pas (encore)
Remises, avoirs fournisseurs, acomptes, paiements partiels, échéances, amortissements, provisions, TVA non récupérable, multi-devises, comptes de résultat consolidés au prorata des participations.
