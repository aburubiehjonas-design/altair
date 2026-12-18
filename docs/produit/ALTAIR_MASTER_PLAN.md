# ALTAIR — Plan maître (cahier des charges du porteur)

## Règle directrice : zéro papier (Jonas, 30/11/2026)

« Je souhaite avoir avec ALTAIR tout mon restaurant dessus. Plus aucun papier dans le restaurant. Tout est digitalisé et 100 % automatisé avec l'IA. »

Chaque module remplace les formulaires, registres, check-lists, affichages et bons papier par leur équivalent numérique : saisie sur tablette ou téléphone, signature à l'écran, photo, horodatage et archivage. Les données arrivent d'abord par les connecteurs (Pennylane, Cashpad, réseaux sociaux, Google), et la saisie manuelle n'est qu'un secours. L'IA prend le relais quand la clé est active. Les règles de CLAUDE.md restent valables : aucune obligation inventée, les documents légaux sont « à valider par un professionnel », et une estimation n'est jamais présentée comme un résultat comptable.


> Cahier des charges transmis par le porteur le 29/11/2026, en deux parties, à considérer comme un seul projet. Texte repris tel quel. Le suivi de réalisation est dans `ALTAIR_PROGRESS.md`. Le cahier fondateur du 27/11/2026 (version 1.0) reste la référence d'origine ; celui-ci le complète sans rien retirer.

---

ALTAIR — PARTIE 1/2 : GESTION INTÉGRALE DE LA RESTAURATION
Ce cahier des charges est divisé en deux parties complémentaires. Tu recevras la deuxième partie après celle-ci. Considère les deux parties comme un seul et même projet.
1. VISION ET AMBITION
Je souhaite que tu poursuives le développement de mon logiciel ALTAIR en conservant toutes les fonctionnalités déjà développées et en améliorant considérablement leur profondeur, leur interconnexion, leur automatisation et leur intelligence.
ALTAIR doit devenir la référence des logiciels de gestion pour les restaurants, brasseries, cafés, bars, fast-foods, hôtels, franchises et groupes de restauration en France.
L'objectif est de centraliser et progressivement remplacer les fonctionnalités proposées par :

* les logiciels de planning et de pointeuse
* les applications HACCP
* les logiciels d'achats, de commandes et de stocks
* les outils de photo et vidéo
* Zenchef
* TheFork Manager
* OpenTable
* Digichef
* Les logiciels de gestion des stocks.
* Les logiciels de contrôle de gestion.
* Les logiciels de gestion des achats.
* Les logiciels de gestion administrative.
* Les logiciels de gestion des réseaux sociaux.
* Les logiciels de gestion des avis clients.
* Les logiciels de reporting.
* Les logiciels de gestion HACCP.
* Les logiciels de gestion documentaire.
* Les logiciels de planification.
* Les logiciels de marketing.
* Les logiciels de gestion RH.
* Les logiciels d'automatisation.

ALTAIR doit permettre au restaurateur de réduire considérablement le nombre d'abonnements qu'il paie chaque mois.
Il doit automatiser une grande partie des tâches effectuées par un directeur, un responsable d'établissement, un contrôleur de gestion, un responsable des achats, un négociateur fournisseurs, un responsable RH, un community manager, un responsable marketing, un responsable administratif, un assistant comptable et un responsable qualité.
ALTAIR doit assister ces métiers sans prétendre remplacer les professionnels réglementés lorsque leur intervention est nécessaire.
Je ne veux pas une accumulation de modules indépendants. Toutes les données doivent être interconnectées et chaque action dans un module doit actualiser automatiquement les autres modules concernés.
ALTAIR doit devenir le cerveau central du restaurant.
2. ALTAIR CONNECT — CENTRE D'INTÉGRATIONS UNIVERSEL
Créer une marketplace d'intégrations permettant au restaurateur de connecter ses logiciels existants dès son inscription.
Logiciels de caisse
Intégration prioritaire : CASHPAD.
Prévoir également Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder et les autres logiciels compatibles.
Comptabilité et finances
Intégration prioritaire : PENNYLANE.
Prévoir également les comptes bancaires professionnels, logiciels comptables, logiciels de paie, plateformes de facturation électronique, plateformes de paiement, experts-comptables et solutions de financement.
Réseaux sociaux et communication

* Google Business Profile.
* Tripadvisor.
* Instagram.
* Facebook.
* WhatsApp Business.
* TikTok.
* YouTube.
* RedNote.
* Gmail.
* Outlook.

Livraison et réservation

* Uber Eats.
* Deliveroo.
* Just Eat.
* TheFork.
* OpenTable.
* Zenchef.
* Site internet du restaurant.

Chaque intégration doit afficher son statut, ses autorisations, sa dernière synchronisation, sa prochaine synchronisation, les données récupérées, les erreurs, les données manquantes, l'historique et les paramètres de correspondance.
Prévoir la synchronisation manuelle et automatique ainsi que la possibilité de déconnecter et reconnecter un service.
Utiliser les API officielles, OAuth, webhooks et méthodes autorisées.
Ne jamais inventer des API ou simuler une connexion opérationnelle.
Lorsque certaines plateformes ne proposent pas d'API accessible, prévoir des alternatives autorisées : CSV, Excel, PDF, e-mails, exports automatiques, saisie manuelle et validation humaine.
Créer un système de synchronisation avec reprise automatique en cas d'erreur, détection des doublons et journalisation complète.
3. ALTAIR FINANCE — RENTABILITÉ EN TEMPS RÉEL
Ce module doit être le cœur stratégique d'ALTAIR.
Je souhaite pouvoir ouvrir ALTAIR à n'importe quelle heure de la journée et connaître précisément la situation financière de mon restaurant.
Je veux savoir combien mon restaurant a gagné ou perdu depuis son ouverture et combien il me reste avant impôt.
Chiffre d'affaires

* CA HT et TTC.
* TVA collectée.
* CA par minute selon les données disponibles.
* CA par heure, service, journée, semaine, mois et année.
* CA par serveur.
* CA par produit et famille de produits.
* CA par zone du restaurant.
* CA terrasse, salle et comptoir.
* CA livraison et vente à emporter.
* CA lié aux réservations.
* Remises, offerts, annulations et remboursements.
* Modes de règlement.
* Nombre de transactions.
* Nombre de tickets.
* Nombre de couverts.
* Ticket moyen.
* Couvert moyen.
* Taux de fréquentation.
* Taux de rotation des tables.

Coûts et charges
Intégrer toutes les charges de l'établissement :

* Achats alimentaires.
* Achats boissons.
* Achats de consommables.
* Coût des marchandises consommées.
* Masse salariale brute.
* Masse salariale chargée.
* Charges patronales.
* Congés payés.
* Heures supplémentaires.
* Primes.
* Avantages en nature.
* Loyer et charges locatives.
* Électricité, gaz et eau.
* Assurances.
* Téléphone et Internet.
* Abonnements.
* Commissions bancaires.
* Commissions de livraison.
* Commissions de réservation.
* Honoraires comptables et juridiques.
* Frais de gestion.
* Entretien et maintenance.
* Blanchisserie et nettoyage.
* Déchets.
* Taxes.
* Intérêts d'emprunt.
* Amortissements.
* Redevances.
* Frais de franchise.
* Autres charges fixes et variables.

Indicateurs financiers
Calculer automatiquement :

* Marge brute.
* Marge commerciale.
* Marge nette.
* Marge par produit et famille de produits.
* Food cost.
* Beverage cost.
* Ratio marchandises.
* Masse salariale en euros.
* Ratio de masse salariale.
* Prime cost.
* EBE.
* EBITDA.
* Résultat d'exploitation.
* Résultat estimé avant impôt.
* Résultat estimé après impôt.
* Trésorerie disponible.
* Besoin en fonds de roulement.
* Seuil de rentabilité.
* Point mort.
* Capacité de remboursement.
* Capacité d'autofinancement.
* Rentabilité par heure d'ouverture.
* Rentabilité par service.
* Rentabilité par établissement.

Exemple de tableau de bord
Aujourd'hui à 16h32 :
CA HT : 3 500 €
Marchandises consommées : 875 €
Masse salariale chargée : 850 €
Charges fixes affectées : 400 €
Autres charges : 125 €
Résultat estimé avant impôt : 1 250 €
Ratio masse salariale : 24,29 %
Ratio marchandises : 25 %
Rentabilité avant impôt : 35,71 %
Ces chiffres sont uniquement illustratifs.
Créer une courbe évolutive du bénéfice ou de la perte au fil de la journée.
Afficher les objectifs de CA et de bénéfice, les montants restant à réaliser, l'heure estimée d'atteinte du seuil de rentabilité et les prévisions de fermeture.
Fiabilité des calculs
Ne jamais confondre chiffre d'affaires, encaissements, achats, consommation de marchandises, décaissements, bénéfice, trésorerie et argent distribuable au dirigeant.
Une facture fournisseur de 3 000 € reçue aujourd'hui ne signifie pas que 3 000 € de marchandises ont été consommées aujourd'hui.
Calculer les marchandises consommées grâce aux fiches techniques, ventes, inventaires, mouvements de stocks et pertes.
Répartir les charges mensuelles et annuelles sur les périodes concernées selon des méthodes documentées.
Distinguer le capital remboursé d'un emprunt, les intérêts et les amortissements.
Éviter les doublons entre Cashpad, Pennylane, les factures et les transactions bancaires.
Identifier chaque donnée comme réelle et confirmée, calculée, estimée, prévisionnelle, en attente de synchronisation ou non disponible.
Chaque montant doit être cliquable afin de retrouver sa provenance, ses justificatifs et son mode de calcul.
Permettre les comparaisons avec N-1, N-2, le budget et les objectifs.
4. INTÉGRATION PENNYLANE AVANCÉE
Créer une intégration Pennylane aussi complète que les API et autorisations disponibles le permettent.
Récupérer :

* Factures d'achat et de vente.
* Avoirs.
* Fournisseurs et clients.
* Encaissements et décaissements.
* Transactions bancaires.
* Écritures comptables accessibles.
* Catégories comptables.
* Documents justificatifs.
* Échéances.
* Factures impayées, réglées et en retard.
* Charges récurrentes.
* TVA.
* Soldes bancaires.
* Immobilisations.
* Données analytiques.
* Documents comptables disponibles.

Créer un rapprochement intelligent entre Pennylane, Cashpad, les banques, les commandes fournisseurs et les bons de livraison.
Détecter les factures en double, factures manquantes, prélèvements inhabituels, augmentations de tarifs, erreurs de facturation, écarts entre commandes et factures, dépenses anormales, abonnements inutilisés, retards de paiement et risques de trésorerie.
Créer un calendrier financier prévisionnel regroupant toutes les prochaines dépenses et rentrées d'argent.
Permettre au comptable de disposer d'un accès sécurisé.
5. INTÉGRATION CASHPAD AVANCÉE
Récupérer selon les possibilités techniques :

* Ventes.
* Tickets.
* Couverts.
* Produits.
* Familles de produits.
* Tarifs.
* Serveurs.
* Tables.
* Zones.
* Horaires de vente.
* Remises.
* Offerts.
* Annulations.
* Remboursements.
* Modes de règlement.
* Clôtures de caisse.
* Rapports X et Z.
* Écarts de caisse.
* TVA.
* Historique des ventes.

Chaque vente doit actualiser automatiquement le chiffre d'affaires, les stocks théoriques, le coût des marchandises consommées, la marge, la rentabilité, les performances du serveur, les challenges commerciaux, les rapports automatiques et les prévisions.
Créer un système de correspondance entre les produits Cashpad et les fiches techniques ALTAIR.
Permettre de créer des familles de reporting personnalisées : eaux, vins, softs, bières, doubles, apéritifs, digestifs, desserts, garnitures, entrées, plats et autres catégories.
6. ALTAIR ACHATS — CENTRALE D'ACHAT INTELLIGENTE
Créer un module capable de remplacer les principaux outils de commande et de gestion fournisseurs.

