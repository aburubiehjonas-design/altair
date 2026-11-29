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
| Format de ventes | `csv_altair_v1` (simple) ou `csv_altair_v2` (enrichi, v0.83) ; formats pivots ALTAIR, l'export natif Cashpad n'est pas mappé | énuméré |
| Ticket (v2) | Couple (date de service, `reference`) : en v2, `reference` est le numéro de ticket au sens strict | — |
| Montant encaissé net (`montant_ttc`, v2) | TTC réellement encaissé sur la ligne, après remise et offert ; seul montant compté dans le CA | EUR |
| Remise (`discount_ttc`) | Remise accordée sur la ligne, déjà déduite du montant encaissé ; information de gestion ; NULL = non fournie | EUR TTC, ≥ 0 |
| Offert (`comp_ttc`) | Valeur au prix de la carte de ce qui a été offert ; information de gestion ; NULL = non fourni | EUR TTC, ≥ 0 |
| Taux de remise et d'offert | (remises + offerts) ÷ (CA TTC + remises + offerts) × 100 (FIN-SALES-004) | %, 2 décimales |
| Ligne de paiement (v2) | Moyen de paiement d'un ticket et montant réglé ; hors CA ; somme = TTC du ticket | EUR TTC |
| Famille de reporting | Regroupement de catégories et de produits défini par l'organisation (Ventes › Réglages), appliqué à la lecture | — |
| Service | Midi, soir… : valeur du fichier, sinon déduit de l'heure selon les horaires de service de l'établissement | texte |
| Canal | sur_place, emporter, livraison, click_collect, autre | énuméré |
| Heure de vente (`sold_time`) | Heure d'horloge de la vente, la date restant la date de service | HH:MM:SS |
| Quantité (`quantity`) | Quantité vendue de l'article (négative pour un retour) | décimal, 3 décimales, ≠ 0 |
| Serveur (`server_name`) | Prénom ou code du serveur ; donnée personnelle de salarié (détail sous « team.view ») | texte |
| Date d'activité (`business_date`) | Jour d'exploitation de la vente | AAAA-MM-JJ, Europe/Paris |
| Correspondance produit vendu → fiche (`sales_product_recipes`, v0.84) | Lien entre le libellé normalisé d'un produit vendu (format v2) et une fiche technique, ou l'état « hors stock » ; niveau organisation, appliqué à la lecture (FIN-STOCK-004) | — |
| Portions par vente (`portions_per_sale`) | Portions de la fiche consommées par unité vendue (ex. 0,5 pour une demi-portion) | décimal > 0, 4 décimales |
| Couverture des ventes par les fiches | HT des lignes vendues associées à une fiche calculable ou hors stock ÷ HT de toutes les lignes de la période ; fiabilité high (100 %), medium (≥ 80 %), low | %, 1 décimale |
| Consommation théorique | Quantités vendues × composition actuelle des fiches (sous-recettes comprises), en unité de stock (FIN-STOCK-004) ; estimation de gestion | décimal exact |
| Stock théorique | Stock en continu − consommation théorique depuis le dernier inventaire validé ; chiffre séparé qui ne remplace jamais le stock compté (FIN-STOCK-005) | unité de stock |
| Écart inexpliqué | Consommation réelle − pertes − consommation théorique entre deux inventaires, valorisé au coût unitaire figé de l'inventaire final (FIN-STOCK-006) | unité de stock, EUR |
| Jours de couverture | Stock ÷ consommation théorique moyenne par jour sur la fenêtre `lookback_days` (FIN-STOCK-007) | jours, 1 décimale |
| Rotation du stock | Consommation réelle ÷ stock moyen ((initial + final) ÷ 2) entre deux inventaires ; jours de stock = jours ÷ rotation | ratio, 2 décimales |
| Seuil de surstock (`overstock_days`) | Jours de couverture au-delà desquels une alerte « surstock » est émise ; par produit, sinon par établissement ; vide = aucune alerte | entier, 1 à 365 |
| Menu engineering | Matrice popularité (règle des 70 %) × marge unitaire sur coût matière (moyenne pondérée), par type de plat : Étoile, Cheval de labour, Énigme, Poids mort (FIN-MENU-001) | — |
| Organisation | Client SaaS (tenant) | — |
| Société | Personne morale (SIREN) | — |
| Établissement | Point d'exploitation | — |
| Participation | % de détention d'une société par une autre | 0–100, 4 décimales |
| Masse salariale brute estimée | Σ heures retenues (validées, sinon pointées, sinon planning publié) × taux horaire brut du contrat du jour (FIN-PAYROLL-001) ; estimation, pas la paie | EUR, arrondi au centime sur le total |
| Coefficient de charges patronales (`employer_charge_pct`) | % du brut saisi par l'établissement, version en vigueur le jour travaillé ; à valider par l'expert-comptable ; aucune valeur par défaut | 0–100, 2 décimales ; vide = Donnée manquante |
| Masse salariale chargée estimée | Brut estimé × (1 + coefficient ÷ 100) (FIN-PAYROLL-002), injectée dans le labor cost et le résultat estimé sauf jours couverts par une charge « salaires et cotisations » saisie (FIN-PAYROLL-003) | EUR ; Donnée manquante sans coefficient |
| Seuil d'alerte masse salariale (`labor_alert_pct`) | Labor cost du mois à date au-delà duquel une alerte est émise (FIN-PAYROLL-004) ; vide = objectif labor cost du budget, sinon pas d'alerte | 0–100, 2 décimales |
