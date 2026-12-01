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
| Seuils d'achat (`purchase_control_settings`, v0.85) | Seuil de hausse, fenêtre de mesure et tolérance de réception, réglés pour l'organisation et surchargés par établissement ; champ vide = hériter (défaut du cahier des charges : plus de 5 % sur 90 jours, tolérance 0) ; l'origine de chaque valeur est affichée (ADR-090) | %, 2 décimales ; jours, 7 à 365 |
| Hausse de prix sur la fenêtre | (P1 − P0) ÷ P0 × 100 ; P1 = dernier prix connu, P0 = dernier prix connu au début de la fenêtre (à défaut, premier prix de la fenêtre) ; factures, réceptions et mercuriales, transferts exclus ; alerte si strictement supérieure au seuil (FIN-PURCH-004) | %, 1 décimale |
| Impact annuel d'une hausse | (P1 − P0) × quantité nette achetée sur 12 mois, à volume constant ; estimation de gestion, jamais un résultat comptable (FIN-PURCH-005) | EUR (Figure estimée) |
| Offre fournisseur (`supplier_offers`, v0.85) | Prix HT d'une unité d'offre et son contenu (ex. sac de 25 kg) chez un fournisseur, avec sa référence ; archivée, jamais supprimée | prix 6 décimales ; contenu 4 décimales |
| Prix normalisé | Prix de l'offre ÷ contenu converti au kg, au litre ou dans l'unité du produit ; unité incompatible = « Donnée manquante » (FIN-PURCH-006) | EUR par kg / L / unité |
| Économie potentielle | (dernier prix payé normalisé − meilleure offre) × quantité achetée sur 12 mois (FIN-PURCH-006) | EUR (Figure estimée) |
| Tolérance de réception | Écart admis entre commandé et reçu, puis entre reçu et facturé, en % de la quantité de référence ; non réglée = 0 % (FIN-PURCH-007) | %, 0 à 50 |
| Contrôle commandé / reçu / facturé | Par ligne de commande reçue : écart de réception (reçu − commandé), écart de facturation (facturé − reçu, factures liées non annulées), statut conforme / écart / Donnée manquante ; propositions « erreur de quantité » et « manquant » | unité de stock |
| Transfert de stock (`stock_transfers`, v0.85) | Sortie d'un établissement et entrée dans un autre de la même organisation, même date, numéro `TR-AAAA-NNNN`, figé, annulable avec motif (FIN-STOCK-008, ADR-091) | — |
| Obligation réglementaire (`regulatory_obligations`, v0.86) | Ligne du référentiel global : intitulé, domaine, source (référence, URL, date de vérification), statut de validation par un professionnel, activation ; « à valider par un professionnel » tant qu'elle n'est pas validée, jamais une exigence sans validation (ADR-092) | — |
| Applicabilité proposée (v0.86) | « Semble concerner l'établissement d'après le profil (à confirmer) », « Ne semble pas concerner l'établissement d'après le profil » ou « Applicabilité à confirmer » ; jamais « obligatoire » | — |
| Profil réglementaire (`establishment_regulatory_profiles`, v0.86) | Ce que le restaurateur déclare sur son établissement (activité, capacité, ERP si connu, effectif déclaré, licence, terrasse, musique, caméras, friteuse, mineurs, salariés étrangers) ; tout est facultatif | entiers ≥ 0 |
| État d'une obligation (`compliance_items`, v0.86) | Non vérifiable (défaut, aucune ligne), vérifié (justificatif rangé), échéance du justificatif proche ou dépassée, justificatif archivé, non applicable (déclaré par l'établissement, motif) ; le mot « conforme » n'est jamais employé (ADR-093) | — |
| Salariés avec un contrat actif dans ALTAIR (v0.86) | `Figure` : salariés non archivés ayant un contrat initial ou un avenant en cours à la date du jour ; comptage ALTAIR, pas l'effectif légal | nombre |
| Prochaine visite médicale (`employees.medical_visit_next_due`, v0.86) | Date saisie par le restaurateur ; « dépassée », « proche » (rappel ALTAIR à 30 jours, pas un délai légal), « à venir » ou « non saisie » ; réservée à `team.sensitive` | date |
| DPAE (`employee_contracts.dpae_*`, v0.86) | DPAE enregistrée dans ALTAIR sur le contrat initial : non renseignée, enregistrée (date, n° d'accusé facultatif) ou non concerné (déclaration, motif) ; ALTAIR ne déclare rien et n'indique aucun délai sans obligation validée (ADR-094) | date |
| Date de préavis (`business_documents.notice_on`, v0.87) | Date limite pour résilier ou dénoncer un contrat, **saisie** par l'utilisateur d'après son contrat ; ALTAIR ne calcule aucun délai de préavis. « Préavis à envoyer d'ici N jours (date saisie) » dans le délai de rappel, « Date de préavis passée » ensuite tant que l'échéance n'est pas atteinte | date ≤ échéance |
| Sensibilité d'un document (`business_documents.sensitivity`, v0.87) | Normal, confidentiel (téléchargements tracés) ou accès restreint (`documents.sensitive`, téléchargements tracés et audités) ; minimum fixé par la catégorie | normal, confidentiel, restreint |
| Version de fichier (`file_version`, `business_document_versions.version_no`) | Numéro du fichier d'un document : 1 au premier dépôt, +1 à chaque remplacement ; les fichiers remplacés restent téléchargeables | entier ≥ 1 |
| Doublon exact (`duplicate_of_id`) | Fichier dont l'empreinte SHA-256 est identique à un fichier déjà rangé dans l'organisation ; signalé, jamais bloquant | — |
| Téléchargement tracé (`file_downloads`) | Qui, quand, quel fichier (et quelle version), ouvert, téléchargé ou exporté, pour les niveaux confidentiel et restreint ; depuis v0.99 aussi les fichiers générés confidentiels (rapports PDF, documents RH, exports CSV / Excel) avec l'empreinte SHA-256 du fichier remis (ADR-110) | — |
| Demande RGPD (`privacy_requests`) | Demande d'accès, de rectification, d'effacement ou d'opposition ; reçue le, date visée (saisie, facultative), statut, traitée le et par qui, suite donnée ; aucun délai légal calculé | dates |
| Export RGPD individuel | ZIP (JSON, CSV, fichiers) des données d'une personne dans l'organisation, avec un LISEZMOI listant le contenu et les exclusions ; « à vérifier avant transmission » | — |
| Brouillon d'automatisation (`automation_drafts`, v0.88) | Bon de commande, demande d'avoir ou demande d'intervention préparé par une règle ; à valider, validé, écarté (motif) ou expiré (14 jours) ; n'existe dans les modules qu'après validation par une personne habilitée | — |
| Occurrence (`automation_occurrences.occurrence_key`) | Identifiant de la situation qui a produit un brouillon ou une alerte unique (ex. produit + date de la dernière entrée de stock) ; la même occurrence ne produit jamais deux fois | texte |
| Quantité proposée (brouillon de commande) | Stock cible − stock actuel, sinon stock minimum − stock actuel, arrondie au colis supérieur ; montant = quantité × dernier prix connu (Decimal) ; « Donnée manquante » sans prix ou sans fournisseur | unité de stock, EUR |
| Seuils d'une règle (`automation_rules.params`) | `thresholdPct` (masse salariale ou food cost, %), `minAmountEur` (écart de stock inexpliqué, en valeur absolue, EUR), `minutes` (retard, sortie non pointée, heures au-delà du planning) ; décimaux saisis en texte, jamais en flottant | %, EUR, minutes |
| Rapport programmé (`report_schedules`, v0.88 ; type v0.89) | Type (`gestion` : rapport de gestion d'une période ; `fermeture` : rapport journalier de fermeture de la veille, un seul établissement, quotidien), nom, fréquence (quotidien : la veille ; hebdomadaire ; mensuel), heure d'envoi (heure de Paris, au quart d'heure), jours de la semaine, PDF joint, notification dans ALTAIR | — |
| Rapport de fermeture (calculé, v0.89, non stocké) | Une journée et un établissement : ventes importées (CA HT/TTC, couverts, tickets, ticket moyen, par service et par mode de paiement), signaux de stock, HACCP, tâches, pointage, masse salariale estimée, avis, échéances, brouillons ; comparaisons J-1, J-364, même date N-1 et objectif du jour (FIN-CLOSE-001 à 003) | Ventes : imports de caisse (pas de Cashpad) ; autres sections : modules ALTAIR |
| Règle de réponse (`reputation_policies`, v0.90) | Action selon la note de l'avis : 5 ★ remercier, 4 ★ remercier et inviter à revenir, 3 ★ demander ce qui aurait pu être mieux, 2 ★ transmettre à un responsable, 1 ★ alerte immédiate à la direction (valeurs par défaut) ; réglée pour l'organisation et surchargée par établissement, champ vide = hériter. Ton (chaleureux, formel, sobre), langue de la réponse (français, anglais ; pas de détection), mots interdits, e-mail d'alerte, responsable désigné | — |
| Alerte immédiate (`reviews.alerted_at`) | Cloche (et e-mail si demandé, boîte active, organisation réelle) aux propriétaires, administrateurs et direction ayant accès à l'établissement, à l'enregistrement d'un avis à règle « alerte » daté de moins de 7 jours ; la personne qui saisit n'est pas prévenue (K-151) | Saisie ou import dans ALTAIR |
| Avis Google synchronisé (`reviews.external_id`, v0.132) | Avis lu chez Google par l'API Business Profile (identifiant Google, note ONE…FIVE → 1…5, texte, nom affiché de l'auteur sauf avis anonyme, date de création au jour de Paris, réponse existante) ; supprimé d'ALTAIR à la déconnexion de Google (ADR-142) | Google Business Profile (accès API en attente, K-221) |
| Origine de la réponse (`reviews.reply_origin`) | `manuel` : enregistrée dans ALTAIR ; `google` : lue chez Google ; `auto` : publiée automatiquement par ALTAIR | ALTAIR ou Google |
| Publication automatique (`review_autopublish`, `review_publications`) | Réponse générée par modèle et publiée sur Google après le délai de la note, si la note est activée pour l'établissement ; statuts : prévue, en cours, publiée, échec, bloquée (mot interdit ou trop longue), annulée, ignorée (réponse déjà présente) ; la note pour laquelle la réponse a été rédigée est conservée (`rating`) : si l'avis change de note, la réponse est retirée et refaite, jamais publiée telle quelle | ALTAIR → Google (ADR-141) |
| Actualité Google (`google_post_settings`, `google_posts`) | Publication sur la fiche Google de l'établissement aux jours choisis ou N par semaine ; texte proposé par l'IA (coût compté dans le plafond mensuel) ou par modèle à partir de faits réels (Studio, fermetures, ventes, moments de l'année, avis anonymisés), validé par une personne ou publié automatiquement si activé (désactivé par défaut) ; statuts : à valider, planifiée, publication en cours, publiée, échec, bloquée (mot interdit), annulée, expirée (créneau passé sans validation), retirée de Google | ALTAIR → Google (ADR-144) |
| Mot interdit | Mot ou expression qui ne doit pas figurer dans une réponse : repéré par mot entier, accents et majuscules ignorés (K-154) ; bloque la copie du brouillon et l'enregistrement de la réponse | Règles de réponse |
| Délai moyen de réponse (comparatif, v0.90) | Moyenne, sur les avis répondus de la période, du nombre de jours entre la date de l'avis et la date (heure de Paris) d'enregistrement de la réponse dans ALTAIR ; fiabilité faible (K-153) ; aucun avis répondu = Donnée manquante | Avis saisis ou importés |
| Taux de réponse (comparatif, v0.90) | Avis avec réponse enregistrée ÷ avis de la période × 100, 1 décimale ; aucun avis = Donnée manquante (jamais 0 %) | Avis saisis ou importés |
| Coût de sortie (`stock_transfer_lines.unit_cost`) | (valeur exacte du stock Q − valeur exacte de Q − q) ÷ q selon la méthode de valorisation de l'organisation ; figé à la création | EUR, 6 décimales |
| Menu engineering | Matrice popularité (règle des 70 %) × marge unitaire sur coût matière (moyenne pondérée), par type de plat : Étoile, Cheval de labour, Énigme, Poids mort (FIN-MENU-001) | — |
| Organisation | Client SaaS (tenant) | — |
| Société | Personne morale (SIREN) | — |
| Établissement | Point d'exploitation | — |
| Participation | % de détention d'une société par une autre | 0–100, 4 décimales |
| Masse salariale brute estimée | Σ heures retenues (validées, sinon pointées, sinon planning publié) × taux horaire brut du contrat du jour (FIN-PAYROLL-001) ; estimation, pas la paie | EUR, arrondi au centime sur le total |
| Coefficient de charges patronales (`employer_charge_pct`) | % du brut saisi par l'établissement, version en vigueur le jour travaillé ; à valider par l'expert-comptable ; aucune valeur par défaut | 0–100, 2 décimales ; vide = Donnée manquante |
| Masse salariale chargée estimée | Brut estimé × (1 + coefficient ÷ 100) (FIN-PAYROLL-002), injectée dans le labor cost et le résultat estimé sauf jours couverts par une charge « salaires et cotisations » saisie (FIN-PAYROLL-003) | EUR ; Donnée manquante sans coefficient |
| Seuil d'alerte masse salariale (`labor_alert_pct`) | Labor cost du mois à date au-delà duquel une alerte est émise (FIN-PAYROLL-004) ; vide = objectif labor cost du budget, sinon pas d'alerte | 0–100, 2 décimales |