* Catalogue fournisseurs.
* Commandes fournisseurs.
* Commandes récurrentes.
* Commandes automatiques selon les stocks.
* Bons de commande.
* Bons de livraison.
* Réception des marchandises.
* Contrôle des quantités, prix et poids.
* Gestion des avoirs.
* Gestion des litiges.
* Historique des tarifs.
* Comparaison des fournisseurs.
* Évolution des prix au kilo et au litre.
* Détection des augmentations.
* Suggestions de négociation.
* Demandes de devis.
* Analyse de la qualité.
* Analyse des délais.
* Analyse des conditions de paiement.
* Analyse des économies potentielles.

Exemple d'alerte IA :
« Le prix de votre entrecôte a augmenté de 12 % en trois mois. À volume constant, cette augmentation représente 4 800 € de charges supplémentaires par an. »
Permettre à l'IA de préparer des e-mails de négociation, des demandes de remises et des comparatifs fournisseurs.
Créer une notation des fournisseurs et permettre la mutualisation des commandes entre plusieurs établissements.
7. ALTAIR STOCK — STOCKS ET FICHES TECHNIQUES
Créer une gestion complète des stocks connectée aux achats, à Pennylane et à Cashpad.

* Stocks théoriques et réels.
* Inventaires.
* Entrées et sorties.
* Transferts entre établissements.
* Pertes.
* Casse.
* Offerts.
* Consommations du personnel.
* DLC et DDM.
* Numéros de lots.
* Traçabilité.
* Alertes de rupture.
* Alertes de surstock.
* Valorisation des stocks.
* Rotation des marchandises.
* Écarts d'inventaire.
* Détection des consommations anormales.

Créer des fiches techniques détaillées :

* Ingrédients.
* Quantités.
* Unités.
* Prix d'achat.
* Pertes de préparation.
* Rendement.
* Coût de revient.
* Allergènes.
* Prix de vente HT et TTC.
* TVA.
* Marge en euros et pourcentage.
* Photo.
* Procédure de préparation.
* Temps de préparation.

Chaque vente Cashpad doit entraîner une déduction théorique des ingrédients correspondants.
Recalculer automatiquement le coût de revient lorsqu'un fournisseur modifie ses tarifs.
L'IA doit recommander les prix de vente permettant d'atteindre les objectifs de marge.
Créer un outil de menu engineering permettant d'identifier les produits populaires, rentables, peu rentables ou insuffisamment vendus.
8. ALTAIR ÉQUIPE — RESSOURCES HUMAINES ET MASSE SALARIALE
Créer un module RH aussi complet que les principaux logiciels spécialisés dans la restauration.

* Planning.
* Pointeuse.
* Badge RFID.
* Pointage sur tablette et téléphone.
* Contrats et avenants.
* Dossiers salariés.
* Disponibilités.
* Congés.
* Absences.
* Retards.
* Heures supplémentaires et complémentaires.
* Repos obligatoires.
* Documents administratifs.
* Préparation des variables de paie.
* Export vers les logiciels de paie.
* Coût horaire chargé.
* Coût journalier par salarié.
* Coût par service.
* Masse salariale prévisionnelle et réelle.
* Productivité par salarié.
* CA par heure travaillée.
* Recrutement.
* Intégration des nouveaux salariés.
* Formations.
* Évaluations.
* Compétences.
* Historique des modifications.

Connecter ce module à Cashpad, Pennylane, ALTAIR FINANCE et ALTAIR ADMINISTRATION.
Exemple d'alerte :
« Votre masse salariale chargée atteint 38 % du chiffre d'affaires aujourd'hui, contre un objectif de 28 %. Le niveau d'activité est inférieur aux prévisions. Vérifiez l'organisation du prochain service. »
L'IA doit proposer des plannings optimisés selon les historiques de ventes, la météo, les réservations, les événements locaux, les jours fériés, les vacances scolaires, les périodes touristiques, les compétences, les disponibilités, les obligations légales et les objectifs de rentabilité.
Toute modification des horaires doit respecter le droit du travail et les validations nécessaires.
9. ALTAIR OPÉRATIONS — GESTION QUOTIDIENNE
Créer un module opérationnel complet :

* Checklists d'ouverture et fermeture.
* Contrôles de salle, cuisine et terrasse.
* Contrôles de caisse.
* Réception des livraisons.
* Suivi des températures.
* Traçabilité HACCP.
* Plans de nettoyage.
* Contrôles des DLC.
* Gestion des incidents.
* Maintenance des équipements.
* Suivi de la casse.
* Suivi des tâches.
* Rapports des responsables.
* Photos justificatives.
* Alertes de non-conformité.
* Gestion des prestataires.
* Contrôles qualité.
* Passations entre équipes.
* Cahier de consignes numérique.

Chaque tâche doit pouvoir être assignée à un salarié, un responsable ou un établissement.
Configurer la fréquence, l'heure limite, la priorité, le responsable, la preuve de réalisation, les photos obligatoires, les commentaires, les validations et les alertes de retard.
Conserver un historique complet des réalisations.
10. ALTAIR MARKETING — RÉSEAUX SOCIAUX ET RÉPUTATION
Créer un module permettant de gérer l'intégralité de la présence digitale du restaurant.
Gestion des avis clients
Centraliser les avis Google, Tripadvisor, Facebook, TheFork, plateformes de livraison et autres plateformes compatibles.

* Récupération automatique.
* Détection des nouveaux avis.
* Analyse des commentaires.
* Analyse des sentiments.
* Détection de la langue.
* Génération automatique des réponses.
* Publication automatique lorsque autorisée.
* Validation manuelle.
* Historique.
* Analyse des notes.
* Comparaison entre établissements.
* Identification des problèmes récurrents.
* Analyse par période et service.
* Suivi des délais de réponse.

Créer des règles selon le nombre d'étoiles :
5 étoiles : remerciement chaleureux et personnalisé.
4 étoiles : remerciement et invitation à revenir.
3 étoiles : réponse constructive.
2 étoiles : excuses adaptées et transmission au responsable.
1 étoile : alerte immédiate et validation humaine par défaut.
Personnaliser le ton, la longueur, la langue, la signature, les mots interdits, le style et les règles de publication.
Éviter les réponses répétitives et les informations inventées.
Publications automatiques
Créer un calendrier éditorial intelligent pour :

* Actualités Google.
* Instagram.
* Facebook.
* Stories.
* Reels.
* TikTok.
* YouTube Shorts.
* RedNote.
* Autres formats compatibles.

Fréquences personnalisables : tous les jours, tous les deux jours, tous les trois jours, plusieurs fois par semaine, chaque semaine, chaque mois ou horaires personnalisés.
L'IA doit sélectionner une photo, améliorer son rendu, générer une description, proposer des hashtags, intégrer des mots-clés locaux et adapter le contenu à chaque réseau.
Éviter les publications répétitives.
Studio photo et vidéo IA
Permettre au restaurateur de prendre une photo avec son téléphone et de l'importer directement dans ALTAIR.
L'IA doit pouvoir :

* Améliorer la luminosité.
* Corriger les couleurs.
* Améliorer la netteté.
* Supprimer les éléments gênants.
* Améliorer les arrière-plans.
* Valoriser les plats.
* Recadrer automatiquement.
* Adapter les formats.
* Créer des visuels promotionnels.
* Créer des affiches.
* Créer des menus.
* Créer des flyers.
* Créer des cartes saisonnières.
* Générer des vidéos courtes.
* Ajouter des animations.
* Générer des descriptions commerciales.
* Créer plusieurs variantes.

Conserver une représentation fidèle des produits réellement servis.
Créer une médiathèque intelligente classée par établissement, produit, catégorie, date, saison et historique de publication.
Gestion des profils
Permettre de modifier directement, selon les autorisations :

* Biographies.
* Descriptions.
* Horaires.
* Horaires exceptionnels.
* Coordonnées.
* Liens de réservation.
* Photos de couverture.
* Photos de profil.
* Menus.
* Services proposés.
* Informations commerciales.
* Mots-clés.

L'IA doit analyser le référencement local et proposer des améliorations SEO.
Analyse marketing

* Vues.
* Impressions.
* Abonnés.
* Engagement.
* Clics.
* Appels.
* Demandes d'itinéraire.
* Réservations générées.
* Performances des publications.
* Évolution de la note moyenne.
* Analyse des concurrents à partir des données légalement accessibles.
* Retour sur investissement marketing.
* Recommandations de contenu.
* Meilleurs horaires de publication.

11. ALTAIR WHATSAPP — REPORTING AUTOMATIQUE
Créer un moteur permettant de générer et transmettre des rapports à des heures prédéfinies.
Le restaurateur doit pouvoir créer autant de rapports qu'il le souhaite.
Paramètres :

* Nom du rapport.
* Établissement.
* Destinataires.
* Groupe WhatsApp lorsque techniquement autorisé.
* Canal de diffusion.
* Heure.
* Jours.
* Fréquence.
* Indicateurs sélectionnés.
* Ordre des indicateurs.
* Emojis.
* Format.
* Comparaison avec les objectifs.
* Comparaison avec la veille.
* Comparaison avec N-1.
* Conditions de déclenchement.

Prévoir des envois à 12h, 16h, 21h, à la fermeture de caisse ou à n'importe quelle heure personnalisée.
Exemple de Flash 16h
📊 FLASH 16H — ALTAIR
💶 CA : 2 450 €
👥 Couverts : 95
🎫 TM : 25,79 €
💧 Eaux : 28
🍷 Vins : 32
🥤 Softs : 41
🍺🍺 Doubles : 19
🍸 Apéritifs : 22
🥃 Digestifs : 8
🍰 Desserts : 31
👨‍🍳 Masse salariale : 27 %
💰 Résultat estimé : 620 €
Rapport automatique de fermeture
🦅 ALTAIR — RAPPORT JOURNALIER
📅 Date
🏢 Établissement
ACTIVITÉ COMMERCIALE
💶 CA TTC
💶 CA HT
🎫 Ticket moyen
🍽️ Couvert moyen
👥 Nombre de couverts
🛵 CA livraison
🎯 Objectif journalier
VENTES
💧 Eaux
🍷 Vins
🥤 Softs
🍺🍺 Doubles
🍸 Apéritifs
🥃 Digestifs
🍰 Desserts
🍟 Garnitures
OPÉRATIONS
📦 Livraisons reçues
📋 Tâches réalisées
⚠️ Incidents
🍽️ Pertes et casse
🌡️ Contrôles HACCP
ÉQUIPE
👥 Salariés présents
⏱️ Heures travaillées
💶 Masse salariale chargée
📊 Ratio masse salariale
🏆 Meilleur vendeur
MARKETING
⭐ Nouveaux avis
💬 Réponses publiées
📸 Photos publiées
📢 Actualités Google publiées
📱 Publications réseaux sociaux
ADMINISTRATION
📁 Documents manquants
⚠️ Alertes administratives
📅 Échéances à venir
RENTABILITÉ
💶 CA HT
📦 Marchandises consommées
👨‍🍳 Masse salariale chargée
🏢 Charges fixes
⚙️ Autres charges
💰 Bénéfice estimé avant impôt de la journée
📈 Taux de rentabilité
🦅 Analyse et recommandations automatiques ALTAIR.
Tous les indicateurs doivent être personnalisables.
Créer un éditeur de rapports en glisser-déposer avec aperçu avant envoi.
Les données doivent provenir automatiquement de Cashpad, Pennylane et de tous les modules ALTAIR.
Créer des rapports différents pour le propriétaire, les associés, le directeur, les responsables, les serveurs, la cuisine et le comptable.
Respecter la confidentialité des informations financières.
Vérifier les possibilités réelles de l'API WhatsApp Business concernant les groupes existants. Prévoir des alternatives officielles si nécessaire, ainsi que les envois par e-mail et notifications ALTAIR.
12. ALTAIR PERFORMANCE — CHALLENGES COMMERCIAUX
Créer un module connecté aux ventes de chaque serveur.

