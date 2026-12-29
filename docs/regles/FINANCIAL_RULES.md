# ALTAIR FINANCIAL ENGINE — règles de calcul

Code : `src/lib/finance/`. Tests : `tests/unit/{money,vat,allocation,operating-result,cost-of-goods,double-count,sales-metrics}.test.ts`.
Statut des règles : **à valider par l'expert-comptable** avant tout usage décisionnel hors démonstration.

## 1. Représentation
- `Money` immuable sur decimal.js cloné (précision 40 chiffres significatifs, arrondi ROUND_HALF_UP).
- Entrées acceptées : chaînes décimales, bigint, entiers sûrs. **Les flottants sont refusés** (`FinancialInputError`).
- Stockage : `NUMERIC(19,4)` ; taux de TVA `NUMERIC(6,4)` ; jamais de `real`/`double precision`.

## 2. Arrondis
- Aucun arrondi intermédiaire. Arrondi explicite au centime (`round()`), demi vers le haut, symétrique pour les négatifs (−2,345 → −2,35). Le reste d'une division infinie (au-delà de 20 décimales) est retiré juste avant : 3 963,54 × 23 ÷ 92 = 990,885 → 990,89 (C19-203).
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
- Arrêt (C19-047) : `stopExpense` pose ou change le dernier jour compté (`recurrence_until`). Les échéances passées restent comptées, l'échéance en cours est réduite au prorata des jours. Seuls les jours dont le montant change doivent être dans des mois ouverts : une charge qui traverse un mois clôturé peut donc être arrêtée après ce mois. Montant révisé : arrêter l'ancienne charge la veille, puis saisir la nouvelle.

## 7. Résultat opérationnel estimé
- CA HT = Σ HT des ventes de la période (lots importés).
- Sans caisse (v0.1082, C19-080 à C19-082) : un mois sans aucune vente de caisse dans un restaurant prend le CA du comptable (comptes 70 de la balance Pennylane), par mois entier seulement, jamais réparti par jour. Un mois absent des deux côtés compte comme jours manquants.
- Société à plusieurs restaurants dont certains sans Pennylane à eux : le CA du comptable les couvre tous. Il ne compte que si tous ceux qui ont des ventes ou du personnel sont affichés ensemble, moins les ventes de caisse déjà comptées ce mois-là ; sinon il n'est pas repris et l'avertissement le dit.
- Comparaison avec le comptable (Chiffres du comptable) : l'estimation ALTAIR ne reprend ni son CA ni ses salaires (C19-079).
- Charges = Σ charges actives proratisées (les charges supprimées sont exclues mais conservées ; les charges suspectes de double comptage sont exclues sans suppression, FIN-RESULT-002).
- Aucune charge connue sur la période (C19-352) : résultat et marge opérationnelle « Donnée manquante », jamais égaux au CA HT. Un transfert de stock entre restaurants n'est pas une charge connue (CA19-248). Une seule charge connue suffit à estimer, avec l'avertissement sur les catégories absentes.
- Coût des marchandises (food + beverage) = consommation entre inventaires validés (FIN-RESULT-001) ou, à défaut, achats nets à la date de facture (FIN-PURCH-001) ; la méthode et son motif sont affichés.
- Résultat = CA HT − charges. **Statut toujours « estimé »** (ou « manquant » s'il n'y a aucune vente). Sa fiabilité (et celle de la marge opérationnelle) est plafonnée par celle du coût des marchandises, et sa formule nomme la méthode du coût des marchandises.
- Ratios : food, beverage, labor = charge de la catégorie ÷ CA HT ; prime cost = (food + beverage + payroll) ÷ CA HT. Ratio « manquant » si la catégorie n'a aucune charge. Depuis v0.82, labor cost = (charges « payroll » retenues après FIN-PAYROLL-003 + masse salariale chargée estimée, FIN-PAYROLL-002) ÷ CA HT × 100 ; la formule nomme la méthode (heures validées, sinon pointées, sinon planning publié × taux du contrat × (1 + coefficient à valider par l'expert-comptable)) ; la fiabilité du labor cost, du prime cost, des charges et du résultat est plafonnée par celle de l'estimation (§16). La formule des ratios food et beverage nomme la méthode (consommation ou achats à la date de facture) ; les justificatifs citent les inventaires utilisés.
- Panier moyen = CA TTC des tickets avec couverts ÷ couverts, comme Ventes détaillées (FIN-SALES-007) : les tickets sans couverts, ou à 0 couvert, sont écartés et leur montant est dit (C19-307). Même règle dans IA.LTAIR, la clientèle et le retour des campagnes.
- Fiabilité : aucune (pas de ventes) / faible (≥ 3 catégories essentielles manquantes) / moyenne (manques ou jours sans ventes) / élevée.
- Catégories essentielles : achats alimentaires, boissons, salaires, loyer, énergie.
- Statut d'un agrégat = statut le moins fiable de ses composants.

