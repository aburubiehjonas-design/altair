import { describe, expect, it } from "vitest";
import { SALARIE_ANSWERS, SALARIE_GUIDES, guidesFor, salarieHelp, searchHelp } from "@/lib/help";

/** Tour 5 de l'audit 360° (chantier 17) : questions tapées vite, sans accent, comme en plein service. */
const QUESTIONS: Record<string, string[]> = {
  // Tour 78 : versions 0.2628 à 0.2645.
  "appeler-le-depanneur": ["numéro du dépanneur", "numéro de série de la machine"],
  "ajouter-les-jours-de-fractionnement": ["jours de fractionnement"],
  // Tour 62 : nouveautés v0.2401 à v0.2452.
  "changer-ladresse-des-factures-altair": [
    "changer l'adresse des factures altair",
    "recevoir la facture altair sur un autre mail",
  ],
  "remettre-une-publication-annulee": ["j'ai annulé une publication instagram par erreur"],
  // Tour 65 : questions sur les versions 0.2506 à 0.2529.
  "convertir-un-pdf": ["pdf en excel", "word en pdf", "transformer un pdf en powerpoint"],
  "mettre-un-mot-de-passe-sur-un-pdf": ["pdf avec mot de passe", "protéger mon pdf par un code"],
  "verifier-les-durees-de-travail": [
    "quelqu'un a fait plus de 48 heures cette semaine",
    "mon commis finit à minuit et reprend à 8 h",
    "combien d'heures maximum par semaine",
  ],
  // Tours 67 et 68 : les gestes qui restaient sans guide (borne, sociétés, banque, devis, livraison, journal).
  "quitter-la-borne-de-pointage": ["comment sortir de la borne"],
  "retirer-un-contact-de-lannuaire": ["le plombier a changé de numéro"],
  "supprimer-un-compte-bancaire": ["supprimer un compte bancaire", "j'ai fermé mon compte en banque"],
  "classer-la-banque-toute-seule": ["ranger les lignes de la banque toutes seules"],
  "ajouter-une-societe": ["créer une nouvelle société", "j'ai monté une deuxième boîte"],
  "noter-qui-detient-une-societe": ["ma holding a 60 pour cent du bistrot"],
  "supprimer-une-societe": ["supprimer une société"],
  "refuser-un-devis-de-reparation": ["le réparateur demande une fortune je refuse"],
  "dire-toujours-en-panne": ["le four est toujours en panne", "la réparation n'a pas tenu"],
  "annuler-une-intervention": ["annuler une intervention", "j'ai noté une réparation qui n'a pas eu lieu"],
  "corriger-une-livraison-controlee": ["corriger une réception"],
  "retirer-une-contestation": ["contester une facture"],
  "prevoir-un-evenement": ["marathon dimanche devant chez nous"],
  "retirer-une-charge": ["j'ai mis deux fois le loyer"],
  "supprimer-un-comptage-en-cours": ["l'inventaire que mon stagiaire a commencé est à jeter"],
  "annuler-un-transfert": ["annuler un transfert"],
  "retirer-une-actualite-de-google": ["retirer une actualité de google"],
  "arreter-une-reponse-a-un-avis": ["réponse à un avis à ne pas envoyer finalement"],
  "annuler-un-versement-dacompte": ["j'ai coché versé mais je n'ai pas donné l'argent"],
  "annuler-un-depot-de-bulletins": ["pdf de paie du mauvais mois"],
  "supprimer-un-produit-des-prix": ["supprimer un produit de la mercuriale"],
  "noter-le-resultat-du-laboratoire": ["le labo a envoyé ses résultats"],
  "regler-les-methodes-de-refroidissement": ["ajouter une méthode de refroidissement"],
  "arreter-les-envois-depuis-votre-boite": ["ne plus utiliser mon gmail pour envoyer"],
  "verifier-le-journal": ["est-ce que quelqu'un a pu trafiquer le journal"],
  // Tour 66 : gestes trouvés en comparant les boutons de l'écran avec les guides, surtout pour réparer une erreur.
  "depublier-le-planning": ["annuler le planning envoyé", "j'ai publié le planning trop tôt"],
  "supprimer-des-shifts-en-masse": ["vider la semaine de noël"],
  "annuler-des-heures-validees": ["j'ai validé de mauvaises heures"],
  "corriger-un-contrat": ["je me suis trompé dans le contrat"],
  "passer-un-cadre-au-forfait-jours": ["un cadre au forfait jours"],
  "supprimer-une-fiche-salarie": ["effacer un employé créé par erreur"],
  "noter-les-disponibilites-dun-salarie": ["il a cours le jeudi"],
  "annuler-une-facture-dachat": ["j'ai saisi une facture par erreur"],
  "retirer-un-plat-de-la-carte": ["supprimer un plat", "on ne fait plus ce dessert"],
  "supprimer-les-prix-dun-fournisseur": ["j'ai importé le mauvais fichier de prix"],
  "mettre-une-facture-en-attente": ["bloquer le paiement d'une facture"],
  "corriger-les-visites-dun-client": ["j'ai mis un tampon de trop"],
  // Tour 64 : questions du contre-audit sur la v0.2435.
  "exporter-les-prix": ["exporter la mercuriale d'un fournisseur", "récupérer mes prix dans un fichier excel"],
  "copier-ses-fournisseurs": ["copier mes fournisseurs", "reprendre les fournisseurs de mon autre restaurant"],
  "noter-une-reservation-par-telephone": ["prendre une réservation par téléphone", "un client appelle pour réserver"],
  "couper-un-pdf-en-plusieurs": ["scinder un pdf en deux", "couper un pdf en plusieurs"],
  "retirer-une-photo-de-google": ["supprimer une photo sur ma fiche google"],
  // Tour 63 : six pages sans guide à elles, et des phrases dictées avec des fautes.
  "importer-un-releve-de-banque": ["relevé bancaire", "déposer mon relevé bancaire"],
  "voir-la-feuille-de-presence": ["qui était là mardi dernier", "feuille de présence pour l'inspecteur"],
  "comprendre-un-ecart-de-stock": ["on me vole de l'alcool", "il me manque des bouteilles de vin"],
  "publier-automatiquement-sur-google": ["publier tout seul sur google"],
  "repondre-aux-anciens-avis": ["répondre à tous les vieux avis d'un coup"],
  "verifier-ses-infos-en-ligne": ["mes horaires sont faux sur tripadvisor"],
  "comparer-deux-inventaires": ["comparer deux inventaires", "combien j'ai consommé ce mois ci"],
  "fixer-les-objectifs-du-planning": ["supprimer un objectif du planning"],
  "recevoir-les-prix-par-email": ["mercuriale par e-mail", "mon fournisseur envoie ses prix par mail"],
  "changer-les-acces-dun-collegue": ["changer les droits d'un membre", "droit de voir les stocks"],
  "demander-un-acces": ["je n'ai pas le droit", "accès refusé", "pourquoi je ne peux pas modifier"],
  // Tour 39 : une chose cassée se signale d'abord ; « Suivre une panne » vient après.
  "signaler-une-panne": [
    "ampoule grillee",
    "signaler une panne",
    "prévenir d'une panne",
    "fuite d'eau",
    "la porte est cassee",
    "panne du four",
    "la chambre froide est en panne",
    "le frigo marche plus",
    "le frigo est en panne",
    "le lave vaisselle est cassé",
  ],
  "compter-un-produit-en-litres": [
    "passer un produit en litres",
    "changer l'unité",
    "changer l'unité pendant un inventaire",
    "passer un fût en litres",
  ],
  "renouveler-une-periode-dessai": ["fin de periode essai", "renouveler une période d'essai", "prolonger l'essai"],
  "faire-un-avertissement": [
    "serveur en retard",
    "faire un avertissement",
    "qui voit les avertissements d'un salarié",
    "sanctionner un salarié",
  ],
  "noter-une-depense-a-venir": [
    "ajouter un flux prévu",
    "prévoir une dépense exceptionnelle",
    "ajouter une rentrée d'argent prévue",
  ],
  "savoir-si-un-email-est-parti": ["des emails pas remis", "renvoyer les emails en échec", "les emails vus comme spam"],
  "retirer-un-frigo": ["ne plus suivre un frigo", "supprimer un frigo", "remettre un frigo en service"],
  "archiver-un-fournisseur": ["archiver un fournisseur", "supprimer un fournisseur"],
  "controler-les-bulletins": ["vérifier un bulletin de paie", "contrôle des bulletins", "bulletin non reconnu"],
  "declarer-un-accident-du-travail": ["brulure cuisine"],
  "imprimer-le-registre-des-accidents": [
    "imprimer le registre des accidents",
    "exporter les accidents",
    "registre des accidents export",
  ],
  "remettre-un-pdf-a-lendroit": ["tourner une page pdf", "pages pdf à l'envers"],
  "delier-facebook-et-instagram": ["délier facebook", "déconnecter instagram"],
  "preparer-xiaohongshu": ["xiaohongshu pas encore publiée", "traduction xiaohongshu"],
  "savoir-quoi-reimprimer": ["affiche à réimprimer", "quand réimprimer une affiche", "affiche déjà posée"],
  "regler-le-son-des-alertes-android": [
    "changer le son des alertes",
    "son des notifications android",
    "couper le son des rapports",
  ],
  "supprimer-un-acompte-non-verse": ["supprimer un acompte accordé", "acompte jamais versé", "acompte pas versé"],
  "retrouver-une-saisie-sans-reseau": [
    "envoyer à mon nom",
    "saisie gardée sur l'appareil",
    "j'ai compté sans réseau",
    "réception sans réseau",
    "j'ai perdu ma saisie",
  ],
  "retrouver-un-texte-non-enregistre": ["ma saisie a disparu", "quitté sans enregistrer", "texte perdu"],
  "cacher-un-nom-dans-un-pdf": ["caviarder une photo", "cacher un nom sur un pdf", "ligne trop floue pdf"],
  "ne-plus-utiliser-une-photo": ["retirer une photo utilisée", "supprimer une photo publiée"],
  "noter-un-refus-de-messages": ["retirer l'accord d'un client", "client ne veut plus de messages"],
  "afficher-ou-masquer-un-module": ["ajouter un module", "gérer mes modules"],
  "retirer-des-pages-dun-pdf": ["supprimer des pages blanches", "retirer une page d'un pdf"],
  "comparer-deux-pdf": ["comparer deux documents", "comparer deux pdf"],
  "verifier-la-signature-dun-pdf": ["vérifier une signature"],
  "exporter-ses-clients": ["exporter mes clients", "fichier clients excel"],
  "reclamer-un-ecart-au-fournisseur": [
    "il manque des cartons dans la livraison",
    "montant à réclamer au fournisseur",
    "facturé trop cher",
  ],
  "effacer-les-donnees-dun-client": ["rgpd", "effacer un client", "supprimer une fiche client", "rgpd client"],
  "rapprocher-une-facture-de-la-banque": [
    "rapprocher une facture",
    "facture payée deux fois",
    "rapprochement bancaire",
  ],
  "voir-ses-emprunts": ["emprunt", "combien il reste à rembourser sur le prêt"],
  "effacer-une-conversation-ialtair": ["supprimer une conversation", "effacer l'historique ia.ltair"],
  "renvoyer-une-reponse-a-google": ["réponse non partie sur google", "google refuse ma réponse"],
  "renvoyer-une-invitation": ["invitation expirée", "renvoyer une invitation", "le salarié n'a pas reçu l'invitation"],
  "corriger-un-inventaire-valide": ["corriger un inventaire validé", "je me suis trompé dans l'inventaire"],
  "voir-les-heures-qui-marchent": ["ventes par heure"],
  "retrouver-un-fichier-retire": ["corbeille", "photo supprimée par erreur", "remettre un fichier"],
  "etre-au-calme-en-conge": ["notification en congé", "notifications pendant mes vacances"],
  "comprendre-un-stock-qui-ne-bouge-pas": ["stock faux", "le stock ne bouge pas après une livraison"],
  "signaler-un-avis-faux": ["avis injurieux", "supprimer un avis google"],
  "analyser-sa-clientele": ["analyse de la clientèle"],
  "negocier-un-prix": ["négocier avec un fournisseur"],
  "changer-de-restaurant-affiche": ["changer de restaurant"],
  "ajouter-une-personne-au-haccp": [
    "ajouter un prénom à l'équipe haccp",
    "la tablette ne montre aucun prénom",
    "ajouter quelqu'un sur la tablette",
  ],
  "changer-de-prestataire-nuisibles": ["changer de prestataire nuisibles", "nouveau contrat dératisation"],
  "accepter-les-pointages-hors-ligne": ["accepter les pointages hors ligne", "accepter plusieurs pointages"],
  "relancer-une-signature": [
    "code de signature pas reçu",
    "le salarié n'a pas signé",
    "relancer un salarié pour signer",
  ],
  "noter-un-repas-du-personnel": ["repas du personnel"],
  "savoir-si-je-peux-embaucher": ["simulation", "puis-je embaucher"],
  "comparer-avec-le-comptable": ["écart avec le comptable"],
  "rouvrir-une-panne": ["rouvrir une panne", "devis mal saisi", "panne pas réparée"],
  "comparer-son-instagram": ["comparer mon instagram"],
  "valider-une-publication": ["publication en retard", "publication à valider"],
  "lancer-une-campagne-de-groupe": ["campagne du groupe"],
  "ajouter-une-hotte": ["ajouter une hotte"],
  "personnaliser-laccueil": ["personnaliser l'accueil", "masquer mise en place"],
  "retrouver-un-lot": ["clore un lot"],
  "completer-une-donnee-manquante": ["donnée manquante", "pourquoi il manque un chiffre"],
  "voir-ce-que-coutent-les-reparations": ["combien m'ont coûté les pannes"],
  "commander-pour-plusieurs-restaurants": ["le fournisseur a confirmé"],
  "convertir-les-heures-sup-en-repos": ["heures à recuperer", "heures sup converties en repos", "repos compensateur"],
  "verifier-une-facture-recue": ["tva mal lue facture", "vérifier une facture pdf"],
  "numeroter-ou-marquer-un-pdf": ["filigrane", "numéroter les pages d'un pdf"],
  "relancer-une-publication": ["publication refusée par instagram", "publication instagram pas partie"],
  "retirer-un-equipement": ["machine remplacée", "équipement vendu"],
  "noter-resultat-rapport": [
    "où noter le résultat du rapport",
    "le rapport du contrôle a des réserves",
    "contrôle électrique non conforme",
  ],
  "remettre-une-ligne-annulee": [
    "corriger un contrôle du registre",
    "corriger un accident",
    "extincteur retiré par erreur",
    "remettre un accident annulé",
  ],
  "comprendre-les-rappels-de-la-nuit": [
    "pourquoi je ne reçois pas de mail la nuit",
    "plusieurs rappels en un seul mail",
  ],
  "fermer-son-compte": ["supprimer mon compte", "arreter altair", "annuler la fermeture du compte"],
  "voir-le-prix-daltair": ["prix altair", "période gratuite"],
  "regler-une-facture-altair": ["facture altair", "payer altair", "accès fermé"],
  "annuler-un-releve-faux": ["je me suis trompé de température", "corriger un relevé"],
  "trouver-un-remplacant": ["remplacer quelqu'un malade ce soir", "trouver un remplaçant"],
  "gerer-son-abonnement": [
    "changer ma carte bancaire",
    "abonnement altair",
    "arrêter mon abonnement",
    "changer d'iban",
    "mandat de prélèvement",
  ],
  "transferer-la-direction": ["transférer la direction"],
  "supprimer-un-restaurant": ["supprimer un restaurant", "supprimer ma société"],
  "relier-les-ventes-aux-fiches": ["meilleur plat"],
  "obtenir-plus-davis": ["avoir plus d'etoiles"],
  "retirer-un-produit": ["archiver un produit utilisé dans une recette", "ingrédient archivé", "supprimer un produit"],
  "relier-une-tablette": ["la tablette est déconnectée"],
  "comparer-les-salaires-aux-ventes": ["salaires sur ventes"],
  "preparer-son-bilan": ["bilan de l'année"],
  "telecharger-le-fec": ["FEC", "grand livre", "exporter le fec pour mon exercice"],
  "corriger-le-classement-des-factures": ["facture mal rangée"],
  "prevenir-un-fournisseur-paye": ["prevenir un fournisseur qu'il est payé"],
  "surveiller-son-budget-publicite": ["budget pub"],
  "trouver-quoi-publier": ["quoi poster"],
  "lire-ses-statistiques-instagram": ["vues de mes stories", "statistiques instagram", "combien d'abonnés"],
  "ranger-les-ventes-par-famille": ["ventes par famille"],
  "reperer-le-stock-qui-dort": ["stock qui dort", "trop de stock"],
  "ajouter-les-photos-des-produits": ["photos des produits"],
  "saisir-une-facture-a-la-main": ["recopier une facture"],
  "suivre-la-bande-dheures": ["bande d'heures"],
  "garder-une-fiche-plus-longtemps": ["durée de conservation rgpd"],
  "reparer-une-connexion": [
    "compte pennylane ne repond plus",
    "cashpad deconnecté",
    "gmail refusé",
    "la caisse remonte pas",
    "les ventes ne remontent plus",
  ],
  "faire-un-dossier-pour-la-banque": ["dossier pour la banque", "dossier a la carte"],
  "suivre-les-factures-client": ["facture client payée en partie", "un client n'a pas payé sa facture"],
  "reprendre-un-ancien-salarie": ["retrouver un salarié supprimé", "reembaucher", "salarié qui revient"],
  "brancher-une-sonde": ["sonde n'envoie plus", "sonde muette", "nouveau jeton sonde"],
  "changer-la-signature-du-gerant": ["changer de gérant", "tampon de la société"],
  "savoir-qui-a-fait-un-changement": [
    "voir ce que mon directeur a modifié",
    "un serveur vole",
    "qui a modifié le planning",
    "qui a supprimé",
  ],
  "suivre-une-fiche-de-fabrication": ["fiche de fabrication", "peser les ingredients"],
  "comprendre-un-message-derreur": [
    "un collègue a changé la page",
    "un collègue a modifié la fiche",
    "fichier trop lourd",
    "bouton gris",
    "page blanche",
    "ça rame",
    "erreur technique",
    "rien ne s'enregistre",
    "introuvable",
  ],
  "reunir-deux-fiches-client": ["client en double", "fusionner deux clients"],
  "noter-une-saisie-sur-salaire": ["saisie sur salaire", "arreter une saisie sur salaire"],
  "verifier-un-thermometre": ["thermometre faux"],
  "faire-une-visite-blanche": ["visite blanche"],
  "changer-ou-annuler-une-reservation": [
    "déplacer une réservation",
    "confirmer une réservation",
    "annuler une reservation",
    "le client n'est pas venu",
  ],
  "fermer-les-reservations-un-jour": ["fermer les reservations", "bloquer les reservations samedi", "salle privatisée"],
  "arreter-une-charge-fixe": ["arreter une charge", "j'ai changé d'assurance"],
  "corriger-un-solde-de-conges": ["les conges ne correspondent pas a la fiche de paie", "corriger le solde de congés"],
  "changer-un-salarie-de-restaurant": ["un salarié change de restaurant", "muter un salarié"],
  "retirer-un-acces": [
    "enlever l'acces d'un ancien",
    "retirer l'acces d'une tablette d'un ancien employé",
    "supprimer un membre",
  ],
  "retrouver-une-facture": [
    "chercher un montant",
    "retrouver un paiement par montant",
    "retrouver une facture par son montant",
  ],
  "trouver-son-prix-de-vente": ["combien vendre mon burger", "prix de vente conseillé"],
  "trouver-une-page": ["ctrl k", "rechercher une facture", "ou est la notice", "je suis perdu"],
  "deconnecter-un-appareil-perdu": [
    "nouvelle connexion à mon compte",
    "j'ai perdu mon telephone",
    "on m'a volé mon iphone",
    "quelqu'un est entré sur mon compte",
    "tablette perdue",
  ],
  "transferer-un-produit": ["preter des tomates a l'autre resto", "envoyer du vin au deuxieme restaurant"],
  "compter-les-commissions": ["commission uber eats", "deliveroo prend combien"],
  "voir-les-ventes-par-serveur": ["relier un serveur à un salarié", "qui vend le mieux", "quel serveur vend le plus"],
  "faire-proposer-le-planning": ["planning automatique", "faire le planning tout seul"],
  "enregistrer-des-horaires-types": ["horaires types"],
  "deposer-ses-modeles-de-contrat": ["utiliser mon contrat word"],
  "regler-les-seuils-de-stock": ["etre prevenu quand il y a plus de lait", "alerte stock bas"],
  "creer-un-produit": ["kilo ou pièce", "creer un article", "nouveau produit"],
  "repondre-aux-commentaires": ["repondre a un commentaire instagram"],
  "choisir-ses-mots-cles": ["etre premier sur google"],
  "changer-ses-horaires-google": [
    "mettre mes horaires sur google",
    "jour férié google",
    "horaires de réveillon",
    "ouvrir exceptionnellement un dimanche",
    "ferme le 25 decembre google",
    "modifier horaires google noel",
    "changer les horaires sur google",
  ],
  "completer-une-fiche-client": ["retrouver un client", "client regulier"],
  "figer-un-mois": ["clôturer novembre", "bloquer un mois"],
  "noter-un-prelevement-de-laboratoire": ["changer de laboratoire", "analyse labo"],
  "controler-lassiette": ["peser les assiettes"],
  "changer-la-fiche-du-restaurant": ["adresse du resto fausse", "mettre mon siret", "changer le nom du restaurant"],
  "traiter-une-action-corrective": [
    "le frigo reste chaud",
    "le frigo est trop chaud",
    "frigo 7 degres",
    "le frigo est a 9 degres je fais quoi",
  ],
  "suivre-une-panne": [
    "qui appeler pour une panne",
    "facture de réparation montant faux",
    "détacher une facture",
    "le réparateur est passé",
  ],
  "relever-les-temperatures": ["temperature du congelateur", "j'ai oublié de relever la température ce matin"],
  "choisir-son-imprimante-detiquettes": ["imprimante etiquette marche pas"],
  "imprimer-une-etiquette-dlc": [
    "étiquette sans fiche",
    "etiqueter les barquettes",
    "barquette ouverte",
    "date limite sauce maison",
  ],
  "declarer-une-perte": ["viande pas fraîche", "poulet perimé", "jeter des produits", "j'ai cassé des verres"],
  "regler-les-durees-de-conservation": [
    "combien de temps garder un poulet cuit",
    "combien de jours je garde une sauce",
  ],
  "poser-une-absence": [
    "vacances d'été",
    "le chef est en vacances",
    "donner un jour de congé",
    "ma serveuse est enceinte",
    "serveuse enceinte",
    "paternité",
    "un serveur est malade",
  ],
  "enregistrer-un-depart": [
    "rupture conventionnelle",
    "abandon de poste",
    "mon cuisinier demissionne",
    "licencier quelqu'un",
    "fin de contrat",
    "solde de tout compte",
  ],
  "ajouter-un-salarie": [
    "carte vitale",
    "numéro de sécu",
    "un salarié revient",
    "contrat apprenti",
    "je veux embaucher un plongeur",
    "nouveau serveur commence demain",
    "contrat cdd saisonnier",
    "extra pour samedi",
  ],
  "envoyer-la-paie-a-la-comptable": [
    "heures sup non payées",
    "jours fériés payés ou pas",
    "payer les salaires",
    "virement salaire",
    "exporter les heures pour le comptable",
  ],
  "indiquer-les-jours-fermes": [
    "fermer le 25 décembre",
    "je ferme une semaine en aout",
    "jours feries",
    "on est fermé le lundi",
    "vacances du restaurant en aout",
  ],
  "donner-un-acces-a-un-salarie": ["les salariés ne voient pas le planning", "planning pas visible par les employes"],
  "publier-le-planning": ["envoyer le planning par whatsapp"],
  "installer-la-pointeuse": ["badgeuse sur ipad", "code de la pointeuse", "la pointeuse marche pas"],
  "recevoir-une-livraison": [
    "le livreur est là",
    "coche verte livraison",
    "reliquat de commande",
    "livraison en deux fois",
    "livraison en retard",
    "fournisseur livre pas",
  ],
  "demander-un-avoir": [
    "demande d'avoir déjà faite",
    "avoir en double",
    "retour marchandise",
    "le poisson n'était pas frais je veux un avoir",
    "erreur sur une facture",
  ],
  "deposer-une-facture": [
    "facture metro",
    "envoyer factures au comptable",
    "scanner une facture",
    "photo d'une facture",
  ],
  "voir-les-hausses-de-prix": ["prix du cafe", "le beurre a augmenté"],
  "comparer-ses-restaurants": ["comparer mes deux restos"],
  "ajouter-des-photos": ["changer la photo du restaurant"],
  "automatiser-les-reponses-aux-avis": ["repondre aux avis tout seul"],
  "repondre-a-un-avis": [
    "avis en anglais",
    "répondre à un avis en anglais",
    "traduire un avis",
    "un client a baissé sa note",
    "note d'avis modifiée",
    "je m'en occupe avis",
    "client mécontent",
    "tripadvisor",
    "mauvais avis google",
    "quelqu'un a mis une etoile",
  ],
  "prendre-des-reservations-en-ligne": ["liste d'attente", "reservation pour 4"],
  "lancer-une-carte-de-fidelite": ["points fidelite", "carte de fidelite"],
  "envoyer-une-newsletter": ["campagne noel", "faire une promo", "newsletter"],
  "modifier-un-pdf": [
    "corriger un texte dans un pdf",
    "extraire les images",
    "mot de passe sur un pdf",
    "fusionner deux pdf",
  ],
  "faire-signer-un-contrat": ["signer un document"],
  "remplacer-un-papier-expire": ["assurance expirée", "mon kbis est trop vieux", "renouveler un document"],
  "retirer-une-absence-notee-par-erreur": ["absent mais pointé", "elle était notée absente mais elle a travaillé"],
  "informer-apres-un-arret-maladie": ["retour d'arrêt maladie", "il revient après son arrêt"],
  "nettoyer-un-pdf-avant-envoi": ["métadonnées", "enlever le nom de l'auteur d'un pdf"],
  "trouver-les-livraisons-sans-facture": ["livraison sans facture", "bénéfice trop beau"],
  "importer-un-inventaire": ["inventaire excel", "mon stock est dans un tableur"],
  "importer-ses-fiches-techniques": ["mes recettes sont dans excel", "importer des recettes"],
  "ranger-les-papiers-du-restaurant": [
    "mon bail se termine",
    "photographier un papier de plusieurs pages",
    "autorisation de terrasse",
    "licence iv",
    "reglement interieur",
    "ou est mon kbis",
    "ranger le bail",
  ],
  "preparer-un-controle": ["commission de securite", "pompiers"],
  "tenir-le-registre-de-securite": [
    "contrôle du gaz",
    "trousse de secours perimee",
    "defibrillateur",
    "exercice incendie",
  ],
  "faire-le-duerp": ["duerp"],
  "ajouter-une-mutuelle": ["changer de mutuelle", "mutuelle", "mutuelle refusée"],
  "suivre-la-formation-hygiene": [
    "le salarié prêté doit signer les règles d'hygiène",
    "formation",
    "formation haccp obligatoire",
  ],
  "telecharger-ses-donnees": ["archive complète", "sauvegarde", "exporter mes données"],
  "inviter-un-collegue": ["ajouter un deuxieme compte", "ajouter mon associé", "donner acces au comptable"],
  "choisir-ses-notifications": [
    "prévenir quand un cdd se termine",
    "couper les échéances de l'équipe",
    "mon téléphone sonne trop",
    "notification sur iphone",
    "son de notification",
    "trop de notifications",
    "je recois pas les notifications",
  ],
  "prevoir-lentretien-dun-equipement": ["ramonage", "la hotte doit être nettoyée"],
  "cocher-le-nettoyage": ["qui a nettoyé hier"],
  "changer-le-plan-de-nettoyage": ["ajouter une tache de menage"],
  "controler-une-livraison": [
    "on m'a livré du poulet trop chaud",
    "la viande est arrivée chaude",
    "refuser une livraison",
  ],
  "decongeler-un-produit": ["poisson congelé a sortir"],
  "suivre-un-refroidissement": ["refroidir une soupe"],
  "controler-lhuile-de-friture": ["huile noire", "changer l'huile"],
  "preparer-un-controle-dhygiene": [
    "l'hygiène débarque",
    "controle sanitaire demain",
    "la ddpp est là",
    "inspecteur hygiene",
  ],
  "suivre-les-nuisibles": ["j'ai vu une souris", "cafards dans la cuisine"],
  "verifier-les-rappels-de-produits": ["produit rappelé livré après", "rappel produit lidl"],
  "declarer-une-intoxication": ["un client a vomi", "intoxication alimentaire"],
  "envoyer-la-dpae": ["declarer un salarie urssaf"],
  "corriger-un-pointage": [
    "pointage incomplet",
    "valider la journée",
    "pause oubliée",
    "pointer à la place de quelqu'un",
    "il a oublié de pointer",
    "corriger un pointage",
    "combien d'heures a fait karim",
  ],
  "mettre-son-logo-sur-la-carte-davis": ["changer le logo"],
  "distribuer-les-bulletins": ["envoyer la paie", "fiches de paie des salariés"],
  "faire-le-planning": [
    "planning de la semaine prochaine",
    "repos obligatoire",
    "mineur qui travaille",
    "qui travaille noël",
    "planning du mois prochain",
    "copier le planning de la semaine derniere",
    "faire le planing",
    "echanger deux services",
    "mettre un jour de repos",
  ],
  "traiter-un-acompte": ["un salarié veut une avance"],
  "faire-un-avenant": ["augmenter un salarié", "passer quelqu'un a 39h"],
  "suivre-un-titre-de-sejour": ["carte de sejour expirée"],
  "suivre-les-visites-medicales": [
    "medecine du travail",
    "retour de congé maternité",
    "un salarié revient de congé maternité",
  ],
  "preparer-un-controle-urssaf": [
    "l'inspection du travail est là",
    "l'inspecteur du travail arrive",
    "inspecteur du travail",
  ],
  "verifier-que-la-commande-est-partie": ["le fournisseur n'a pas reçu la commande"],
  "changer-son-e-mail-de-connexion": ["changer mon mail", "changer mon adresse mail"],
  "passer-une-commande": [
    "commander à nouveau",
    "passer commande metro",
    "ma commande est pas partie",
    "commander des tomates",
  ],
  "programmer-une-commande-habituelle": ["refaire la meme commande chaque lundi"],
  "annuler-une-commande": ["j'ai trop commandé"],
  "comparer-les-prix": ["fournisseur trop cher"],
  "importer-une-mercuriale": ["prix du saumon"],
  "voir-les-factures-a-payer": [
    "facture annulée dans pennylane",
    "est-ce que j'ai payé metro",
    "payer un fournisseur",
    "je dois combien",
  ],
  "faire-un-inventaire": ["stock négatif", "compter le stock"],
  "creer-une-fiche-technique": [
    "fiche technique mauvais coût",
    "kg au lieu de g",
    "prix faux dans la fiche",
    "ratio matière trop haut",
    "mon plat est trop cher à faire",
    "combien coûte ce plat",
    "combien me coute un plat",
    "calculer la marge d'un burger",
  ],
  "simuler-un-changement-de-prix": ["que se passe-t-il si j'augmente mes prix"],
  "garder-un-plat-temoin": ["plat témoin", "combien de jours garder un plat témoin"],
  "voir-les-soldes-de-conges": ["qui a pris ses congés", "les congés de l'été"],
  "traiter-une-facture-en-double": ["facture en double", "la facture est en double", "j'ai payé deux fois metro"],
  "photographier-les-etiquettes": ["tracer une viande"],
  "changer-le-prix-dun-plat": ["changer le prix de la carte"],
  "voir-ses-depenses-par-fournisseur": ["quel produit me coûte le plus cher", "combien j'ai dépensé chez metro"],
  "preparer-la-mise-en-place": ["la liste de mise en place d'hier"],
  "suivre-les-dates-limites": ["quels produits vont périmer"],
  "poser-le-qr-des-allergenes": ["le qr code pour les allergènes"],
  "compter-en-scannant": ["la réserve est sombre le scan ne marche pas"],
  "remettre-ses-donnees-a-un-salarie": ["une salariée veut toutes ses données"],
  "changer-la-fiche-dun-fournisseur": ["le fournisseur a changé de mail"],
  "imprimer-ou-envoyer-une-page": ["imprimer depuis l'appli"],
  "vider-ses-notifications": ["effacer toutes les notifications"],
  "repondre-a-un-client-allergique": [
    "client allergique aux arachides",
    "il y a du gluten dedans ?",
    "plat sans gluten",
  ],
  "tamponner-une-carte-de-fidelite": [
    "ajouter un tampon",
    "scanner la carte du client",
    "tamponner la carte",
    "remettre la recompense",
  ],
  "retirer-sa-page-publique": ["enlever ma page publique", "remettre ma page en ligne"],
  "montrer-les-allergenes": ["un produit à vérifier dans les allergènes", "menu allergenes"],
  "savoir-si-je-gagne-de-largent": ["combien je peux me payer", "est ce que je gagne des sous", "bénéfice du mois"],
  "demander-un-chiffre": [
    "quel plat est en baisse",
    "comparer deux périodes",
    "qu'est-ce qui se vend le mieux le soir",
    "combien je perds si je ferme une semaine",
    "quel jour me rapporte le plus",
    "quel jour férié marche le mieux",
    "combien de jours de trésorerie",
    "est-ce que je suis en règle",
    "combien de temps je peux tenir sans vendre",
    "combien je paie de loyer par an",
    "quel restaurant gagne le plus",
    "chiffre d'affaire d'hier",
    "combien j'ai vendu",
    "chiffre du mois",
  ],
  "ajouter-une-charge-fixe": ["mon loyer", "electricité"],
  "suivre-la-tresorerie": [
    "être prévenu si le solde passe sous le seuil",
    "prévenir trésorerie basse",
    "découvert",
    "l'argent sur le compte en banque",
  ],
  "relier-pennylane": ["relier ma banque"],
  "prevoir-la-tva": ["déclarer la tva", "tva"],
  "relier-la-caisse": ["la caisse n'envoie plus", "relier ma caisse"],
  "importer-les-ventes": ["ventes manquantes", "importer z de caisse"],
  "publier-sur-instagram": [
    "faire une publication pour la st valentin",
    "hashtags",
    "programmer un post",
    "poster sur instagram",
    "poster une photo sur insta",
  ],
  "repondre-a-un-groupe": [
    "groupe à valider",
    "devis pour un groupe",
    "acompte d'un groupe",
    "privatiser la salle",
    "anniversaire 30 personnes",
  ],
  "imprimer-laffichage-obligatoire": ["affiche licence alcool", "interdit de fumer"],
  "creer-les-fiches-de-poste": ["fiche de poste serveur"],
  "fixer-lobjectif-du-mois": ["objectif du mois"],
  "trouver-un-numero-utile": ["ajouter un prestataire", "contact supprimé par erreur", "numero du plombier"],
  "faire-une-facture-client": ["faire une facture pour une entreprise"],
  "changer-son-mot-de-passe": ["mot de passe oublié", "j'arrive pas a me connecter"],
  "ajouter-un-restaurant": ["ouvrir un deuxieme restaurant"],
  "demander-de-laide": ["contacter altair", "le site est lent", "ca marche pas", "parler a quelqu'un"],
  "bien-demarrer": ["comment ça marche", "par ou commencer"],
  "installer-les-applications": ["changer de téléphone", "j'ai changé de téléphone", "installer sur ipad"],
  "travailler-sans-wifi": ["bloqué sans réseau", "wifi coupé", "pas internet en cuisine", "plus d'internet"],
};