* Classement des serveurs.
* Meilleur vendeur du jour, de la semaine et du mois.
* Objectifs individuels et collectifs.
* Challenges sur les doubles.
* Challenges sur les desserts.
* Challenges sur les apéritifs.
* Challenges sur les digestifs.
* Challenges sur les vins.
* Challenges personnalisés.
* Récompenses.
* Historique.
* Notifications automatiques.
* Tableau des records.
* Évolution des ventes additionnelles.

Exemple de challenge mensuel sur les doubles :
Premier : récompense de 200 €.
Deuxième : récompense de 100 €.
Les résultats doivent provenir des ventes réellement attribuées aux salariés dans Cashpad.
Tenir compte des heures travaillées lorsque nécessaire et des traitements sociaux et fiscaux applicables aux récompenses.
13. ALTAIR RÉSERVATIONS
Créer un système de réservation indépendant et intégrable au site internet du restaurant.

* Réservation en ligne.
* Widget de réservation.
* Plan de salle interactif.
* Gestion des tables.
* Gestion des capacités.
* Gestion des services.
* Liste d'attente.
* Confirmations automatiques.
* Rappels automatiques.
* Gestion des no-shows.
* Empreintes bancaires via un prestataire compatible.
* Réservations de groupes.
* Privatisations.
* Demandes de devis.
* Fichier client.
* Historique des visites.
* Préférences clients.
* Anniversaires.
* Fidélisation.
* Taux de remplissage.
* Gestion des créneaux.
* Optimisation des rotations.
* Gestion des acomptes.

Prévoir l'intégration à Google et aux plateformes compatibles.
Relier les réservations aux plannings, aux prévisions de chiffre d'affaires, aux stocks et aux achats.
14. ALTAIR MAIL — MESSAGERIE INTELLIGENTE
Permettre de connecter plusieurs comptes Gmail et Outlook.

* Boîte de réception centralisée.
* Envois programmés.
* Réponses automatiques.
* Modèles d'e-mails.
* Demandes de devis.
* Réservations de groupes.
* Relances fournisseurs.
* Relances clients.
* Négociations commerciales.
* Détection des factures.
* Classement automatique des documents.
* Extraction des pièces jointes.
* Transmission vers la comptabilité.
* Génération de réponses par IA.
* Suivi des conversations.
* Signatures personnalisées.
* Gestion des établissements.

Une facture reçue par e-mail doit pouvoir être identifiée, analysée, rapprochée d'une commande, classée dans les achats et transmise à Pennylane après vérification.
Une attestation administrative doit être automatiquement proposée au classement dans ALTAIR ADMINISTRATION.
FIN DE LA PARTIE 1/2.
Attends maintenant la deuxième partie avant de finaliser le plan général de développement. Ne considère pas cette première partie comme l'intégralité du cahier des charges.

---

ALTAIR — PARTIE 2/2 : ADMINISTRATION, INTELLIGENCE ARTIFICIELLE ET ARCHITECTURE
Cette partie constitue la suite directe du premier cahier des charges ALTAIR que je viens de te transmettre.
Les deux parties doivent être considérées comme un seul projet. Ne supprime aucune fonctionnalité de la première partie.
15. ALTAIR ADMINISTRATION & CONFORMITÉ
Créer un centre administratif, juridique, fiscal, social, sanitaire et réglementaire extrêmement complet.
L'objectif est de permettre à chaque restaurateur de retrouver immédiatement tous les documents nécessaires lors d'un contrôle.
Adapter ce module aux restaurants, brasseries, cafés, bars, fast-foods, snacks, dark kitchens, franchises et groupes de restauration.
15.1 — Tableau de bord de conformité
Afficher :

* Documents obligatoires.
* Documents présents.
* Documents manquants.
* Documents expirés.
* Documents bientôt expirés.
* Documents à renouveler.
* Affichages obligatoires.
* Contrôles techniques à effectuer.
* Formations obligatoires.
* Déclarations administratives.
* Autorisations d'exploitation.
* Obligations fiscales et sociales.
* Anomalies détectées.
* Risques de non-conformité.
* Prochaines échéances.
* Sanctions potentiellement applicables avec leurs références juridiques.

Créer un score de préparation administrative sur 100, sans le présenter comme une certification officielle.
Code couleur :
Vert : présent et vérifié.
Orange : à vérifier ou bientôt expiré.
Rouge : manquant ou obligation non satisfaite.
Gris : non applicable.
Bleu : en cours de traitement.
15.2 — Mode S.O.S. CONTRÔLE IMMÉDIAT
Créer un bouton visible depuis le tableau de bord :
« UN CONTRÔLEUR EST DANS MON ÉTABLISSEMENT »
Permettre de sélectionner :

* URSSAF.
* Inspection du travail.
* Administration fiscale.
* DDPP / DDDETSPP.
* Services vétérinaires.
* DGCCRF.
* Commission de sécurité.
* Pompiers.
* Police nationale.
* Police municipale.
* Préfecture.
* Mairie.
* Douanes.
* SACEM / SPRE.
* Accessibilité ERP.
* CNIL.
* Services environnementaux.
* Autres organismes de contrôle.

Pour chaque organisme, afficher son rôle, l'objet du contrôle, les documents susceptibles d'être demandés, les obligations applicables, les documents disponibles, les documents manquants, les droits et obligations du restaurateur, les délais, les professionnels à contacter et les références officielles.
Permettre de générer immédiatement un dossier PDF ou ZIP contenant les documents nécessaires au contrôle avec un sommaire.
Créer un mode de consultation sécurisé évitant de donner accès à toutes les données confidentielles.
15.3 — Dossier contrôle URSSAF
Centraliser :

* Registre unique du personnel.
* DPAE.
* Contrats de travail.
* Avenants.
* Bulletins de salaire.
* DSN.
* Justificatifs de cotisations sociales.
* Attestations URSSAF.
* Justificatifs d'exonérations.
* Plannings.
* Relevés de pointage.
* Heures réellement travaillées.
* Heures supplémentaires.
* Heures complémentaires.
* Repos compensateurs.
* Justificatifs de congés.
* Justificatifs d'absences.
* Dossiers CDI.
* Dossiers CDD.
* Dossiers des extras.
* Dossiers des apprentis.
* Conventions de stage.
* Autorisations de travail des salariés concernés.
* Justificatifs des avantages en nature.
* Indemnités repas.
* Frais professionnels.
* Primes.
* Pourboires.
* Documents des prestataires.
* Documents des sous-traitants.
* Attestations de vigilance lorsque requises.
* Justificatifs comptables liés aux rémunérations.

Créer des contrôles automatiques entre les salariés déclarés, les contrats, les plannings, les pointages, les bulletins de salaire, les écritures comptables et les déclarations sociales.
Exemples d'alertes :
« Un salarié est présent sur le planning mais aucune DPAE n'est enregistrée. »
« Une autorisation de travail arrive à expiration dans 30 jours. »
« Les heures pointées ne correspondent pas aux heures transmises pour la paie. »
Ne jamais fabriquer une déclaration ou modifier rétroactivement des relevés sans conserver une trace.
15.4 — Dossier Inspection du travail
Centraliser :

* Convention collective applicable.
* Convention HCR ou restauration rapide selon l'activité.
* Registre unique du personnel.
* Contrats de travail.
* Horaires collectifs.
* Plannings individuels.
* Décompte du temps de travail.
* Repos quotidiens et hebdomadaires.
* Durées maximales de travail.
* Travail de nuit.
* Travail des mineurs.
* DUERP.
* Historique du DUERP.
* Documents de prévention des risques.
* Médecine du travail.
* Attestations de suivi.
* Avis d'aptitude applicables.
* Règlement intérieur lorsque requis.
* Documents du CSE.
* Procès-verbaux d'élections ou de carence.
* Informations relatives au harcèlement.
* Informations relatives aux discriminations.
* Égalité professionnelle.
* Registres de sécurité.
* Accidents du travail.
* Formations professionnelles.
* Équipements de protection individuelle.
* Mutuelle.
* Prévoyance.
* Justificatifs des dispenses de mutuelle.

Créer un moteur de vérification des plannings selon les règles applicables.
Ne pas stocker les dossiers médicaux confidentiels des salariés.
15.5 — Dossier contrôle fiscal et comptable
Connecter ce dossier à Pennylane, Cashpad, aux comptes bancaires et à ALTAIR FINANCE.
Centraliser :

* Kbis ou justificatif d'immatriculation.
* Statuts.
* SIREN et SIRET.
* Numéro de TVA intracommunautaire.
* Bilans comptables.
* Comptes de résultat.
* Liasses fiscales.
* Déclarations de TVA.
* Déclarations d'impôt sur les sociétés.
* Déclarations fiscales selon le régime applicable.
* CFE.
* Fichier des écritures comptables (FEC).
* Grand livre comptable.
* Journaux comptables.
* Balance comptable.
* Factures d'achat.
* Factures de vente.
* Avoirs.
* Bons de commande.
* Bons de livraison.
* Relevés bancaires.
* Justificatifs d'encaissement.
* Justificatifs de décaissement.
* Remises d'espèces.
* Remises de cartes bancaires.
* Inventaires.
* Registre des immobilisations.
* Contrats de financement.
* Tableaux d'amortissement.
* Contrats de location.
* Contrats de crédit-bail.
* Notes de frais.
* Justificatifs des dividendes.
* Comptes courants d'associés.
* Contrats de prestations de gestion.
* Factures entre sociétés liées.

Contrôle du logiciel de caisse
Récupérer auprès de Cashpad lorsque disponible :

* Tickets de caisse.
* Journaux de caisse.
* Clôtures journalières.
* Rapports X et Z.
* Historique des ventes.
* Annulations.
* Offerts.
* Remises.
* Remboursements.
* Corrections.
* Écarts de caisse.
* Ventilation de la TVA.
* Modes de règlement.
* Justificatifs réglementaires du logiciel de caisse.
* Archives fiscales.
* Historique des modifications accessibles.

Vérifier les justificatifs de caisse selon la réglementation applicable à la période concernée.
Ne jamais modifier les données fiscales originales de Cashpad.
Ne jamais prétendre qu'ALTAIR est un logiciel de caisse certifié sans disposer des justificatifs nécessaires.
Créer un rapprochement automatique entre Cashpad, Pennylane et les banques.
15.6 — Dossier contrôle sanitaire et hygiène alimentaire
Connecter ce dossier aux modules ACHATS, STOCKS, OPÉRATIONS et ÉQUIPE.
Centraliser :

* Plan de maîtrise sanitaire (PMS).
* Procédures HACCP.
* Déclaration de manipulation de denrées animales.
* Agrément sanitaire ou dérogation lorsque nécessaire.
* Attestations de formation en hygiène alimentaire.
* Justificatifs des dispenses applicables.
* Instructions d'hygiène du personnel.
* Plans de nettoyage et désinfection.
* Historique des nettoyages.
* Contrats de dératisation.
* Contrats de désinsectisation.
* Rapports d'intervention.
* Fiches techniques des produits d'entretien.
* Fiches de données de sécurité.
* Relevés de températures.
* Températures des chambres froides.
* Températures des congélateurs.
* Contrôles des cuissons.
* Contrôles des refroidissements.
* Contrôles de remise en température.
* Contrôles des huiles de friture.
* Fiches de réception des marchandises.
* Contrôles de la chaîne du froid.
* Traçabilité des produits.
* Numéros de lots.
* Étiquettes sanitaires.
* DLC et DDM.
* Origine des viandes.
* Coordonnées des fournisseurs.
* Fiches techniques alimentaires.
* Matrice des allergènes.
* Historique des non-conformités.
* Actions correctives.
* Rapports d'analyses microbiologiques.
* Procédures de retrait et rappel de produits.
* Historique des alertes sanitaires.
* Entretien des hottes.
* Entretien des systèmes d'extraction.
* Entretien des chambres froides.
* Gestion des déchets.
* Rapports des précédents contrôles sanitaires.