## 7 bis. Résultat estimé fiable (v0.81, `src/lib/finance/{cost-of-goods,double-count,sales-metrics}.ts`)
### FIN-RESULT-001 — consommation par variation de stock (K-019)
- Par établissement et par catégorie du coût des marchandises (`food`, `beverage`).
- Chaîne d'inventaires **validés** I0 < I1 < … < In : I0 = dernier compté au plus tard la veille du début, In = premier compté le dernier jour ou après, plus les inventaires intermédiaires. I0 ou In peut manquer dès qu'il reste deux inventaires (C19-244) : les jours avant le premier et après le dernier restent aux achats à la date de facture, et l'avertissement les nomme. Chaque jour garde ainsi la même méthode quelle que soit la période affichée : les mois s'additionnent au total. Un comptage vaut fin de journée (comme `consumptionBetween`) : les achats d'un segment sont datés dans ]Ik ; Ik+1].
- Livraison et facture séparées par un inventaire validé (C19-216) : la facture d'une commande livrée, et l'avoir d'un article jamais livré, comptent au jour de la réception, dans un segment comme dans le repli aux achats. Sans inventaire entre les deux dates, la date de facture reste. Deux périodes voisines comptent ainsi l'achat une seule fois. Une livraison sans facture ALTAIR n'entre toujours pas dans le résultat.
- Produit reclassé (C19-390) : entre deux inventaires de la chaîne, ses achats suivent sa catégorie actuelle, comme les inventaires et la page Stocks. Les autres jours gardent la catégorie de la facture.
- Segment (Ik, Ik+1) : consommation = stock initial + achats nets (factures − avoirs, pièces non annulées) − stock final. Elle devient une charge synthétique couvrant [Ik + 1 jour ; Ik+1], proratisée sur la fenêtre (FIN-ALLOC-001) : facteur 1 quand les inventaires encadrent exactement la période (31/10 → 30/11 pour novembre), méthode « proratisée » et fiabilité moyenne sinon.
- Une catégorie n'utilise la méthode qu'entre deux inventaires voisins qui ont **tous deux** au moins une ligne de cette catégorie ; ailleurs elle reste aux achats à la date de facture, motif affiché.
- Moins de deux inventaires pour la fenêtre : repli sur FIN-PURCH-001 pour tout l'établissement, avec le motif (« aucun inventaire validé avant le JJ/MM/AAAA », « aucun inventaire validé le JJ/MM/AAAA ou après »).
- Livraison reçue sans facture (C19-217) : signalée dans les avertissements du résultat, avec montant et fournisseurs, jamais comptée d'office. Une facture du même fournisseur (ALTAIR ou Pennylane) de 5 jours avant à 35 jours après, ou une charge d'achats saisie sur ce jour, écarte l'avertissement.
- Consommation négative : conservée, alerte « vérifier les inventaires ou les avoirs », fiabilité faible.
- Statut toujours `estimated` ; fiabilité = la plus faible de la chaîne. Les sources citent les inventaires validés et la méthode de valorisation ; les justificatifs listent `inventaire:<id>`.
- Transferts entre établissements (v0.85, FIN-STOCK-008) : valeur signée par établissement et catégorie (− à l'établissement de départ, + à l'établissement d'arrivée), ajoutée aux achats nets du segment (consommation) ou, en repli, comptée comme charge synthétique de source `stock_transfer` (statut `estimated`, justificatif `transfert:<id>`). Le total d'un groupe contenant les deux établissements est inchangé ; dans un segment, le transfert reste daté du jour du transfert (charge `stock_transfer`), hors part proratisée de la consommation : il s'annule entre les deux établissements sur toute période, même si un seul côté est proratisé. Les transferts ne sont jamais des achats : ils n'entrent pas dans le contrôle de double comptage (FIN-RESULT-002).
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
- Heure, service, canal, serveur, remises, offerts, familles : calculés seulement à partir des ventes importées au format ALTAIR v2 (FIN-SALES-002 à 005, §7 ter). Absents des ventes de la période (données v1) : « Donnée manquante » avec le motif « importez au format ALTAIR v2 avec la colonne … » ; rien n'est calculé ni inventé.

## 7 ter. Format de ventes enrichi (v0.83, `src/lib/imports/sales-csv-v2.ts`, `src/lib/finance/{sales-metrics,service-periods}.ts`)
Le format `csv_altair_v2` est un format pivot ALTAIR (aucune hypothèse sur l'export natif Cashpad, K-113). Cashpad reste la caisse officielle : ALTAIR n'importe que des copies et ne modifie jamais ses données fiscales. Le format `csv_altair_v1` et les ventes déjà stockées gardent leur sens (lignes existantes : `format_version = 1`, champs enrichis NULL).

### FIN-SALES-002 — conversion du format v2
- Une ligne par article (`type_ligne` vide, `article` ou `vente`) ; des lignes de paiement facultatives (`type_ligne = paiement`). `reference` = numéro de ticket au sens strict ; `ligne` distingue deux articles identiques d'un même ticket.
- `montant_ttc` = encaissé **net** (après remise et offert) : c'est lui, et lui seul, qui fait le chiffre d'affaires. HT et TVA recalculés par `fromTTC` au taux de la ligne (contrôle `montant_ht` à 0,01 € près, comme en v1).
- `remise_ttc` et `offert_ttc` (≥ 0) sont des informations de gestion : jamais retirées une seconde fois du CA.
- `couverts` est une donnée par ticket : deux valeurs non vides différentes sur un même ticket sont refusées ; la valeur est stockée sur la première ligne article du ticket et 0 sur les suivantes ; un ticket sans valeur garde NULL sur toutes ses lignes. Le panier moyen (§7) reste donc juste sans modification.
- Lignes de paiement : hors CA ; `date`, `reference`, `mode_paiement`, `montant_ttc` obligatoires ; `taux_tva`, `montant_ht`, `produit`, `quantite`, `remise_ttc`, `offert_ttc`, `couverts` interdits ; un paiement sans article du même ticket dans le fichier est refusé ; Σ paiements = Σ TTC des articles du ticket **au centime** (sinon erreur sur la première ligne de paiement du ticket, avec la plage de lignes). Pourboires et rendu de monnaie non représentables (K-112). Le mode de paiement des articles d'un ticket qui a des lignes de paiement est ignoré (avertissement).
- Colonne absente du fichier → NULL (« non fourni », affiché « Donnée manquante ») ; colonne présente mais cellule vide → NULL, sauf `remise_ttc` et `offert_ttc` qui valent 0,00 (aucune remise).
- Quantité : décimale à 3 décimales au plus, ≠ 0, |q| ≤ 100 000 ; avertissement si son signe est opposé à celui du montant. Heure : `H:MM`, `HH:MM`, `HH:MM:SS`, `12h30`, 0–23 h ; une date « AAAA-MM-JJ HH:MM » remplit l'heure, une heure contradictoire est refusée. La date reste la date de service (une vente à 00:30 reste sur la journée de la caisse).
- Doublons : empreinte de ligne = empreinte v1 (`v1RowHash`) quand aucun champ enrichi n'est renseigné (même vente reconnue d'un format à l'autre), sinon `sha256("v2|…")` sur les champs v1 et enrichis ; paiement : `sha256("pay|date|ref|mode|ttc|occurrence")`. **Doublon par ticket** : un import v2 est refusé si un ticket (date, référence) de l'établissement existe déjà dans un autre lot, quel que soit son format ; un import v1, seulement si ce ticket existe déjà dans un lot v2. Tant qu'aucun lot v2 n'existe, le v1 se comporte exactement comme avant. Import tout ou rien, erreurs numérotées par ligne et par colonne.

### FIN-SALES-003 — répartitions
- Catégorie (clé sans accents, casse et espaces repliés ; calculée aussi pour le v1), famille, heure, service, canal, serveur, produits.
- Famille : règle produit, sinon règle catégorie, sinon « Non classé » ; appliquée **à la lecture** (changer une règle requalifie aussi le passé ; chaque changement est tracé au journal d'audit, K-111). Aucune famille configurée : « Donnée manquante » (« configurez les familles dans Ventes › Réglages »).
- Heure : heure d'horloge `HH` de la vente, tri à partir de 05 h (00 h–04 h après 23 h).
- Service : celui du fichier, sinon déduit de l'heure selon les horaires de service de l'établissement de la ligne (plage [début, fin[, qui peut passer minuit ; plages sans chevauchement), sinon « Non renseigné ». Les horaires sont eux aussi appliqués à la lecture ; la formule le dit.
- Serveur : donnée personnelle de salarié, détail visible seulement avec le droit « team.view » (sinon « Non communiqué », K-114).
- Par case : Σ HT, Σ TTC ; part du CA HT au centième par le plus fort reste (FIN-ALLOC-002) sur 100,00 ; part « Donnée manquante » si une case ou le total est négatif. Produits : 20 premiers par CA HT, Σ quantité (3 décimales), part arrondie au centième.
- Couverture = CA HT (valeur absolue) des lignes renseignées ÷ CA HT total × 100 ; fiabilité élevée à 100 %, moyenne dès 80 %, faible sinon. Aucune ligne renseignée : liste vide et couverture « Donnée manquante ».

### FIN-SALES-004 — remises et offerts
- Remises TTC = Σ `remise_ttc` des lignes qui le renseignent ; HT recalculé ligne à ligne au taux de la ligne (`fromTTC`). Même règle pour les offerts.
- Aucune ligne de la période ne renseigne la valeur : « Donnée manquante ». Seules certaines lignes la renseignent (v1 ou colonne absente) : valeur calculée sur ces lignes, fiabilité faible, avertissement « total sous-estimé ».
- Taux de remise et d'offert = (remises + offerts) ÷ (CA TTC + remises + offerts) × 100, sur les lignes qui portent les deux informations, arrondi au centième ; « Donnée manquante » si l'une manque ou si le dénominateur est nul ou négatif.

### FIN-SALES-005 — tickets et paiements
- Tickets : même formule (couples distincts). Toutes les lignes de la période au format v2 : numéros de ticket réels, fiabilité élevée, sans avertissement (K-103 résolu pour le v2). Mélange v1/v2 : fiabilité moyenne, l'avertissement donne le nombre de lignes v1. Ticket moyen : même règle de fiabilité.
- Modes de paiement : pour un ticket qui a des lignes de paiement, ce sont elles qui alimentent les cases (ses articles comptent comme renseignés) ; les autres tickets restent sur le mode de leur ligne. La somme est inchangée (paiements = TTC du ticket, FIN-SALES-002). L'avertissement « plusieurs moyens non représentable » n'est émis que s'il reste des lignes v1 (K-104 résolu pour le v2).

### FIN-SALES-006 — tickets (v0.102, `src/lib/finance/sales-detail-tickets.ts`)
- Un ticket = lignes de même (établissement, date de service, numéro). Totaux HT, TVA, TTC = sommes exactes des lignes ; couverts = somme des couverts déclarés (portés par la première ligne en v2), « Donnée manquante » si aucune ligne n'en porte ; articles = Σ quantités, manquant si une ligne n'a pas de quantité.
- Paiements : lignes de paiement v2 du ticket. Écart = Σ paiements − TTC, signalé (jamais corrigé). Signaux : ligne négative (montant ou quantité), ticket à 0, remise, offert, écart de paiement, plusieurs serveurs. Ce sont des faits du fichier, à contrôler dans la caisse officielle.

### FIN-SALES-007 — indicateurs détaillés et comparaison
- Ticket moyen TTC = CA TTC ÷ tickets ; dépense par couvert = CA TTC des tickets avec couverts ÷ couverts (tickets sans couverts, comme le bar ou l'emporté, écartés et comptés dans l'avertissement, C19-301) ; articles par ticket = Σ quantités ÷ tickets (seulement si toutes les lignes ont une quantité). Arrondis au centime (Money) ou au centième.
- Comparaison : période précédente de même durée (de 2 à 6 jours : les mêmes jours, la semaine d'avant, C19-175 ; mois entiers : autant de mois entiers juste avant, C19-265) ou même période N-1 (mois entiers : mêmes dates ; sinon mêmes jours de la semaine, 364 jours avant, comme Mon argent, C19-086), avec les mêmes filtres. Ventes reçues en partie : la comparaison garde le même nombre de jours, comptés depuis son début (C12-199). Évolution en % (pt pour un pourcentage), aucune si l'une des valeurs manque.
- Filtres (service, jour de semaine ISO, canal, serveur, table) appliqués ligne à ligne : un ticket partagé est réparti entre les groupes. Le filtre et le détail serveur exigent « team.view » (K-114).

### FIN-SALES-008 — produits
- Regroupement par libellé normalisé (sans accents, casse ni espaces multiples). Prix moyen encaissé TTC = CA TTC ÷ quantité (après remise ; les offerts le font baisser). Taux de présence = tickets contenant le produit ÷ tickets dont au moins un produit est connu × 100 (C19-302). Parts au centième par le plus fort reste (somme 100,00 %), non calculées si un montant est négatif.
- Comparaison : CA et quantité du produit sur la période de comparaison ; 0 s'il n'y était pas vendu alors que la période a des ventes avec produit ; « Donnée manquante » si elle n'a aucune vente avec produit. Les produits vendus seulement sur la période de comparaison sont listés (20 plus gros, nombre total dit). Période de comparaison en partie sans nom de produit : c'est dit sous le tableau (C19-304). Quantité connue sur une partie des lignes : « total sous-estimé », sur les deux périodes (C12-201).

### FIN-SALES-009 — jours × heures, services, serveurs, tables
- Grille : CA HT d'un créneau (jour de semaine de la date de service × heure de vente) ÷ jours de ce jour de semaine où l'établissement a au moins une vente avec son heure (C19-300), arrondi au centime. Lignes sans heure hors grille (couverture affichée).
- Service : colonne « service », sinon déduit de l'heure et des horaires réglés. CA moyen par service = CA HT ÷ occurrences (établissement × date × service, sans tenir compte des majuscules, accents et espaces, C12-198).
- Taux de remise d'un groupe = remises TTC ÷ (CA TTC + remises TTC) × 100, sur les seuls fichiers qui donnent la colonne remise (C19-303).
- Table : rotation = tickets de la table ÷ services occupés (jour × service) ; rotation moyenne = tickets avec table ÷ (table × jour × service) occupés.

### FIN-SALES-010 — serveurs reliés aux salariés et CA par heure travaillée (v0.102, `src/lib/finance/server-productivity.ts`)
- Clé d'un serveur : établissement + nom de caisse normalisé (casse, accents et espaces ignorés).
- Association : celle enregistrée par la direction prime (y compris « pas un salarié ») ; sinon automatique quand **un seul** salarié de l'établissement correspond, au premier niveau non vide parmi : prénom + nom (dans les deux ordres), « Prénom N. », prénom seul. Plusieurs candidats : « à choisir », jamais deviné. Les associations automatiques ne sont pas stockées.
- Heures : minutes retenues par jour pour ce salarié **dans le même établissement** sur la période (validées, sinon pointées, sinon planning publié ; même règle que FIN-PAYROLL-001), les seuls jours où cet établissement a une vente au nom d'un serveur, quel qu'il soit : planning à venir et fichier de caisse pas encore reçu restent dehors, et c'est dit (C19-306).
- CA HT par heure = CA HT du serveur × 60 ÷ minutes, arrondi au centime ; tickets par heure = tickets × 60 ÷ minutes, deux décimales. Statut « estimé ». Fiabilité haute si aucune minute ne vient du planning, moyenne si une partie, basse si toutes.
- Sans association ou sans heures : « Donnée manquante » avec la raison, jamais 0. Classement par CA HT par heure ; les serveurs sans heures sont listés sans rang.

### FIN-COMPARE-002 — N-2
- Même période deux ans avant (`sameYearsBack(p, 2)`), même règle que N-1 : un mois entier reste un mois entier, un 29 février devient le 28. « Donnée manquante » si les ventes N-2 ne sont pas importées.

## 9. Factures d'achat (FIN-PURCH-001, `src/lib/finance/purchase.ts`)
- HT de ligne = quantité × prix unitaire HT (prix stocké à 6 décimales, quantité à 4), arrondi au centime, demi vers le haut.
- TVA : calculée **par taux** sur la somme des HT de ce taux puis arrondie (présentation des factures françaises, CGI art. 242 nonies A). Elle peut différer d'un centime de la somme des TVA de ligne arrondies : c'est voulu et testé.
- TTC = HT + TVA (contrainte en base). Le TTC imprimé sur la pièce est saisi pour contrôle ; un écart est affiché, jamais corrigé automatiquement.
- Avoir : mêmes règles, montants stockés positifs, déduits des achats et du résultat.
- Une pièce n'est jamais modifiée (trigger PostgreSQL) : annulation avec motif, puis nouvelle saisie.
- Résultat estimé : chaque pièce non annulée devient une charge datée du jour de la facture, par catégorie de ligne, **sauf** pour les catégories food et beverage d'un établissement pour les jours situés entre deux inventaires validés : la consommation les remplace (FIN-RESULT-001, §7 bis). Les autres jours, achats ≠ consommation : la méthode « achats à la date de facture » est affichée avec son motif.
- Variation de prix = (dernier − précédent) ÷ précédent × 100, arrondie à 0,1 ; alerte à partir de +5 %.

## 10. Stocks et fiches techniques (FIN-STOCK-001, `src/lib/finance/stock.ts`)
- Unités convertibles : g ↔ kg, cl ↔ L. Toute autre unité doit être identique à l'unité d'achat de l'article.
- Valeur d'une ligne d'inventaire = quantité × dernier prix unitaire HT d'achat à la date du comptage (établissement de l'inventaire, factures non annulées), arrondie au centime. Pas de prix connu = validation refusée.
- Consommation d'une période = stock initial + achats nets (factures − avoirs, datés après l'inventaire initial et jusqu'au final inclus) − stock final, par catégorie. Statut : estimation de gestion.
- Date d'entrée en stock (CA19-02) : la facture d'une commande livrée compte au jour de la réception, à son prix, avec les avoirs d'articles jamais livrés ou facturés en trop. Les autres avoirs et les factures sans commande gardent leur date. Une réception sans facture compte au prix livré ; l'avoir d'un article jamais livré n'est alors pas déduit (C19-212).
- Coût d'une fiche = Σ quantité convertie × dernier prix HT (tous établissements accessibles), sans arrondi intermédiaire ; coût par portion = total ÷ portions. Un ingrédient sans prix rend le total « Donnée manquante ».
- Prix de vente HT = TTC ÷ (1 + TVA). Food cost = coût par portion ÷ prix HT × 100, arrondi à 0,1 ; alerte à partir de 32 %. Coefficient = prix HT ÷ coût par portion, arrondi à 0,01.

## 11. Stock en continu et pertes (FIN-STOCK-002, `src/lib/services/purchasing/stocks-niveaux.ts`)
- Stock d'un produit dans un établissement à une date = quantité du dernier inventaire validé à cette date (inconnu si la case y est restée vide, voir ci-dessous) + quantités des factures − quantités des avoirs liés au produit, datées après l'inventaire, hors pièces annulées + quantités reçues par transfert − quantités envoyées par transfert (transferts non annulés, FIN-STOCK-008) − pertes non annulées datées après l'inventaire. Sans inventaire validé : « Donnée manquante » (un transfert reçu ne crée pas de stock connu).
- Case laissée vide au dernier inventaire validé = non compté : stock inconnu (« Non compté »), sauf produit épuisé au comptage précédent sans entrée depuis, ou entré pour la première fois après l'inventaire (départ à 0) (C03-002, v0.920).
- Prix retenu : dernière facture de l'établissement à la date ; à défaut, prix catalogue de la fiche produit (daté de sa saisie) ; sinon « Donnée manquante ». Ce prix sert aussi aux inventaires et aux fiches techniques.
- Perte : quantité convertie dans l'unité de stock (4 décimales), valeur = quantité × prix retenu à la date de la perte, arrondie au centime. Une perte n'est pas une charge supplémentaire (l'achat est déjà compté) : c'est une information de gestion.
- Quantité à commander = max(stock cible − stock, 0).
- Depuis v0.84, un **stock théorique** (ventes × fiches) s'affiche à côté, comme un chiffre séparé : il ne modifie ni cette quantité, ni l'état, ni la quantité à commander, ni la valeur (§17, FIN-STOCK-005, K-118).

## 12. Commandes et réceptions (FIN-PURCH-002, `src/lib/finance/purchase.ts`, `src/lib/services/purchasing/orders.ts`)
- Ligne de commande = quantité (en unité de stock) × prix HT, arrondie au centime. Avec un conditionnement : quantité = colis × contenance ; colis proposés = ⌈(cible − stock − en cours de livraison) ÷ contenance⌉.
- Frais de port : fixes ; ou pourcentage du total des lignes arrondi au centime ; ou paliers (le palier dont le seuil est le plus haut atteint, seuil inclus ; seuils strictement croissants). Le minimum de commande est comparé au total des lignes, hors frais.
- Réception : montant livré = Σ quantité reçue × prix reçu, arrondi au centime. Les quantités reçues entrent dans le stock à la date de réception ; la facture liée à la commande ne les recompte pas (seules ses lignes servent à la comptabilité d'achat).
- Prix retenu : la réception remplace la facture si elle est plus récente.

## 13. Demandes d'avoir (FIN-PURCH-003, `src/lib/services/finance/credit-requests.ts`)
- Ligne = quantité × prix unitaire HT, arrondie au centime ; total = somme des lignes. Écarts proposés depuis une réception (contrôle FIN-PURCH-007 depuis v0.85) : erreur de quantité = (facturé − reçu) au prix facturé, si hors tolérance ; manquant = max(0, commandé − max(reçu, facturé)) × prix commandé, seulement si l'écart de réception sort de la tolérance (jamais deux fois la même quantité ; une ligne conforme ne propose rien) ; erreur de prix = reçu × (prix livré − prix commandé), si positif.
- Mois clôturé (C19-146) : une demande qui retire des produits du stock, ou l'annulation qui les remet, est refusée si elle touche le coût des marchandises d'un mois clôturé. La demande sans retrait reste possible. Une ligne à 0 € n'est jamais réclamée (C19-147).
- Une demande n'est ni un achat ni un avoir : elle n'entre ni dans les achats ni dans le résultat estimé. Seul l'avoir saisi (pièce du fournisseur) réduit les achats ; l'écart obtenu = avoir HT − demandé HT.
- Stock : une demande ne le modifie pas, sauf option « retirer du stock » (perte « retour fournisseur », valorisée au dernier prix connu à la date de la demande). Un avoir lié à une livraison réceptionnée ne modifie pas le stock (la réception porte les quantités) ; un avoir sans réception diminue le stock de ses quantités.

## 14. Sous-recettes et prix conseillé (FIN-RECIPE-002, `src/lib/finance/recipe-graph.ts`)
- Coût d'une ligne « préparation » : quantité × (coût total de la préparation ÷ portions) en portions, ou quantité convertie dans l'unité de rendement × (coût total ÷ rendement). Aucun arrondi intermédiaire.
- Une préparation dont un ingrédient n'a pas de prix rend la fiche « Donnée manquante » ; une boucle ou plus de 5 niveaux rendent le coût non calculable.
- Part d'une ligne = coût de la ligne ÷ coût total × 100, arrondi à 0,1.
- Prix conseillé HT = coût par portion ÷ (1 − marge minimum) ; TTC = HT × (1 + TVA), arrondi aux 10 centimes supérieurs. Marge minimum par défaut : 70 %.

## 15. Valorisation du stock et mercuriales (FIN-STOCK-003, `src/lib/finance/valuation.ts`, `src/lib/services/purchasing/price-import.ts`)
- Méthode choisie par l'organisation (dernier prix par défaut). Stock de départ = dernier inventaire validé (quantité et coût unitaire figé) ; entrées = réceptions (prix livré) et factures hors commande datées après lui, jusqu'à la date ; les avoirs ne sont pas des entrées.
- Dernier prix : quantité × dernier prix d'achat connu à la date. Une ligne à 0 € (offerte, ou reçue sans prix connu) n'est pas un prix : le dernier prix payé reste (C03-285).
- CUMP : coût = (Qd × Cd + Σ q × p) ÷ (Qd + Σ q) ; sans entrée valorisable, le dernier prix. Valeur = quantité × coût, arrondie au centime.
- FIFO : la quantité restante est valorisée aux entrées les plus récentes, puis au stock de départ, puis au dernier prix pour le surplus. Entrée sans prix : dernier prix.
- Prix inconnu : « Donnée manquante » (jamais 0). Stock nul ou négatif : valeur 0. Inventaire validé : coût unitaire = valeur ÷ quantité (6 décimales), figé ; changer de méthode ne le modifie pas.
- Estimation de gestion : la valeur comptable du stock reste celle de Pennylane.
- Mercuriale : prix HT par unité de stock (ou prix du colis ÷ contenu du colis), 6 décimales. Variation = (nouveau − ancien) ÷ ancien × 100, arrondie à 0,1 ; ancien = dernier prix connu. Hausse signalée au-delà du seuil réglé (v0.85, FIN-PURCH-004 : défaut du cahier des charges 5 %, strictement supérieur ; l'ancien seuil fixe de +20 % est supprimé). L'application crée ou met à jour l'offre du fournisseur (FIN-PURCH-006). Le coût des fiches techniques et la détection des hausses retiennent un prix catalogue daté du jour du dernier achat ou plus récent ; la valorisation du stock reste aux prix payés. Prix catalogue du produit : seulement la mercuriale de son fournisseur habituel (ou du premier fournisseur connu) ; chez un autre fournisseur, seule son offre change et la variation se compare à son propre prix (C03-024). Mercuriale plus ancienne que le prix en cours : gardée dans l'historique, sans le remplacer. Mercuriale à venir : utilisée à partir de sa date, pour les fiches comme pour les commandes (C03-025).

## 16. Masse salariale chargée estimée (v0.82, `src/lib/finance/payroll-cost.ts`, `src/lib/team/day-hours.ts`, `src/lib/services/team/payroll-cost.ts`)
Estimation de gestion : elle ne remplace ni les bulletins de paie (cabinet de paie ou expert-comptable) ni la comptabilité Pennylane. Statut toujours `estimated`.

### FIN-PAYROLL-001 — heures et taux
- Heures d'un salarié, dans un établissement, un jour, dans cet ordre (`chooseDayMinutes`, partagé avec la préparation de paie) : 1. shifts du jour **tous validés** : heures réelles saisies (`realWorkedMinutes`, méthode `validated` ; un « non venu » validé = 0) ; 2. sinon pointages « ok » (sessions reconstituées, méthode `clock`) ; les pointages « à valider » sont ignorés et comptés dans un avertissement ; 3. sinon heures planifiées d'une semaine **publiée** (`planning_weeks.published_at` renseigné, méthode `planning`).
- Shifts d'une semaine en brouillon : non comptés, sauf ceux déjà validés (C12-177 : un midi validé compte même si le soir ne l'est pas encore) ; avertissement « X h planifiées dans une semaine non publiée, non comptées ». La préparation de paie (`payrollMonth`) reprend, elle, le planning même non publié (inchangé, signalé « à défaut »).
- Les heures sont rattachées à l'établissement du shift ou du pointage, pas au rattachement actuel du salarié (même règle que `payrollMonth` pour une mutation).
- Entre établissements : des heures validées ou pointées d'un salarié un jour dans un établissement priment sur ses heures **seulement planifiées** le même jour dans un autre (mutation sans déplacer le shift) ; ces heures planifiées ne sont pas comptées (dans une journée validée en partie, la partie validée reste comptée et prime elle aussi, C12-178), avertissement « X h planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement le même jour ». Limite : deux demi-journées réelles, l'une pointée et l'autre seulement planifiée, ne comptent que la partie pointée (sous-estimation signalée).
- Taux = contrat en vigueur **le jour travaillé** (`isActiveOn`, avenant : la version la plus récente qui couvre le jour) : `hourly_rate_gross` (méthode `hourly`) ; sinon salaire mensuel brut ÷ (durée hebdomadaire du contrat × 52 ÷ 12) (méthode `monthly_converted`, règle déjà appliquée par `hourlyRate()` au planning, documentée ici ; fiabilité au plus moyenne) ; sinon **Donnée manquante** pour ces heures (dirigeant, stagiaire sans gratification saisie, contrat sans taux, aucun contrat ce jour-là) : elles sont comptées dans les heures mais pas valorisées, avertissement « masse salariale sous-estimée », fiabilité faible.
- Brut = Σ taux × minutes ÷ 60 en décimal, **sans arrondi intermédiaire** (§2 ; `grossCost()`, qui arrondit à chaque appel, n'est pas utilisé) ; arrondi au centime seulement sur les totaux (établissement, sélection, salarié du détail).
- Inclus depuis le lot 8 (v0.187, FIN-011) : majorations des heures au-delà de 35 h (HCR +10/+20/+50 %) et des heures complémentaires (+10 % puis +25 %), calculées sur la **semaine entière** (lundi → dimanche, jours hors période lus sans être chiffrés) et comptées le jour où elles sont faites (C19-246, ADR-517 ; avant : au dernier jour travaillé), comme le suivi FIN-PAYROLL-013 : une semaine à cheval est partagée entre ses deux mois ; une prime d'un jour sans heures compte ce jour-là (C19-247) ; provision de congés payés de 10 % (règle du dixième) ; primes saisies. Repas validés : la nourriture est déjà dans le coût des marchandises et l'avantage est repris sur le net, seules les **cotisations patronales** sur l'avantage s'ajoutent à la masse chargée (jamais au brut).
- Plusieurs établissements d'une même société (v0.932) : le seuil de la semaine compte aussi les heures validées ou pointées des autres établissements, comme la feuille de paie (FIN-012, `splitWeekAcross`). Chaque établissement garde les heures majorées faites chez lui ; un planning non pointé ailleurs ne compte pas. Deux sociétés = deux employeurs, donc deux semaines séparées. Même règle dans le suivi prévu / réel depuis la v0.1075 (C19-074), congés payés de la semaine compris.
- Salaires du comptable (comptes 64) : repris sur un restaurant seulement si la société n'emploie personne dans un autre restaurant sans Pennylane à lui (v0.1075, C19-077) ; sinon chaque restaurant garde son estimation, et l'avertissement le dit.
- Non inclus, cité dans les avertissements : absences rémunérées hors congés payés, intérimaires, réductions de cotisations propres à chaque salarié (voir FIN-PAYROLL-003).
- Fiabilité : faible si un taux manque ou si des pointages sont à valider ; moyenne si des heures viennent du planning, d'un salaire mensuel converti, ou si des heures majorées existent ; élevée sinon.

### FIN-PAYROLL-002 — charges patronales
- Masse salariale chargée = brut × (1 + `employer_charge_pct` ÷ 100), jour par jour, avec la version du coefficient **en vigueur le jour travaillé** (table `payroll_parameters`, versionnée par établissement : `effective_from` inclus jusqu'à la version suivante ; N-1 et N-2 gardent le taux de leur époque).
- Version partielle : un champ laissé vide reprend la valeur de la version précédente (coefficient : la version la plus récente ≤ jour travaillé **qui renseigne un coefficient** ; seuil : idem pour `labor_alert_pct`). Enregistrer la même date d'effet met la version à jour et garde la valeur d'un champ laissé vide ; pour effacer une valeur, on supprime la version (motif, audit).
- Le coefficient est saisi par le restaurant (droit « budget.manage ») avec l'origine du taux (`source_note`), et toujours affiché avec la mention **« à valider par l'expert-comptable »**. **Aucune valeur par défaut** : ce document n'en définit aucune et ALTAIR n'invente pas de taux.
- Sans version, coefficient vide, ou jour travaillé antérieur à la première version : masse salariale chargée de l'établissement = **Donnée manquante** ; le brut reste affiché ; **rien n'est injecté** dans le résultat ; la catégorie « payroll » reste manquante (sauf charge saisie), avec l'avertissement « coefficient de charges patronales non renseigné ».
- Injection : une charge synthétique `payroll_estimate` (id `masse:<établissement>:<du>:<au>`, justificatif `masse-salariale:…`) par suite de jours non remplacés (FIN-PAYROLL-003), bornée aux jours travaillés de la fenêtre : facteur de prorata 1 (FIN-ALLOC-001), montant à pleine précision.
- Total de plusieurs établissements : somme des établissements calculés ; un établissement sans coefficient est signalé (« N établissement(s) sans coefficient ») et la fiabilité du total passe à faible.
- Détail par salarié (heures, brut estimé, méthode du taux) : seulement avec le droit « team.view » en plus de « finance.view » (jamais plus que ce que montre déjà `/planning`).
- Sans « team.view » (rôle lecture seule) : les totaux brut et chargé, les heures et l'alerte d'un établissement restent affichés, même avec un seul salarié valorisé (choix du porteur du 29/11/2026, K-109) ; seul le détail par salarié est réservé à « team.view ».

### FIN-PAYROLL-003 — pas de double comptage avec la paie saisie ou importée (même approche que FIN-RESULT-002)
- Il n'existe **aucun import** depuis un logiciel de paie ou le cabinet (K-108) : la paie arrive dans ALTAIR comme une charge « salaires et cotisations » saisie (ponctuelle ou récurrente, déroulée par FIN-ALLOC-003) ou comme une ligne de facture d'achat de cette catégorie (intérim). La règle porte sur la catégorie, quelle que soit la source.
- Candidate : charge « payroll » (échéance par échéance) du même établissement dont la période contient des jours de masse salariale estimée dans la fenêtre. Une charge qui ne couvre aucun jour estimé compte telle quelle.
- Sans décision (statut autre que prévisionnel) : **la charge fait foi** ; elle compte dans le résultat et l'estimation est retirée sur les jours qu'elle couvre ; motif visible « Masse salariale estimée remplacée par la charge « libellé » (… € HT sur la période) du JJ/MM au JJ/MM ».
- « keep » (« s'ajoute à l'estimation » : prime, mutuelle, médecine du travail…) : les deux comptent. « exclude » : la charge est exclue du résultat (conservée) et l'estimation retenue — **seulement si l'estimation de l'établissement est injectée** (coefficient connu pour chaque jour valorisé) ; sinon la charge reste comptée, motif « comptée malgré la décision « exclure » : aucune masse salariale chargée estimée n'est injectée », rien ne la remplacerait.
- Charge **prévisionnelle** sans décision : l'estimation prime sur les jours « couverts » de sa période : les semaines (lundi → dimanche) qui ont des heures estimées injectées, et la période complète d'une charge réelle qui remplace l'estimation. La prévision reste comptée au prorata des autres jours (une part par suite de jours non couverts, montant × jours ÷ jours de la période, même id) : planning publié la première semaine seulement → la prévision compte pour les trois autres. Sans estimation injectée (pas de coefficient), elle compte entièrement. Le motif donne la part restée comptée (`keptHt`).
- Factures d'achat « salaires et cotisations » (intérim) : jamais traitées comme un doublon (personnes hors planning), comptées en plus, avertissement sur le résultat.
- Rien n'est supprimé ; la décision réutilise `expense_entries.double_count_decision`, droit « expenses.create », audit `expense.double_count_decision`. À la saisie d'une charge « salaires et cotisations », un avertissement explique la règle.

### FIN-PAYROLL-004 — alerte masse salariale / CA
- Ratio = labor cost après FIN-PAYROLL-003 (charges « payroll » retenues + masse salariale chargée estimée injectée) ÷ CA HT × 100, par établissement, sur les jours clos et vendus : du 1er du mois au dernier jour vendu avant aujourd'hui ; les 5 premiers jours du mois, le mois précédent (C19-122). Même période pour les règles « masse salariale » et « coût nourriture » des automatisations. Aucune vente sur la période : aucune alerte.
- Seuil = `labor_alert_pct` de la version la plus récente en vigueur à la fin de cette période qui en renseigne un ; sinon l'objectif `labor_cost_pct` du budget du mois. Ni l'un ni l'autre : **aucune alerte** (aucun seuil inventé).
- Alerte (gravité « attention », type `masse_salariale`) si le ratio dépasse strictement le seuil. Aucune alerte si le CA ou le ratio est « Donnée manquante », ou si la fiabilité est « aucune ». Droit « finance.view » ; le texte ne contient que des agrégats (aucun salaire individuel), mention « estimation, pas la paie » ; montant en format français (`formatEUR`) ; sans « team.view » et avec moins de deux salariés valorisés, montant et heures « non communiqués ».

### FIN-SALES-LATE-001 — ventes pas toutes reçues (C19-124, C19-125)
- Jours manquants = jours clos après la dernière vente reçue, jusqu'à la fin de la période, hors fermeture hebdomadaire habituelle, jours fériés et fermetures notées. Des ventes reçues après la période : fermeture, rien ne manque.
- Résultat et Mon argent : avertissement à partir de 2 jours manquants. Comparaison des établissements et résumé du lundi : au-delà d'un cinquième des jours clos de la période, les ratios restent affichés mais ne sont ni classés ni colorés.

- Seuil de rentabilité (C19-132) : mois en cours arrêté à hier ; ventes en retard dites, et « seuil non atteint » n'est plus en rouge. Charges fixes porte le même avertissement que Résultat (C19-133).
- Aucune charge connue sur la période (C19-353) : charges fixes, variables et seuil « Donnée manquante », jamais un seuil de 0 € déjà atteint.
- Fermetures notées (C19-134) : `enteredClosures` (Réservations et HACCP) partout où un jour fermé compte, y compris l'objectif du mois et les commandes du jour.
- Bilan d'un mois en cours (C19-135) : un an avant aux mêmes jours de semaine, comme `yearCompareMode`.
- Clôture d'un mois (C19-137) : les ventes en retard ou les trous du mois sont dits avant de clôturer, car leur import est refusé ensuite. Rien n'est bloqué.
- Bénéfice, Pré-bilan et fichiers Excel et PDF de Mon argent (C19-138) : mêmes ventes manquantes dites que sur Résultat.
- Trou au milieu des ventes (C19-128) : au moins 3 jours d'ouverture habituels de suite sans vente, avec des ventes avant et après. Dit comme une information (fermeture possible), aucun chiffre corrigé. Rien n'est dit quand tout le chiffre d'affaires vient du comptable.
- Écart de stock (C19-127) : les jours d'ouverture sans vente entre les deux inventaires sont dits et rendent l'écart « fiabilité faible ». Au-delà d'un cinquième des jours, l'écart reste affiché mais ne déclenche plus d'alerte et n'est plus comparé.

### FIN-PAYROLL-005 — suivi prévu / réel (v0.134, `src/lib/finance/payroll-tracking.ts`)
- **Prévu** : chaque shift affecté du planning (semaine publiée ou non ; minutes des semaines non publiées signalées) × taux horaire brut du contrat en vigueur le jour planifié.
- **Réel** : par salarié et par jour, heures validées sinon pointées (`chooseDayMinutes`, jamais le planning), jusqu'à aujourd'hui inclus. Un « non venu » validé vaut 0 minute (réel connu). Un jour passé planifié sans validation ni pointage n'a pas de réel : « Non confirmé », heures listées, jamais 0.
- **Chargé** : × (1 + coefficient ÷ 100), version en vigueur le jour (`chargeRateAt`). Une tranche dont une minute valorisée n'a pas de coefficient : chargé « Donnée manquante », brut affiché. Minutes sans taux : non valorisées, signalées.
- Calcul en décimal, arrondi au centime sur chaque tranche affichée (jour, équipe, semaine, total) seulement.

### FIN-PAYROLL-006 — écart et projection
- **Écart** = réel chargé − prévu chargé **limité aux personnes et aux jours où le réel est connu** (périmètre comparable, personne par personne depuis la v0.1075 : un seul pointage ne rend pas toute la journée comparable). Positif : plus cher que prévu.
- **Projection** = réel chargé à date + prévu chargé des shifts d'aujourd'hui pas encore pointés et des jours **après** aujourd'hui ; statut `forecast`. Un jour passé sans réel n'est pas compté (ni en réel, ni en prévu).

### FIN-PAYROLL-007 — ratio au CA et seuil
- CA HT = Σ ventes importées du jour (« sales.view » requis, sinon « Donnée manquante »).
- Ratio réel = Σ chargé réel ÷ Σ CA HT × 100, sur les seuls jours complets (aucune heure planifiée sans validation ni pointage) qui ont **les deux** ; un jour incomplet déjà au-dessus du seuil reste signalé ; ratio planning = même calcul avec le prévu. 2 décimales, arrondi au plus proche.
- Seuil = celui de FIN-PAYROLL-004 (paramètre, sinon objectif labor cost du budget du mois). Un jour est « au-dessus du seuil » si son ratio réel dépasse strictement le seuil. Sans seuil : aucun signalement.

### FIN-PAYROLL-008 — regroupements et droits
- Par équipe : équipe du shift ; un réel sans shift (pointage seul) prend l'équipe de la fiche salarié. Par semaine : lundi → dimanche, tronquée à la période.
- « finance.view » pour les totaux ; détail par jour, semaine et équipe seulement avec « team.view » (K-109). Période de 93 jours au plus.

### FIN-PAYROLL-009 — coût des shifts du planning (v0.134, `src/lib/finance/shift-cost.ts`)
- Par salarié, shifts de la semaine (lundi → dimanche, cet établissement) triés par date et heure de début ; chaque minute a une position dans la semaine.
- Taux : contrat en vigueur le dernier jour planifié du salarié dans la semaine. Majoration selon la position : temps partiel, de la durée du contrat au dixième au-delà +10 %, puis +25 % jusqu'à 35 h ; au-delà de 35 h +10 % (36e à 39e), +20 % (40e à 43e), +50 % (44e et suivantes), y compris pour les heures prévues au contrat (39 h, 42 h). Heures « supp. » = minutes au-delà de la durée du contrat (35 h pour un extra).
- Coût = minutes × taux × (1 + majoration) × (1 + coefficient du jour) ; sans coefficient : brut, signalé. Sans taux : non valorisé, signalé.

### FIN-PAYROLL-010 — heures max, productivité, % des ventes
- Heures max = ventes budgétées ÷ productivité minimale (paramètre versionné, aucune valeur par défaut). Productivité = ventes budgétées ÷ heures planifiées. % = coût ÷ ventes budgétées × 100 ; maximum = seuil de FIN-PAYROLL-004. Sans ventes ou sans paramètre : « Donnée manquante », aucun dépassement signalé.

### FIN-PAYROLL-011 — ventes budgétées d'un jour
- 1) saisie du jour (`planning_day_budgets`) ; 2) CA prévu de la semaine − jours saisis, réparti (`allocate`, au centime) selon les ventes du même jour de semaine N-1 (J-364) si les jours restants en ont tous, à parts égales sinon ; 3) prévision ALTAIR du jour (FIN-FORECAST-001, rôles avec « finance.view » et « sales.view », jour non fermé) ; 4) budget CA du mois ÷ nombre de jours d'ouverture du mois ; 5) ventes réelles J-364. Un jour de fermeture (noté dans Réservations ou HACCP, ou jour de repos habituel sur les six dernières semaines de vente) vaut 0 € sauf saisie du jour, et ne prend aucune part de la semaine ni du mois (C19-198). Semaine = somme des jours si chaque jour en a une, sinon « Donnée manquante ».

### FIN-PAYROLL-012 — salaire mensuel ⇄ taux horaire (`src/lib/team/salary.ts`)
- Heures payées par mois = (min(durée, 35) + heures 36-39 × 1,10 + heures 40-43 × 1,20 + heures au-delà × 1,50) × 52 ÷ 12. Mensuel = taux × heures payées (au centime) ; taux = mensuel ÷ heures payées (4 décimales). Aussi utilisé par `hourlyRateWithMethod` (masse salariale estimée).

### FIN-PAYROLL-013 — majorations dans le suivi prévu / réel (v0.134)
- Le prévu et le réel de Finance › Masse salariale appliquent les mêmes majorations que le bandeau du planning (`premiumSegments`) : temps partiel +10 % jusqu'au dixième du contrat puis +25 % ; au-delà de 35 h, HCR +10 % (36e-39e), +20 % (40e-43e), +50 % (44e et suivantes), y compris les heures structurelles des contrats 39 h et 42 h ; un extra est majoré seulement au-delà de 35 h. Taux à valider par l'expert-comptable.
- Position d'une heure : semaine du salarié (lundi → dimanche), ordre date puis heure de début, calculée séparément pour le prévu (shifts) et le réel (heures validées, sinon pointées). Le service lit les semaines entamées en entier : une période qui commence un mercredi situe bien les heures du mercredi après celles du lundi et du mardi.
- Durée du contrat : contrat en vigueur le jour travaillé (`weeklyHours`, null pour un extra). Avertissement : heures réalisées avec majoration.

### FIN-PAYROLL-014 — primes et repas (avantage en nature) (v0.135)
- **Primes** : saisie de secours (salarié, date, libellé, montant brut ; table `payroll_bonuses`, droit « team.sensitive », audit), tant que la paie n'est pas importée (K-108).
- **Repas** : repas validés au planning (`shifts.meals`, shift validé, hors absence) × valeur d'un repas saisie dans les paramètres versionnés (`meal_value`, à valider par l'expert-comptable, aucune valeur par défaut). Sans valeur : non valorisés, avertissement avec le nombre de repas.
- Chaque élément est chargé avec le coefficient du jour, ajouté au **prévu et au réel** de son jour (l'écart réel − prévu n'en dépend pas) ; daté après aujourd'hui, il entre seulement dans le prévu et la projection. Équipe : celle de la fiche (prime) ou du shift (repas). Figure « Primes et avantages en nature » (Donnée manquante s'il n'y en a aucun).
- Inclus depuis v0.545 (FIN-06) : provision de congés payés de 10 % sur les heures et les primes ; les repas ne comptent que par les cotisations patronales sur l'avantage, comme le résultat (FIN-PAYROLL-001) : Masse salariale, Mon argent et Bénéfice donnent le même montant. Non inclus : absences rémunérées hors congés payés, intérimaires.

## 17. Stock théorique et menu engineering (v0.84, `src/lib/finance/{theoretical-stock,menu-engineering}.ts`, `src/lib/services/{sales-recipes,theoretical-stock,menu-engineering}.ts`)
Tout est calculé à la lecture (aucune valeur théorique stockée) : changer une correspondance ou une fiche requalifie aussi le passé, ce qui est tracé au journal d'audit. Statut `estimated` partout, avec la mention « estimation de gestion, pas une écriture de stock ». Calcul exact en décimal (`D`), sans arrondi intermédiaire ; quantités affichées par `formatQuantity`, montants arrondis au centime (`Money.round`). Cashpad n'est jamais appelé.

### FIN-STOCK-004 — correspondance produit vendu → fiche et consommation théorique
- **Clé** : `normalizeLabelKey(sales_entries.product)` (même clé que les familles de reporting, sans accents, minuscules, espaces repliés), au niveau de l'organisation (`sales_product_recipes`). Une fiche par produit vendu, avec `portions_per_sale` (portions de la fiche consommées par unité vendue, > 0, 4 décimales, défaut 1), ou l'état « hors stock » (`recipe_id` NULL : supplément, service, carte cadeau…). Pas de code article dans le v2 (K-117).
- **Lignes retenues** : `format_version = 2`, `product` non vide, `quantity` non NULL. Les lignes v1, ou sans produit ou sans quantité, sont « non couvertes ».
- **Portions vendues** = Σ `quantity` (signée : un retour négatif réduit la consommation) × `portions_per_sale`. Une ligne offerte consomme comme une ligne vendue.
- **Éclatement** d'une fiche R pour P portions, facteur f = P ÷ R.portions : ligne produit → `convertQuantity(l.quantity, l.unit, unité de stock)` × f ; sous-recette en `portion` → f_sub = l.quantity × f ÷ sub.portions ; sous-recette en unité de rendement → f_sub = `convertQuantity(l.quantity, l.unit, sub.yieldUnit)` × f ÷ sub.yieldQuantity. Récursion limitée à `MAX_RECIPE_DEPTH` (5). Boucle, profondeur dépassée, unité devenue incompatible ou fiche/produit introuvable : produit « non calculable », compté non couvert, listé avec son motif.
- Les quantités des lignes de fiche sont brutes : les pertes de parage sont incluses. Composition **actuelle** des fiches (K-115).
- **Couverture** = HT des lignes couvertes (correspondance vers une fiche calculable ou « hors stock ») ÷ HT de toutes les lignes de vente de la fenêtre (v1 compris), en % arrondi à 0,1. Fiabilité : 100 % `high`, ≥ 80 % `medium`, < 80 % `low` (mêmes seuils que les répartitions de ventes, `coverageReliability`). Aucune ligne de vente : couverture « Donnée manquante » et consommation `null`, **jamais 0**.
- **Droits** : lecture des correspondances sous « recipes.view », écriture sous « recipes.manage » réservée aux membres sans restriction d'établissement ; montants de vente seulement avec « sales.view » (ADR-088).

### FIN-STOCK-005 — stock théorique (chiffre séparé)
- Consommation théorique = FIN-STOCK-004 sur ]date du dernier inventaire validé ; date], par produit. Stock théorique = stock en continu (FIN-STOCK-002, inchangé) − consommation théorique. Une valeur négative est affichée telle quelle et signalée « consommation théorique supérieure au stock ».
- Sans inventaire validé, ou sans vente dans la fenêtre : « Donnée manquante ». Un produit présent dans aucune fiche ayant une correspondance : consommation 0 explicite, étiquette « non couvert par les fiches » (résultat calculé, pas une donnée absente).
- Le stock compté, son état (rupture, sous le minimum), la quantité à commander et la valeur du stock ne changent pas (K-118). Option `stockLevels(…, { theoretical: true })`, utilisée par `/stocks` et la rotation ; seuils, export et alertes de rupture n'en dépendent pas.
- Avertissement de double comptage quand des pertes « offert » ou « repas du personnel » existent sur un produit couvert (K-119) ; rien n'est dédupliqué.

### FIN-STOCK-006 — écart théorique / réel entre deux inventaires, valorisé
- Préconditions de la consommation réelle : deux inventaires validés du même établissement, A avant B ; fenêtre ]A ; B] (un comptage vaut fin de journée).
- Par produit, en unité de stock : réel = stock A + entrées nettes ]A ; B] (factures hors commande − avoirs + réceptions, même requête que le stock en continu : `stockMovementsUnchecked`) − stock B ; pertes = pertes non annulées ]A ; B] ; théorique = FIN-STOCK-004 sur ]A ; B] ; **écart inexpliqué = réel − pertes − théorique** (positif = plus consommé qu'attendu : portions, gaspillage non déclaré, vol, ventes non importées).
- Produit compté dans A mais laissé vide dans B : stock final inconnu, exclu des totaux et signalé. Absent de A : compté 0 au départ, avertissement sur la ligne, fiabilité `low` ; acheté mais compté dans aucun des deux, ou apparu dans B sans achat : signalé aussi sur les totaux avec le montant (C03-003, v0.920).
- Valorisation : coût unitaire = `inventory_lines.unit_cost` de B (figé selon la méthode de l'organisation, FIN-STOCK-003) ; produit absent de B : `valueStock(méthode, |écart|, { stock de départ = ligne A, entrées ]A ; B], dernier prix à B }).unitCost`. Valeur = quantité × coût, arrondie au centime ; coût inconnu : « Donnée manquante ». Même règle pour le réel, le théorique et les pertes.
- Totaux (Figures EUR `estimated`) : Σ des valeurs connues, nombre de lignes non valorisées en avertissement ; théorique et écart inexpliqué sur les seuls produits couverts. Fiabilité = la plus faible entre la couverture et les lignes.

### FIN-STOCK-007 — rotation, jours de couverture et alerte de surstock
- Consommation journalière théorique = FIN-STOCK-004 sur [date − L + 1 ; date] ÷ L, L = `lookback_days` (28 par défaut, 7 à 365 : paramètre de méthode, pas un seuil métier). Si le premier jour importé en v2 est postérieur au début, la fenêtre démarre à ce jour (avertissement) ; aucune vente v2 : « Donnée manquante ».
- Jours de couverture = (stock théorique s'il est connu, sinon stock compté) ÷ consommation journalière, arrondis à 0,1 (demi vers le haut) ; stock ≤ 0 : 0 jour. Consommation nulle avec un stock positif : « aucune consommation théorique » (stock dormant), jamais « infini ». Produit absent des fiches associées : « non couvert ».
- Rotation entre deux inventaires (page Théorique / réel) : rotation = consommation réelle ÷ ((stock A + stock B) ÷ 2), en quantité par produit et en valeur au global (consommation réelle valorisée par catégorie ÷ moyenne des `total_value`), arrondie à 0,01 ; jours de stock = jours de la période ÷ rotation, arrondis à 0,1. Stock moyen nul ou consommation ≤ 0 : « Donnée manquante ».
- **Alerte `surstock`** (gravité « attention », droit « stock.view ») : seuil T = `item_stock_settings.overstock_days`, sinon `stock_rotation_settings.overstock_days` (1 à 365 jours). **Sans seuil, pas d'alerte** (aucun seuil inventé ; la section n'est même pas calculée). Elle se déclenche si les jours de couverture dépassent strictement T, pour un produit couvert, et si la fiabilité de la couverture des ventes est `high` ou `medium` (≥ 80 %, sinon les jours sont surestimés). Le stock dormant d'un produit couvert déclenche la même alerte avec un texte dédié. Détail : jours, seuil, valeur immobilisée (`formatEUR`), « estimation de gestion ».

### FIN-MENU-001 — matrice de menu engineering (Kasavana et Smith)
- Unité d'analyse : le produit vendu associé à une fiche, sur la période et les établissements du périmètre. Droits « recipes.view » **et** « sales.view ».
- N_i = Σ quantité vendue (N_i ≤ 0 : exclu) ; prix moyen net HT p_i = Σ `amount_ht` ÷ N_i (après remises ; les offerts le font baisser) ; coût unitaire c_i = coût par portion de la fiche (FIN-RECIPE-002, prix actuels) × `portions_per_sale` (coût inconnu : « non classé, coût incomplet », exclu des seuils) ; marge unitaire m_i = p_i − c_i ; marge totale M_i = m_i × N_i.
- Groupes par type de plat (`recipes.course`) ; les préparations de base et les produits hors stock sont exclus ; un groupe de moins de 2 produits classables est « non classable ».
- Seuils du groupe (n produits classables) : popularité s_i = N_i ÷ ΣN comparée à P = 0,70 ÷ n (règle des 70 %) ; marge comparée à m̄ = ΣM ÷ ΣN (moyenne pondérée par les ventes). Égalité avec un seuil = « haute ».
- Quadrants : **Étoile** (populaire, marge haute : garder, mettre en avant), **Cheval de labour** (populaire, marge basse : revoir prix ou coût), **Énigme** (peu populaire, marge haute : repositionner, promouvoir), **Poids mort** (peu populaire, marge basse : retirer ou retravailler).
- Figures EUR, percent et count `estimated`, fiabilité = couverture FIN-STOCK-004. Mentions : « marge sur coût matière au prix d'achat actuel, estimation de gestion, pas un résultat comptable » et « coût actuel appliqué à des ventes passées ».

## 18. Achats rentables (v0.85, `src/lib/finance/{price-rise,supplier-offers,reception-control,valuation}.ts`, `src/lib/services/{price-rises,purchase-settings,supplier-offers,orders,stock-transfers}.ts`)
Estimations de gestion : aucune de ces valeurs n'est un résultat comptable (Pennylane reste la comptabilité officielle). Décisions : ADR-090 (seuil unifié), ADR-091 (transferts).

### FIN-PURCH-004 — hausse de prix sur une fenêtre glissante, seuil réglable
- Réglage `purchase_control_settings`, résolu **champ par champ** : établissement, sinon organisation, sinon défaut du cahier des charges (ALTAIR_MASTER_PLAN.md : **plus de 5 % sur 90 jours**). Seuil 0 (exclu) à 100 %, 2 décimales ; fenêtre 7 à 365 jours. L'origine de chaque valeur est affichée (« cahier des charges », « organisation », « établissement »).
- Fenêtre W jours, début = aujourd'hui − W. P1 = dernier prix connu à aujourd'hui ; P0 = dernier prix connu au plus tard au début de la fenêtre ; à défaut, premier prix connu dans ]début ; aujourd'hui]. Prix connus : factures (hors avoirs et pièces annulées), réceptions, et prix catalogue / mercuriale quand ils sont plus récents ; **transferts exclus** (ce ne sont pas des prix fournisseurs). À date égale : facture, puis réception, puis catalogue.
- Hausse = (P1 − P0) ÷ P0 × 100, arrondie à 0,1. P0 ou P1 absent, ou P0 = 0 : « Donnée manquante ».
- Alerte si hausse **strictement supérieure** au seuil et P1 daté dans la fenêtre. Centre d'alertes : par établissement, au réglage de cet établissement ; alertes identiques (même produit, mêmes P0 et P1, même seuil) regroupées et nommant les établissements. Page des prix et fiche produit : tous les établissements accessibles, réglage de l'organisation. Même seuil pour l'aperçu de mercuriale (statut « Hausse > S % »).
- La colonne « Dernier achat » compare toujours les deux dernières factures (indicateur séparé, sans fenêtre).

### FIN-PURCH-005 — impact annuel d'une hausse (à volume constant)
- Impact = (P1 − P0) × Q12, arrondi au centime ; Q12 = quantité nette achetée sur [aujourd'hui − 364 ; aujourd'hui] dans l'unité de stock : factures hors commande − avoirs + quantités reçues, hors pièces annulées, **transferts exclus**.
- Figure `estimated`, période [aujourd'hui − 364 ; aujourd'hui], formule détaillée. Fiabilité haute si le premier achat connu date d'au moins 365 jours, sinon moyenne avec « Moins de 12 mois d'historique : quantité non extrapolée » (K-124). Toujours « À volume constant » et la mention d'estimation.
- « Donnée manquante » si P0 ou P1 inconnu, P0 = 0, pas de hausse (P1 ≤ P0 : aucun « gain » présenté) ou Q12 ≤ 0.

### FIN-PURCH-006 — offres fournisseurs et comparatif normalisé
- Offre = produit, fournisseur, référence (facultative), prix HT de l'unité d'offre (6 décimales) et contenu (quantité > 0, 4 décimales, unité). Une seule offre **active** par produit, fournisseur et référence (sans casse) ; une offre est archivée, jamais supprimée ; chaque écriture est auditée. La migration crée une offre (contenu 1 × unité du produit, source `migration`) pour chaque produit ayant un fournisseur par défaut et un prix catalogue. L'application d'une mercuriale crée ou met à jour l'offre (au colis : prix du colis et contenu du colis).
- Base de comparaison : kg pour la famille kg / g, L pour L / cl, sinon l'unité du produit. Prix normalisé = prix ÷ contenu converti dans la base ; unité incompatible : « Donnée manquante » avec le motif « unité incompatible : X ↔ Y », jamais 0.
- Meilleure offre = plus petit prix normalisé parmi les offres comparables ; écart de chaque offre = (prix − meilleur) ÷ meilleur × 100, arrondi à 0,1.
- Dernier prix payé = dernière facture ou réception des établissements accessibles (ni catalogue, ni transfert), normalisé dans la base.
- **Prix prérempli des bons de commande (v0.99, K-122)** : offre active du fournisseur de la commande pour le produit, convertie par unité de stock (prix ÷ contenu converti dans l'unité du produit, 6 décimales, arrondi au plus proche) ; plusieurs offres actives de ce fournisseur : celle dont la référence correspond à la référence fournisseur de la fiche produit (sans casse), sinon la plus récente (date du prix, à défaut dernière modification). Sans offre, unité incompatible ou prix nul : dernier prix connu (facture, réception ou transfert, tous fournisseurs), sinon prix catalogue ; la source est affichée (« offre », « dernier », « cat. »). Une offre d'un autre fournisseur n'est jamais utilisée. Même règle pour « Commander à nouveau », l'ajout manuel d'un produit et les brouillons automatiques de bon de commande (fournisseur du dernier prix ayant une offre active : prix de l'offre). Le prix reste modifiable avant l'envoi.
- Économie potentielle sur 12 mois = (dernier prix payé − meilleure offre) × Q12 convertie dans la base, arrondie au centime ; 0,00 € avec un avertissement si le dernier prix payé est déjà au niveau de la meilleure offre ; « Donnée manquante » sans prix payé, sans offre comparable ou sans quantité. Figure `estimated`, même règle de fiabilité que FIN-PURCH-005.

### FIN-PURCH-007 — contrôle commandé / reçu / facturé
- Par ligne d'une commande reçue : commandé (C), reçu (R), facturé (F) = Σ des lignes du même produit des factures non annulées liées à la commande, converties dans l'unité de stock. Pas de facture liée : F « Donnée manquante » ; unité non convertible : F « Donnée manquante » avec le motif. Prix facturé = Σ HT ÷ F (6 décimales).
- Tolérance T = réglage de réception (établissement, sinon organisation) ; **non réglée = 0 %** (tout écart est signalé, aucune valeur inventée). Écart de réception = R − C, hors tolérance si |R − C| > C × T ÷ 100 ; écart de facturation = F − R, hors tolérance si |F − R| > R × T ÷ 100 ou si F > 0 avec R = 0.
- Statut : « écart » si l'un des deux est hors tolérance ; sinon « Donnée manquante » si F est inconnu ; sinon « conforme ».
- Propositions d'avoir : erreur de quantité = F − R (si positive et hors tolérance) au prix facturé ; manquant = max(0, C − max(R, F)) au prix commandé.
- Alerte `reception` (gravité « attention », droit « purchases.view ») : commandes reçues depuis 30 jours ayant au moins une ligne hors tolérance et **aucune demande d'avoir ouverte, envoyée ou acceptée** liée à la commande.

### FIN-PURCH-010 — commandes du jour : qui commander et combien (v0.171)
- Livraison obtenue par une commande passée le jour J avant l'heure limite : premier jour ≥ J + délai (1 jour si non renseigné) dont le jour de la semaine est un jour de livraison du fournisseur (tous les jours si aucun n'est coché).
- **À commander aujourd'hui** si la livraison obtenue en commandant aujourd'hui est antérieure à celle obtenue en commandant demain. Heure limite passée : la livraison est manquée (« heure limite passée »), le prochain jour de commande est indiqué.
- Jours couverts : d'aujourd'hui à la livraison suivante (exclue), 90 jours au plus (délai de 60 jours accepté sur la fiche du fournisseur).
- Consommation prévue d'un produit = consommation théorique des 28 derniers jours (FIN-STOCK-004) ÷ CA HT de la fenêtre × Σ CA attendu des jours couverts ; CA attendu d'un jour = moyenne des jours de même nom de la fenêtre ayant eu des ventes (0 si aucun) ; jour fermé (exception « fermé toute la journée ») = 0. Pas de CA dans la fenêtre : pas de prévision.
- Quantité = consommation prévue + stock minimum − stock (K-118) − quantités des commandes envoyées ou confirmées ; sans prévision : stock cible − stock − en commande ; la plus grande des deux l'emporte ; arrondie au colis supérieur (`packsFor`). Stock inconnu : compté 0 et signalé « à vérifier ». ≤ 0 : rien à commander.
- Montant estimé = colis × contenance × dernier prix connu (sinon prix catalogue) ; « Donnée manquante » si un prix manque ; alerte si sous le minimum de commande du fournisseur. Estimation de gestion : le bon préparé reste un brouillon à relire, jamais envoyé.

