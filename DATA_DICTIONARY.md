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
| Labor cost | (Charges « salaires et cotisations » retenues + masse salariale chargée estimée) ÷ CA HT (v0.82, FIN-PAYROLL-003) | % |
| Prime cost | (Food + Beverage + Labor) ÷ CA HT | % |
| Statut de donnée | real_validated, real_unvalidated, provisional, estimated, forecast, missing | énuméré |
| Fiabilité | high, medium, low, none (voir FINANCIAL_RULES §7) | énuméré |
| Lot d'import | Ensemble de lignes issues d'un fichier, identifié par son SHA-256 | — |
| Date d'activité (`business_date`) | Jour d'exploitation de la vente | AAAA-MM-JJ, Europe/Paris |
| Organisation | Client SaaS (tenant) | — |
| Société | Personne morale (SIREN) | — |
| Établissement | Point d'exploitation | — |
| Participation | % de détention d'une société par une autre | 0–100, 4 décimales |
| Masse salariale brute estimée | Σ heures retenues (validées, sinon pointées, sinon planning publié) × taux horaire brut du contrat du jour (FIN-PAYROLL-001) ; estimation, pas la paie | EUR, arrondi au centime sur le total |
| Coefficient de charges patronales (`employer_charge_pct`) | % du brut saisi par l'établissement, version en vigueur le jour travaillé ; à valider par l'expert-comptable ; aucune valeur par défaut | 0–100, 2 décimales ; vide = Donnée manquante |
| Masse salariale chargée estimée | Brut estimé × (1 + coefficient ÷ 100) (FIN-PAYROLL-002), injectée dans le labor cost et le résultat estimé sauf jours couverts par une charge « salaires et cotisations » saisie (FIN-PAYROLL-003) | EUR ; Donnée manquante sans coefficient |
| Seuil d'alerte masse salariale (`labor_alert_pct`) | Labor cost du mois à date au-delà duquel une alerte est émise (FIN-PAYROLL-004) ; vide = objectif labor cost du budget, sinon pas d'alerte | 0–100, 2 décimales |