Créer une traçabilité permettant de sélectionner un produit et retrouver son fournisseur, sa facture, sa livraison, son numéro de lot, ses dates de conservation et les préparations concernées.
Créer des alertes automatiques en cas de température anormale, de produit expiré ou de contrôle non réalisé.
15.7 — Dossier DGCCRF et protection des consommateurs
Centraliser :

* Carte du restaurant.
* Menus.
* Carte des boissons.
* Tarifs TTC.
* Prix affichés à l'intérieur et à l'extérieur.
* Prix au comptoir, en salle et en terrasse selon les obligations applicables.
* Mention du service.
* Information sur l'eau potable gratuite.
* Informations sur les allergènes.
* Origine des viandes.
* Mentions fait maison.
* Conditions des offres promotionnelles.
* Conditions de vente.
* Informations sur les moyens de paiement.
* Justificatifs des appellations.
* Justificatifs des labels.
* Justificatifs des certifications revendiquées.
* Médiateur de la consommation.
* Informations relatives aux commandes en ligne.
* Informations relatives à la livraison.
* Conditions de réservation et d'annulation.
* Justificatifs des promotions.
* Historique des modifications tarifaires.

Connecter ce dossier aux fiches techniques, aux achats, à Cashpad et à la carte numérique ALTAIR.
Détecter les différences entre les prix affichés et les prix configurés dans la caisse.
15.8 — Licences et autorisations d'exploitation
Centraliser :

* Permis d'exploitation.
* Licence III.
* Licence IV.
* Petite licence restaurant.
* Licence restaurant.
* Licences de vente à emporter.
* Autorisations relatives à la vente nocturne d'alcool.
* Récépissés de déclaration.
* Autorisations de terrasse.
* Autorisations d'occupation du domaine public.
* Plans de terrasse autorisés.
* Autorisations d'enseignes.
* Autorisations de travaux.
* Autorisations d'ouverture ERP lorsque nécessaires.
* Dérogations horaires.
* Arrêtés préfectoraux.
* Règlements municipaux.
* Autorisations d'événements.
* Contrats SACEM et SPRE selon l'utilisation de musique.
* Justificatifs de diffusion audiovisuelle.

Créer un calendrier des renouvellements.
Intégrer les particularités locales de chaque commune.
Pour Paris, prévoir les règles relatives aux terrasses, enseignes, occupation du domaine public, chauffage extérieur, nuisances et horaires.
15.9 — Sécurité incendie, ERP et accessibilité
Centraliser :

* Registre de sécurité ERP.
* Registre public d'accessibilité.
* Classement ERP.
* Catégorie ERP.
* Capacité d'accueil autorisée.
* Plans des locaux.
* Plans d'évacuation.
* Consignes incendie.
* Rapports des commissions de sécurité.
* Vérifications des extincteurs.
* Vérifications électriques.
* Vérifications des installations de gaz.
* Vérifications des alarmes.
* Vérifications des éclairages de sécurité.
* Vérifications du désenfumage.
* Vérifications des équipements de cuisson.
* Entretien des hottes et conduits.
* Contrôles des équipements techniques.
* Formations incendie.
* Exercices d'évacuation lorsque requis.
* Attestations d'accessibilité.
* Dérogations.
* Rapports de mise en conformité.
* Justificatifs de maintenance.

Créer une fiche par équipement avec localisation, numéro de série, date d'installation, historique d'entretien, prestataire et prochaine échéance.
15.10 — Générateur d'affichages obligatoires
Créer un générateur permettant au restaurateur de télécharger et imprimer les affichages réglementaires applicables.
Informations et affichages destinés aux salariés :

* Coordonnées de l'inspection du travail.
* Coordonnées de la médecine du travail.
* Numéros des services de secours.
* Horaires collectifs.
* Informations relatives aux repos.
* Interdiction de fumer.
* Interdiction de vapoter dans les espaces concernés.
* Consignes de sécurité incendie.
* Modalités de consultation du DUERP.
* Convention collective.
* Harcèlement moral et sexuel.
* Discriminations.
* Égalité professionnelle.
* Informations relatives au CSE.
* Autres informations selon l'effectif.

Distinguer les obligations d'affichage physique des informations pouvant être communiquées par tout moyen.
Informations et affichages destinés aux clients :

* Interdiction de fumer.
* Protection des mineurs.
* Réglementation de l'alcool.
* Licence de débit de boissons.
* Prix des consommations.
* Menus et tarifs.
* Origine des viandes.
* Allergènes.
* Eau potable gratuite.
* Informations relatives au service.
* Vidéosurveillance.
* Moyens de paiement lorsque requis.
* Médiation de la consommation.
* Autres mentions applicables.

Pour chaque affiche, prévoir :

* Téléchargement PDF.
* Impression A4 et A3.
* Personnalisation autorisée.
* Modèle officiel lorsqu'il est imposé.
* Date de mise à jour.
* Référence légale.
* Emplacement obligatoire ou recommandé.
* Photo justificative de l'installation.
* Validation par le responsable.

Créer un bouton « Télécharger tous mes affichages obligatoires ».
Ne jamais modifier les éléments imposés d'un modèle officiel.
15.11 — Environnement, déchets et nuisances
Centraliser :

* Contrats de collecte des déchets.
* Justificatifs de tri des biodéchets.
* Collecte des huiles alimentaires usagées.
* Justificatifs de traitement des déchets.
* Registres et bordereaux lorsque requis.
* Entretien du bac à graisse.
* Autorisations de rejet des eaux usées.
* Entretien de la ventilation.
* Documents relatifs aux nuisances sonores.
* Études acoustiques lorsque nécessaires.
* Obligations relatives aux emballages.
* Obligations relatives à la vaisselle réemployable.
* Obligations de lutte contre le gaspillage.
* Obligations spécifiques aux fast-foods.

Relier ces données aux achats, stocks, pertes et à la comptabilité.
15.12 — Juridique et assurances
Créer un coffre-fort regroupant :

* Statuts.
* Kbis.
* Registres juridiques.
* Procès-verbaux d'assemblées.
* Pactes d'associés.
* Documents relatifs aux bénéficiaires effectifs.
* Bail commercial.
* Contrats de location.
* Contrats fournisseurs.
* Contrats de maintenance.
* Contrats de prestations.
* Contrats de franchise.
* Contrats de financement.
* Assurances multirisques.
* Responsabilité civile professionnelle.
* Garanties pertes d'exploitation.
* Attestations d'assurance.
* Déclarations de sinistres.
* Contentieux.
* Mises en demeure.
* Renouvellement du bail.
* Échéances contractuelles.

L'IA doit analyser les contrats, identifier les dates importantes, les clauses de renouvellement, les préavis et les engagements financiers sans se substituer à un professionnel du droit.
15.13 — RGPD et protection des données
Créer un module comprenant :

* Registre des activités de traitement lorsque requis.
* Politique de confidentialité.
* Mentions d'information des salariés et clients.
* Gestion des consentements.
* Demandes d'accès et de suppression.
* Contrats de sous-traitance.
* Documents de vidéosurveillance.
* Autorisations de vidéoprotection lorsque requises.
* Durées de conservation.
* Registre des violations de données.
* Sécurisation des accès.
* Historique des consultations.
* Gestion des droits.

Prévoir des permissions spécifiques pour les données salariales, bancaires, juridiques et fiscales.
15.14 — Coffre-fort documentaire intelligent
Créer un espace centralisé avec :

* Import PDF, Word, Excel et photos.
* Scan depuis le téléphone.
* Reconnaissance OCR.
* Classement automatique par IA.
* Reconnaissance du type de document.
* Extraction des dates, coordonnées et montants.
* Détection des signatures présentes.
* Détection des doublons.
* Recherche intelligente.
* Historique des versions.
* Signature électronique via un prestataire adapté.
* Horodatage.
* Archivage sécurisé.
* Sauvegardes.
* Téléchargement individuel et groupé.
* Partage sécurisé et temporaire.

Connecter Gmail et Pennylane pour récupérer les documents accessibles.
Exemple : un prestataire envoie une attestation de vérification des extincteurs par e-mail.
ALTAIR doit identifier le document, reconnaître l'établissement, extraire la date du contrôle, identifier la prochaine échéance lorsqu'elle est connue, proposer son classement dans le dossier sécurité et actualiser les indicateurs.
15.15 — Calendrier administratif intelligent
Centraliser :

* Renouvellements de licences.
* Autorisations de terrasse.
* Expirations des autorisations de travail.
* Échéances fiscales.
* Échéances URSSAF.
* Déclarations sociales.
* Déclarations de TVA.
* Contrôles électriques.
* Contrôles incendie.
* Entretiens techniques.
* Renouvellements d'assurances.
* Médecine du travail.
* Formations.
* Actualisations réglementaires.
* Renouvellements de contrats.
* Préavis contractuels.

Créer des rappels personnalisables à 90, 60, 30, 15, 7 et 1 jour avant l'échéance, ainsi que le jour même.
Envoyer les rappels par e-mail, WhatsApp lorsque autorisé et notifications ALTAIR.
Ne jamais inventer une date d'expiration pour un document qui n'en possède pas réglementairement.
15.16 — Responsable administratif IA
L'IA doit pouvoir répondre :
« Suis-je prêt pour un contrôle URSSAF ? »
« Quels documents me manquent pour un contrôle fiscal ? »
« Quelles affiches dois-je installer ? »
« Mon permis d'exploitation est-il toujours valable ? »
« Quels salariés ont des documents bientôt expirés ? »
« Mon restaurant est-il prêt pour un contrôle sanitaire ? »
« Quelles sont mes prochaines obligations ? »
« Quelles obligations concernent les fast-foods ? »
« Quelles obligations concernent ma terrasse à Paris ? »
« Quelles nouvelles réglementations concernent mon établissement ? »
Chaque réponse doit afficher les documents concernés, les sources officielles, la date de vérification et les actions recommandées.
15.17 — Veille réglementaire automatique
Créer un moteur de veille spécialisé dans la restauration française.
Surveiller les sources officielles :

* Légifrance.
* Service Public Entreprendre.
* URSSAF.
* BOFiP.
* Impots.gouv.fr.
* Ministère du Travail.
* Ministère de l'Agriculture.
* DGCCRF.
* CNIL.
* Préfectures.
* Mairies.
* Ville de Paris.
* Conventions collectives.
* Textes européens applicables.

Lorsqu'une nouvelle réglementation est identifiée :

1. Identifier sa date d'entrée en vigueur.
2. Identifier les établissements concernés.
3. Comparer avec les obligations existantes.
4. Détecter les non-conformités éventuelles.
5. Générer une explication simple.
6. Préparer les documents et tâches nécessaires.
7. Informer le restaurateur.
8. Actualiser les checklists après validation.

Chaque obligation doit être associée à sa référence légale, sa source officielle, sa date d'application, ses exceptions et ses conditions d'applicabilité.
15.18 — Audit interne et simulation de contrôle
Créer un système permettant de simuler un contrôle administratif.
Générer un rapport présentant :

* Points vérifiés.
* Obligations satisfaites.
* Obligations non satisfaites.
* Informations non vérifiables.
* Anomalies.
* Documents manquants.
* Risques réglementaires.
* Actions correctives.
* Responsable désigné.
* Délai de correction.
* Justificatifs à fournir.

Permettre de programmer des audits hebdomadaires, mensuels et trimestriels.
Créer un historique des véritables contrôles, rapports d'inspection, observations, mises en demeure et réponses aux administrations.
15.19 — Personnalisation réglementaire
Ne pas imposer la même liste de documents à tous les restaurants.
Déterminer les obligations selon :

* Activité principale.
* Code APE.
* Convention collective.
* Nombre de salariés.
* Forme juridique.
* Régime fiscal.
* Présence d'une terrasse.
* Vente d'alcool.
* Vente à emporter.
* Livraison.
* Restauration sur place.
* Capacité d'accueil.
* Catégorie ERP.
* Horaires.
* Présence de salariés mineurs.
* Présence de salariés soumis à autorisation de travail.
* Diffusion de musique.
* Présence de caméras.
* Équipements de cuisine.
* Commune.
* Département.
* Franchise.
* Activités complémentaires.