### FIN-PURCH-011 — minimum de commande, reliquat et commandes récurrentes (v0.195)
- Barre du minimum : montant HT des lignes (hors frais de livraison) ÷ minimum HT du fournisseur, en décimal, tronqué à l'unité et plafonné à 100 % ; rouge sous 50 %, orange de 50 % au minimum exclu, vert une fois atteint ; « il manque » = minimum − montant. Sur les tuiles, la base est le brouillon en cours, sinon le montant estimé (FIN-PURCH-010).
- Reliquat : pour chaque ligne, reste = commandé − reçu (> 0 seulement) ; nouveau bon « envoyée » au prix unitaire commandé, montant = reste × prix arrondi au centime, sans frais de livraison ; colis repris seulement si le reste est un nombre entier de colis. Livraison prévue : date saisie, sinon lendemain de la réception.
- Commande récurrente : quantités du modèle (colis ou unité de stock), prix du jour (offre active du fournisseur, sinon dernier prix connu, sinon prix catalogue ; 0 si aucun, visible à la relecture), livraison = prochaine livraison possible du fournisseur (FIN-PURCH-010) ; un seul brouillon par modèle et par livraison.

### FIN-PURCH-012 — chez qui commander, prix au catalogue (v0.195)
- Prix d'un produit chez un fournisseur, par unité de stock : offre active de sa mercuriale (référence de la fiche produit, sinon la plus récente) ; à défaut, chez le fournisseur habituel seulement, dernier prix payé chez lui (facture, réception, Pennylane), sinon prix catalogue de la fiche. Comparaison ramenée au kg, au litre ou à l'unité (FIN-PURCH-006).
- Livraison si l'on commande maintenant : premier jour ≥ aujourd'hui + délai (demain + délai si l'heure limite de Paris est passée) qui est un jour de livraison du fournisseur (tous les jours si aucun n'est coché), dans les 3 semaines.
- Fournisseur conseillé : le moins cher (prix ramené) parmi ceux qui livrent ; à prix égal, la livraison la plus proche. « Livraison la plus proche » est signalée à part.
- Minimum non atteint au panier : pour chaque produit du fournisseur concerné, montant de la même quantité chez un autre fournisseur du panier déjà au minimum (ou sans minimum) ; surcoût = ce montant − montant actuel, le plus faible d'abord. Simple conseil : la personne déplace ou non.
- À la validation, le serveur recalcule chaque prix (le navigateur n'envoie que produit, fournisseur et quantité) ; montant de ligne = quantité en unité de stock × prix, arrondi au centime (règles du bon de commande).

### FIN-STOCK-009 — import d'inventaire (v0.195)
- Quantité lue sans flottant (virgule ou point décimal, espaces de milliers), convertie dans l'unité de stock : g → kg, cl/ml → L, colis ou carton × contenance du produit ; unité non convertible : ligne refusée (« unité incompatible »).
- Un même produit sur plusieurs lignes : quantités additionnées. Prix lu d'un produit créé : prix catalogue daté du jour du comptage, pour valoriser l'inventaire. Inventaire créé en brouillon (aucune valorisation avant validation, FIN-STOCK-003) ; validé, il est figé.

### FIN-MENU-001 — coût d'une formule à choix (v0.171)
- Une personne prend un plat par étape. Coût d'un plat = coût d'une portion de sa fiche (dernier prix d'achat, FIN-STOCK). Fourchette = Σ du plat le moins cher / le plus cher de chaque étape, arrondie au centime.
- Moyenne = Σ par étape du coût × part des portions vendues de chaque plat sur 90 jours (correspondances des ventes) ; sans vente reliée dans l'étape, moyenne simple.
- Prix HT = lignes repas du menu (TVA 5,5 ou 10 %) ; supplément HT = supplément TTC ÷ (1 + taux de la première ligne repas, 10 % par défaut), arrondi au centime.
- Marge d'une combinaison = prix HT + Σ suppléments HT − Σ coûts. Pire combinaison : à chaque étape, le plat qui minimise (supplément HT − coût) ; meilleure : celui qui le maximise. Food cost = coût ÷ (prix HT + suppléments HT) × 100, 1 décimale.
- Un coût de fiche manquant : fourchette, moyenne et marges « Donnée manquante » (jamais 0).

### FIN-STOCK-008 — transfert de stock entre établissements
- Deux établissements différents de la même organisation, **tous deux** dans le périmètre de la personne (création et annulation), droit « stock.manage » ; date au plus tard aujourd'hui ; produits non archivés, une ligne par produit ; quantité convertie dans l'unité de stock (4 décimales).
- Stock de départ lu à la date du transfert (FIN-STOCK-002) : refus si le stock est inconnu ou inférieur à la quantité, sauf confirmation explicite « dépasser le stock connu ».
- Coût unitaire de sortie selon la méthode de l'organisation (FIN-STOCK-003), 6 décimales : (valeur exacte du stock Q − valeur exacte de Q − q) ÷ q. Dernier prix : le dernier prix ; CUMP : le coût moyen ; FIFO : les couches les plus anciennes sortent d'abord (la valeur restante reste aux entrées les plus récentes). Stock inconnu ou inférieur à q : coût unitaire de la méthode sur le stock disponible. Coût inconnu : refus. Valeur de ligne = q × coût, arrondie au centime.
- Le transfert est numéroté `TR-AAAA-NNNN`, **figé** (aucune modification de lignes, garde-fou en base) et annulable une seule fois avec un motif ; chaque création et annulation est auditée.
- Effets : sortie de A et entrée dans B à la même date (stock en continu, écart théorique / réel, entrées valorisées de B au coût du transfert, prix de B « Transfert depuis A » pour la valorisation de B), jamais un prix fournisseur (exclu des hausses, de l'impact annuel, de la mercuriale, du comparatif d'offres et du coût des fiches techniques de l'organisation). Coût des marchandises : − valeur pour A, + valeur pour B (§7 bis), total du groupe inchangé.
- **Date après les inventaires validés (v0.99, K-123)** : refus si la date du transfert est le jour ou avant le dernier inventaire validé de l'établissement de départ **ou** d'arrivée (un mouvement daté du jour d'un inventaire est absorbé par son comptage, FIN-STOCK-002) ; message : date de l'inventaire et première date possible (lendemain). Contrôle refait dans la transaction d'enregistrement. L'annulation reste possible (chemin de correction) ; les pertes et les annulations datées avant un inventaire ne sont pas bloquées (K-172).
- Un établissement concerné par un transfert ne peut pas être supprimé.

## 19. Rapport de fermeture (v0.89, `src/lib/reports/closing.ts`, `src/lib/services/finance/closing-report.ts`)
Une journée (jour civil de Paris), un établissement. Chaque valeur reste la Figure du moteur du module (ventes FIN-SALES, résultat estimé §7, masse salariale FIN-PAYROLL, stock FIN-STOCK, écart théorique FIN-STOCK-005) : aucun chiffre recalculé à part. Une donnée absente reste « Donnée manquante » avec son motif ; les ventes viennent seulement des fichiers de caisse importés (Cashpad n'est pas connecté, jamais appelé) ; ce sont des estimations, jamais un résultat comptable (Pennylane).

### FIN-CLOSE-001 — comparaisons
- **J-1** : la veille ; **même jour de la semaine N-1** : J-364 (52 semaines avant, même jour de la semaine) ; **même date N-1** : même jour civil un an avant, 29 février → 28 février (FIN-COMPARE-002).
- Chaque comparaison rappelle le même calcul sur l'autre jour ; l'évolution n'est donnée que si les deux valeurs existent (jamais 0 inventé). Durées : écart en heures et minutes (« +0 h 45 »), pas en pourcentage.
- La même date N-1 n'est montrée que pour les ventes ; les sections opérationnelles (HACCP, tâches, pointage, masse salariale) comparent J-1 et le même jour de la semaine N-1 ; stocks et avis : J-1.

### FIN-CLOSE-002 — objectif du jour
- Objectif du jour = objectif du mois (Finance › Budget) ÷ nombre de jours du mois (prorata linéaire), montant arrondi au centime, couverts à l'unité, statut « prévisionnel », fiabilité faible (K-146). Aucun objectif saisi : « Donnée manquante ».
- Un ratio (labor cost %) n'est pas proratisé : l'objectif du jour est celui du mois.

### FIN-CLOSE-003 — journée en cours, pas de résultat du jour
- Jour consulté = aujourd'hui : chaque chiffre présent devient au mieux « provisoire » avec l'avertissement « Journée en cours : chiffres provisoires » (un statut plus faible, par exemple « estimé », est gardé) ; une date future est refusée.
- Le rapport ne calcule pas de résultat opérationnel du jour : des charges mensuelles proratisées à la journée seraient trompeuses. Seuls les ventes, la masse salariale chargée estimée et le labor cost du jour sont montrés (droit « finance.view »).
- Montants en euros (ventes, valeur des pertes, écart inexpliqué, masse salariale) seulement avec « finance.view » ; sans ce droit, l'écart inexpliqué est donné en nombre de produits.

## 20. Prévisions et simulateur (v0.97, `src/lib/finance/forecast.ts`, `src/lib/services/finance/forecast.ts`)
Toute valeur de ce chapitre est une prévision de gestion : statut « Donnée prévisionnelle » (ou « Donnée manquante »), fiabilité au plus moyenne, jamais un résultat réalisé ni comptable (Pennylane fait foi). Calculs en Decimal, arrondi au centime à la fin.

### FIN-FORECAST-001 — CA HT prévu d'un jour
- Jours de référence : J − 364 (même jour de semaine, 52 semaines avant) et ± 1, 2, 3 semaines, soit 7 jours au plus. Seuls les jours avec des ventes importées comptent (un jour sans vente est inconnu, pas zéro).
- Prévision = moyenne du CA HT des jours de référence. Fourchette = moyenne ± écart type de population ; borne basse jamais négative. Moins de 5 jours de référence : fiabilité faible et avertissement.
- Plancher des réservations : couverts réservés (en attente, confirmées, arrivées, terminées ; annulées et non-venues exclues) × CA HT moyen par couvert des jours de référence dont tous les couverts sont connus. S'il dépasse la moyenne, il devient la prévision (« suit les réservations ») ; la borne basse ne descend jamais sous ce plancher. Les non-venues futures ne sont pas déduites (K-167).
- Fermeture exceptionnelle d'une journée entière (exceptions de réservation) : prévision 0 € pour l'établissement.
- Plusieurs établissements : somme ; un établissement sans jour de référence rend le jour « Donnée manquante ». Total de la période = somme des jours, « Donnée manquante » si un jour manque (la somme des jours connus est montrée à part) ; fourchette totale = somme des bornes (prudent, les écarts ne se compensent pas). Horizon : 92 jours au plus.

- Fermeture habituelle (v0.899) : aucun jour de référence n'a de vente alors que chacun a des ventes à ±3 jours, aucune vente ce jour de semaine dans les 60 jours qui finissent à la dernière vente reçue (C19-266) et aucun couvert réservé → 0 €, signalé « Fermé d'habitude ». Sinon « Donnée manquante ».
- Ouverture exceptionnelle (C19-152) : un seul jour vendu ne change pas le jour de fermeture, ni dans les 60 jours récents, ni parmi les jours de référence (sauf la date J − 364 elle-même). Même règle pour les ventes en retard : une seule vente ce jour de semaine en six semaines.
- Jour de fermeture changé (C19-154) : aucune vente ce jour de semaine (une au plus) sur les 6 dernières semaines vendues, alors que les mêmes semaines de l'an dernier en avaient au moins 3 → 0 €. Une fermeture de saison déjà présente l'an dernier, une semaine récente sans vente ou un couvert réservé : la prévision reste.
- Fin de période dans IA.LTAIR (C19-153) : ventes reçues + prévision des jours passés dont les ventes ne sont pas arrivées + prévision des jours à venir, comme la tuile « Fin du mois » de l'accueil.

### FIN-CASH-001 — Trésorerie prévue (v0.899)
- Reste inconnu dans Pennylane (C19-371) : une facture sans montant, ou une facture client payée en partie sans reste, n'est pas comptée et une phrase le dit. Une facture fournisseur payée en partie sans reste est comptée en entier, par prudence, et une phrase le dit. La page À payer et IA.LTAIR disent la même chose de leur total (C19-372).

- Solde prévu = solde + factures à leur échéance + flux prévus + TVA estimée + encaissements de ventes estimés + sorties habituelles. Les deux derniers vont ensemble : sans encaissements estimés, aucune sortie habituelle n'est ajoutée.
- Encaissements d'un jour = moyenne du même jour de semaine sur les 4 à 8 dernières semaines entières.
- Sortie mensuelle = moyenne des deux derniers mois complets, au même jour (loyer et emprunt : le dernier montant payé, à 15 % près de celui d'avant, C19-515 ; loyer révisé déjà saisi dans les charges et sans banque : le nouveau montant, C19-516) ; mois en cours : le reste à payer, nul à partir de 80 % payés. Salaires payés du 1er au 7 : rattachés au mois précédent. Trimestrielle : deux paiements à trois mois d'écart.
- Achats à venir = achats payés sur 8 semaines ÷ 8, au prorata de la période, moins les factures non échues déjà connues.
- TVA d'une période à venir ou commencée depuis moins de 7 jours = TVA estimée de la période précédente ÷ ses jours × jours de la période.
- Loyer jamais vu en banque ni dans les achats lus : loyer HT du dernier mois complet, au 1er du mois, avec le droit « finance.view ». Salaires : même secours, en fin de mois.
- Avoirs fournisseurs (v0.932) : un avoir non utilisé diminue les factures à payer du même fournisseur, de la plus proche échéance à la plus lointaine. Il n'est jamais une entrée d'argent ; la part sans facture à diminuer est signalée et non comptée.
- Flux prévus et habitudes (C19-249) : un flux qui revient remplace l'habitude de sa catégorie à partir de son premier mois. Un flux « une seule fois » la remplace ce mois-là seulement, s'il atteint 80 % de son montant (ou, pour un acompte ou un solde, s'il est à 20 % près de cette échéance). Sinon il s'ajoute.
- Même échéance (C19-258) : un flux « une seule fois » ne remplace que s'il tombe à 7 jours au plus de la date habituelle ; un 13e mois le 20 s'ajoute au salaire du 28. Sans limite de date pour un loyer, un emprunt (une seule échéance) ou une sortie en retard. L'écran dit ce qui a été remplacé, et ce qui s'ajoute quand le montant ressemble à une échéance.
- Flux prévus et banque (C12-182, C12-183, `src/lib/bank/planned.ts`) : le solde de départ contient tout ce que la banque a montré, et rien d'autre. Un flux déjà passé en banque (de 3 jours avant à 7 jours après sa date, même catégorie, même sens) n'est plus compté : à 20 % près pour les salaires, cotisations, loyer et emprunt, au centime pour le reste. Une sortie datée d'après la dernière opération lue, et déjà passée, est comptée dès aujourd'hui, si le relevé a 31 jours de retard au plus ; une entrée dans ce cas n'est pas comptée. Chaque cas est dit sous la prévision. Les opérations comparées viennent toujours de la même source que le solde (Pennylane ou relevés importés).
- Flux qui revient, plus petit que l'habitude (C19-259) : si trois mois entiers de flux font moins de 80 % de l'habitude remplacée, l'écran donne les deux montants par mois.
- Sortie trimestrielle (C19-250) : plus prévue quand la banque est lue 31 jours après l'échéance sans la voir. Fin de mois (C19-254) : payée le dernier jour d'un mois court, elle garde le jour du paiement d'avant (31 octobre, 30 novembre, 31 décembre).
- Paiements rapprochés d'une facture sur tout l'historique lu, pas seulement 90 jours ; à montant égal chez le même tiers, la facture la plus proche en date (C19-251).
- TVA estimée non recomptée si un prélèvement portant « TVA » est lu dans les 12 jours avant l'échéance (C19-252), ou si un flux prévu portant « TVA » tombe à 12 jours près (C19-255). Encaissements du jour déjà lus : retirés de l'estimation du jour (C19-253).
- Relevés importés (v0.932) : mêmes règles pour les sorties habituelles, lues dans les opérations des relevés.
- Relevé importé deux fois : même fichier, une opération déjà lue est ignorée. Même compte en CSV puis en OFX (ou l'inverse) : une opération du même jour et du même montant lue dans l'autre format est la même, et chacune ne sert qu'une fois (C19-315). Si trois opérations au moins, et la moitié des nouvelles, ont leur jumelle dans l'autre format à 3 jours près, l'import prévient sans rien retirer (CA19-244). Une ligne « Ancien solde » ou « Solde créditeur au … » n'est pas une opération (C19-316).
- Facture reconnue dans un libellé de banque (C19-321, C19-322, `src/lib/bank/names.ts`) : montant exact, puis nom du fournisseur ou numéro de la facture. Un mot courant (« Paris », « Distribution », « Service »…) ne nomme pas un fournisseur ; un mot de moins de 5 lettres doit être entier. Un métier (« Boucherie », « Cave »…) non plus ; un libellé de salaire ne nomme jamais un fournisseur (CA19-245). Un numéro de 1 à 3 chiffres doit être annoncé (« FACT 12 ») ; les chiffres d'une carte ou d'une date ne comptent pas (CA19-246). Le libellé qui dit un numéro prend cette facture avant tout autre du même montant.
- Classement automatique (C19-324) : la ponctuation et les espaces doublés ne comptent pas. Les règles courantes ajoutées classent aussi les opérations encore « à classer », jamais une opération déjà classée ni une règle existante.
- Solde écrit dans un OFX (C19-325) : comparé au solde calculé le même jour, à l'import seulement. Un solde daté après la fin de la période du fichier ne sert pas.
- Contrôle avec le solde du relevé (C19-314) : le solde de fin de journée est celui dont aucune autre opération du jour ne repart, quel que soit l'ordre des lignes.
- Facture fournisseur reçue deux fois (même fournisseur, même numéro, à 300 jours au plus) : comptée une seule fois et signalée, sauf si la direction a choisi « Bon à payer » (C19-116). Le résultat, lui, ne retire rien à Pennylane : il dit la charge comptée deux fois (C19-119).
- Caisse importée en retard (plus de 4 jours sans vente) : la moyenne des encaissements et la TVA collectée s'arrêtent au dernier jour lu, qui est affiché (C19-117). Au-delà d'un mois de retard, la moyenne reste calculée jusqu'à aujourd'hui.
- Banque lue en retard (relevé pas encore importé, Pennylane qui ne reçoit plus la banque) : même règle pour les ventes et les achats. Sortie mensuelle absente ou partielle parce que le dernier mois n'est pas lu jusqu'au bout : les deux mois d'avant servent de repère, et ce qui reste dû compte dès aujourd'hui si le retard est de 7 jours au plus (C19-120).
- Encaissements de la caisse (C19-309) = lignes de paiement + moyens de paiement notés sur les ventes, le même jour compris. Titres-restaurant et cartes cadeaux, même « par carte », ne sont pas de la carte (C19-310, `src/lib/finance/payment-kind.ts`).
- Rapprochement d'une opération (C19-313) : d'abord celles qui citent le numéro de facture, puis les sûres, puis les probables ; une facture ou une journée sert une seule fois.
- Statut « Donnée prévisionnelle », jamais un résultat comptable.

### FIN-LOAN-001 — Emprunts (v0.899)

- Source : balance Pennylane du premier jour de l'exercice à la fin de la période. Comptes d'emprunt = classe 16 hors 165, 169 et 1688.
- Capital remboursé = débits ; reste à rembourser = crédits − débits ; intérêts = débits − crédits des comptes 661.
- Sans solde créditeur au compte 10 (soldes d'ouverture non repris) ou avec un prêt débiteur : reste à rembourser « Donnée manquante », total compris.

### FIN-FORECAST-002 — seuil de rentabilité et point mort
- Sur une période passée (un mois), depuis le résultat opérationnel estimé (§7) : charges variables = achats alimentaires + boissons + frais bancaires et commissions CB ; charges fixes = toutes les autres catégories, masse salariale comprise (hypothèse de classement à valider avec l'expert-comptable, K-166).
- Taux de marge sur coûts variables = (CA HT − variables) ÷ CA HT ; seuil = fixes ÷ taux ; marge de sécurité = (CA HT − seuil) ÷ CA HT. Taux nul ou négatif : seuil inatteignable, « Donnée manquante » avec avertissement.
- Point mort = premier jour k de la période où k × CA HT ÷ jours ≥ seuil (rythme moyen, K-168). Seuil non atteint : pas de date.
- Mois en cours (C19-096) : ventes et charges du 1er à aujourd'hui (charges au prorata), jamais le loyer et les salaires du mois entier face aux ventes de quelques jours. Le simulateur part de la même base. Achats de marchandises sous la moitié de la part de l'an dernier : le seuil est annoncé « sans doute trop bas » (C19-098).

### FIN-FORECAST-003 — simulateur « et si »
- Base = résultat estimé de la période de référence. Leviers (vides = inchangés) : prix (%), couverts (%), food cost visé (% du CA HT), masse salariale (%), autres charges (€ HT signés).
- CA simulé = CA × (1 + prix) × (1 + couverts) ; achats = CA simulé × food cost visé, sinon achats × (1 + couverts) (une hausse de prix ne change pas le coût matière) ; commissions bancaires au prorata du CA ; masse salariale × (1 + variation) ; autres charges + variation. Seuil recalculé avec la masse salariale dans les fixes.
- Bornes des leviers : prix −90 à +300 %, couverts −100 à +300 %, food cost 0 à 100 %, masse salariale −100 à +300 %. Valeur invalide refusée avec message ; rien n'est enregistré.

### FIN-FORECAST-004 — présentation
- Chaque valeur est une Figure (formule, sources, période, jours de référence en justificatifs). La page rappelle qu'il s'agit de prévisions de gestion et que la météo n'est pas prise en compte ; depuis v0.166, les jours fériés, les vacances scolaires et les événements le sont (FIN-FORECAST-005).

### FIN-FORECAST-005 — correction par le calendrier (v0.166)
- Jours fériés : les 11 jours légaux de métropole (L3133-1), calculés. Vacances scolaires : table officielle zones A, B, C recopiée (`src/lib/forecast/calendar.ts`), zone d'après le département du code postal ; Corse, outre-mer ou code absent : zone inconnue, aucune correction, signalé.
- Effet d'un type de jour T (férié, vacances) = moyenne sur l'historique (400 jours) de CA HT du jour ÷ moyenne des mêmes jours de semaine « normaux » des 4 semaines avant et après (2 au moins). Les 400 jours finissent hier, quelle que soit la période demandée, pour qu'un même jour ait le même montant partout (C19-495) ; pour une période d'un mois déjà fini, ils finissent la veille de la période. Mesuré avec au moins 2 fériés ou 5 jours de vacances, borné entre 0,3 et 3 ; sinon inconnu.
- Coefficient du jour prévu = effet de son type ÷ moyenne des effets des jours de référence ayant des ventes (normal = 1). Un effet inconnu parmi eux : aucune correction. Événement chiffré : × (1 + effet %). Le plancher des réservations s'applique après. Fourchette multipliée par le même coefficient.
- Plusieurs établissements (C19-478) : celui qui n'a aucune vente connue est mis à part et nommé, si un autre a déjà vendu. Un établissement qui vend sans année passée laisse le total « Donnée manquante ».

## 24. Planning proposé (v0.166, `src/lib/team/auto-planning.ts`)
### TEAM-AUTO-001
- Heures nécessaires du jour = ventes HT (budget saisi du jour, sinon prévision FIN-FORECAST-005) ÷ productivité visée (paramètre « productivité minimale », sinon CA HT ÷ heures planifiées des 8 dernières semaines, sur les seules semaines qui ont un planning et des ventes, quatre au moins, jusqu'à la dernière vente reçue, C12-203), arrondi au quart d'heure ; sans ventes ou productivité : heures habituelles du jour de semaine.
- Nombre de shifts d'une forme (équipe, début, fin, pause) = moyenne hebdomadaire × heures nécessaires ÷ heures habituelles, arrondi, moins ceux déjà posés ; au moins un par équipe habituelle ; ajustement par la forme la plus fréquente tant que l'écart dépasse un demi-shift.
- Contraintes : contrat en cours, aucune absence, aucun chevauchement (tous établissements), 11 h 30 par jour en salle et 11 h en cuisine, 48 h par semaine, 13 h du début du premier service à la fin du dernier (C12-202), 11 h de repos entre deux journées (dimanche précédent et lundi suivant compris), 5 jours travaillés au plus. Personne n'est proposé contre une règle qui lui est propre : disponibilités déclarées, moins de 18 ans, coupures et heures complémentaires d'un temps partiel, titre de travail (mêmes contrôles que les alertes du planning). Les shifts d'un autre établissement occupent le salarié sans couvrir le besoin d'ici. Heures au-delà du contrat signalées. Aucun shift proposé sur un jour passé (C12-204). Proposition modifiée depuis l'affichage : ajout refusé (C12-205).

## 25. Simulations stratégiques (v0.166, `src/lib/finance/strategy.ts`)
- Base : moyenne mensuelle des 3 derniers mois complets du résultat opérationnel estimé ; moins de 3 mois depuis la première vente : moyenne sur les seuls mois écoulés (un premier mois commencé après le 7 est écarté, sauf s'il est le seul). Un premier ou un dernier mois sans chiffre d'affaires connu (ni caisse ni comptable) sort de la moyenne et est annoncé à l'écran ; un mois vide entre deux mois connus reste compté (fermeture) ; des mois entiers connus par le comptable avant la première vente de caisse restent comptés (C19-090). Aucun salaire, aucun loyer, aucun achat de marchandises, ou un mois dont la part d'achats est sous la moitié de la moyenne : l'écran annonce des réponses trop optimistes (C19-121). Variables = mêmes catégories que le seuil de rentabilité (achats alimentaires, boissons, commissions bancaires et des plateformes, redevances de franchise) ; le reste est fixe.
### FIN-STRATEGY-001 — embauche
- Coût chargé = brut mensuel (ou taux × heures × 52 ÷ 12) × (1 + charges patronales %). Résultat après = résultat − coût + CA supplémentaire × taux de marge sur coûts variables. CA à ajouter = coût ÷ taux de marge ; couverts = CA ÷ CA moyen par couvert (arrondi au supérieur).
### FIN-STRATEGY-002 — deuxième restaurant
- CA du site = CA actuel × ratio ; coûts variables et masse salariale aux ratios actuels ; charges fixes actuelles − loyer actuel + loyer saisi. Mensualité = C × t ÷ (1 − (1 + t)^−n), t = taux annuel ÷ 12. Capacité = apport + capital empruntable avec une mensualité égale à la part choisie (60 % par défaut) du résultat prévu du site. Retour = coût du projet ÷ résultat mensuel prévu (arrondi au supérieur).
### FIN-STRATEGY-003 — objectif de bénéfice
- Prix : objectif ÷ (CA × (1 − taux de commissions)) ; couverts : objectif ÷ (CA × taux de marge) ; food cost : objectif ÷ CA ; masse salariale : objectif ÷ masse salariale ; autres charges : objectif ÷ charges fixes hors personnel. Effort signalé irréaliste au-delà de 15 %, 30 %, 8 points, 25 %, 40 %.

## 26. Challenges des serveurs (v0.167, `src/lib/team/challenges.ts`)
### SALES-CHALLENGE-001 — lignes comptées
- Ligne de vente attribuée à un serveur, dans l'établissement et la période ; produit contenant un mot-clé (mot entier, pluriel en « s » ou « x ») ou catégorie contenant une famille, sans accents ni majuscules. Sans mot-clé ni famille : toutes les ventes du serveur.
### SALES-CHALLENGE-002 — score et classement
- Quantité (ligne sans quantité = 1, signalé), CA HT, ou CA HT ÷ heures travaillées × 60 (heures validées, pointées, sinon planifiées de `/ventes/serveurs`) ; sans heures : « Donnée manquante », classé après. Décroissant, ex æquo au même rang.
### SALES-CHALLENGE-003 — objectif et récompenses
- Objectif collectif = somme des scores (quantité ou CA) ÷ objectif × 100, une décimale. Récompenses affichées telles que saisies, jamais versées en paie par ALTAIR (traitement social à valider par l'expert-comptable).

## 27. Rapports personnalisés (v0.167, `src/lib/reports/custom.ts`)
### REPORT-CUSTOM-001 à 003
- Indicateurs choisis, dans l'ordre choisi ; une section suit l'ordre de son premier indicateur ; aucun choix = rapport complet. Public « equipe » et « cuisine » : liste autorisée fermée (jamais résultat, charges, trésorerie). Condition d'envoi : valeur brute (décimale) de l'indicateur comparée strictement à la valeur saisie (pourcentages en points) ; donnée manquante = pas d'envoi, journalisé.

## 28. Abonnements payés (v0.167, `src/lib/finance/subscriptions.ts`)
### FIN-SUBS-001 — détection

- Un seul changement de prix plus fort que ±20 % est admis après 3 paiements stables, de moitié au double, si les suivants restent au nouveau prix (C19-514).- Même fournisseur (factures d'achat hors avoirs) ou même charge (catégorie + fournisseur ou libellé), 26 derniers mois ; paiements du même jour additionnés ; écarts mensuels 26–35 jours, trimestriels 84–97, annuels 350–380 pour au moins 80 % des écarts ; au moins 3 paiements (2 en annuel) ; chaque montant HT à ±20 % de la médiane. Charges saisies récurrentes reprises telles quelles, échéances comptées depuis la première ; une charge saisie dont les paiements du même fournisseur (même rythme, même montant à ±20 %) sont déjà repérés n'est comptée qu'une fois. Si les paiements de plusieurs établissements mélangés ne sont pas réguliers, la recherche est refaite par établissement.
### FIN-SUBS-002 — coût
- Coût mensuel = dernier montant HT ÷ mois de la fréquence, arrondi au centime ; annuel = dernier montant HT × échéances par an, sans passer par le mensuel arrondi (estimation).
### FIN-SUBS-003 — alertes
- Prochaine échéance = dernier paiement + fréquence (mois calendaires) ; « à vérifier » au-delà de 15 jours après ; hausse = (dernier − précédent) ÷ précédent × 100, une décimale.

## 21. Bénéfice avant et après impôt (v0.138, `src/lib/finance/profit.ts`, `src/lib/services/finance/profit.ts`)
Estimations de gestion : hors charges financières et éléments exceptionnels, dotations aux amortissements estimées depuis le registre des immobilisations comprises (FIN-008) ; jamais le résultat comptable (Pennylane) ni l'impôt déclaré.

### FIN-PROFIT-001 — bénéfice avant impôt d'une tranche
- Bénéfice avant impôt = résultat opérationnel estimé (§7) calculé **sur la tranche elle-même** (jour, semaine ISO rognée, mois rogné) par le même moteur : CA HT − coût des marchandises − charges de personnel (charges « payroll » retenues + masse salariale chargée estimée) − autres charges proratisées au jour.
- Les données sont lues une fois pour la fenêtre affichée ; chaque tranche est un calcul pur. La somme des jours peut différer du total de la période de quelques centimes (arrondi par tranche) et quand la méthode du coût des marchandises change entre tranche et période (inventaires).

### FIN-PROFIT-002 — impôt sur les sociétés estimé
- IS annuel(B) = 0 si B ≤ 0 ; sinon taux réduit × min(B, plafond) + taux normal × max(B − plafond, 0) (taux normal seul si non éligible). Défaut : 15 %, 42 500 €, 25 % (art. 219 CGI, exercices ouverts depuis le 01/01/2023), à valider par l'expert-comptable.
- Taux effectif = IS annuel(bénéfice de la période × 365 ÷ jours) ÷ (bénéfice × 365 ÷ jours), calculé par société sur la période affichée ; impôt de chaque tranche = bénéfice de la tranche × taux effectif (une tranche en perte réduit l'impôt de la période). Plusieurs sociétés : somme des lignes de chaque société.
- Tranche sans vente (C19-148) : bénéfice « Donnée manquante », mais ses charges comptent dans le total. Le nombre de tranches et leurs charges sont écrits sous le tableau et dans les exports.

### FIN-PROFIT-003 — détail à l'heure
- CA HT de l'heure = ventes dont l'heure tombe dans l'heure ; ventes sans heure comptées dans le jour seulement (signalé).
- Jour où des remboursements font face aux ventes (au moins une heure négative, ou ventes sans heure négatives au total) : la part horodatée et le coût des marchandises de chaque heure se répartissent sur les montants lus sans leur signe ; aucune part du CA quand le CA est ≤ 0 (C19-404 à C19-406).
- Coût des marchandises de l'heure = CA de l'heure × (coût du jour ÷ CA du jour) ; masse salariale = masse du jour × minutes de présence de l'heure ÷ minutes de présence du jour (shifts assignés, non-venus et salariés absents exclus, heures réelles si validés ; à parts égales sur les heures de vente sans présence) ; autres charges = charges du jour ÷ heures ouvertes (présence ou ventes). Répartition au centime par plus fort reste (§ allocation). Journée de 5 h à 4 h.
- Coût inconnu ce jour-là (marchandises, masse salariale ou autres charges) : « Donnée manquante » dans chaque heure, jamais 0 €, et le bénéfice est dit surestimé. Bénéfice du jour manquant : bénéfice de chaque heure manquant (C19-361).

### FIN-FEES-001 — commissions et redevances estimées
- Règle × ventes concernées de chaque jour. Une charge réelle du même poste remplace l'estimation des jours qu'elle couvre : si son fournisseur ou son libellé nomme une plateforme (« Uber »), elle ne remplace que la règle de cette plateforme, ou à défaut les règles qui n'en nomment aucune (« Livraison ») ; sans nom connu, elle remplace toutes les règles du poste, pour ne jamais compter deux fois (`estimateFees`, C19-103 et C19-106).
- Une vente ne paie qu'une commission de plateforme : celle de la règle la plus précise du jour (moyen de paiement et canal, puis moyen de paiement, puis canal ; à égalité, toutes). Les redevances de franchise s'y ajoutent (C19-139).
- Ticket réglé par des lignes de paiement (format v2) : ses articles n'ont pas de moyen de paiement, il est donc lu dans ces lignes. Un ticket réglé à plusieurs moyens est partagé au prorata de chaque paiement (`platformPaidSales`, C19-308).
- Deux règles de même nom, mêmes ventes et mêmes dates sont refusées (C19-141). Créer, modifier, archiver ou rétablir une règle est refusé si un jour dont le montant change est dans un mois clôturé (FIN-004, C19-140).

### FIN-PROFIT-004 — comparaisons
- Même jour l'an dernier = J − 364 (même jour de semaine) ; même date = −12 mois (29/02 → 28/02) ; période précédente = même durée juste avant (de 2 à 6 jours : les mêmes jours, la semaine d'avant, C19-175), ou autant de mois complets juste avant pour des mois complets (un trimestre face au trimestre d'avant, C19-265). Chaque tranche est comparée à sa propre période ; l'impôt de la comparaison utilise le taux effectif de la période de comparaison.

### FIN-PROFIT-005 — bénéfice par plat vendu (v0.141)
- Coût matière = coût d'une portion de la fiche (version en vigueur à la date de vente, derniers prix d'achat) × portions vendues ; « Donnée manquante » si un ingrédient n'a pas de prix.
- Part des charges = CA HT du plat × (masse salariale + autres charges de la période) ÷ CA HT de la période (convention de gestion, au centime).
- Bénéfice avant impôt = CA HT − coût matière − part des charges ; impôt = bénéfice positif × (impôt estimé ÷ bénéfice avant impôt de la période) ; 0 sur une perte. Par plat = total ÷ quantité, au centime.
- Écart matière = coût des marchandises réel de la période − Σ coût matière des plats chiffrés (pertes, offerts, portions, ventes sans fiche, achats stockés).

### FIN-EXPLAIN-001 — explications (v0.142)
- Phrases calculées sur les chiffres affichés, jamais sur une donnée absente. Causes d'écart : variation de chaque composante × son sens sur le bénéfice (CA +, charges −), deux plus fortes en valeur absolue. Repères usuels (matière 30 %, masse salariale 35 %, prime cost 65 % du CA HT) présentés comme repères, pas comme normes.

### FIN-PREBILAN-001 — pré-bilan (v0.142)
- Exercice (v0.899) : mois de clôture de la société ; inconnu ou sociétés aux clôtures différentes : année civile, dit à l'écran. « Exercice 2026 » = exercice clos en 2026.
- Exercice en cours arrêté à aujourd'hui, comparée à la même période N−1 (29/02 → 28/02).
- Rubriques : 70 CA HT ; 60-603 achats consommés (méthode du coût des marchandises) ; 61-62 charges externes (loyer, énergie, assurances, télécoms et logiciels, entretien, honoraires, banque, marketing, autres) ; 63 impôts et taxes ; 64 personnel (masse salariale chargée estimée) ; dotations aux amortissements estimées (FIN-008) comprises dans les charges externes 61-62 (« Autres charges » du résultat estimé ; pas encore de rubrique 68 distincte, voir KNOWN_ISSUES) ; résultat d'exploitation = CA − ces rubriques ; 695 IS estimé (FIN-PROFIT-002) ; résultat net. Hors provisions, financier, exceptionnel.

## 22. Catégories Pennylane (v0.139, `src/lib/pennylane/categories.ts`, `src/lib/services/finance/pennylane-categories.ts`)

### FIN-PENNY-001 — correspondance
- Clé = libellé normalisé (minuscules, sans accents ni ponctuation). Choix manuel de l'organisation s'il existe, sinon premier motif par nom (boissons avant alimentaire), sinon « à ranger ». « Non catégorisé » ne se range jamais (à catégoriser dans Pennylane).
- Les pluriels courants sont reconnus (« Boissons », « Bières », « Surgelés »…) ; emballages, caisse enregistreuse, remboursements de frais et cotisation bancaire sont des dépenses, jamais des lignes ignorées ni des salaires (C19-093).

### FIN-PENNY-002 — charges du résultat
- HT d'une facture fournisseur = `currency_amount_before_tax`, sinon `amount` − `tax` ; jamais le TTC à la place. Ventilé selon les poids des catégories (plus fort reste, au centime), parts égales sans poids.
- Achats alimentaires et boissons : datés du jour de la facture ; autres postes : répartis sur le mois civil de la facture (prorata jours).
- Non comptés (signalés) : « ignorer », personnel, Non catégorisé ou sans poste, catégories non lues, HT illisible, et tout poste pour lequel l'établissement a des factures d'achat ALTAIR dans la fenêtre lue (marchandises : aussi des inventaires validés).
- Une charge saisie (manuelle ou récurrente, hors personnel) du même établissement et du même poste dont la période chevauche celle d'une facture Pennylane comptée est remplacée (conservée, avertissement).

### FIN-PENNY-004 — reste à payer (v0.1023)
- Reste à payer d'une facture non payée = reste TTC de Pennylane ; s'il n'est pas écrit, montant TTC entier, comme dans la prévision de trésorerie. Un reste négatif est un avoir.

### FIN-SALES-006 — clôture Cashpad (v0.1023)
- Un ticket déjà dans les ventes au même montant n'est jamais ajouté une seconde fois ; à un autre montant, il est refusé et signalé, jamais remplacé.
- Le total TTC de la clôture donné par Cashpad est comparé à la somme des tickets lus : un écart est écrit sur la ligne de la clôture, jamais corrigé.

### FIN-PENNY-003 — opérations bancaires
- Catégories des transactions montrées (montant × poids) pour voir les entrées et sorties ; jamais ajoutées au résultat (les factures y sont déjà).

## 23. Objectifs depuis l'historique (v0.140, `src/lib/finance/budget-growth.ts`)

### FIN-BUDGET-003 — objectif annuel (v0.899)
- Objectif de l'année = somme des 12 objectifs mensuels de CA HT de tous les établissements choisis ; un seul mois sans objectif : « Donnée manquante ».
- Objectif à ce jour = mois écoulés entiers + part du mois en cours attendue jusqu'à hier ; le réalisé s'arrête au même jour (C19-130). Même règle pour le budget du mois.
- Part attendue (C19-267, `goalPace`) = poids des jours terminés ÷ poids de tous les jours du mois, comme Administratif › Objectif : poids d'un jour = vente moyenne de ce jour de semaine sur les 8 semaines d'avant, 0 un jour fermé d'habitude ou noté fermé, × effet des événements saisis. Moins de 14 jours de ventes : tous les jours ouverts comptent pareil. Chaque restaurant a ses propres poids. Vaut pour le chiffre d'affaires et les couverts ; les charges restent au prorata des jours terminés, comme le loyer compté en face. Atteint = réalisé estimé ÷ objectif à ce jour × 100.
- Ventes en retard d'au moins 2 jours d'ouverture (C19-131) : le budget le dit et n'affiche en rouge ni le chiffre d'affaires, ni les couverts, ni un ratio de coût.
- Un mois écoulé avec un objectif mais sans chiffre d'affaires connu est nommé, et aucun pourcentage d'atteinte n'est affiché (C19-095).

### FIN-BUDGET-002 — base et évolution
- Base : même mois de l'année précédente ou mois précédent, réalisé estimé d'ALTAIR (même moteur que le résultat). Facteur jours f = jours du mois visé ÷ jours de la base ; g = évolution choisie (−90 % à +500 %).
- CA HT visé = CA de base × f × (1 + g) au centime ; couverts = couverts de base × f × (1 + g) arrondis à l'unité.
- Food, beverage et labor cost visés = ratio de la base (montant de la catégorie ÷ CA HT, 2 décimales). Charges visées = (charges de base − food − beverage − personnel) × f + (food + beverage + personnel) × f × (1 + g).
- Objectif du jour = CA HT du même jour de la semaine 364 jours plus tôt × (1 + g). Une base absente (aucune vente, aucune charge) donne « Donnée manquante » et l'enregistrement garde la valeur déjà saisie.
- Jours de base (C19-256) : un mois en cours s'arrête à hier ; un restaurant ouvert après le 7 du mois commence à sa première vente. Il faut 7 jours terminés, sinon rien n'est calculé.
- Ventes en retard (C19-263) : dès qu'un jour d'ouverture manque après la dernière vente reçue, la base s'arrête à cette vente et la page donne la date. Jour de repos habituel, jour férié ou fermeture notée : rien ne manque.
- Trou au milieu de la base (C19-264), au moins trois jours d'ouverture : signalé avec les dates, jamais complété.
- Factures d'achat manquantes (C19-257) : part des achats sous la moitié de celle de l'an dernier (à défaut, des trois mois d'avant) → ni charges, ni coût nourriture, ni coût boissons calculés ; la valeur déjà saisie reste.
- Coût nourriture et boissons visés (C19-094) : achats de la famille ÷ CA HT de la même famille, exactement le calcul du réalisé affiché en face et de l'alerte « coût nourriture élevé » ; caisse sans catégorie : CA total, des deux côtés. Un objectif repris de l'historique avant la v0.1102 garde son ancienne base (CA total) : le recalculer. Même pourcentage dans Résultat, le comparatif des restaurants, le résumé des achats et IA.LTAIR (`withSideRatios`, C19-099) ; l'écart en euros annoncé par IA.LTAIR se calcule sur le CA nourriture.
- TVA à payer dans IA.LTAIR (C19-162) : l'estimation de la page Trésorerie (TVA des ventes − TVA des achats connus, régime renseigné), jamais la seule TVA encaissée ; sans régime, la réponse dit ce qu'il faut renseigner.
- Achats dans IA.LTAIR (C19-166) : factures détaillées d'abord ; quand le Résultat compte plus de marchandises (charges lues dans Pennylane ou saisies), les deux montants sont dits, jamais additionnés.

## 29. Immobilisations et dotations (FIN-008, v0.187, `src/lib/finance/depreciation.ts`, `src/lib/services/steering/reporting.ts`)
- Chaque bien acheté inscrit au registre des immobilisations est amorti en ligne droite sur sa durée d'usage (prorata aux jours), jusqu'à sa sortie ; la dotation est rangée dans « Autres charges ». Le plan officiel reste celui de l'expert-comptable.
- Sa pièce d'achat sort des charges du jour, sur toutes les périodes : facture ALTAIR ou pièce Pennylane liée à l'inscription ou plus tard dans le registre (lien choisi par l'utilisateur, enregistré et tracé au journal), et la jumelle exacte de cette pièce de l'autre côté. Pièce Pennylane qui récapitule plusieurs factures ALTAIR (« même pièce » confirmé) : ces factures ne sortent que si leur total HT égale au centime le coût des biens liés (acompte et solde) ; un relevé mixte (bien et marchandises) ne retire rien et est signalé par son nom. Rien n'est rapproché d'office : ni charge de même montant, ni jumelle « à confirmer » (signalée tant que « même pièce » n'est pas confirmé).
- Un bien sans pièce liée est amorti quand même (le registre fait foi) ; le résultat avertit que sa facture, si elle est aussi en charge, est comptée deux fois, et renvoie au lien dans le registre. Une charge saisie à la main se corrige dans Finance › Charges.
- Non traité : valeur nette restante à la sortie (moins-value), amortissement dégressif, crédit-bail (loyers saisis comme charges).

## FIN-CLIENTS-001 — Argent dû par les clients

- Le reste à encaisser vient des factures client lues dans Pennylane : `toCollect` (`src/lib/pennylane/sale-state.ts`), le même sur la page Factures client et dans IA.LTAIR (C19-274). Un reste inconnu est compté à part, jamais 0 €.

## FIN-JOURS-001 — Ventes connues au mois seulement

- Un restaurant sans vente datée, dont le chiffre d'affaires vient du comptable au mois, n'entre pas dans les réponses par jour d'IA.LTAIR : il y est nommé (C19-284). Dans le bénéfice par jour, ses ventes ne sont que dans le total, et c'est écrit sous le tableau (C19-285).

## FIN-CHARGES-MOIS-001 — Charges fixes, mois en cours

- Le mois en cours s'arrête à hier (le 1er : à aujourd'hui), comme Résultat et Bénéfice : la journée d'aujourd'hui a déjà ses salaires et son loyer, pas encore ses ventes (C19-319). Une charge saisie aujourd'hui reste visible dans la liste.

## FIN-COMPARE-003 — Période comparée incomplète

- Un restaurant dont la première vente connue tombe au moins 7 jours après le début de la période comparée (28 jours ou plus), ou après sa fin quand un autre vendait déjà, rend l'écart trompeur : Mon argent, ses fichiers, Bénéfice, Ventes détaillées, Pré-bilan, RH › Masse salariale et IA.LTAIR le disent, avec la date (C19-295 à C19-299). La phrase « … € vs la période d'avant » de Bénéfice et du Pré-bilan disparaît alors. Rien n'est dit quand le comptable couvre ces mois.
- Un coût sans aucun chiffre n'est pas retiré du bénéfice, et c'est écrit (C19-292).

## FIN-BANQUE-IA-001 — Ce qui est passé en banque, dans IA.LTAIR

- Les opérations viennent de Pennylane quand sa dernière lecture a réussi, sinon des relevés importés, jamais des deux (C19-326). Toute la période est lue ; une devise étrangère n'est pas comptée, et c'est écrit.
- « Est sorti » : opérations passées. « Va sortir », « sorties prévues » : la prévision de la page Trésorerie.
- URSSAF et impôts : opérations dont le libellé cite l'organisme (C19-328). Les virements entre vos comptes restent dans le total, leur montant est dit.
- Clôture d'un mois rouvert : l'écart se calcule avec la dernière clôture qui a figé des chiffres ; un verrou RH n'en fige aucun (C19-330).

## 8. Ce que le moteur ne fait pas (encore)
Remises fournisseurs (les remises de vente sont traitées depuis v0.83, FIN-SALES-004), avoirs fournisseurs, acomptes, paiements partiels, échéances, amortissements autres que linéaires (FIN-008 : linéaire seulement ; valeur nette restante à la sortie d'un bien non comptée), provisions, TVA non récupérable, multi-devises, comptes de résultat consolidés au prorata des participations. Paie : pas d'import depuis le logiciel de paie ou le cabinet (K-108), majorations, congés payés (10 %), primes et cotisations sur les repas valorisés depuis v0.187 (section 16), pas de bulletin. Stock théorique : pas de versionnement des fiches (K-115), pas de formules ni de menus composés ni de modificateurs de caisse (K-116), pas de déduplication des offerts déclarés aussi en perte (K-119). Achats : pas d'historique de prix par offre ni d'alerte sur une offre saisie à la main (K-120), pas de poids pesé pour un produit suivi à la pièce (K-121), commandes non préremplies au prix de l'offre (K-122), impact annuel sans extrapolation ni saisonnalité (K-124).

## FIN-BOOKS-001 — Balance du comptable lue dans Pennylane

- Un montant illisible arrête la lecture de la société, avec le numéro du compte : aucun solde n'est calculé (C19-260). Une balance trop longue aussi.
- Débits et crédits de la période différents : la page le dit avec l'écart, les chiffres restent affichés.
- Comparaisons : un an et deux ans avant ; des mois entiers face à des mois entiers, 29 février compris (C19-261).
- Export FEC ou grand livre : du premier jour de l'exercice de la société (mois de clôture, décembre s'il est inconnu) à aujourd'hui, dates modifiables (C19-262).
- IA.LTAIR répond avec la même balance pour l'EBE, les emprunts et les intérêts (C19-268, C19-269) : réponse « partielle », jamais définitive ; un seul capital restant dû inconnu rend le total manquant ; sans Pennylane ou sans le droit « accounting.view », aucun chiffre.
