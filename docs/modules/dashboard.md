# Module Dashboard — Centre de commande (§9)
**Statut :** partiel (Phase 1). **Route :** `/`. **Permission :** `dashboard.view` (+ `finance.view` pour les KPI financiers).

## Fait
Filtres établissement / groupe / période (GET, partageables). KPI traçables : CA TTC/HT, couverts, panier moyen, résultat estimé, marge, charges, prime/food/beverage/labor cost.
Histogramme du CA HT journalier. KPI sans source affichés « Donnée manquante » (trésorerie, réservations, stocks, factures, avis). Bandeau démo.

## Critères d'acceptation
- Aucune valeur sans statut ; aucun KPI inventé ; changement d'établissement limité au périmètre de l'utilisateur (testé e2e).
- État vide si aucun établissement ; message si aucune vente.

## À faire
Comparaisons N-1/N-2/budget, granularités heure/semaine/mois, modes par profil, personnalisation, alertes.