Distinguer obligation systématique, obligation conditionnelle, document susceptible d'être demandé, document recommandé et document non applicable.
15.20 — Conservation et valeur probante
Créer un moteur de gestion des durées légales de conservation selon chaque catégorie documentaire.
Conserver les originaux, les versions successives et les traces de modification.
Empêcher la suppression des documents nécessaires à un contrôle ou contentieux en cours.
Toute correction doit être historisée.
Ne jamais antidater, fabriquer ou falsifier un document administratif, fiscal, social ou sanitaire.
Vérifier chaque obligation auprès des sources officielles avant son intégration en production.
16. ALTAIR IA — DIRECTEUR INTELLIGENT DU RESTAURANT
Créer une intelligence artificielle centrale disposant d'un accès contrôlé à toutes les données autorisées.
Elle doit combiner les compétences d'un directeur de restaurant, contrôleur de gestion, analyste financier, responsable des achats, responsable RH, responsable marketing, responsable opérationnel, responsable administratif, responsable qualité et assistant comptable.
Le restaurateur doit pouvoir poser des questions en langage naturel :
« Combien ai-je gagné aujourd'hui avant impôt ? »
« Pourquoi ma rentabilité a-t-elle baissé cette semaine ? »
« Quel fournisseur me coûte le plus cher ? »
« Combien puis-je économiser sur mes achats ? »
« Quels plats sont les plus rentables ? »
« Quels plats dois-je retirer de ma carte ? »
« Quel serveur vend le plus de doubles ? »
« Combien dois-je réaliser demain pour atteindre mon objectif mensuel ? »
« Puis-je embaucher un salarié supplémentaire ? »
« Quelle sera ma trésorerie dans 30 jours ? »
« Combien puis-je investir dans un deuxième restaurant ? »
« Quels documents me manquent pour un contrôle URSSAF ? »
« Quels sont les risques administratifs de mon établissement ? »
« Comment améliorer mon bénéfice de 5 000 € par mois ? »
« Fais-moi un rapport complet de mon restaurant. »
L'IA doit utiliser les données réelles disponibles, expliquer ses calculs, identifier les données manquantes et proposer des actions concrètes.
Créer trois niveaux d'autonomie :

1. Analyse et recommandations.
2. Préparation des actions avec validation humaine.
3. Exécution automatique des actions préalablement autorisées.

Les actions financières, contractuelles, administratives ou concernant les salariés doivent bénéficier de contrôles renforcés.
17. ALTAIR AUTOMATION — MOTEUR D'AUTOMATISATION UNIVERSEL
Créer un moteur professionnel spécialement conçu pour la restauration.
Principe : SI un événement se produit, ALORS effectuer une action.
Exemples :

* Si la masse salariale dépasse 30 %, envoyer une alerte au directeur.
* Si une facture fournisseur augmente de plus de 5 %, générer une alerte.
* Si un avis Google de 1 étoile arrive, prévenir le responsable.
* Si un produit atteint son stock minimum, préparer une commande.
* Si Cashpad clôture la caisse, générer le rapport journalier.
* Si une facture arrive par Gmail, lancer son traitement.
* Si le CA est inférieur aux objectifs, générer une analyse.
* Si une tâche HACCP n'est pas réalisée, prévenir le responsable.
* Si la trésorerie devient insuffisante, déclencher une alerte.
* Si un document administratif expire, prévenir le directeur.
* Si une réglementation change, créer une tâche de mise en conformité.
* Si un contrôle technique est en retard, préparer une demande d'intervention.
* Si un salarié n'a pas pointé, prévenir le responsable.
* Si une livraison présente un écart, préparer une réclamation.
* Si une publication est programmée, préparer le contenu et le publier lorsque autorisé.

Créer un éditeur visuel sans code permettant de configurer les déclencheurs, conditions, actions, délais, validations, destinataires, fréquences, scénarios multiples, historique, gestion des erreurs et arrêt des automatisations.
18. ALTAIR PRÉVISIONS — INTELLIGENCE PRÉDICTIVE
Créer un moteur analysant les historiques de ventes, météo, réservations, événements locaux, jours fériés, vacances scolaires, saisonnalité, fréquentation, charges, stocks, masse salariale et tendances commerciales.
Générer :

* Prévision du CA journalier.
* Prévision hebdomadaire.
* Prévision mensuelle.
* Prévision annuelle.
* Prévision des achats.
* Prévision des besoins en personnel.
* Prévision des stocks.
* Prévision de trésorerie.
* Prévision du résultat avant impôt.
* Prévision du seuil de rentabilité.

Créer un simulateur permettant de mesurer les conséquences d'une augmentation des prix, réduction des achats, modification des horaires, embauche, investissement, changement de fournisseur, augmentation du loyer, ouverture d'un établissement, rachat d'un restaurant ou souscription d'un emprunt.
Afficher les hypothèses utilisées et les marges d'incertitude.
19. ALTAIR GROUPE — MULTI-ÉTABLISSEMENTS
ALTAIR doit fonctionner pour un restaurant indépendant comme pour un groupe de 100 établissements ou davantage.
Créer une organisation hiérarchique :
Groupe, holding, société, établissement, département, équipe et salarié.
Permettre une consolidation automatique :

* Chiffre d'affaires global.
* Rentabilité globale.
* Masse salariale globale.
* Achats consolidés.
* Trésorerie.
* Comparaison des établissements.
* Classement des performances.
* Négociation fournisseurs groupée.
* Mutualisation des ressources.
* Comparaison des ratios.
* Conformité administrative globale.
* Réputation digitale globale.
* Objectifs par établissement.

Distinguer les entités juridiques et éviter les doubles comptabilisations des opérations internes.
Créer des droits personnalisables pour chaque utilisateur.
20. ALTAIR INSCRIPTION — CONFIGURATION INTELLIGENTE
Créer un parcours guidé :

1. Créer sa société.
2. Ajouter son établissement.
3. Renseigner son SIRET.
4. Identifier son activité.
5. Identifier sa convention collective.
6. Connecter Cashpad.
7. Connecter Pennylane.
8. Connecter ses comptes bancaires.
9. Connecter ses réseaux sociaux.
10. Connecter Gmail.
11. Configurer WhatsApp.
12. Importer ses salariés.
13. Importer sa carte.
14. Importer ses fournisseurs.
15. Renseigner ses charges fixes.
16. Importer ses documents administratifs.
17. Déterminer ses obligations réglementaires.
18. Définir ses objectifs financiers.
19. Configurer ses rapports automatiques.
20. Inviter ses collaborateurs.

ALTAIR doit identifier les informations manquantes et proposer les prochaines étapes.
Créer un assistant de configuration IA.
21. TABLEAU DE BORD PRINCIPAL
Créer un tableau de bord personnalisable affichant :

* CA du jour, mois et année.
* Résultat estimé avant impôt du jour et du mois.
* Trésorerie.
* Masse salariale.
* Ratio masse salariale.
* Coût marchandises.
* Ratio marchandises.
* Marge brute.
* Objectifs.
* Réservations.
* Couverts.
* Ticket moyen.
* Couvert moyen.
* Salariés présents.
* Meilleurs vendeurs.
* Livraisons attendues.
* Factures à payer.
* Alertes fournisseurs.
* Stocks critiques.
* Nouveaux avis.
* Publications programmées.
* Tâches à réaliser.
* Score de préparation administrative.
* Documents manquants.
* Échéances réglementaires.
* Alertes HACCP.
* Recommandations IA.

Chaque indicateur doit être cliquable.
Créer des tableaux de bord différents pour le propriétaire, associé, directeur, responsable, comptable, RH, cuisine, salle et marketing.
Permettre de déplacer, ajouter, supprimer et redimensionner les widgets.
22. ARCHITECTURE TECHNIQUE ET INTERCONNEXION
Construire une architecture professionnelle, modulaire, maintenable, sécurisée et évolutive.
Prévoir :

* Base de données relationnelle robuste.
* Architecture multi-tenant.
* API interne centralisée.
* Système d'événements intermodules.
* Webhooks sécurisés.
* Files d'attente.
* Gestion des erreurs.
* Reprise automatique des synchronisations.
* Déduplication.
* Journal d'audit.
* Permissions.
* Authentification multifacteur.
* Chiffrement.
* Sauvegardes automatiques.
* Isolation des établissements.
* Protection des données salariales.
* Conformité RGPD.
* Gestion des consentements.
* Export des données.
* Tests automatisés.
* Monitoring.
* Gestion des quotas API.
* Historique des modifications.
* Gestion des versions.
* Restauration des données.
* Environnements de test et production.

Créer un référentiel central évitant qu'un même produit, salarié, fournisseur ou document soit enregistré plusieurs fois.
Chaque donnée doit avoir un identifiant unique, un établissement, une société, une source, une date de création, une date de mise à jour, un historique, un statut de validation, des permissions et un niveau de fiabilité.
Ne jamais exposer les clés API ou identifiants sensibles dans le frontend.
Exemple d'interconnexion commerciale
Une vente de steak-frites est enregistrée dans Cashpad.
ALTAIR doit automatiquement :

1. Actualiser le chiffre d'affaires.
2. Identifier le serveur.
3. Actualiser ses performances commerciales.
4. Déduire les ingrédients du stock théorique.
5. Calculer le coût de revient.
6. Calculer la marge.
7. Actualiser le résultat estimé avant impôt.
8. Actualiser le ratio marchandises.
9. Actualiser le ratio masse salariale.
10. Vérifier les stocks restants.
11. Préparer une commande si nécessaire.
12. Actualiser les prévisions.
13. Actualiser le reporting WhatsApp.
14. Actualiser le tableau de bord du directeur.

Exemple d'interconnexion administrative
Une facture de maintenance des extincteurs arrive par Gmail.
ALTAIR doit :

1. Identifier le fournisseur.
2. Identifier l'établissement.
3. Extraire les informations.
4. Rapprocher la facture de Pennylane.
5. Actualiser les charges financières.
6. Identifier l'attestation de contrôle si elle est jointe.
7. Classer le document dans le dossier sécurité ERP.
8. Actualiser le score de préparation administrative.
9. Programmer la prochaine échéance si elle est vérifiable.
10. Prévenir le responsable.
11. Actualiser le rapport journalier.

C'est cette interconnexion qui doit faire la différence entre ALTAIR et les autres logiciels.
23. DESIGN ET IDENTITÉ VISUELLE
ALTAIR doit avoir une identité premium, moderne, professionnelle et reconnaissable.
Le logo est un aigle représentant la vision globale, la puissance, la précision, l'intelligence, la maîtrise et la capacité à observer l'ensemble de l'entreprise.
ALTAIR doit symboliser un aigle qui vole au-dessus du restaurant et voit absolument tout ce qui s'y passe.
L'interface doit être rapide, intuitive, moderne, responsive, compatible ordinateur, tablette et téléphone, personnalisable, disponible en mode clair et sombre et accessible aux utilisateurs peu à l'aise avec l'informatique.
Créer une navigation claire entre tous les modules.
Prévoir une barre de recherche universelle permettant de retrouver n'importe quelle facture, salarié, document, produit, fournisseur, vente ou information.
24. SÉCURITÉ, CONFIDENTIALITÉ ET FIABILITÉ
Créer un système de sécurité adapté à un logiciel professionnel manipulant des données sensibles.

* Gestion fine des accès.
* Permissions par module.
* Permissions par établissement.
* Permissions par type de document.
* Authentification multifacteur.
* Historique des connexions.
* Historique des consultations.
* Historique des modifications.
* Alertes de connexion inhabituelle.
* Chiffrement.
* Sauvegardes régulières.
* Plan de reprise d'activité.
* Protection contre les pertes de données.
* Protection contre les accès non autorisés.
* Révocation des accès.
* Gestion des départs de salariés.
* Partage documentaire temporaire.
* Sécurisation des intégrations.
* Gestion des secrets et clés API.
* Protection des données personnelles.
* Respect des durées de conservation.

