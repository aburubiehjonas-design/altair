/**
 * Comment les gens le disent (tour 41) : des phrases entières, par guide, en plus des mots de chaque guide. La recherche
 * compare la question à chaque phrase. Une question tombe à côté ? Ajoutez une phrase ici, puis lancez les tests de l'aide.
 */
const PHRASES: Record<string, string> = {
  "bien-demarrer": "par quoi commencer | je viens de m'inscrire | premiers réglages | je débute avec altair",
  "trouver-une-page": "je suis perdu dans le menu | où se trouve | je ne retrouve plus l'écran | chercher dans altair",
  "inviter-un-collegue":
    "donner accès à mon associé | ajouter un manager au compte | mon directeur doit pouvoir se connecter | créer un compte pour quelqu'un",
  "retirer-un-acces":
    "couper l'accès d'un ancien collègue | il ne doit plus pouvoir se connecter | bloquer un utilisateur | supprimer un utilisateur",
  "ajouter-un-restaurant":
    "ouvrir un deuxième établissement | nouvelle adresse dans le groupe | j'ai racheté un restaurant | ajouter un point de vente",
  "changer-son-mot-de-passe":
    "un salarié a perdu son mot de passe | mot de passe oublié | je n'arrive plus à me connecter | mon code ne passe pas | choisir un nouveau mot de passe",
  "changer-son-e-mail-de-connexion":
    "j'ai changé d'adresse mail | me connecter avec un autre e-mail | modifier mon adresse de connexion",
  "changer-la-fiche-du-restaurant":
    "le nom du restaurant est faux sur google | le restaurant a déménagé | changer le nom du restaurant | nouveau siret | modifier l'adresse et le téléphone du restaurant | changement de société",
  "changer-la-signature-du-gerant":
    "ma signature sur les contrats | refaire ma signature | tampon de l'entreprise sur les documents",
  "deconnecter-un-appareil-perdu":
    "on m'a volé mon téléphone | tablette volée | j'ai laissé ma session ouverte sur un autre ordinateur",
  "choisir-ses-notifications":
    "je reçois trop d'alertes | mon téléphone sonne tout le temps | mon téléphone vibre sans arrêt | ne plus recevoir de mails | être averti seulement des choses importantes",
  "relier-une-tablette":
    "installer la tablette en cuisine | nouvel ipad pour la cuisine | la tablette demande un code | brancher une tablette",
  "relier-une-tablette-de-commande": "tablette pour passer les commandes | commander depuis la réserve avec un ipad",
  "installer-les-applications": "télécharger l'appli sur mon téléphone | altair sur iphone | où trouver l'application",
  "envoyer-les-emails-depuis-votre-adresse":
    "que les mails partent de mon adresse | les fournisseurs voient l'adresse d'altair | utiliser ma boîte gmail",
  "telecharger-ses-donnees": "récupérer toutes mes informations | sauvegarder mes données | exporter tout mon compte",
  "savoir-qui-a-fait-un-changement":
    "qui a effacé | qui a modifié ça | l'historique des actions | quelqu'un a touché à mes réglages",
  "demander-de-laide": "parler à quelqu'un | contacter le support | je suis bloqué | j'ai besoin d'un coup de main",
  "comprendre-un-message-derreur":
    "un message rouge s'affiche | ça ne marche pas | la page affiche une erreur | impossible d'enregistrer | ça plante",
  "garder-une-fiche-plus-longtemps":
    "conserver les données plus longtemps | combien de temps sont gardées les fiches | durée de conservation des données",
  "fermer-son-compte": "résilier altair | je ne veux plus d'altair | me désabonner | supprimer mon compte",
  "supprimer-un-restaurant": "on a fermé un établissement | enlever un restaurant du groupe",
  "transferer-la-direction":
    "je vends mon affaire | le restaurant change de propriétaire | passer la main au nouveau patron",
  "comprendre-les-rappels-de-la-nuit":
    "le téléphone vibre la nuit | alerte reçue pendant la nuit | pourquoi un message à trois heures du matin",
  "personnaliser-laccueil":
    "changer ce que je vois en premier | déplacer les blocs de l'accueil | enlever un bloc de la page d'accueil",
  "etre-au-calme-en-conge":
    "je pars en vacances | je pars en vacances et je ne veux rien recevoir | couper les alertes pendant mes congés | être tranquille le dimanche | ne pas être dérangé mon jour de repos",
  "changer-de-restaurant-affiche":
    "voir l'autre restaurant | je suis sur le mauvais établissement | passer d'un resto à l'autre",
  "renvoyer-une-invitation":
    "il n'a pas reçu l'invitation | le lien d'invitation a expiré | le mail d'invitation n'est pas arrivé",
  "afficher-ou-masquer-un-module":
    "je ne me sers pas de cette partie | enlever un module du menu | il me manque un module | je n'utilise pas les réservations",
  "regler-le-son-des-alertes-android":
    "la sonnerie est trop forte | je n'entends pas les alertes | changer le bruit de la notification",
  "changer-les-acces-dun-collegue":
    "il voit trop de choses | qu'elle ne voie pas les salaires | donner plus de droits à mon second | changer son rôle",
  "demander-un-acces":
    "je n'ai pas le droit d'ouvrir la page | accès refusé | on me dit que je n'ai pas l'autorisation",
  "relever-les-temperatures":
    "noter la température du matin | prendre la température des frigos | faire les relevés du jour",
  "ajouter-un-frigo":
    "j'ai acheté un nouveau frigo | nouvelle chambre froide | ajouter un congélateur ou une vitrine réfrigérée",
  "controler-une-livraison":
    "le camion est arrivé chaud | poisson arrivé chaud | vérifier la température à la livraison | le livreur a laissé les produits dehors | produits frais livrés tièdes | refuser un produit abîmé",
  "cocher-le-nettoyage":
    "on a fini le ménage | qui doit nettoyer ce soir | nettoyer les frigos et les sols | valider le nettoyage",
  "changer-le-plan-de-nettoyage":
    "ajouter une tâche de ménage | nettoyer la hotte une fois par mois | modifier qui nettoie quoi",
  "imprimer-une-etiquette-dlc":
    "étiqueter une préparation maison | mettre une date sur un bac | imprimer les étiquettes de la mise en place",
  "regler-les-durees-de-conservation":
    "combien de jours se garde une sauce | jusqu'à quand garder un produit ouvert | changer la durée d'une dlc | durée de vie d'une préparation",
  "photographier-les-etiquettes":
    "garder la photo des étiquettes | prendre en photo le numéro de lot | traçabilité de la viande",
  "retrouver-un-lot":
    "d'où vient ce poulet | retrouver l'étiquette d'un produit servi la semaine dernière | chercher un numéro de lot",
  "suivre-un-refroidissement":
    "refroidir une sauce en cellule | passer un plat en cellule | faire redescendre un bouillon en température",
  "decongeler-un-produit":
    "steak haché décongelé | sortir du poisson du congélateur | mettre à décongeler | combien de temps après décongélation",
  "controler-un-plat-chaud":
    "température à cœur du poulet | maintien au chaud du plat du jour | cuisson d'un steak haché",
  "controler-lhuile-de-friture": "l'huile est noire | changer l'huile de la friteuse | tester le bain de friture",
  "traiter-une-action-corrective":
    "le frigo est trop chaud que faire | température trop haute | noter ce que j'ai fait après un problème d'hygiène | la chambre froide est montée en température",
  "verifier-les-rappels-de-produits":
    "un produit rappelé à la radio | lot contaminé à la listeria | rappel conso | est-ce que j'ai ce produit dangereux",
  "remplir-une-liste-de-controle": "la check-list d'ouverture | vérifications avant le service | liste de fermeture",
  "preparer-un-controle-dhygiene":
    "la répression des fraudes arrive | l'inspecteur vient d'entrer | contrôle des services vétérinaires | être prêt pour une inspection",
  "donner-un-acces-au-controleur": "montrer les relevés à l'inspecteur | l'inspecteur veut voir mes papiers d'hygiène",
  "faire-une-visite-blanche": "s'entraîner avant une inspection | faire mon propre contrôle d'hygiène",
  "regler-les-heures-haccp": "changer l'heure du relevé | à quelle heure prendre les températures",
  "valider-le-plan-de-maitrise-sanitaire":
    "le classeur hygiène | mon plan de maîtrise sanitaire est-il à jour | écrire le pms",
  "importer-un-ancien-historique-haccp":
    "récupérer mes relevés de l'ancien logiciel | reprendre l'historique d'hygiène",
  "brancher-une-sonde": "relevé automatique des frigos | thermomètre connecté | capteur de température",
  "verifier-un-thermometre": "mon thermomètre est-il juste | étalonner la sonde | tester le thermomètre dans la glace",
  "declarer-une-intoxication":
    "des clients ont été malades | un client a vomi | plainte après un repas | intoxication alimentaire",
  "indiquer-les-jours-fermes":
    "fermeture annuelle | on ferme en août | le restaurant est fermé le lundi | fermeture exceptionnelle",
  "suivre-les-nuisibles": "j'ai vu une souris | des cafards en cuisine | crottes de rat | passage du dératiseur",
  "suivre-la-formation-hygiene":
    "qui est formé à l'hygiène | attestation de formation haccp | le nouveau doit faire la formation hygiène",
  "noter-un-prelevement-de-laboratoire": "le labo est passé | résultats d'analyse | échantillon envoyé au laboratoire",
  "controler-lassiette": "vérifier le dressage | l'assiette n'est pas conforme | qualité des plats envoyés",
  "travailler-sans-wifi": "la box est en panne | plus de réseau en cuisine | coupure internet pendant le service",
  "voir-lhygiene-de-tous-ses-restaurants":
    "comparer l'hygiène de mes établissements | quel restaurant n'a pas fait ses relevés",
  "ajouter-une-personne-au-haccp":
    "mettre un nom sur la tablette hygiène | le nouveau cuisinier n'apparaît pas sur la tablette",
  "changer-de-prestataire-nuisibles":
    "nouvelle société de dératisation | changer l'entreprise qui vient pour les souris",
  "retirer-un-frigo":
    "on a jeté le frigo | ce congélateur ne sert plus | enlever un frigo de la liste | vieux frigo parti à la benne",
  "repondre-a-un-client-allergique":
    "un client ne mange pas de gluten | que peut manger une personne allergique aux fruits à coque | y a-t-il du lait dans ce plat",
  "faire-le-planning":
    "créer un planning | planning du mois prochain | mettre quelqu'un samedi soir | qui travaille samedi | besoin de quelqu'un | il me faut du monde ce week-end | mettre quelqu'un sur le service du soir | organiser la semaine de l'équipe | ajouter un shift",
  "publier-le-planning":
    "envoyer les horaires à l'équipe | l'équipe ne voit pas la semaine prochaine | prévenir tout le monde des horaires",
  "imprimer-le-planning": "afficher les horaires en cuisine | planning sur papier | sortir la semaine en pdf",
  "faire-signer-le-planning": "que chacun signe ses horaires | signature des heures de la semaine",
  "ajouter-un-salarie":
    "contrat d'un saisonnier en cdd | contrat apprenti | prendre un apprenti | j'embauche quelqu'un | un nouveau commence lundi | recruter un serveur | créer la fiche d'un extra",
  "changer-un-salarie-de-restaurant":
    "il part travailler dans l'autre restaurant | muter un cuisinier | prêter un serveur à l'autre établissement",
  "envoyer-la-dpae": "déclarer une embauche à l'urssaf | déclaration avant la prise de poste",
  "donner-un-acces-a-un-salarie":
    "il ne voit pas ses horaires sur son téléphone | mon serveur veut l'application | envoyer le lien à un employé",
  "importer-son-equipe": "ajouter tout le monde d'un coup | j'ai la liste du personnel sur excel",
  "enregistrer-un-depart":
    "il a démissionné | licencier quelqu'un | rupture conventionnelle | fin de contrat d'un saisonnier | solde de tout compte",
  "suivre-les-visites-medicales": "médecine du travail | rendez-vous chez le médecin du travail | visite d'embauche",
  "ajouter-une-mutuelle":
    "il refuse la mutuelle | affilier un salarié à la complémentaire santé | dispense de mutuelle",
  "repondre-a-une-absence": "accepter une demande de congé | refuser des vacances | quelqu'un demande son vendredi",
  "poser-une-absence":
    "donner un jour de congé | mon cuisinier est malade | noter un arrêt de travail | mettre un salarié en vacances | absence injustifiée",
  "corriger-un-solde-de-conges":
    "le nombre de jours de congés est faux | combien de jours il lui reste | ajouter des congés payés",
  "installer-la-pointeuse": "faire badger l'équipe à l'entrée | tablette de pointage | mettre en place la badgeuse",
  "corriger-un-pointage":
    "il a oublié de badger | mauvaise heure d'arrivée | elle est partie plus tôt que noté | ajouter des heures oubliées",
  "envoyer-la-paie-a-la-comptable":
    "transmettre les heures du mois | variables de paie | la comptable attend les éléments de salaire",
  "distribuer-les-bulletins": "envoyer les fiches de paie | donner les bulletins à l'équipe",
  "suivre-les-navigo": "rembourser le transport | pass navigo d'un employé | justificatif de métro",
  "fixer-les-objectifs-du-planning":
    "limiter les heures par semaine | budget d'heures | combien d'heures je peux planifier",
  "preparer-un-controle-urssaf": "l'urssaf vient | inspection du travail | dossier pour un contrôle social",
  "faire-le-duerp": "document unique | évaluer les risques du métier | risques professionnels",
  "traiter-un-acompte":
    "un salarié veut un acompte | il veut une avance sur sa paie | donner de l'argent avant la fin du mois | verser un acompte",
  "noter-une-saisie-sur-salaire": "un huissier réclame une partie du salaire | pension alimentaire retenue sur la paie",
  "faire-un-avenant":
    "augmenter un salarié | passer à temps plein | changer les heures du contrat | nouveau poste pour un employé",
  "saisir-une-prime": "récompenser un serveur | prime de fin d'année | bonus exceptionnel",
  "voir-le-cout-de-lequipe": "combien me coûte mon personnel | masse salariale du mois | poids des salaires",
  "suivre-un-titre-de-sejour": "sa carte de séjour expire | papiers d'un salarié étranger | autorisation de travail",
  "telecharger-le-registre-du-personnel": "liste des entrées et sorties | registre unique du personnel",
  "faire-signer-un-contrat":
    "envoyer le contrat à signer | signature électronique | son contrat est perdu | faire un cdi",
  "enregistrer-des-horaires-types":
    "toujours les mêmes horaires | copier la semaine dernière | créer un modèle de semaine | coupure midi et soir",
  "faire-proposer-le-planning": "que le planning se fasse tout seul | remplir la semaine automatiquement",
  "deposer-ses-modeles-de-contrat": "utiliser le contrat de mon avocat | mettre mon propre contrat type",
  "reprendre-un-ancien-salarie": "réembaucher quelqu'un | le saisonnier de l'an dernier revient",
  "suivre-la-bande-dheures": "qui a fait trop d'heures | compteur d'heures de l'équipe | heures en plus et en moins",
  "convertir-les-heures-sup-en-repos":
    "récupérer ses heures | donner un jour de repos à la place | ne pas payer les heures supplémentaires mais les rendre",
  "accepter-les-pointages-hors-ligne": "badgé pendant la coupure | la badgeuse n'avait plus de réseau",
  "relancer-une-signature": "elle n'a pas encore signé | rappeler de signer | le contrat attend toujours",
  "supprimer-un-acompte-non-verse": "l'acompte n'a jamais été payé | annuler l'avance d'un salarié",
  "controler-les-bulletins": "vérifier les fiches de paie | erreur sur un bulletin | la paie est-elle juste",
  "renouveler-une-periode-dessai": "prolonger l'essai | l'essai se termine bientôt",
  "faire-un-avertissement": "sanctionner un salarié | il arrive toujours en retard | lettre de reproche | mise à pied",
  "changer-les-infos-dun-salarie":
    "nouveau rib d'un employé | elle s'est mariée et change de nom | corriger son numéro de sécu",
  "passer-une-commande":
    "commander des légumes | racheter du café | il me faut du beurre pour demain | faire les courses",
  "programmer-une-commande-habituelle":
    "commander la même chose chaque semaine | commande automatique | arrêter la commande du mardi",
  "recevoir-une-livraison":
    "le maraîcher a livré trop de salades | livré en trop | la marchandise est arrivée | cocher ce qui est livré | le bon de livraison",
  "demander-un-avoir":
    "me faire rembourser par le fournisseur | légumes abîmés à la livraison | produit facturé mais pas reçu",
  "importer-une-mercuriale":
    "les prix du saumon | charger la liste de prix du fournisseur | nouveau tarif en pdf | catalogue du grossiste",
  "ajouter-un-fournisseur":
    "nouveau boucher | travailler avec un nouveau maraîcher | changer l'adresse mail d'un fournisseur | contact du poissonnier",
  "comparer-les-prix": "chez qui c'est le moins cher | quel fournisseur choisir | trouver moins cher",
  "voir-les-hausses-de-prix":
    "le beurre a augmenté | tout devient plus cher | les prix ont grimpé | la viande a pris cher",
  "faire-un-inventaire":
    "compter la réserve | compter les bouteilles de la cave | comptage de fin de mois | qu'est-ce qui reste en stock",
  "faire-un-inventaire-express": "stock | compter vite quelques produits | recompter juste les viandes",
  "declarer-une-perte":
    "jeter de la marchandise | j'ai cassé des bouteilles | plat renversé | produits périmés à la poubelle",
  "creer-une-fiche-technique":
    "écrire la recette d'un plat | nouveau plat à la carte | combien me coûte un plat | quantités d'une recette",
  "suivre-une-fiche-de-fabrication":
    "préparer dix litres de sauce | faire une recette pas à pas | adapter les quantités à cinquante couverts",
  "trouver-son-prix-de-vente":
    "à combien vendre un plat | quel prix sur la carte | ma marge sur un dessert | coefficient",
  "relier-les-ventes-aux-fiches": "que le stock baisse quand je vends | associer un plat de la caisse à sa recette",
  "montrer-les-allergenes": "liste des allergènes pour les clients | affiche allergènes en salle",
  "fixer-un-budget-dachat": "ne pas dépenser trop en marchandises | limite d'achats du mois",
  "verifier-que-la-commande-est-partie":
    "le fournisseur n'a rien reçu | ma commande est-elle bien envoyée | pas de réponse du fournisseur",
  "annuler-une-commande":
    "je me suis trompé dans ma commande | commandé en double | trop commandé | stopper une commande envoyée",
  "commander-pour-plusieurs-restaurants": "grouper les achats | une seule commande pour tous mes restaurants",
  "comparer-ses-restaurants":
    "comparer mes deux restaurants | quel restaurant marche le mieux | mes établissements côte à côte",
  "transferer-un-produit":
    "envoyer des produits à l'autre restaurant | prêter de la marchandise entre établissements | dépanner l'autre resto",
  "retirer-un-produit": "ne plus acheter un article | enlever un produit du stock",
  "creer-un-produit": "ajouter un nouvel article | le produit n'est pas dans la liste",
  "regler-les-seuils-de-stock":
    "me prévenir quand il manque du lait | alerte rupture | stock minimum | ne plus tomber à court",
  "reperer-le-stock-qui-dort":
    "produits qu'on n'utilise jamais | marchandise qui traîne depuis des mois | bouteilles jamais vendues",
  "ajouter-les-photos-des-produits":
    "où sont passées mes photos | mettre une image sur un article | reconnaître les produits en photo",
  "ranger-les-categories-de-produits": "classer mes produits | mettre les boissons ensemble",
  "saisir-une-facture-a-la-main": "taper une facture papier | la facture n'est pas dans altair",
  "mettre-a-jour-les-prix-avec-les-factures": "les prix de mes produits sont vieux | actualiser les prix d'achat",
  "noter-un-repas-du-personnel": "ce que mange l'équipe | repas des employés | le staff a mangé",
  "comprendre-un-stock-qui-ne-bouge-pas": "le stock ne descend pas | les quantités restent les mêmes après les ventes",
  "negocier-un-prix": "demander une remise au fournisseur | faire baisser le prix de la viande",
  "corriger-un-inventaire-valide": "je me suis trompé dans l'inventaire | erreur de comptage après validation",
  "reclamer-un-ecart-au-fournisseur": "il manque des cartons | facturé plus que livré | la quantité livrée est fausse",
  "retrouver-une-saisie-sans-reseau": "ce que j'ai tapé sans internet a disparu | ma saisie n'est pas partie",
  "archiver-un-fournisseur":
    "on ne travaille plus avec lui | je n'achète plus chez lui | on a arrêté avec ce grossiste | supprimer un fournisseur",
  "compter-un-produit-en-litres": "changer l'unité d'un produit | en kilos au lieu de pièces | compter au litre",
  "recevoir-les-prix-par-email": "le fournisseur envoie ses tarifs par mail | prix du jour reçus par mail",
  "relier-pennylane": "connecter ma compta | brancher le logiciel du comptable",
  "relier-la-caisse":
    "le z de caisse | connecter la caisse enregistreuse | les ventes n'arrivent pas toutes seules | brancher cashpad",
  "importer-les-ventes": "importer le z de caisse | entrer le chiffre d'affaires à la main | fichier de caisse",
  "savoir-si-je-gagne-de-largent":
    "est-ce que je suis rentable | combien il me reste à la fin du mois | je perds de l'argent | mon bénéfice",
  "completer-une-donnee-manquante": "pourquoi il n'y a pas de chiffre | donnée manquante",
  "ajouter-une-charge-fixe": "mon loyer a augmenté | noter l'électricité et l'assurance | frais de tous les mois",
  "arreter-une-charge-fixe": "j'ai fini de payer le leasing | je ne paie plus cette assurance",
  "voir-les-factures-a-payer":
    "combien je dois à metro | qu'est-ce que je dois aux fournisseurs | factures en retard | échéances de la semaine",
  "retrouver-une-facture":
    "où est la facture du boucher | chercher une vieille facture | je ne trouve plus une facture",
  "deposer-une-facture": "prendre une facture en photo | scanner une facture | envoyer une facture reçue par mail",
  "suivre-la-tresorerie":
    "la banque ne se met pas à jour | combien j'ai en banque | argent sur le compte | est-ce que je vais finir dans le rouge | solde du compte",
  "simuler-un-changement-de-prix":
    "si j'augmente mes prix | si je passe la formule à vingt euros | effet d'une hausse de la carte",
  "repondre-a-un-avis": "mauvais commentaire sur google | un client se plaint en ligne | une étoile | critique injuste",
  "automatiser-les-reponses-aux-avis": "répondre tout seul aux avis | réponse automatique",
  "obtenir-plus-davis": "faire laisser un avis à mes clients | avoir plus d'étoiles | qr code pour les avis",
  "publier-une-actualite-google":
    "annoncer un événement sur google | prévenir d'une soirée spéciale | mettre le menu de noël sur google",
  "relier-google-et-les-reseaux": "connecter facebook | ajouter mon compte instagram | relier ma fiche google",
  "envoyer-une-newsletter": "écrire à tous mes clients | mail de promotion | faire revenir les clients",
  "publier-sur-instagram":
    "mettre une photo du plat du jour | poster sur facebook | programmer un post | faire une story",
  "prendre-des-reservations-en-ligne":
    "réserver une table | que les clients réservent sur internet | bouton réserver | réservations sur le site",
  "fermer-les-reservations-un-jour":
    "on est complet samedi | ne plus prendre de réservations ce soir | bloquer une date",
  "changer-ou-annuler-une-reservation":
    "ils seront six au lieu de quatre | la table ne vient plus | client qui n'est pas venu | décaler une réservation",
  "lancer-une-carte-de-fidelite": "récompenser les habitués | un café offert après dix visites",
  "modifier-un-pdf":
    "écrire sur un pdf | assembler plusieurs pdf en un seul | remplir un formulaire pdf | réunir deux pdf",
  "ranger-les-papiers-du-restaurant": "où mettre le bail | classer mes documents | garder l'assurance et le kbis",
  "preparer-un-controle": "la mairie vient | visite des pompiers | contrôle de la sacem | commission de sécurité",
  "tenir-le-registre-de-securite":
    "brûlure en cuisine | quelqu'un s'est coupé | petit accident dans la cuisine | extincteurs | vérifier les extincteurs | exercice d'évacuation | alarme incendie",
  "noter-equipements-et-attestations": "attestation de ramonage | certificat de l'électricien | contrôle du gaz",
  "suivre-une-panne": "où en est la réparation | le réparateur est venu | le technicien passe quand",
  "prevoir-lentretien-dun-equipement":
    "faire réviser la chaudière | entretien annuel de la clim | contrat de maintenance",
  "voir-ce-que-coutent-les-reparations": "combien j'ai dépensé en dépannage | cette machine me coûte trop cher",
  "imprimer-laffichage-obligatoire":
    "que dois-je afficher aux murs | panneaux obligatoires | affichage des prix et de l'alcool",
  "creer-les-fiches-de-poste": "décrire le travail d'un commis | missions du chef de rang",
  "fixer-lobjectif-du-mois": "chiffre d'affaires à atteindre | but du mois pour l'équipe",
  "demander-un-chiffre":
    "chiffre d'affaires du mois | comparer deux mois de ventes | comparer juillet et août | combien j'ai fait hier | chiffre d'affaires de samedi | combien de couverts la semaine dernière",
  "prevoir-la-tva": "combien de tva je vais payer | mettre de côté pour la tva",
  "ajouter-des-photos": "photos du restaurant | ajouter des images pour la communication",
  "repondre-a-un-groupe":
    "un séminaire de cinquante couverts | repas de fin d'année d'une société | privatiser le restaurant | demande pour quarante personnes | repas d'entreprise | devis pour un mariage",
  "ecrire-sur-whatsapp": "envoyer un whatsapp à un client | répondre aux messages whatsapp",
  "preparer-xiaohongshu": "attirer des clients chinois | réseau social chinois",
  "trouver-un-numero-utile": "numéro d'un plombier | appeler une urgence | téléphone de la mairie",
  "former-la-salle-a-vendre":
    "apprendre aux serveurs à proposer un dessert | faire monter le ticket moyen | étapes de service",
  "faire-une-facture-client": "une société veut une facture | facturer un repas d'affaires",
  "changer-ses-horaires-google":
    "google dit qu'on est fermé | horaires de noël sur google | mauvais horaires sur internet",
  "choisir-ses-mots-cles":
    "le restaurant n'apparaît pas sur google | être premier sur google | on ne me trouve pas sur internet | référencement",
  "repondre-aux-commentaires": "commentaires sous mes photos instagram | répondre sur facebook",
  "completer-une-fiche-client":
    "noter les goûts d'un habitué | ajouter le téléphone d'un client | un client préfère la terrasse",
  "reunir-deux-fiches-client": "le même client est noté deux fois | client en double",
  "compter-les-commissions":
    "combien prennent les plateformes de livraison | uber eats me coûte combien | frais de carte bancaire",
  "figer-un-mois": "verrouiller le mois | que les chiffres ne bougent plus | clôturer janvier",
  "voir-les-ventes-par-serveur": "quel serveur vend le plus | classement des serveurs",
  "reparer-une-connexion": "instagram ne marche plus | google est déconnecté | reconnecter un compte",
  "faire-un-dossier-pour-la-banque": "demander un prêt | mon banquier veut des documents | crédit pour des travaux",
  "suivre-les-factures-client": "un client ne m'a pas payé | qui me doit de l'argent | relancer une facture impayée",
  "comparer-les-salaires-aux-ventes":
    "trop de personnel pour les ventes | ratio du personnel | salaires par rapport au chiffre d'affaires",
  "preparer-son-bilan": "fin d'exercice | documents pour le bilan annuel",
  "telecharger-le-fec": "fichier des écritures comptables | contrôle fiscal | le comptable veut les écritures",
  "corriger-le-classement-des-factures": "facture rangée dans la mauvaise catégorie | mauvais compte comptable",
  "prevenir-un-fournisseur-paye": "dire au fournisseur que le virement est fait | envoyer la preuve du paiement",
  "lancer-une-campagne-de-groupe": "même publication pour tous mes restaurants | promotion dans tout le groupe",
  "surveiller-son-budget-publicite": "combien je dépense en pub | publicité facebook trop chère",
  "recevoir-le-rapport-marketing": "résumé de ma communication par mail | rapport mensuel des réseaux",
  "trouver-quoi-publier": "je n'ai pas d'idée de post | quoi mettre sur instagram cette semaine",
  "lire-ses-statistiques-instagram": "combien de gens voient mes posts | nombre d'abonnés",
  "ranger-les-ventes-par-famille": "séparer boissons et plats dans les ventes | ventes par catégorie",
  "remettre-une-ligne-annulee": "j'ai annulé par erreur | récupérer une ligne supprimée",
  "retirer-un-equipement": "on n'a plus ce four | machine vendue | enlever un appareil de la liste",
  "relancer-une-publication": "mon post n'est pas parti | publication échouée",
  "numeroter-ou-marquer-un-pdf": "ajouter des numéros de page | écrire copie en travers",
  "verifier-une-facture-recue": "la facture me paraît fausse | facture en double | prix différent de la commande",
  "savoir-si-je-peux-embaucher": "ai-je les moyens de prendre quelqu'un | combien coûte un serveur de plus",
  "comparer-avec-le-comptable": "mes chiffres sont différents de ceux du comptable",
  "rouvrir-une-panne": "la panne est revenue | c'est encore cassé après la réparation | retombé en panne",
  "comparer-son-instagram": "voir les autres restaurants sur instagram | mes concurrents font mieux",
  "valider-une-publication": "relire un post avant qu'il parte | approuver une publication",
  "ajouter-une-hotte": "nouveau lave-vaisselle | ajouter une machine à café | j'ai acheté un four",
  "signaler-un-avis-faux": "un concurrent met de faux avis | cet avis est mensonger | faire supprimer un avis",
  "analyser-sa-clientele": "qui sont mes clients | clients qui ne reviennent plus | combien d'habitués",
  "voir-les-heures-qui-marchent":
    "quel jour il y a le plus de monde | à quelle heure on est plein | jour le plus calme | faut-il ouvrir le lundi",
  "retrouver-un-fichier-retire": "document supprimé par erreur | corbeille | récupérer un papier effacé",
  "effacer-les-donnees-dun-client":
    "un client veut disparaître du fichier | rgpd | un client demande qu'on supprime ses coordonnées",
  "rapprocher-une-facture-de-la-banque":
    "cette facture est-elle payée | relier un paiement à une facture | facture réglée deux fois",
  "voir-ses-emprunts": "combien je dois encore à la banque | mensualités du prêt",
  "effacer-une-conversation-ialtair": "supprimer ma discussion | effacer ce que j'ai écrit à ialtair",
  "renvoyer-une-reponse-a-google": "ma réponse n'apparaît pas sur google",
  "retirer-des-pages-dun-pdf": "enlever une page blanche | garder seulement la première page",
  "comparer-deux-pdf": "voir ce qui a changé entre deux contrats | différences entre deux versions",
  "verifier-la-signature-dun-pdf": "ce document est-il vraiment signé | signature valable",
  "exporter-ses-clients": "liste des clients en excel | télécharger mon fichier clients",
  "savoir-quoi-reimprimer": "quelles affiches sont périmées | mes affichages sont-ils à jour",
  "cacher-un-nom-dans-un-pdf": "masquer un salaire sur un document | barrer une information confidentielle",
  "ne-plus-utiliser-une-photo": "retirer une photo de la bibliothèque | cette photo est moche",
  "noter-un-refus-de-messages":
    "un client ne veut plus de messages | un client ne veut plus de mails | se désinscrire de la newsletter",
  "imprimer-le-registre-des-accidents": "la liste des accidents de l'année | sortir le registre des accidents",
  "remettre-un-pdf-a-lendroit": "page à l'envers | tourner un scan",
  "delier-facebook-et-instagram": "déconnecter mon compte facebook | enlever instagram",
  "noter-une-depense-a-venir": "je vais acheter un four le mois prochain | gros achat prévu",
  "savoir-si-un-email-est-parti": "le mail est-il bien arrivé | il dit n'avoir rien reçu",
  "signaler-une-panne":
    "la machine à glaçons est cassée | le four fait un bruit bizarre | fuite d'eau | plus de courant | ça ne s'allume plus",
  "tamponner-une-carte-de-fidelite": "ajouter une visite au client | scanner la carte d'un habitué",
  "retirer-sa-page-publique": "je ne veux plus de page de réservation | enlever mon site",
  "voir-mon-planning": "quand est-ce que je travaille | je commence à quelle heure demain | mes jours de repos",
  "demander-une-absence": "je voudrais mon samedi | prendre des vacances | poser un jour",
  "envoyer-mon-arret-maladie":
    "j'ai la grippe | je suis malade et je ne peux pas venir | je suis malade | le médecin m'a arrêté",
  "retirer-ma-demande": "je ne veux plus de ces congés | annuler mes vacances",
  "supprimer-mon-compte": "je ne veux plus de mon compte | effacer mon compte | je quitte le restaurant",
  "signer-mes-heures": "valider ma semaine | confirmer mes heures",
  "trouver-ma-fiche-de-paie": "mon bulletin de salaire | combien je suis payé ce mois",
  "demander-un-acompte": "une avance sur mon salaire | j'ai besoin d'argent avant la fin du mois",
  "annuler-mon-acompte": "je n'ai plus besoin de l'avance",
  "envoyer-mon-justificatif-de-transport": "remboursement de mon navigo | envoyer mon abonnement de métro",
  "donner-mes-disponibilites": "je ne peux pas travailler le mardi | j'ai cours le lundi",
  "voir-mes-heures": "combien d'heures j'ai fait | mes heures supplémentaires",
  "pointer-avec-mon-telephone": "badger avec mon portable | je suis arrivé",
  "changer-mes-coordonnees": "j'ai déménagé | nouveau rib | mon numéro a changé",
  "changer-mon-mot-de-passe": "j'ai oublié mon mot de passe | mon code ne marche pas",
  "changer-ma-photo-de-profil": "mettre une autre photo de moi",
  "signer-un-document": "signer mon contrat | on m'a envoyé un papier à signer",
  "etre-prevenu-sur-mon-telephone": "recevoir une alerte quand le planning change",
  "prevenir-dun-retard": "je vais arriver en retard | mon train est bloqué",
  "planning-sans-internet": "voir mes horaires dans le métro",
  "faire-mon-attestation-employeur":
    "un papier pour mon propriétaire | un papier pour mon logement | prouver que je travaille ici",
  "envoyer-un-papier-a-mon-responsable": "donner ma carte vitale | envoyer mon titre de séjour",
  "voir-qui-travaille-avec-moi": "avec qui je suis ce soir | qui est de service",
  "repondre-au-qcm": "répondre aux questions de service",
  "me-deconnecter": "je quitte altair | sortir de l'application | quitter ma session",
  "retirer-un-document-envoye":
    "j'ai envoyé le mauvais papier | je me suis trompé de document | j'ai envoyé la mauvaise photo",
  "passer-a-mon-autre-employeur": "je travaille dans deux restaurants",
  "voir-mon-contrat": "relire mon contrat | quand finit mon cdd",
};

/** Phrases d'un guide. */
export const phrasesOf = (slug: string): string[] => PHRASES[slug]?.split(" | ") ?? [];
/** Pour le test : chaque clé doit être un guide qui existe. */
export const PHRASE_SLUGS = Object.keys(PHRASES);