describe("aide : questions tapées en plein service", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each(Object.entries(QUESTIONS).flatMap(([slug, list]) => list.map((q) => [q, slug] as const)))(
    "« %s »",
    (q, slug) => {
      expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug);
    },
  );
  // Un test par faute : les 270 titres d'un coup prenaient trop de temps sur une machine de contrôle chargée.
  it.each<[string, (w: string, i: number) => string]>([
    ["oubliée", (w, i) => w.slice(0, i) + w.slice(i + 1)],
    ["inversée", (w, i) => w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)],
    ["doublée", (w, i) => w.slice(0, i) + w[i] + w.slice(i)],
  ])(
    "une lettre %s dans le titre : le guide reste dans les trois premiers",
    (_, wrong) => {
      const lost = manager
        .map((g) => {
          const long = g.title.split(" ").reduce((x, y) => (y.length > x.length ? y : x));
          return { g, q: g.title.replace(long, wrong(long, Math.floor(long.length / 2))) };
        })
        .filter(({ g, q }) => !searchHelp(q, manager, 3).guides.includes(g))
        .map(({ q }) => q);
      expect(lost).toEqual([]);
      // Trois recherches par guide : 12 à 23 s sur la CI avec la couverture, selon la machine (limite commune : 20 s).
    },
    60_000,
  );
  it("« cmbien je dois » est lu « combien je dois »", () => {
    expect(searchHelp("cmbien je dois", manager).guides[0]?.slug).toBe("voir-les-factures-a-payer");
  });
  it("pas de SMS dans ALTAIR : dit franchement", () => {
    expect(searchHelp("sms aux clients", manager).missing).toMatch(/SMS/);
  });
  it.each([
    ["annuler ma demande d'acompte", "annuler-mon-acompte"],
    ["j'ai envoyé la mauvaise photo", "retirer-un-document-envoye"],
    ["retirer mon document", "retirer-un-document-envoye"],
    ["je me suis trompé de montant acompte", "annuler-mon-acompte"],
    ["mauvaise photo transport", "envoyer-mon-justificatif-de-transport"],
    ["pointer depuis mon telephone", "pointer-avec-mon-telephone"],
    ["je ne reçois pas le code pour signer", "signer-avec-un-code-recu-par-e-mail"],
    ["position introuvable", "pointer-avec-mon-telephone"],
    ["je travaille pour deux restaurants", "passer-a-mon-autre-employeur"],
    ["changer de société dans mon espace", "passer-a-mon-autre-employeur"],
    ["deux employeurs même compte", "passer-a-mon-autre-employeur"],
    ["période d'essai", "voir-mon-contrat"],
    ["date de fin de contrat", "voir-mon-contrat"],
    ["je me suis marié", "changer-mes-coordonnees"],
    ["scanner la borne", "pointer-avec-mon-telephone"],
    ["pointer sans réseau", "pointer-avec-mon-telephone"],
    ["oublié de pointer", "prevenir-dun-retard"],
    ["deces dans la famille", "demander-une-absence"],
    ["je peux pas travailler samedi", "donner-mes-disponibilites"],
    ["combien je gagne", "trouver-ma-fiche-de-paie"],
    ["attestation employeur", "faire-mon-attestation-employeur"],
    ["certificat de travail", "faire-mon-attestation-employeur"],
    ["titre de sejour", "envoyer-un-papier-a-mon-responsable"],
    ["qui travaille avec moi demain", "voir-qui-travaille-avec-moi"],
    ["qcm", "repondre-au-qcm"],
    ["deconnexion", "me-deconnecter"],
    ["je n'ai plus d'abonnement navigo", "arreter-mon-abonnement-de-transport"],
    ["nouveau navigo", "envoyer-mon-justificatif-de-transport"],
    ["enregistrer ma signature", "enregistrer-ma-signature"],
    ["signer mon contrat", "signer-un-document"],
    ["quelle convention collective on a", "lire-laffichage-du-restaurant"],
    // Tours 72 à 74.
    ["mettre le planning dans l'agenda de mon téléphone", "mettre-mon-planning-dans-mon-agenda"],
    ["on m'a volé mon téléphone", "deconnecter-mon-telephone-perdu"],
    ["je vais être papa", "demander-une-absence"],
    ["je veux deux semaines en août", "demander-une-absence"],
    ["on m'a changé mes horaires sans me prévenir", "voir-mon-planning"],
    ["justificatif de domicile", "envoyer-un-papier-a-mon-responsable"],
  ])("salarié : « %s »", (q, slug) => {
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).guides[0]?.slug).toBe(slug);
  });
  it("texte trop petit, harcèlement : une vraie réponse", () => {
    expect(searchHelp("texte trop petit", manager).missing).toMatch(/réglages du téléphone/);
    expect(searchHelp("pause", SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toMatch(/20 minutes/);
    expect(searchHelp("harcelement", SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toMatch(/inspection du travail/);
  });

  it("ce qu'ALTAIR ne fait pas : la bonne réponse, et seulement pour cette question (tour 34)", () => {
    const missing = (q: string) => searchHelp(q, manager).missing;
    expect(missing("altair en anglais")).toMatch(/navigateur peut traduire/);
    expect(missing("mon équipe parle bengali")).toMatch(/navigateur peut traduire/);
    expect(missing("répondre à un avis en anglais")).toBeNull();
    expect(missing("accepter les tickets restaurant")).toMatch(/Référencement/);
    expect(missing("combien coûte altair")).toMatch(/Écrire à ALTAIR/);
    expect(missing("combien coûte une bouteille")).toBeNull();
  });
  it("appli PLANNING, tour 48 : photo de profil, changement de shift, et l'équipe selon l'accès", () => {
    const ask = (q: string, team: boolean) => {
      const h = salarieHelp(team);
      return searchHelp(q, h.guides, 4, h.answers);
    };
    expect(ask("photo de profil", false).guides[0]?.slug).toBe("changer-ma-photo-de-profil");
    expect(ask("changer de shift", true).missing).toMatch(/votre responsable/);
    expect(ask("qui travaille demain", true).guides[0]?.slug).toBe("voir-qui-travaille-avec-moi");
    expect(ask("qui travaille demain", false).missing).toMatch(/seulement vos horaires/);
    expect(ask("qui travaille demain", false).guides).toEqual([]);
  });

  it("tour 73 : un salarié qui part, se plaint ou demande un droit a une réponse, pas un guide à côté", () => {
    const ask = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);
    expect(ask("je démissionne").missing).toMatch(/démission/);
    expect(ask("je démissionne").guides).toEqual([]);
    expect(ask("j'arrête le mois prochain").missing).toMatch(/démission/);
    expect(ask("mon chef me parle mal").missing).toMatch(/inspection du travail/);
    expect(ask("j'ai travaillé le 1er mai").missing).toMatch(/payé double/);
    expect(ask("est-ce que je travaille le 1er mai").guides[0]?.slug).toBe("voir-mon-planning");
    expect(ask("solde de tout compte").missing).toMatch(/fin du contrat/);
    expect(ask("qui voit mes données").missing).toMatch(/jamais votre salaire/);
    expect(ask("i want to see my schedule").missing).toMatch(/Translate/);
    expect(ask("mon nom n'est pas sur la borne").missing).toMatch(/responsable/);
  });
  it("tour 73 : gérant, majorations, URSSAF et retour en arrière", () => {
    const ask = (q: string) => searchHelp(q, manager);
    expect(ask("le 1er mai est payé double").guides[0]?.slug).toBe("envoyer-la-paie-a-la-comptable");
    expect(ask("on est ouvert le 1er mai").guides[0]?.slug).toBe("indiquer-les-jours-fermes");
    expect(ask("urssaf ce mois ci combien").missing).toMatch(/urssaf\.fr/);
    expect(ask("cotisations urssaf à payer").guides[0]?.slug).toBe("noter-une-depense-a-venir");
    expect(ask("annuler ce que je viens de faire").missing).toMatch(/dernière action/);
    expect(ask("coupure de courant cette nuit").guides[0]?.slug).toBe("reagir-apres-une-coupure-de-froid");
    expect(ask("copier la semaine dernière").guides[0]?.slug).toBe("faire-le-planning");
  });

  it("tours 75 à 77 : caisse, sinistre, déchets, caméras, SMIC et note d'hygiène", () => {
    const ask = (q: string) => searchHelp(q, manager);
    expect(ask("fond de caisse").missing).toMatch(/logiciel de caisse/);
    expect(ask("la caisse ne remonte plus les ventes").missing).toBeNull();
    expect(ask("le terminal de carte bleue est en panne").guides[0]?.slug).toBe("signaler-une-panne");
    expect(ask("dégât des eaux").missing).toMatch(/assurance/);
    expect(ask("incendie dans la cuisine").missing).toMatch(/18/);
    expect(ask("tri des déchets").missing).toMatch(/2024/);
    expect(ask("caméras de surveillance").missing).toMatch(/préfecture/);
    expect(ask("faire un tiktok").missing).toMatch(/Instagram/);
    expect(ask("imprimer mes affiches obligatoires").missing).toBeNull();
    expect(ask("salaire minimum serveur").guides[0]?.slug).toBe("payer-au-minimum-legal");
    expect(ask("note alim confiance").guides[0]?.slug).toBe("lire-ses-controles-officiels");
    expect(
      ask("mon restaurant n'apparait pas sur google maps")
        .guides.slice(0, 2)
        .map((g) => g.slug),
    ).toContain("verifier-ses-infos-en-ligne");
  });
});