L'IA doit respecter les permissions de chaque utilisateur.
Un serveur ne doit pas pouvoir consulter les bénéfices de l'entreprise, les salaires de ses collègues, les comptes bancaires ou les documents confidentiels sans autorisation.
Les documents administratifs, fiscaux et sociaux doivent conserver leur intégrité.
25. INSTRUCTIONS IMPÉRATIVES DE DÉVELOPPEMENT
Je ne veux pas que tu te contentes de présenter une liste de fonctionnalités ou de créer des maquettes visuelles.
Je veux que tu développes réellement ALTAIR dans le projet existant.
Avant toute modification :

* Analyse l'architecture actuelle.
* Analyse les fichiers existants.
* Identifie les fonctionnalités déjà développées.
* Préserve les fonctionnalités opérationnelles.
* Identifie les modules incomplets.
* Identifie les connexions manquantes.
* Vérifie les documentations officielles des API.
* Identifie les dépendances.
* Prépare les migrations nécessaires.
* Identifie les risques techniques.
* Crée des sauvegardes avant les modifications importantes.

Ne reconstruis pas inutilement les fonctionnalités déjà opérationnelles.
Ne supprime pas une fonctionnalité existante sans justification.
Ne modifie pas arbitrairement l'identité visuelle existante.
P0 — Fondations
Architecture, base de données, authentification, permissions, multi-établissements, référentiel central, interconnexion et sécurité.
P1 — Rentabilité et données réelles
Cashpad, Pennylane, banques, achats, stocks, fiches techniques, masse salariale, calcul du résultat financier et tableau de bord en temps réel.
P2 — Administration et conformité
Coffre-fort documentaire, dossiers de contrôle, référentiel réglementaire, affichages obligatoires, calendrier administratif, mode contrôle immédiat, audits internes et connexions aux modules existants.
P3 — Automatisations
Rapports personnalisables, moteur d'événements, notifications, WhatsApp, e-mails et alertes intelligentes.
P4 — Marketing
Avis clients, réseaux sociaux, publications automatiques, studio photo et vidéo IA, référencement local et analyse marketing.
P5 — Intelligence avancée
Prévisions, recommandations, optimisation des coûts, IA centrale, simulations financières et consolidation multi-établissements.
Suivi du développement
Pour chaque fonctionnalité, indiquer son statut :

* Non développée.
* En développement.
* Développée.
* En attente d'accès API.
* En attente de validation réglementaire.
* Testée.
* Opérationnelle en production.

Maintenir un registre des fonctionnalités, dépendances, migrations, tests, anomalies et prochaines étapes.
Créer des tests pour vérifier les calculs financiers, permissions, synchronisations, automatisations et connexions entre modules.
Aucun bouton ne doit être purement décoratif.
Aucune donnée fictive ne doit être présentée comme réelle.
Aucune intégration ne doit être annoncée comme opérationnelle sans avoir été testée.
Aucune obligation réglementaire ne doit être inventée.
Si une API nécessite un partenariat commercial, des identifiants ou une autorisation particulière, indique-le clairement et prépare les fondations nécessaires sans simuler son fonctionnement.
Si une règle juridique ne peut pas être vérifiée, indique qu'elle nécessite une validation.
Créer dans le projet un fichier de référence ALTAIR_MASTER_PLAN.md regroupant les deux parties du cahier des charges.
Créer également un fichier ALTAIR_PROGRESS.md permettant de conserver l'état d'avancement, les fonctionnalités terminées, les fonctionnalités restantes, les problèmes techniques et les prochaines étapes, afin de pouvoir reprendre le développement dans une nouvelle conversation sans perdre le contexte.
26. OBJECTIF FINAL
Je veux qu'ALTAIR devienne un logiciel incontournable pour tous les restaurateurs en France.
Lorsqu'un restaurateur ouvre ALTAIR, il doit pouvoir :

* Connaître son chiffre d'affaires.
* Connaître son bénéfice estimé.
* Connaître sa trésorerie.
* Connaître ses charges.
* Connaître sa masse salariale.
* Gérer ses salariés.
* Gérer ses fournisseurs.
* Négocier ses achats.
* Gérer ses stocks.
* Contrôler ses marges.
* Gérer son hygiène.
* Gérer ses réservations.
* Gérer ses réseaux sociaux.
* Répondre à ses avis.
* Créer ses publications.
* Automatiser ses rapports.
* Gérer ses documents.
* Préparer ses contrôles URSSAF.
* Préparer ses contrôles fiscaux.
* Préparer ses contrôles sanitaires.
* Imprimer ses affichages obligatoires.
* Anticiper ses obligations réglementaires.
* Détecter ses pertes financières.
* Optimiser sa rentabilité.
* Prévoir son activité.
* Développer son entreprise.
* Piloter plusieurs établissements.

Je veux qu'ALTAIR soit tellement complet, utile et interconnecté qu'un restaurateur considère son utilisation comme indispensable à la gestion quotidienne de son entreprise.
ALTAIR doit devenir bien plus qu'un logiciel de gestion.
ALTAIR doit devenir le système d'exploitation de la restauration.
Une seule plateforme.
Une seule intelligence centrale.
Toutes les données interconnectées.
Une vision complète de l'entreprise.
Tu disposes maintenant des deux parties du cahier des charges.
Commence par analyser le projet ALTAIR existant, identifier ce qui est déjà développé et poursuivre concrètement l'implémentation de l'intégralité du cahier des charges.
Ne t'arrête pas à la conception.
Développe, connecte, teste, sécurise et améliore progressivement chaque fonctionnalité jusqu'à obtenir un logiciel professionnel, fiable, commercialisable et capable d'évoluer à grande échelle.


---

# Annexe — version condensée du même cahier (29/11/2026)

> Version courte transmise juste après les deux parties. Elle recoupe le cahier ci-dessus, qui reste la référence. Elle est reprise telle quelle pour ne perdre aucune précision (par exemple la distinction démonstration / test / production). Son ordre de priorité en P0 à P4 regroupe les mêmes étapes que le P0 à P5 de la partie 2 ; c'est le P0 à P5 qui est suivi.

ALTAIR — Système de gestion intégrale et intelligente de la restauration
1. Vision générale du projet
Je souhaite que tu poursuives le développement de mon logiciel ALTAIR en conservant l'intégralité des fonctionnalités déjà développées et en améliorant considérablement leur profondeur, leur interconnexion, leur automatisation et leur intelligence.
ALTAIR doit devenir la référence absolue des logiciels de gestion pour les restaurants, brasseries, cafés, bars, hôtels et groupes de restauration en France.
L'objectif est de centraliser et progressivement remplacer les fonctionnalités proposées par :

* les logiciels de planning et de pointeuse
* les applications HACCP
* les logiciels d'achats, de commandes et de stocks
* les outils de photo et vidéo
* Zenchef
* TheFork Manager
* OpenTable
* Digichef
* Les logiciels de gestion des stocks
* Les logiciels de contrôle de gestion
* Les logiciels de gestion des achats
* Les logiciels de marketing
* Les logiciels de reporting
* Les logiciels de gestion des réseaux sociaux
* Les logiciels de gestion administrative et RH

ALTAIR ne doit pas être une simple accumulation de fonctionnalités. Chaque module doit communiquer avec les autres afin de créer un écosystème intelligent, autonome, évolutif et extrêmement performant.
Le restaurateur doit pouvoir connaître à tout moment la situation financière, commerciale, opérationnelle et humaine de son établissement.
2. Centre de connexions et intégrations
Créer une véritable marketplace d'intégrations permettant au restaurateur de connecter ses logiciels existants dès son inscription.
Logiciels de caisse
Prévoir notamment les intégrations suivantes :

* Cashpad — intégration prioritaire
* Lightspeed
* Zelty
* L'Addition
* Tiller
* Square
* SumUp
* Innovorder
* Autres logiciels de caisse compatibles

Comptabilité et finances

* Pennylane — intégration prioritaire
* Comptes bancaires professionnels
* Logiciels de paie
* Solutions de facturation électronique
* Plateformes de paiement
* Experts-comptables

Communication et marketing

* Google Business Profile
* Tripadvisor
* Instagram
* Facebook
* WhatsApp Business
* TikTok
* YouTube
* RedNote
* Gmail
* Outlook

Livraison et réservation

* Uber Eats
* Deliveroo
* Just Eat
* TheFork
* OpenTable
* Zenchef
* Site internet du restaurant

Chaque intégration doit disposer d'une interface affichant :

* Statut de connexion
* Dernière synchronisation
* Prochaine synchronisation
* Données récupérées
* Historique des synchronisations
* Erreurs détectées
* Autorisations accordées
* Synchronisation manuelle
* Synchronisation automatique
* Paramètres de correspondance des données

Utiliser les API officielles, OAuth, webhooks et autres méthodes autorisées. Ne jamais simuler une connexion fonctionnelle lorsqu'elle ne l'est pas.
Lorsque certaines plateformes ne proposent pas d'API accessible, prévoir des solutions alternatives autorisées : import CSV, Excel, PDF, e-mails, exports automatiques ou validation manuelle.
3. ALTAIR FINANCE — Rentabilité en temps réel
Il s'agit du cœur stratégique d'ALTAIR.
Je souhaite pouvoir ouvrir ALTAIR à n'importe quelle heure de la journée et savoir combien mon restaurant a réellement gagné ou perdu depuis son ouverture.
Le logiciel doit récupérer, croiser et analyser automatiquement les informations provenant de Cashpad, Pennylane, des comptes bancaires et des différents modules internes.
Chiffre d'affaires

* CA HT
* CA TTC
* TVA collectée
* CA par heure
* CA par service
* CA par serveur
* CA par produit
* CA par famille de produits
* CA par zone du restaurant
* CA terrasse
* CA salle
* CA livraison
* CA à emporter
* Remises
* Offerts
* Annulations
* Remboursements
* Modes de règlement
* Tickets moyens
* Couverts moyens
* Nombre de couverts
* Nombre de transactions

Coûts et charges

* Achats alimentaires
* Achats boissons
* Achats consommables
* Coût réel des marchandises consommées
* Masse salariale brute
* Masse salariale chargée
* Charges patronales
* Heures supplémentaires
* Congés payés
* Loyer
* Électricité
* Gaz
* Eau
* Assurances
* Téléphone
* Internet
* Commissions bancaires
* Commissions de livraison
* Commissions de réservation
* Honoraires comptables
* Frais de gestion
* Abonnements
* Entretien
* Maintenance
* Blanchisserie
* Frais de nettoyage
* Taxes
* Intérêts d'emprunt
* Amortissements
* Autres charges fixes et variables

Indicateurs financiers
Calculer automatiquement :

* Marge brute
* Marge commerciale
* Marge par produit
* Marge par famille
* Food cost
* Beverage cost
* Ratio de masse salariale
* Prime cost
* EBITDA
* EBE
* Résultat d'exploitation
* Résultat estimé avant impôt
* Résultat estimé après impôt
* Trésorerie disponible
* Besoin en fonds de roulement
* Seuil de rentabilité
* Capacité de remboursement
* Capacité d'autofinancement

Exemple de tableau de bord en direct
Aujourd'hui à 16h32 :

* Chiffre d'affaires HT : 3 500 €
* Coût des marchandises consommées : 875 €
* Masse salariale chargée : 850 €
* Quote-part des charges fixes : 400 €
* Autres charges : 125 €
* Résultat estimé avant impôt : 1 250 €
* Ratio de masse salariale : 24,29 %
* Ratio marchandises : 25 %
* Taux de rentabilité avant impôt : 35,71 %

Les chiffres de cet exemple sont uniquement illustratifs.
Afficher une courbe de rentabilité évoluant tout au long de la journée.
Permettre de consulter la rentabilité :

* À la minute, selon la disponibilité des données
* À l'heure
* Par service
* Par journée
* Par semaine
* Par mois
* Par trimestre
* Par année
* Sur une période personnalisée

