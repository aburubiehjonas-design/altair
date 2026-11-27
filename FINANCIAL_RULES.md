# ALTAIR FINANCIAL ENGINE — règles de calcul

Code : `src/lib/finance/`. Tests : `tests/unit/{money,vat,allocation,operating-result}.test.ts`.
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

## 7. Résultat opérationnel estimé
- CA HT = Σ HT des ventes de la période (lots importés).
- Charges = Σ charges actives proratisées (les charges supprimées sont exclues mais conservées).
- Résultat = CA HT − charges. **Statut toujours « estimé »** (ou « manquant » s'il n'y a aucune vente).
- Ratios : food, beverage, labor = charge de la catégorie ÷ CA HT ; prime cost = (food + beverage + payroll) ÷ CA HT. Ratio « manquant » si la catégorie n'a aucune charge.
- Panier moyen = CA TTC ÷ couverts, calculé seulement si toutes les lignes portent des couverts.
- Fiabilité : aucune (pas de ventes) / faible (≥ 3 catégories essentielles manquantes) / moyenne (manques ou jours sans ventes) / élevée.
- Catégories essentielles : achats alimentaires, boissons, salaires, loyer, énergie.
- Statut d'un agrégat = statut le moins fiable de ses composants.

## 8. Ce que le moteur ne fait pas (encore)
Remises, avoirs fournisseurs, acomptes, paiements partiels, échéances, amortissements, provisions, TVA non récupérable, multi-devises, comptes de résultat consolidés au prorata des participations.
