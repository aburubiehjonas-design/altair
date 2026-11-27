# Dictionnaire de données

| Terme | Définition | Unité / format |
|---|---|---|
| CA HT | Somme des montants hors taxes des ventes importées | EUR, 2 décimales |
| CA TTC | Somme des montants toutes taxes comprises encaissés | EUR |
| Couverts | Nombre de clients servis déclaré par la caisse | entier |
| Panier moyen | CA TTC ÷ couverts | EUR/couvert |
| Charge d'exploitation | Dépense de gestion saisie (HT) avec période d'imputation | EUR |
| Résultat opérationnel estimé | CA HT − charges proratisées ; indicateur de gestion, non comptable | EUR |
| Food cost | Achats alimentaires ÷ CA HT | % |
| Beverage cost | Achats boissons ÷ CA HT | % |
| Labor cost | Salaires et cotisations ÷ CA HT | % |
| Prime cost | (Food + Beverage + Labor) ÷ CA HT | % |
| Statut de donnée | real_validated, real_unvalidated, provisional, estimated, forecast, missing | énuméré |
| Fiabilité | high, medium, low, none (voir FINANCIAL_RULES §7) | énuméré |
| Lot d'import | Ensemble de lignes issues d'un fichier, identifié par son SHA-256 | — |
| Date d'activité (`business_date`) | Jour d'exploitation de la vente | AAAA-MM-JJ, Europe/Paris |
| Organisation | Client SaaS (tenant) | — |
| Société | Personne morale (SIREN) | — |
| Établissement | Point d'exploitation | — |
| Participation | % de détention d'une société par une autre | 0–100, 4 décimales |