Fiabilité comptable obligatoire
Ne pas confondre achats, consommation de marchandises, décaissements, bénéfice et trésorerie.
Une facture de marchandises de 3 000 € reçue aujourd'hui ne doit pas automatiquement représenter 3 000 € de marchandises consommées aujourd'hui.
Utiliser les fiches techniques, les ventes, les mouvements de stocks, les inventaires et les pertes pour déterminer le coût réel ou estimé des marchandises consommées.
Répartir intelligemment les charges mensuelles et annuelles sur les périodes concernées.
Distinguer le remboursement du capital d'un emprunt, les intérêts et les amortissements.
Éviter absolument les doublons entre factures fournisseurs, transactions bancaires, données comptables et données de caisse.
Chaque montant doit être identifiable comme :

* Réel et confirmé
* Calculé
* Estimé
* Prévisionnel
* En attente de synchronisation

Afficher la provenance de chaque donnée, sa date de mise à jour et le niveau de fiabilité du calcul.
Permettre de cliquer sur chaque chiffre pour retrouver les documents, factures, transactions et opérations qui le composent.
4. Intégration avancée avec Pennylane
Créer une intégration Pennylane aussi complète que les autorisations et les API disponibles le permettent.
Récupérer et synchroniser :

* Factures d'achat
* Factures de vente
* Avoirs fournisseurs
* Fournisseurs
* Clients
* Encaissements
* Décaissements
* Transactions bancaires
* Catégories comptables
* Écritures comptables accessibles
* Documents justificatifs
* Échéances de paiement
* Factures impayées
* Factures réglées
* Factures en retard
* Charges récurrentes
* TVA
* Soldes bancaires
* Données analytiques
* Immobilisations
* Informations comptables disponibles

Créer un système de rapprochement intelligent entre les données Pennylane, Cashpad, les commandes fournisseurs, les bons de livraison et les comptes bancaires.
ALTAIR doit être capable de détecter :

* Factures en double
* Factures manquantes
* Prélèvements inhabituels
* Augmentations de prix fournisseurs
* Écarts entre commandes et factures
* Erreurs de facturation
* Dépenses anormales
* Abonnements inutilisés
* Retards de paiement
* Risques de trésorerie

Créer un calendrier financier prévisionnel affichant toutes les prochaines dépenses, charges, échéances et rentrées d'argent.
5. ALTAIR ACHATS — Centrale d'achat intelligente
Créer un module capable de remplacer les outils de commande fournisseurs et de contrôle des achats.
Fonctionnalités :

* Catalogue fournisseurs
* Commandes fournisseurs
* Commandes récurrentes
* Commandes automatiques selon les stocks
* Bons de commande
* Bons de livraison
* Réception de marchandises
* Contrôle des quantités
* Contrôle des prix
* Gestion des avoirs
* Gestion des litiges
* Historique des tarifs
* Comparaison des fournisseurs
* Évolution des prix au kilo et au litre
* Détection des augmentations
* Suggestions de négociation
* Recherche d'économies
* Analyse de la qualité des fournisseurs
* Analyse des délais de livraison

L'intelligence artificielle doit pouvoir signaler, par exemple :
« Le prix de votre entrecôte a augmenté de 12 % en trois mois. En conservant vos volumes actuels, cette augmentation représente 4 800 € de charges supplémentaires par an. »
Permettre de générer automatiquement des demandes de devis et des e-mails de négociation.
6. ALTAIR STOCK — Stocks et fiches techniques
Créer une gestion complète des stocks connectée aux achats et à Cashpad.

* Stocks théoriques
* Stocks réels
* Inventaires
* Entrées et sorties
* Transferts entre établissements
* Pertes
* Casse
* Offerts
* Consommations du personnel
* Dates limites de consommation
* Traçabilité
* Numéros de lots
* Alertes de rupture
* Alertes de surstock
* Valorisation des stocks
* Rotation des marchandises

Créer des fiches techniques détaillées pour chaque produit vendu.
Chaque vente enregistrée dans Cashpad doit pouvoir entraîner une déduction théorique des ingrédients correspondants.
Recalculer automatiquement le coût de revient d'un plat lorsqu'un fournisseur augmente ses prix.
L'IA doit recommander les prix de vente nécessaires pour atteindre les objectifs de marge définis par le restaurateur.
7. ALTAIR ÉQUIPE — Ressources humaines et masse salariale
Créer un module aussi complet que les principaux logiciels RH spécialisés dans la restauration.

* Planning
* Pointeuse
* Badge RFID
* Pointage sur tablette
* Pointage sur téléphone
* Contrats
* Dossiers salariés
* Disponibilités
* Congés
* Absences
* Retards
* Heures supplémentaires
* Repos obligatoires
* Documents administratifs
* Préparation des variables de paie
* Coût horaire chargé
* Coût journalier par salarié
* Coût par service
* Masse salariale prévisionnelle
* Masse salariale réelle
* Productivité par salarié
* Chiffre d'affaires par heure travaillée

Le module doit communiquer directement avec Cashpad et ALTAIR FINANCE.
Exemple :
« Votre masse salariale chargée atteint 38 % du chiffre d'affaires aujourd'hui, contre un objectif de 28 %. Le niveau d'activité est inférieur aux prévisions. Vérifiez l'organisation du prochain service. »
L'IA doit pouvoir proposer des plannings optimisés en fonction :

* Des historiques de ventes
* De la météo
* Des réservations
* Des événements locaux
* Des jours fériés
* Des vacances scolaires
* Des périodes touristiques
* Des compétences des salariés
* Des obligations légales
* Des objectifs de rentabilité

Toute modification des horaires ou décision concernant un salarié doit respecter le droit du travail et rester soumise aux autorisations nécessaires.
8. ALTAIR OPÉRATIONS — Gestion quotidienne du restaurant
Créer un module opérationnel complet.

* Checklists d'ouverture
* Checklists de fermeture
* Contrôles de salle
* Contrôles de cuisine
* Contrôles de terrasse
* Contrôles de caisse
* Réception des livraisons
* Suivi des températures
* Traçabilité HACCP
* Plans de nettoyage
* Contrôle des DLC
* Gestion des incidents
* Maintenance des équipements
* Suivi de la casse
* Suivi des tâches
* Rapports des responsables
* Photos justificatives
* Alertes de non-conformité

Chaque tâche doit pouvoir être assignée à un salarié, un responsable ou un établissement, avec une fréquence, une heure limite et une preuve de réalisation.
9. ALTAIR MARKETING — Réseaux sociaux et réputation
Créer un module marketing extrêmement puissant permettant de gérer l'intégralité de la présence digitale du restaurant depuis ALTAIR.
Gestion des avis clients
Centraliser les avis provenant des plateformes compatibles :

* Google
* Tripadvisor
* Facebook
* TheFork
* Plateformes de livraison
* Autres plateformes compatibles

Fonctionnalités :

* Récupération automatique des avis
* Détection des nouveaux avis
* Analyse des commentaires
* Analyse des sentiments
* Détection de la langue
* Génération automatique des réponses
* Publication automatique lorsque la plateforme l'autorise
* Validation manuelle facultative
* Historique des réponses
* Analyse des notes
* Comparaison entre établissements
* Identification des problèmes récurrents

Créer des règles personnalisables selon le nombre d'étoiles.
Exemple :

* 5 étoiles : remerciement chaleureux et personnalisé.
* 4 étoiles : remerciement et invitation à revenir.
* 3 étoiles : réponse constructive et recherche d'amélioration.
* 2 étoiles : excuses adaptées et transmission au responsable.
* 1 étoile : alerte immédiate et validation obligatoire par défaut.

Permettre de définir le ton des réponses, la longueur, la signature, la langue, les mots interdits et les règles de publication.
Éviter les réponses répétitives, artificielles ou contenant des informations inventées.
Publications automatiques
Créer un calendrier éditorial intelligent permettant de programmer :

* Actualités Google
* Publications Instagram
* Publications Facebook
* Stories
* Reels
* Vidéos TikTok
* YouTube Shorts
* Autres formats compatibles

Fréquences personnalisables :

* Tous les jours
* Tous les deux jours
* Plusieurs fois par semaine
* Chaque semaine
* Chaque mois
* Jours et horaires personnalisés

L'IA doit pouvoir sélectionner une photo, améliorer son rendu, générer une description, proposer des hashtags, intégrer des mots-clés locaux et adapter la publication à chaque plateforme.
Prévoir des règles empêchant la publication répétée du même contenu.
Studio photo et vidéo IA
Créer un véritable studio de création intégré.
Le restaurateur doit pouvoir prendre une photo avec son téléphone et l'importer directement dans ALTAIR.
L'IA doit pouvoir :

* Améliorer la luminosité
* Corriger les couleurs
* Améliorer la netteté
* Supprimer les éléments gênants
* Améliorer l'arrière-plan
* Valoriser la présentation des plats
* Recadrer automatiquement
* Adapter les formats aux réseaux sociaux
* Créer des visuels promotionnels
* Créer des affiches
* Créer des menus
* Générer des vidéos courtes
* Ajouter des animations
* Générer des descriptions commerciales

Conserver une représentation fidèle des produits réellement servis.
Créer une médiathèque intelligente classée par établissement, produit, catégorie, date, saison et historique de publication.
Gestion des profils
Permettre, selon les autorisations disponibles, de modifier directement :

* Biographies
* Descriptions
* Horaires
* Horaires exceptionnels
* Coordonnées
* Liens de réservation
* Photos de couverture
* Photos de profil
* Menus
* Services proposés
* Informations commerciales

L'IA doit également analyser le référencement local et proposer des améliorations SEO, des mots-clés et des recommandations pour augmenter la visibilité du restaurant.
Analyse marketing

* Nombre de vues
* Nombre d'impressions
* Nombre d'abonnés
* Engagement
* Clics
* Appels
* Demandes d'itinéraire
* Réservations générées
* Performances des publications
* Évolution de la note moyenne
* Analyse des concurrents à partir des données accessibles légalement
* Retour sur investissement marketing

10. ALTAIR WHATSAPP — Reporting et communication automatisée
Créer un moteur d'automatisation permettant de générer et transmettre des rapports à des heures prédéfinies.
Le restaurateur doit pouvoir créer autant de rapports qu'il le souhaite.
Paramètres :

* Nom du rapport
* Établissement concerné
* Destinataires
* Canal de diffusion
* Heure d'envoi
* Jours d'envoi
* Fréquence
* Indicateurs sélectionnés
* Ordre des indicateurs
* Emojis
* Format
* Comparaison avec les objectifs
* Comparaison avec la veille
* Comparaison avec N-1
* Conditions de déclenchement

Prévoir WhatsApp Business, e-mail, notifications ALTAIR et autres canaux autorisés.
Pour les groupes WhatsApp, vérifier les possibilités réelles de l'API officielle et les conditions d'éligibilité. Si l'envoi automatisé dans un groupe existant n'est pas disponible, proposer une alternative fonctionnelle et autorisée.
Exemple : Flash 12h
📊 FLASH 12H — ALTAIR
💶 CA : 850 €
👥 Couverts : 32
🎫 TM : 26,56 €
👨‍🍳 Masse salariale : 24 %
📈 Résultat estimé : 180 €
Exemple : Flash 16h
📊 FLASH 16H — ALTAIR
💶 CA : 2 450 €
👥 Couverts : 95
🎫 TM : 25,79 €
💧 Eaux : 28
🍷 Vins : 32
🥤 Softs : 41
🍺🍺 Doubles : 19
🍸 Apéritifs : 22
🥃 Digestifs : 8
🍰 Desserts : 31
👨‍🍳 Masse salariale : 27 %
💰 Résultat estimé : 620 €
Exemple : Rapport automatique de fermeture
🦅 ALTAIR — RAPPORT JOURNALIER
📅 Date : JJ/MM/AAAA
🏢 Établissement : Nom du restaurant
ACTIVITÉ COMMERCIALE
💶 CA TTC : 5 800 €
💶 CA HT : montant calculé
🎫 Ticket moyen : montant calculé
🍽️ Couvert moyen : montant calculé
👥 Couverts : 185
🛵 CA livraison : 420 €
VENTES
💧 Eaux : 62
🍷 Vins : 74
🥤 Softs : 85
🍺🍺 Doubles : 42
🍸 Apéritifs : 38
🥃 Digestifs : 17
🍰 Desserts : 63
🍟 Garnitures : 48
OPÉRATIONS
📦 Livraisons reçues : 4
📋 Tâches réalisées : 96 %
⚠️ Incidents : 1
🍽️ Pertes et casse : 35 €
ÉQUIPE
👥 Salariés présents : 12
⏱️ Heures travaillées : 96 h
💶 Masse salariale chargée : montant calculé
📊 Ratio masse salariale : pourcentage calculé
MARKETING
⭐ Nouveaux avis : 8
💬 Réponses publiées : 8
📸 Photos publiées : 3
📢 Actualités Google publiées : 1
📱 Publications réseaux sociaux : 2
RENTABILITÉ
💶 CA HT : montant calculé
📦 Coût marchandises : montant calculé
👨‍🍳 Masse salariale : montant calculé
🏢 Charges fixes : montant calculé
⚙️ Autres charges : montant calculé
💰 Résultat estimé avant impôt : montant calculé
📈 Taux de rentabilité : pourcentage calculé
🦅 Analyse et recommandations automatiques ALTAIR.
Tous ces indicateurs doivent être personnalisables. Les chiffres présentés sont des exemples et ne doivent jamais être utilisés comme données réelles.
Créer un éditeur de rapports en glisser-déposer avec aperçu avant envoi.
Permettre également le déclenchement d'un rapport dès la fermeture de caisse Cashpad, lorsqu'un événement de clôture est disponible.
11. ALTAIR PERFORMANCE — Challenges commerciaux
Créer un module de performance commerciale connecté aux ventes de chaque serveur.

* Classement des serveurs
* Meilleur vendeur du jour
* Meilleur vendeur du mois
* Objectifs individuels
* Objectifs collectifs
* Challenges sur les doubles
* Challenges sur les desserts
* Challenges sur les apéritifs
* Challenges sur les digestifs
* Challenges sur les vins
* Challenges personnalisés
* Récompenses
* Historique des performances
* Notifications automatiques

Permettre de créer, par exemple, un challenge mensuel sur les doubles avec une récompense de 200 € pour le premier et 100 € pour le deuxième.
Les résultats doivent provenir directement des ventes attribuées aux salariés dans Cashpad.
12. ALTAIR RÉSERVATIONS
Créer un système complet de réservation indépendant, intégrable au site internet du restaurant.

* Réservation en ligne
* Plan de salle interactif
* Gestion des tables
* Gestion des capacités
* Gestion des services
* Liste d'attente
* Confirmation automatique
* Rappels automatiques
* Gestion des no-shows
* Empreintes bancaires via un prestataire compatible
* Réservations de groupes
* Privatisations
* Demandes de devis
* Fichier client
* Historique des visites
* Préférences clients
* Analyse du taux de remplissage

Relier les réservations aux plannings, aux prévisions de chiffre d'affaires, aux stocks et aux achats.
13. ALTAIR MAIL — Messagerie intelligente
Permettre de connecter plusieurs comptes Gmail et Outlook.

* Boîte de réception centralisée
* Envois programmés
* Réponses automatiques
* Modèles d'e-mails
* Demandes de devis
* Réservations de groupes
* Relances fournisseurs
* Relances clients
* Négociations commerciales
* Détection des factures reçues
* Classement automatique des documents
* Extraction des pièces jointes
* Transmission vers la comptabilité
* Génération de réponses par IA
* Suivi des conversations

Créer des automatisations reliant les e-mails aux autres modules.
Par exemple, une facture fournisseur reçue par e-mail doit pouvoir être identifiée, analysée, rapprochée d'une commande et transmise au système comptable après les contrôles nécessaires.
14. ALTAIR IA — Directeur intelligent du restaurant
Créer une intelligence artificielle centrale disposant d'un accès contrôlé à l'ensemble des données autorisées du restaurant.
Elle doit agir comme un assistant combinant les compétences d'un :

* Directeur de restaurant
* Contrôleur de gestion
* Responsable des achats
* Responsable RH
* Responsable marketing
* Responsable opérationnel
* Analyste financier
* Assistant administratif

Le restaurateur doit pouvoir poser des questions en langage naturel.
Exemples :
« Combien ai-je gagné aujourd'hui avant impôt ? »
« Pourquoi ma rentabilité a-t-elle baissé cette semaine ? »
« Quel fournisseur me coûte le plus cher ? »
« Combien puis-je économiser sur mes achats ? »
« Quels plats sont les plus rentables ? »
« Quels plats dois-je retirer de ma carte ? »
« Quel serveur vend le plus de doubles ? »
« Combien dois-je réaliser demain pour atteindre mon objectif mensuel ? »
« Puis-je embaucher un salarié supplémentaire ? »
« Quelle sera ma trésorerie dans 30 jours ? »
« Combien puis-je investir dans un deuxième restaurant ? »
L'IA doit répondre en utilisant les données réelles disponibles, expliquer ses calculs, identifier les données manquantes et proposer des actions concrètes.
Créer trois niveaux d'autonomie :

1. Analyse et recommandations uniquement.
2. Préparation des actions avec validation humaine.
3. Exécution automatique des actions préalablement autorisées.

Les actions sensibles, financières, contractuelles ou concernant les salariés doivent bénéficier de contrôles renforcés.
15. Moteur d'automatisation universel
Créer un système comparable à un moteur d'automatisation professionnel, mais spécialement conçu pour la restauration.
Principe :
SI un événement se produit, ALORS effectuer une action.
Exemples :

* Si la masse salariale dépasse 30 %, envoyer une alerte au directeur.
* Si une facture fournisseur augmente de plus de 5 %, générer une alerte.
* Si un avis Google de 1 étoile arrive, prévenir le responsable.
* Si un produit atteint son stock minimum, préparer une commande.
* Si Cashpad clôture la caisse, générer le rapport journalier.
* Si une facture arrive par Gmail, lancer son traitement.
* Si le chiffre d'affaires est inférieur aux objectifs, générer une analyse.
* Si une tâche HACCP n'est pas réalisée, prévenir le responsable.
* Si la trésorerie prévisionnelle devient insuffisante, déclencher une alerte.

Permettre de créer des conditions multiples, des délais, des validations, des scénarios et des actions successives sans écrire de code.
16. Gestion multi-établissements
ALTAIR doit fonctionner aussi bien pour un restaurant indépendant que pour un groupe de 100 établissements ou davantage.
Créer une organisation hiérarchique :

* Groupe
* Société
* Établissement
* Département
* Équipe
* Salarié

Permettre une consolidation automatique :

* Chiffre d'affaires global
* Rentabilité globale
* Masse salariale globale
* Achats consolidés
* Trésorerie
* Comparaison des établissements
* Classement des performances
* Négociation fournisseurs groupée
* Mutualisation des ressources
* Comparaison des ratios

Chaque utilisateur doit disposer de droits personnalisables selon sa fonction.
17. Inscription et configuration intelligente
Lorsqu'un restaurateur s'inscrit sur ALTAIR, créer un parcours de configuration guidé.
L'utilisateur doit pouvoir :

1. Créer sa société.
2. Ajouter son établissement.
3. Renseigner son SIRET.
4. Connecter Cashpad.
5. Connecter Pennylane.
6. Connecter ses comptes bancaires.
7. Connecter ses réseaux sociaux.
8. Importer ses salariés.
9. Importer sa carte.
10. Importer ses fournisseurs.
11. Renseigner ses charges fixes.
12. Définir ses objectifs financiers.
13. Configurer ses rapports automatiques.
14. Inviter ses collaborateurs.

ALTAIR doit ensuite identifier automatiquement les informations manquantes et proposer les prochaines étapes de configuration.
18. Architecture technique et sécurité
Construire une architecture professionnelle, modulaire, maintenable et évolutive.
Prévoir :

* Base de données relationnelle robuste
* Architecture multi-tenant
* API interne centralisée
* Système d'événements intermodules
* Webhooks sécurisés
* Files d'attente pour les traitements
* Gestion des erreurs
* Reprise automatique des synchronisations
* Déduplication des données
* Journal d'audit
* Gestion des permissions
* Authentification multifacteur
* Chiffrement des données
* Sauvegardes automatiques
* Isolation des établissements
* Protection des données salariales
* Conformité RGPD
* Gestion des consentements
* Export des données
* Tests automatisés
* Monitoring technique
* Gestion des quotas API

Ne jamais exposer les clés API ou les identifiants sensibles dans le frontend.
Ne jamais inventer des endpoints, des autorisations ou des fonctionnalités d'API.
Prévoir une distinction claire entre les environnements de démonstration, de test et de production.
19. Design et expérience utilisateur
ALTAIR doit avoir une identité visuelle premium, moderne, professionnelle et reconnaissable.
Le logo est un aigle symbolisant la vision globale, la précision, la puissance et la capacité à observer l'intégralité d'un établissement.
L'interface doit être :

* Rapide
* Intuitive
* Responsive
* Compatible ordinateur, tablette et téléphone
* Personnalisable
* Adaptée aux restaurateurs
* Disponible en mode clair et sombre

Créer un tableau de bord principal entièrement personnalisable avec des widgets, graphiques, indicateurs, alertes et raccourcis.
Chaque utilisateur doit pouvoir choisir les informations qu'il souhaite afficher.
20. Instructions impératives de développement
Ne te contente pas de me présenter une liste de fonctionnalités ou une maquette visuelle.
Je veux que tu construises réellement les fonctionnalités dans le projet ALTAIR existant.
Avant toute modification :

* Analyse l'architecture actuelle.
* Analyse les fichiers existants.
* Identifie les fonctionnalités déjà développées.
* Préserve les fonctionnalités opérationnelles.
* Identifie les modules incomplets.
* Identifie les connexions manquantes.
* Vérifie les documentations officielles des API.
* Prépare les migrations de base de données nécessaires.
* Identifie les risques techniques.

Ensuite, commence l'implémentation concrète.
Ordre de priorité :
P0 — Fondations
Architecture, base de données, authentification, permissions, multi-établissements et interconnexion des modules.
P1 — Rentabilité
Cashpad, Pennylane, achats, stocks, fiches techniques, masse salariale et calcul du résultat financier.
P2 — Automatisation
Rapports personnalisables, moteur d'événements, notifications, WhatsApp et e-mails.
P3 — Marketing
Avis clients, réseaux sociaux, publications automatiques, studio photo et vidéo IA.
P4 — Intelligence avancée
Prévisions, recommandations, optimisation des coûts, intelligence artificielle centrale et consolidation multi-établissements.
Pour chaque fonctionnalité, indique son statut :

* Non développée
* En développement
* Développée
* En attente d'accès API
* Testée
* Opérationnelle en production

Aucun bouton ne doit être purement décoratif. Aucune donnée fictive ne doit être présentée comme réelle. Aucune intégration ne doit être annoncée comme opérationnelle sans avoir été testée.
Maintiens un registre des fonctionnalités, des dépendances, des migrations, des tests et des prochaines étapes.
Je veux un logiciel commercialisable, fiable et capable d'évoluer à grande échelle.
L'ambition finale est qu'un restaurateur puisse piloter l'intégralité de son entreprise depuis ALTAIR, réduire considérablement ses dépenses en abonnements, automatiser ses tâches administratives, améliorer sa rentabilité et prendre de meilleures décisions.
ALTAIR doit devenir le cerveau central du restaurant.
Commence maintenant par analyser le projet existant et mettre en œuvre les fondations nécessaires. Ne t'arrête pas à la conception : développe, connecte, teste et améliore progressivement chaque fonctionnalité.
