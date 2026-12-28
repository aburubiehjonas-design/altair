import { describe, expect, it, vi } from "vitest";
import { PHRASE_SLUGS } from "@/lib/help/guide-phrases";
import { knownRule } from "@/lib/help/regle-connue";
import { senseOf } from "@/lib/help/sense";
import {
  GLOSSARY,
  SALARIE_ANSWERS,
  SALARIE_GUIDES,
  foundText,
  ownGuide,
  guidesFor,
  searchHelp,
  searchTerms,
} from "@/lib/help";

/**
 * Tour 39 de l'audit 360° (chantier 17) : questions écrites sans regarder les guides, comme on les dicte au téléphone.
 * Le bon guide sortait en premier 57 fois sur 100. Une question d'ici qui change de réponse se regarde à la main.
 */
const GERANT: Record<string, string[]> = {
  "retirer-une-reponse-de-google": ["j'ai mal répondu à un client sur google et c'est en ligne"],
  "retirer-le-bouton-reserver-de-google": ["on ne veut plus de réservation par google"],
  "mettre-un-commentaire-de-cote": ["ne plus voir un commentaire facebook qui dit rien"],
  "publier-une-actualite-google": ["mettre une image avec mon annonce google"],
  "completer-le-cout-dun-plat": ["le coût du plat ne s'affiche plus"],
  "publier-une-photo-deja-la": ["publier une photo que j'ai déjà"],
  "dire-quand-un-fournisseur-livre": ["mon fournisseur livre aujourd'hui même"],
  "choisir-son-prenom-sur-la-tablette": [
    "la tablette est restée au nom d'un collègue",
    "je me suis trompé de prénom sur la tablette",
  ],
  "scanner-un-carton-fournisseur": ["scanner le code-barres d'un carton"],
  "reprendre-une-ancienne-actualite": ["republier une ancienne actualité google"],
  "reagir-apres-une-coupure-de-froid": ["le congélateur est tombé en panne cette nuit"],
  "annuler-une-perte": ["annuler une perte notée par erreur"],
  "annuler-un-repas-du-personnel": ["annuler un repas du personnel"],
  "changer-la-regle-de-fidelite": ["changer la récompense de la carte de fidélité", "arrêter la carte de fidélité"],
  "changer-un-horaire-type": ["supprimer un modèle d'horaires"],
  "archiver-un-papier-du-restaurant": ["supprimer un document de l'entreprise"],
  "donner-les-ventes-au-comptable": ["mon comptable veut les ventes du mois"],
  "voir-les-heures-qui-marchent": ["je veux payer moins de personnel le lundi"],
  "prendre-un-stagiaire": ["j'ai une élève de l'école hôtelière qui vient en janvier"],
  "simuler-un-deuxieme-restaurant": ["est-ce que je peux me payer un deuxième resto"],
  "viser-un-benefice": ["combien vendre en plus pour gagner deux mille euros"],
  "voir-ce-qua-donne-un-email": ["mon mail aux clients a servi à quelque chose"],
  "choisir-son-imprimante-detiquettes": ["l'étiquette sort toute petite"],
  "changer-une-recette": ["changer le nom d'un plat"],
  "copier-une-recette": ["faire une version végétarienne d'un plat"],
  "planifier-une-coupure": ["il finit à 15h et reprend à 18h30", "mon serveur fait midi et soir comment je le mets"],
  "mettre-les-memes-horaires-plusieurs-jours": [
    "mettre les mêmes heures du mardi au samedi",
    "recopier l'horaire sur les autres jours",
  ],
  "prevoir-les-ventes-de-la-semaine": ["noter le chiffre prévu dans le planning"],
  "ajouter-un-risque-au-duerp": ["j'ai acheté une trancheuse faut-il changer le duerp"],
  "supprimer-un-brouillon-de-commande": ["j'ai commencé une commande et je n'en veux plus"],
  "accepter-un-avoir-incomplet": ["le fournisseur m'a remboursé que la moitié"],
  "changer-la-famille-de-plusieurs-fournisseurs": ["classer mes fournisseurs par type"],
  "reverifier-les-allergenes-dun-produit": ["pourquoi la case allergènes s'est décochée"],
  "valider-la-reponse-a-un-rappel": ["mon équipe a jeté le produit rappelé je valide où"],
  "annuler-un-controle-de-livraison": ["supprimer un contrôle de réception"],
  "annuler-un-import-de-ventes": ["je me suis trompé de fichier de ventes"],
  "arreter-une-commission": ["deliveroo a changé son pourcentage"],
  "reserver-un-jour-complet-ou-ferme": ["je veux prendre une table alors que c'est complet"],
  "inscrire-le-restaurant-sur-les-annuaires": ["sur quels sites inscrire mon restaurant"],
  "chercher-un-avis": ["un avis qui parle des frites"],
  "mettre-une-photo-sur-la-fiche-google": ["envoyer une photo de plat sur google", "changer la photo google"],
  "voir-ses-abonnements": ["combien je paie d'abonnements chaque mois"],
  "annuler-une-commande-groupee": ["je veux arrêter la commande groupée"],
  "annuler-une-liste-de-controle-remplie": ["la checklist de ce matin est fausse"],
  "accueillir-une-recrue-en-cuisine": ["nouveau commis lundi qu'est ce qu'il doit signer pour l'hygiène"],
  "ajouter-une-facture-dentretien": ["ranger la facture du monsieur de la hotte"],
  "donner-une-carte-de-fidelite-a-un-client": ["inscrire un habitué à la fidélité"],
  "refaire-le-code-dune-tablette": ["la tablette dit que le code est expiré"],
  "envoyer-sa-publication-xiaohongshu": ["je dois faire quoi pour la publication chinoise ce soir"],
  "ranger-ses-plats-par-categorie": ["je veux mettre les cocktails avant les desserts dans mes fiches"],
  "remplir-les-mentions-employeur": ["c'est où le numéro de cotisant", "qui signe les contrats chez nous"],
  "ecrire-son-numero-client": ["mon grossiste me demande mon code client"],
  "reporter-les-heures-pointees": ["les heures badgées sont pas dans le planning"],
  "repondre-a-un-commentaire-xiaohongshu": ["une cliente écrit en mandarin"],
  "noter-les-vues-xiaohongshu": ["noter les likes xiaohongshu"],
  "retrouver-un-document-dun-salarie": ["retrouver le contrat signé de sofia"],
  "creer-une-liste-de-controle": ["ajouter relever les poubelles à la checklist du soir"],
  "voir-ce-que-rapporte-un-plat": ["quel plat me rapporte le plus"],
  "verrouiller-le-mois-de-paie": ["le mois est verrouillé je peux plus modifier"],
  "faire-signer-le-technicien-nuisibles": ["le dératiseur doit signer où"],
  "travailler-un-jour-note-ferme": ["l'application hygiène dit qu'on est fermé"],
  "mettre-son-logo-sur-la-carte-davis": ["mettre notre logo sur le chevalet"],
  "commander-pour-plusieurs-restaurants": ["la commande groupée n'est pas partie"],
  "relier-les-ventes-aux-fiches": ["le café n'est pas un plat dans mes ventes"],
  "appeler-le-depanneur": ["c'est qui le dépanneur de la hotte"],
  "verifier-les-durees-de-travail": ["il fait 45 heures cette semaine c'est légal"],
  "annuler-une-facture-dachat": ["la facture n'est pas au bon restaurant"],
  "transmettre-un-avis": ["à qui est attribué cet avis"],
  "classer-la-banque-toute-seule": ["règles courantes banque"],
  "importer-un-releve-de-banque": ["le solde de la banque ne tombe pas juste", "il manque un relevé"],
  "recevoir-une-livraison": [
    "le boucher est passé ce matin",
    "le maraicher a livré trop de salades",
    "la camionnette de poisson est en retard",
  ],
  "controler-une-livraison": ["le poisson sent mauvais a la livraison", "les cagettes sont abimées"],
  "reclamer-un-ecart-au-fournisseur": [
    "il manque deux cartons dans la livraison",
    "le fournisseur m'a facturé trop cher",
  ],
  "voir-les-hausses-de-prix": ["le prix du beurre a encore augmenté", "le prix du saumon a doublé"],
  "creer-une-fiche-technique": [
    "combien me coute un burger",
    "recette du jour",
    "nouvelle recette de tiramisu",
    "combien de portions avec 10 kilos",
    "la recette de la mousse au chocolat",
  ],
  "trouver-son-prix-de-vente": ["a combien je vends mon entrecote"],
  "voir-qui-travaille": [
    "qui travaille dimanche",
    "qui est de service ce soir",
    "qui est là ce soir",
    "on est combien demain soir",
  ],
  "changer-le-prix-dun-plat": ["changer le prix de la pizza", "changer le prix d'un plat"],
  "declarer-une-perte": [
    "jai jeté des tomates",
    "casse de verres",
    "un plat est tombé par terre",
    "on a renversé la soupe",
    "bouteille cassée au bar",
  ],
  "regler-les-seuils-de-stock": ["j'ai plus de coca comment savoir avant"],
  "programmer-une-commande-habituelle": ["je commande toujours la meme chose le lundi"],
  "noter-un-repas-du-personnel": ["le serveur a mangé a midi"],
  "verifier-que-la-commande-est-partie": ["la commande n'est jamais arrivée"],
  "annuler-une-commande": ["je me suis trompé dans la commande"],
  "signaler-une-panne": [
    "le frigo est en panne",
    "le lave vaisselle fuit",
    "la porte ne ferme plus",
    "qui appeler pour la climatisation",
    "le four chauffe plus",
    "la hotte fait du bruit",
    "les toilettes sont bouchées",
    "plus de courant dans la cuisine",
    "congélateur qui dégivre",
    "le micro onde est mort",
    "plus d'eau chaude",
  ],
  "relever-les-temperatures": ["la chambre froide affiche 9 degrés", "on a oublié de relever les températures hier"],
  "traiter-une-action-corrective": [
    "comment clore un écart",
    "le frigo est trop chaud que faire",
    "il fait 12 degres dans le frigo",
  ],
  "trouver-un-numero-utile": ["numéro du plombier"],
  "suivre-une-panne": ["le réparateur est passé"],
  "preparer-un-controle-dhygiene": [
    "l'inspecteur est devant la porte",
    "la ddpp arrive",
    "contrôle sanitaire demain",
    "les services vétérinaires sont là",
  ],
  "suivre-les-nuisibles": ["j'ai trouvé une souris", "cafard en cuisine", "des rats dans la cave"],
  "declarer-une-intoxication": ["un client a vomi", "une cliente dit qu'elle a été malade apres le repas"],
  "controler-lhuile-de-friture": ["l'huile est noire", "changer l'huile de la friteuse"],
  "regler-les-durees-de-conservation": ["combien de temps garder une sauce", "emballer sous vide combien de jours"],
  "imprimer-une-etiquette-dlc": [
    "date limite sur un bac gastro",
    "imprimer des etiquettes",
    "quelle date je mets sur la boite",
  ],
  "verifier-les-rappels-de-produits": ["viande hachée rappelée par carrefour", "rappel conso"],
  "ajouter-une-personne-au-haccp": ["le nouveau n'est pas dans la liste de la tablette"],
  "relier-une-tablette": [
    "la tablette est cassée j'en ai une neuve",
    "la tablette de cuisine demande un code",
    "mon code ne marche plus",
  ],
  "indiquer-les-jours-fermes": ["on ferme exceptionnellement jeudi", "on ferme en aout", "on est fermés le lundi"],
  "changer-ses-horaires-google": ["je change mes horaires d'ouverture", "changer mon numéro de téléphone sur google"],
  "poser-une-absence": [
    "mon serveur ne vient pas ce soir",
    "ma serveuse est en arret",
    "ma cheffe est enceinte",
    "pas venu sans prévenir",
    "elle rentre de congé maternité",
    "ma plongeuse est malade",
  ],
  "traiter-un-acompte": ["le commis demande une avance", "il veut son argent avant la fin du mois"],
  "envoyer-la-dpae": [
    "ma dpae a été refusée",
    "l'urssaf n'a pas répondu à ma déclaration",
    "declarer un nouveau cuisinier a l'urssaf",
  ],
  "ajouter-un-salarie": [
    "jai embauché quelqu'un",
    "il commence demain matin",
    "un extra pour samedi soir",
    "embaucher un apprenti de 17 ans",
    "nouvelle serveuse lundi",
  ],
  "faire-un-avenant": [
    "l'apprenti a eu 21 ans",
    "passer un cdd en cdi",
    "augmenter un cuisinier",
    "il passe a 39 heures",
    "augmentation de salaire",
    "smic qui augmente",
  ],
  "enregistrer-un-depart": [
    "il a démissionné",
    "je veux virer quelqu'un",
    "mon plongeur part vendredi",
    "fin de contrat saisonnier",
    "solde de tout compte",
  ],
  "faire-un-avertissement": ["il arrive toujours en retard"],
  "corriger-un-pointage": [
    "il a oublié de badger",
    "les heures de la semaine sont fausses",
    "combien d'heures a fait karim",
    "yanis a oublié de pointer en partant",
  ],
  "comprendre-un-ecart-avec-la-caisse": [
    "les ventes affichées sont fausses",
    "le chiffre ne correspond pas à ma caisse",
    "j'ai fait 2300 euros hier pourquoi altair dit moins",
    "il manque des ventes",
  ],
  "renvoyer-une-newsletter-pas-partie": ["ma newsletter n'est pas partie"],
  "noter-un-equipement-rendu": ["il a rendu ses chaussures"],
  "prendre-rendez-vous-pour-un-entretien": ["le technicien passe mardi pour la hotte"],
  "garder-des-places-pour-un-groupe": ["j'ai un groupe et on vend encore les tables en ligne"],
  "suivre-les-heures-dun-etudiant-etranger": ["combien d'heures pour un étudiant étranger"],
  "retirer-un-plat-de-la-carte": ["il n'y a plus de dorade ce soir"],
  "remplacer-la-cle-pennylane": ["ma clé pennylane a expiré"],
  "deconnecter-pennylane": ["enlever pennylane"],
  "regler-les-heures-du-midi-et-du-soir": ["chiffre du midi"],
  "mettre-le-lien-pour-reserver-sur-instagram": ["je veux mettre un lien réserver dans ma bio"],
  "supprimer-des-fournisseurs": ["j'ai deux fois le même fournisseur", "supprimer plusieurs fournisseurs"],
  "rendre-les-jours-feries-travailles": [
    "est ce que je dois payer le 1er mai",
    "il a travaillé un jour férié",
    "combien de fériés je lui dois",
  ],
  "envoyer-la-paie-a-la-comptable": [
    "envoyer les heures au comptable",
    "la comptable attend les variables",
    "virement des salaires",
  ],
  "saisir-une-prime": ["prime de noël"],
  "convertir-les-heures-sup-en-repos": ["heures supplementaires recuperees"],
  "corriger-un-solde-de-conges": ["il reste combien de jours de congé a sarah"],
  "publier-le-planning": ["le planning de la semaine prochaine n'est pas parti"],
  "faire-le-planning": [
    "recopier la semaine d'avant",
    "deux salariés veulent le meme weekend",
    "planning de noel",
    "ajouter un shift",
    "changer l'horaire de paul",
  ],
  "imprimer-le-planning": ["afficher le planning en cuisine"],
  "installer-la-pointeuse": ["la pointeuse ne marche plus"],
  "suivre-un-titre-de-sejour": ["salarié sans papiers", "carte de séjour bientôt finie"],
  "suivre-les-visites-medicales": ["visite du medecin du travail"],
  "tenir-le-registre-de-securite": ["mon extincteur est périmé", "exercice incendie"],
  "declarer-un-accident-du-travail": [
    "accident de travail",
    "un salarié s'est coupé",
    "brulure en cuisine",
    "un salarié est en arrêt après une chute",
  ],
  "mettre-la-tva-des-produits": ["des produits sans tva", "quelle tva pour les sodas"],
  "noter-une-saisie-sur-salaire": ["huissier salaire"],
  "savoir-si-je-peux-embaucher": ["est-ce que je peux embaucher", "est ce que je peux prendre quelqu'un en plus"],
  "savoir-si-je-gagne-de-largent": [
    "est-ce que je gagne plus que l'an dernier",
    "est ce que je suis rentable",
    "est ce que je perds de l'argent",
    "est ce que mes charges sont trop hautes",
    "mois de novembre catastrophique",
    "impot sur les societes",
  ],
  "completer-une-donnee-manquante": [
    "pourquoi mon bénéfice est vide",
    "pourquoi il est écrit donnée manquante",
    "le chiffre est faux",
  ],
  "demander-un-chiffre": [
    "je veux voir hier",
    "mon chiffre d'affaires d'hier",
    "combien j'ai fait ce mois ci",
    "combien j'ai gagné hier",
    "comparer juillet et aout",
    "chiffre du mois dernier",
  ],
  "reparer-une-connexion": ["les ventes de la caisse ne remontent pas"],
  "relier-la-caisse": ["le z de caisse"],
  "arreter-une-charge-fixe": ["mon loyer a changé"],
  "ajouter-une-charge-fixe": ["j'ai une nouvelle assurance", "payer edf", "abonnement téléphone"],
  "voir-les-factures-a-payer": [
    "je dois de l'argent à qui",
    "combien je dois a metro",
    "echeance facture demain",
    "retard de paiement fournisseur",
  ],
  "saisir-une-facture-a-la-main": ["facture papier du marché", "le ticket de caisse du marché"],
  "deposer-une-facture": ["prendre une facture en photo", "ma comptable veut les factures"],
  "suivre-la-tresorerie": ["combien il me reste en banque", "la banque ne se met pas à jour"],
  "prevoir-la-tva": ["la tva du mois"],
  "faire-un-dossier-pour-la-banque": ["la banque me demande un prévisionnel"],
  "faire-une-facture-client": ["envoyer la facture au client par mail", "un client demande une facture"],
  "suivre-les-factures-client": ["une societe ne m'a pas reglé", "relance impayé"],
  "repondre-a-un-avis": [
    "j'ai eu un avis une étoile",
    "repondre a un client mécontent",
    "remercier un client pour son avis",
  ],
  "signaler-un-avis-faux": ["retirer un avis méchant", "quelqu'un ment dans un avis"],
  "choisir-ses-mots-cles": ["le restaurant n'apparait pas sur google"],
  "changer-la-fiche-du-restaurant": ["le nom sur google est faux", "changer le nom du restaurant"],
  "publier-sur-instagram": ["poster la photo du plat du jour", "menu de noël sur facebook", "faire une story"],
  "obtenir-plus-davis": ["comment avoir plus de clients", "qr code sur les tables pour les avis"],
  "changer-ou-annuler-une-reservation": [
    "le client n'est jamais venu à sa table",
    "un client veut annuler sa table",
    "le client n'est pas venu",
    "décaler une réservation",
    "annuler la reservation de 20h",
  ],
  "repondre-a-un-groupe": [
    "on est 12 samedi soir",
    "privatisation",
    "repas d'entreprise de 40 personnes",
    "acompte pour un groupe",
  ],
  "fermer-les-reservations-un-jour": ["j'ai fermé dans haccp mais les gens réservent encore", "complet samedi"],
  "lancer-une-carte-de-fidelite": ["offrir un café au dixième passage"],
  "noter-un-refus-de-messages": ["un client veut plus recevoir mes mails"],
  "ranger-les-papiers-du-restaurant": [
    "scanner un contrat",
    "ou est mon kbis",
    "licence 4",
    "retrouver le bail",
    "attestation d'assurance",
    "assurance du local périmée",
    "trouver le contrat d'assurance",
  ],
  "modifier-un-pdf": ["mettre deux pdf ensemble", "menu en pdf a corriger"],
  "alleger-un-pdf": ["pdf trop lourd"],
  "signer-un-pdf": ["signer un document pdf"],
  "preparer-un-controle": ["la commission de securité passe"],
  "imprimer-laffichage-obligatoire": [
    "imprimer toutes les affiches d'un coup",
    "affiche interdiction de fumer",
    "affiche salaire égal",
  ],
  "inviter-un-collegue": [
    "donner le compte a ma femme",
    "mon associé veut voir les chiffres",
    "donner acces a mon comptable",
    "ma fille m'aide elle peut avoir un compte",
  ],
  "retirer-un-acces": ["mon ancien gérant voit encore tout"],
  "deconnecter-un-appareil-perdu": ["j'ai perdu mon portable", "on m'a volé la tablette"],
  "changer-son-mot-de-passe": ["j'arrive plus a me connecter", "mdp oublié", "changer de mot de passe"],
  "choisir-ses-notifications": [
    "ça sonne tout le temps",
    "je recois trop de mails d'altair",
    "je recois rien sur mon telephone",
  ],
  "etre-au-calme-en-conge": ["je pars en vacances"],
  "ajouter-un-restaurant": ["j'ouvre un deuxième restaurant"],
  "transferer-la-direction": ["j'ai vendu mon restaurant"],
  "demander-de-laide": ["je veux parler a quelqu'un", "ça bug"],
  "comprendre-un-message-derreur": ["le bouton ne marche pas", "la page est blanche", "trop de messages rouges"],
  "retrouver-un-fichier-retire": ["je me suis trompé j'ai supprimé"],
  "savoir-qui-a-fait-un-changement": ["qui a effacé ça"],
  "bien-demarrer": ["j'y comprends rien"],
  "trouver-une-page": ["je suis perdu", "je trouve pas la page", "le menu a disparu"],
  "compter-les-commissions": [
    "où je mets la commission de just eat",
    "uber eats me prend combien",
    "commission deliveroo",
  ],
  "comparer-les-prix": ["quel fournisseur est le moins cher pour l'huile"],
  "ajouter-un-fournisseur": ["nouveau grossiste"],
  "archiver-un-fournisseur": ["changer de fournisseur de pain", "mon fournisseur a fait faillite"],
  "faire-un-inventaire": [
    "compter les bouteilles à la fin du mois",
    "combien il me reste de vin",
    "combien vaut mon stock",
  ],
  "repondre-a-un-client-allergique": ["un client demande s'il y a du gluten"],
  "prevoir-lentretien-dun-equipement": [
    "quand faire réviser la chaudière",
    "contrat d'entretien ascenseur",
    "le ramoneur vient quand",
  ],
  "cocher-le-nettoyage": [
    "nettoyage de la hotte",
    "j'ai fini le ménage",
    "nettoyer le sol tous les soirs",
    "fiche de nettoyage",
  ],
  "changer-le-plan-de-nettoyage": ["qui doit nettoyer les frigos"],
  "suivre-un-refroidissement": ["j'ai cuit une blanquette je la refroidis"],
  "decongeler-un-produit": ["sortir la viande du congélateur", "steak haché decongelé"],
  "verifier-un-thermometre": ["le thermometre donne n'importe quoi"],
  "repondre-a-une-absence": ["refuser des vacances", "il demande trois semaines en aout"],
  "voir-le-cout-de-lequipe": ["combien coûte vraiment une heure de travail", "combien me coute mon personnel"],
  "faire-signer-un-contrat": ["faire un contrat"],
  "relancer-une-signature": ["le salarié n'a pas signé son contrat", "renvoyer le contrat a signer"],
  "distribuer-les-bulletins": [
    "j'ai déposé les bulletins mais personne ne les voit",
    "donner la fiche de paie",
    "bulletin pas reçu par le salarié",
  ],
  "controler-les-bulletins": ["la fiche de paie est fausse"],
  "donner-un-acces-a-un-salarie": [
    "le salarié n'a pas reçu son lien pour se connecter",
    "le salarié ne voit pas son planning",
    "mon employé n'a pas acces a l'appli",
  ],
  "suivre-les-navigo": ["remboursement carte navigo"],
  "preparer-un-controle-urssaf": ["inspection du travail demain", "registre du personnel pour un contrôle"],
  "suivre-la-bande-dheures": ["heures en trop de la semaine"],
  "voir-ses-emprunts": ["mon prêt se termine quand", "remboursement du prêt"],
  "simuler-un-changement-de-prix": ["augmenter ma carte de 5%"],
  "importer-les-ventes": ["importer les ventes de l'année dernière"],
  "voir-les-ventes-par-serveur": ["quel serveur vend le mieux"],
  "envoyer-une-newsletter": ["mail pour annoncer la saint valentin", "envoyer une promo"],
  "completer-une-fiche-client": ["anniversaire d'un client"],
  "cacher-un-nom-dans-un-pdf": ["cacher mon numero de compte sur un document"],
  "faire-le-duerp": ["document unique"],
  "changer-son-e-mail-de-connexion": ["changer mon adresse mail"],
  "renvoyer-une-invitation": ["le collegue n'a pas recu l'invitation"],
  "changer-les-acces-dun-collegue": ["empecher la serveuse de voir les salaires"],
  "demander-un-acces": ["page refusée"],
  "installer-les-applications": ["installer altair sur mon iphone"],
  "travailler-sans-wifi": ["plus de reseau a la cave"],
  "changer-de-restaurant-affiche": ["voir mon autre restaurant"],
  "telecharger-ses-donnees": ["recuperer toutes mes données"],
  "passer-une-commande": ["j'ai plus de farine", "commander du vin pour demain", "commander les serviettes en papier"],
  "importer-une-mercuriale": ["le catalogue du fournisseur a changé"],
  "comprendre-un-stock-qui-ne-bouge-pas": ["stock de champagne faux"],
  "transferer-un-produit": ["prêter des chaises à mon autre resto"],
  "montrer-les-allergenes": [
    "est-ce qu'il y a du sésame dans le burger",
    "liste des allergènes pour la salle",
    "affiche allergènes",
  ],
  "ajouter-un-frigo": ["j'ai acheté un nouveau frigo"],
  "controler-un-plat-chaud": ["température du plat du jour au service"],
  "noter-un-prelevement-de-laboratoire": ["bactérie dans un plat le labo"],
  "retrouver-un-lot": ["numéro de lot du saumon"],
  "suivre-la-formation-hygiene": ["formation haccp de mon cuisinier"],
  "fixer-les-objectifs-du-planning": ["trop de personnel le mardi"],
  "retrouver-une-facture": ["chercher la facture du plombier", "j'ai perdu une facture"],
  "noter-une-depense-a-venir": ["cotisations urssaf à payer", "acheter un four neuf l'année prochaine"],
  "ajouter-des-photos": ["photo floue sur google"],
  "repondre-aux-commentaires": ["mauvais commentaire sur facebook"],
  "relancer-une-publication": ["publication pas partie"],
  "lire-ses-statistiques-instagram": ["combien d'abonnés"],
  "surveiller-son-budget-publicite": ["la pub me coûte trop cher", "arreter la pub facebook"],
  "analyser-sa-clientele": ["client qui vient souvent"],
  "effacer-les-donnees-dun-client": ["effacer mes informations client"],
  "numeroter-ou-marquer-un-pdf": ["mettre mon logo sur un pdf"],
  "retirer-des-pages-dun-pdf": ["supprimer une page d'un document"],
  "ajouter-les-photos-des-produits": ["où sont passées mes photos"],
  "personnaliser-laccueil": ["je veux moins de choses sur l'écran d'accueil"],
  "demander-un-avoir": ["le fournisseur a oublié les oeufs", "renvoyer une caisse de tomates au fournisseur"],
  "renouveler-une-periode-dessai": ["periode d'essai de sofia se termine"],
  "changer-les-infos-dun-salarie": ["rib du salarié changé"],
  "comparer-avec-le-comptable": ["le comptable dit que c'est pas pareil"],
  "fixer-lobjectif-du-mois": ["objectif de vente"],
  "comprendre-les-rappels-de-la-nuit": ["le telephone vibre la nuit"],
  "rapprocher-une-facture-de-la-banque": ["j'ai deja payé cette facture"],
  "changer-le-jour-dune-livraison": ["ma livraison a été repoussée à lundi", "le poissonnier ne passera que vendredi"],
  "creer-les-fiches-de-poste": ["faire signer sa fiche de poste au commis"],
  "fixer-un-budget-dachat": ["combien j'ai le droit de dépenser au bar par semaine"],
};

/** Tour 45 : deux séries avec les mots du métier, écrites avant les corrections. Plusieurs guides peuvent répondre. */
const METIER_45: [question: string, slugs: string][] = [
  ["mon pizzaiolo démissionne", "enregistrer-un-depart"],
  ["la sommelière est enceinte", "poser-une-absence"],
  ["un alternant arrive en septembre", "ajouter-un-salarie faire-signer-un-contrat"],
  ["mon sous-chef veut trois jours en février", "repondre-a-une-absence poser-une-absence"],
  ["le chef de rang est arrivé à 19h au lieu de 18h", "corriger-un-pointage faire-un-avertissement"],
  [
    "la réceptionniste a perdu son accès",
    "donner-un-acces-a-un-salarie renvoyer-une-invitation changer-les-acces-dun-collegue",
  ],
  ["mon pâtissier a insulté un collègue", "faire-un-avertissement"],
  ["le champagne a encore augmenté", "voir-les-hausses-de-prix negocier-un-prix comparer-les-prix"],
  ["combien me coûte une entrecôte frites", "creer-une-fiche-technique trouver-son-prix-de-vente"],
  [
    "je veux changer mon prix du tiramisu",
    "changer-le-prix-dun-plat trouver-son-prix-de-vente simuler-un-changement-de-prix creer-une-fiche-technique",
  ],
  ["combien de mojitos on a vendus", "demander-un-chiffre ranger-les-ventes-par-famille"],
  ["le cabillaud était à 8 degrés à la livraison", "controler-une-livraison"],
  ["jusqu'à quand garder un tiramisu", "regler-les-durees-de-conservation imprimer-une-etiquette-dlc"],
  ["les moules sentent mauvais", "controler-une-livraison declarer-une-perte traiter-une-action-corrective"],
  ["mettre une étiquette sur la bolognaise", "imprimer-une-etiquette-dlc"],
  ["faire refroidir le bouillon", "suivre-un-refroidissement"],
  ["sortir le canard du congélateur", "decongeler-un-produit"],
  ["la machine à glaçons ne marche plus", "signaler-une-panne"],
  ["la friteuse a pris feu", "tenir-le-registre-de-securite signaler-une-panne"],
  ["le percolateur fuit de partout", "signaler-une-panne"],
  ["la plonge est bouchée", "signaler-une-panne"],
  ["il faut nettoyer les filtres de la hotte", "cocher-le-nettoyage changer-le-plan-de-nettoyage ajouter-une-hotte"],
  ["commander des serviettes en papier", "passer-une-commande"],
  ["trouver un nouveau maraîcher", "ajouter-un-fournisseur comparer-les-prix"],
  ["payer la note d'électricité", "voir-les-factures-a-payer ajouter-une-charge-fixe"],
  ["j'ai acheté du pain en liquide", "saisir-une-facture-a-la-main"],
  ["donner mes comptes à l'expert-comptable", "inviter-un-collegue telecharger-le-fec preparer-son-bilan"],
  ["est-ce que ma terrasse rapporte", "demander-un-chiffre"],
  ["les ventes du midi baissent", "demander-un-chiffre voir-les-heures-qui-marchent"],
  ["un client a trouvé un cheveu", "repondre-a-un-avis traiter-une-action-corrective declarer-une-intoxication"],
  ["un avis en anglais", "repondre-a-un-avis automatiser-les-reponses-aux-avis"],
  [
    "annoncer le menu de la saint-valentin",
    "publier-une-actualite-google publier-sur-instagram envoyer-une-newsletter trouver-quoi-publier",
  ],
  [
    "changer le numéro de téléphone sur google",
    "changer-la-fiche-du-restaurant changer-ses-horaires-google relier-google-et-les-reseaux",
  ],
  ["mettre une photo de mon burger sur insta", "publier-sur-instagram"],
  ["bloquer les réservations de dimanche", "fermer-les-reservations-un-jour"],
  ["un mariage de 80 personnes", "repondre-a-un-groupe"],
  ["quelqu'un n'est pas venu à sa table", "changer-ou-annuler-une-reservation"],
  ["renouveler ma licence de débit de boissons", "remplacer-un-papier-expire ranger-les-papiers-du-restaurant"],
  ["l'extincteur est périmé", "tenir-le-registre-de-securite noter-equipements-et-attestations"],
  ["où afficher les numéros d'urgence", "imprimer-laffichage-obligatoire"],
  ["visite de la mairie pour la terrasse", "preparer-un-controle ranger-les-papiers-du-restaurant"],
  ["mon associé part à la retraite", "retirer-un-acces enregistrer-un-depart transferer-la-direction"],
  ["ouvrir altair sur la tablette du bar", "relier-une-tablette"],
  ["mon ordinateur a été volé", "deconnecter-un-appareil-perdu"],
  ["la barmaid veut passer à 39 heures", "faire-un-avenant"],
  ["combien il reste de congés à lucas", "corriger-un-solde-de-conges poser-une-absence repondre-a-une-absence"],
  ["je veux prévenir l'équipe du changement d'horaire", "publier-le-planning faire-le-planning"],
  ["la nouvelle serveuse commence lundi", "ajouter-un-salarie envoyer-la-dpae"],
  ["un salarié réclame son certificat de travail", "enregistrer-un-depart"],
  ["mes extras finissent à deux heures du matin", "faire-le-planning corriger-un-pointage"],
  ["quelqu'un a pointé pour un autre", "corriger-un-pointage"],
  ["les huîtres sont arrivées tièdes", "controler-une-livraison"],
  ["j'ai jeté dix kilos de pommes de terre", "declarer-une-perte"],
  [
    "il me reste combien de vin rouge",
    "faire-un-inventaire faire-un-inventaire-express regler-les-seuils-de-stock demander-un-chiffre",
  ],
  ["le boucher m'a facturé deux fois", "reclamer-un-ecart-au-fournisseur demander-un-avoir voir-les-factures-a-payer"],
  [
    "mon poissonnier a changé ses tarifs",
    "voir-les-hausses-de-prix importer-une-mercuriale recevoir-les-prix-par-email",
  ],
  ["je veux commander des gants et du sopalin", "passer-une-commande"],
  ["la livraison de ce matin était incomplète", "recevoir-une-livraison reclamer-un-ecart-au-fournisseur"],
  ["à quel prix vendre mon risotto", "trouver-son-prix-de-vente"],
  [
    "mes burgers sont trop chers à faire",
    "creer-une-fiche-technique trouver-son-prix-de-vente simuler-un-changement-de-prix",
  ],
  ["le frigo des desserts est à dix degrés", "traiter-une-action-corrective relever-les-temperatures"],
  ["j'ai vu un cafard derrière le four", "suivre-les-nuisibles"],
  ["l'inspectrice arrive dans une heure", "preparer-un-controle-dhygiene preparer-un-controle"],
  ["deux clients ont vomi après le repas", "declarer-une-intoxication"],
  ["un produit rappelé à la télé je l'ai peut-être", "verifier-les-rappels-de-produits"],
  ["le four ne chauffe plus", "signaler-une-panne"],
  ["qui appeler pour la clim", "trouver-un-numero-utile signaler-une-panne"],
  ["j'ai combien sur le compte", "suivre-la-tresorerie demander-un-chiffre"],
  ["est-ce que je vais pouvoir payer les salaires", "suivre-la-tresorerie noter-une-depense-a-venir"],
  ["à partir de combien de couverts je gagne de l'argent", "savoir-si-je-gagne-de-largent demander-un-chiffre"],
  [
    "la caisse et la banque ne disent pas pareil",
    "rapprocher-une-facture-de-la-banque demander-un-chiffre comparer-avec-le-comptable savoir-si-je-gagne-de-largent",
  ],
  ["un papier des impôts à garder", "ranger-les-papiers-du-restaurant"],
  ["prévenir mes habitués pour la soirée jazz", "envoyer-une-newsletter publier-une-actualite-google"],
  ["on ouvre exceptionnellement le lundi de pâques", "changer-ses-horaires-google indiquer-les-jours-fermes"],
  ["quelqu'un veut décaler sa table à 21h", "changer-ou-annuler-une-reservation"],
  ["mon ancien gérant voit encore tout", "retirer-un-acces"],
  ["je veux que ma femme puisse voir les comptes", "inviter-un-collegue"],
  ["j'ouvre un deuxième restaurant", "ajouter-un-restaurant"],
  ["je ne reçois plus les alertes", "choisir-ses-notifications"],
  ["la photo du plat est floue", "creer-une-fiche-technique ajouter-les-photos-des-produits ajouter-des-photos"],
];

/** Un responsable qui parle de sa propre paie, puis les mêmes mots quand il parle de l'équipe ou du restaurant. */
const POUR_MOI: [question: string, slug: string][] = [
  ["il me faut mon bulletin de novembre", "trouver-ma-fiche-de-paie"],
  ["combien d'heures sup j'ai fait", "voir-mes-heures"],
  ["le virement de mon acompte n'est pas arrivé", "demander-un-acompte"],
  ["je veux poser mes congés", "demander-une-absence"],
  ["j'ai perdu mon contrat", "voir-mon-contrat"],
];
const PAS_POUR_MOI = [
  "mon cuisinier demande un acompte",
  "mes salariés veulent leurs congés",
  "je veux donner un acompte à marie",
  "mon chiffre d'affaires de novembre",
  "je veux changer mes heures d'ouverture sur google",
  "je veux imprimer mon planning",
];

/** Tour 44 : deux séries écrites avant les phrases ajoutées pour les salariés. */
const SALARIE_44: Record<string, string[]> = {
  "voir-mon-planning": [
    "c'est quoi mes horaires samedi",
    "je fais quoi comme horaires cette semaine",
    "on m'a mis de repos quel jour",
    "je n'ai pas vu que le planning avait changé",
  ],
  "demander-une-absence": [
    "mes congés de cet été",
    "je voudrais mon vendredi",
    "je dois aller chercher mon fils plus tôt",
    "je me marie en juin il me faut des jours",
    "mon père est décédé",
  ],
  "envoyer-mon-arret-maladie": ["je suis au lit avec de la fièvre", "j'ai une entorse", "mon arrêt est prolongé"],
  "prevenir-dun-retard": ["je serai là dans vingt minutes", "panne de réveil", "coincé dans les bouchons"],
  "trouver-ma-fiche-de-paie": [
    "mon salaire est faux",
    "bulletin de novembre",
    "combien je touche ce mois ci",
    "télécharger mes fiches de paie pour un crédit",
  ],
  "demander-un-acompte": ["besoin de 200 euros avant la fin du mois", "on peut m'avancer une partie de ma paye"],
  "voir-mes-heures": [
    "mes heures sup sont payées",
    "combien de jours j'ai travaillé",
    "je pense avoir fait plus d'heures que ça",
  ],
  "signer-mes-heures": ["le patron veut ma signature"],
  // Tour 72 : le téléphone perdu a son propre guide.
  "deconnecter-mon-telephone-perdu": ["j'ai perdu mon téléphone"],
  "me-deconnecter": ["c'est le téléphone de quelqu'un d'autre"],
  "envoyer-mon-justificatif-de-transport": ["j'ai reçu mon titre de transport", "la carte de bus est remboursée"],
  "etre-prevenu-sur-mon-telephone": ["l'appli ne sonne pas quand mon planning change"],
  "completer-ma-fiche": ["donner mon rib", "on me demande mon numéro de sécu"],
  "changer-mon-identifiant": ["j'ai une nouvelle adresse mail"],
  "voir-la-liste-de-mes-collegues": ["comment s'appelle la nouvelle serveuse"],
  "envoyer-un-papier-a-mon-responsable": ["envoyer mon diplôme"],
  "changer-mes-coordonnees": [
    "changer mon adresse mail",
    "j'ai changé de nom de famille",
    "personne à prévenir en cas d'accident",
  ],
  "voir-qui-travaille-avec-moi": ["qui est le chef ce soir", "qui ouvre avec moi demain matin"],
  "planning-sans-internet": ["il n'y a plus internet au sous-sol", "plus de forfait internet"],
  "faire-mon-attestation-employeur": ["attestation pour la caf", "mon propriétaire demande si je travaille"],
  "repondre-au-qcm": ["le questionnaire du chef", "apprendre à vendre les desserts"],
  "retirer-un-document-envoye": ["retirer la photo que j'ai envoyée", "supprimer un papier envoyé par erreur"],
  "voir-mon-contrat": ["je suis en cdi ou en cdd", "combien d'heures dans mon contrat"],
  "pointer-avec-mon-telephone": [
    "le téléphone dit que je suis trop loin du restaurant",
    "la localisation ne marche pas pour pointer",
    "je viens de finir mon service",
  ],
  "passer-a-mon-autre-employeur": ["je travaille aussi dans une autre société"],
  "annuler-mon-acompte": ["je préfère attendre la fin du mois pour être payé"],
  "donner-mes-disponibilites": ["je suis étudiant je peux seulement le week-end"],
  "changer-mon-mot-de-passe": ["je veux un code plus simple"],
  "changer-ma-photo-de-profil": ["changer mon image"],
  "signer-un-document": ["le contrat est arrivé je fais quoi"],
  "lire-les-risques-au-travail": ["est-ce que les produits de nettoyage sont dangereux"],
  "retirer-ma-demande": ["je ne veux plus partir en vacances en août"],
  "supprimer-mon-compte": ["je pars du restaurant pour de bon"],
};
const SALARIE: Record<string, string[]> = {
  "voir-mon-planning": ["je commence a quelle heure demain", "je bosse quand", "mon planning a changé"],
  "envoyer-mon-arret-maladie": ["je suis malade", "le medecin m'a arrêté 3 jours", "photo de mon arret"],
  "demander-une-absence": ["je veux des vacances en juillet", "j'ai besoin d'un jour"],
  "retirer-ma-demande": ["finalement je viens annuler mon congé"],
  "signer-mes-heures": ["il manque des heures", "je signe ou"],
  "voir-mes-heures": ["mes heures sup", "combien de jours de vacances il me reste"],
  "trouver-ma-fiche-de-paie": ["fiche de paie de mars", "bulletin de salaire"],
  "demander-un-acompte": ["j'ai besoin d'argent", "avance sur salaire", "mon acompte est arrivé"],
  "envoyer-mon-justificatif-de-transport": ["pass navigo", "remboursement velo"],
  "donner-mes-disponibilites": ["je suis pas dispo le mardi", "j'ai cours le jeudi"],
  "pointer-avec-mon-telephone": ["la pointeuse ne me reconnait pas", "pointer arrivée"],
  "prevenir-dun-retard": ["j'ai oublié de badger en partant", "je vais arriver en retard", "bouchons metro en panne"],
  "changer-mes-coordonnees": [
    "je change de compte bancaire",
    "j'ai déménagé",
    "nouveau numéro de téléphone",
    "j'ai changé de banque",
  ],
  "changer-mon-mot-de-passe": ["mot de passe perdu"],
  "essayer-mes-notifications": ["je reçois pas les notifications"],
  "signer-un-document": ["mon contrat a signer"],
  "faire-mon-attestation-employeur": ["papier pour la caf", "papier pour louer un appartement"],
  "envoyer-un-papier-a-mon-responsable": [
    "envoyer ma carte d'identité",
    "carte vitale",
    "mon titre de séjour est renouvelé",
  ],
  "voir-qui-travaille-avec-moi": ["qui est de service avec moi"],
  "voir-mon-contrat": ["mon cdd finit quand"],
  "planning-sans-internet": ["j'ai pas internet"],
  "repondre-au-qcm": ["quizz de vente"],
  "me-deconnecter": ["je quitte altair", "quelqu'un d'autre utilise mon téléphone"],
};

const cases = (o: Record<string, string[]>) =>
  Object.entries(o).flatMap(([slug, l]) => l.map((q) => [q, slug] as const));

describe("aide : questions dictées", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each(cases(GERANT))("gérant : « %s »", (q, slug) => {
    expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug);
  });
  it.each(METIER_45)("mots du métier : « %s »", (q, slugs) => {
    expect(slugs.split(" ")).toContain(searchHelp(q, manager).guides[0]?.slug);
  });
  it.each(POUR_MOI)("un responsable parle de lui : « %s »", (q, slug) => {
    expect(ownGuide(q, SALARIE_GUIDES)?.slug).toBe(slug);
  });
  it.each(PAS_POUR_MOI)("un responsable parle de l'équipe ou du restaurant : « %s »", (q) => {
    expect(ownGuide(q, SALARIE_GUIDES)).toBeNull();
  });
  it.each(["recette de la blanquette de veau", "comment faire une mayonnaise", "comment cuire un steak"])(
    "une question de cuisine : « %s »",
    (q) => {
      const r = searchHelp(q, manager);
      expect(r.missing).toMatch(/pas de recettes de cuisine/);
      expect(r.guides.map((g) => g.slug)).toEqual(["creer-une-fiche-technique"]);
    },
  );
  it.each([
    ["ma serveuse se fait harceler par le chef", "faire une enquête"],
    ["on m'a volé de l'argent dans la caisse", "sans preuve"],
    ["je veux porter plainte", "à la gendarmerie"],
  ])("gérant, tour 142 : « %s »", (q, said) => expect(searchHelp(q, manager).missing).toContain(said));
  it.each(["la recette de samedi", "créer la recette du burger", "comment faire un inventaire"])(
    "« %s » n'est pas une question de cuisine",
    (q) => expect(searchHelp(q, manager).missing).toBeNull(),
  );
  it.each(cases(SALARIE_44))("salarié, tour 44 : « %s »", (q, slug) => {
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).guides[0]?.slug).toBe(slug);
  });

  // Tours 145 et 146 : les coups durs. Une phrase de chaque réponse, dite comme au téléphone.
  it.each([
    ["comment faire une rupture conventionnelle", "TéléRC"],
    ["un salarié a abandonné son poste", "15 jours"],
    ["ma serveuse ne donne plus signe de vie depuis lundi", "Appelez-le d'abord"],
    ["licencier pour faute grave", "5 jours ouvrables"],
    ["un salarié sent l'alcool", "ne le laissez pas conduire"],
    ["je n'arrive plus à payer les salaires", "45 jours"],
    ["je vais déposer le bilan", "45 jours"],
    ["je ne peux pas payer l'urssaf ce mois-ci", "part retenue"],
    ["j'ai reçu un avis de fermeture administrative", "accord écrit"],
    ["un salarié est mort", "12 heures"],
    ["un client a trouvé un cheveu dans son plat", "changez le plat"],
    ["le voisin se plaint du bruit", "médiateur"],
    ["client en fauteuil roulant accès", "registre d'accessibilité"],
    ["fumer en terrasse c'est permis", "terrasse ouverte"],
    ["un chien dans le restaurant", "chien guide"],
    ["un client veut nous attaquer en justice", "assurance"],
    ["j'ai reçu un mail bizarre d'altair", "mot de passe"],
    ["mon bailleur veut augmenter le loyer", "commission de conciliation"],
    ["ma serveuse est enceinte", "protégée"],
    ["un salarié en arrêt travaille ailleurs", "contre-visite"],
    ["deux employés se sont battus", "Séparez-les"],
    ["un mineur veut de l'alcool", "pièce d'identité"],
    ["refuser un client c'est légal", "origine"],
    ["un client demande le remboursement", "refaire le plat"],
    ["un client a filmé la cuisine", "téléphone"],
    ["payer un extra au black", "45 000"],
    ["mon équipe menace de faire grève", "un droit"],
    ["je veux vendre mon affaire", "un mois avant"],
    ["j'ai servi un plat avec allergène par erreur", "15 ou le 112"],
    ["payer en liquide un salarié", "1 500 €"],
  ])("gérant : « %s » reçoit une vraie réponse", (q, part) => expect(searchHelp(q, manager).missing).toContain(part));
  it.each([
    "le chef a bu un café",
    "combien coûte un licenciement",
    "le livreur ne vient plus",
    "il y a un chat dans la cuisine",
    "mon fournisseur a fait faillite",
    "noter mon loyer",
  ])("gérant : « %s » n'est pas un coup dur", (q) => expect(searchHelp(q, manager).missing).toBeNull());
  it.each([
    ["on m'a viré du jour au lendemain", "12 mois"],
    ["je veux contester mon avertissement", "Prud'hommes"],
    ["je suis en période d'essai je veux partir", "48 heures"],
    ["je travaille au noir", "avant le premier jour"],
    ["mes heures sup ne sont pas payées", "3 ans"],
    ["j'ai cassé une assiette on peut me la retirer de mon salaire", "interdit"],
    ["la caisse a un trou on me demande de rembourser", "interdit"],
    ["on m'appelle pendant mes vacances", "pas obligé"],
    ["on a changé mes horaires la veille", "7 jours"],
    ["mon titre de séjour expire", "2 mois"],
    ["quelqu'un a pointé à ma place", "Chacun pointe pour soi"],
    ["mon collègue vole", "en privé"],
    ["mon père est mort", "3 jours"],
    ["on refuse mes congés", "un mois avant"],
    ["il fait 40 degrés en cuisine", "eau fraîche"],
    ["je n'ai pas de chaussures de sécurité", "gratuitement"],
    ["je suis victime de racisme", "3928"],
    ["ma fiche de paie est fausse", "3 ans"],
  ])("salarié : « %s » reçoit une vraie réponse", (q, part) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing?.toLowerCase()).toContain(part.toLowerCase()),
  );
  it.each([
    "mon salaire est en retard",
    "on m'a pas payé",
    "mon salaire n'est pas tombé",
    "j'attends toujours ma paie",
  ])("salarié pas encore payé : « %s »", (q) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain("date du virement"),
  );
  it.each(["je vais arriver en retard", "mes heures sup n'ont pas été payées", "où est ma fiche de paie"])(
    "« %s » n'est pas un salaire en retard",
    (q) => expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing ?? "").not.toContain("date du virement"),
  );

  it.each([
    ["je me marie combien de jours", "4 jours"],
    ["mon fils est malade je peux pas venir", "3 jours par an"],
    ["je suis enceinte à qui je dis", "certificat"],
    ["ma collègue veut changer de jour avec moi", "échanges entre collègues"],
    ["je suis mineur est-ce que je peux finir à minuit", "23 h 30"],
    ["on me fait travailler 7 jours", "6 jours par semaine"],
    ["je suis épuisé", "médecine du travail"],
  ])("salarié, tour 139 : « %s »", (q, said) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain(said),
  );

  it("le nombre de réponses se dit en une phrase, pour les lecteurs d'écran", () => {
    const say = (q: string) => foundText(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS));
    expect(say("je suis malade")).toMatch(/^\d+ guides? trouvés?/);
    expect(say("résultat du loto")).toBe("Aucun guide trouvé.");
    expect(say("je veux démissionner")).toBe("Une réponse trouvée.");
  });

  it.each(cases(SALARIE))("salarié : « %s »", (q, slug) => {
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).guides[0]?.slug).toBe(slug);
  });
  it("trois lettres ne complètent que le mot en train d'être tapé", () => {
    expect(searchHelp("bar cassé hier soir", manager).guides[0]?.slug).not.toBe("imprimer-une-etiquette-dlc");
    expect(searchHelp("pla", manager).guides.length).toBeGreaterThan(0);
  });
  it("« œuf » et « bœuf » se lisent comme « oeuf » et « boeuf »", () => {
    expect(searchHelp("la cuisson du bœuf", manager)).toEqual(searchHelp("la cuisson du boeuf", manager));
    expect(searchHelp("b xylophone", manager).guides).toEqual([]);
  });
  it.each(["acheter une voiture", "horoscope du jour", "acheter un scooter", "changer un pneu"])(
    "sans rapport avec un restaurant : « %s » ne trouve rien",
    (q) => expect(searchHelp(q, manager).guides).toEqual([]),
  );
  it("un mot qu'aucun guide ne contient est dit, tel que la personne l'a écrit", () => {
    expect(searchHelp("mon plat de ratatouille", manager).unknown).toEqual(["ratatouille"]);
    for (const q of ["ajouter un frigo", "je ne trouve plus une facture de mars", "le bip des alertes me gêne"])
      expect(searchHelp(q, manager).unknown).toEqual([]);
  });
  it.each([
    ["un car de touristes veut réserver", "repondre-a-un-groupe"],
    ["je ne trouve plus une facture de mars", "retrouver-une-facture"],
    ["ajouter un micro-ondes", "ajouter-une-hotte"],
    ["stories instagram", "publier-sur-instagram"],
    ["donner le planning à signer", "faire-signer-le-planning"],
    ["la hotte est sale", "cocher-le-nettoyage"],
    ["le serveur du midi a la grippe", "poser-une-absence"],
    ["la chaudière doit être révisée", "prevoir-lentretien-dun-equipement"],
    ["le congélateur est à moins dix", "traiter-une-action-corrective"],
    ["le badge n'a pas marché ce matin", "corriger-un-pointage"],
    ["l'apprenti est tombé dans l'escalier", "declarer-un-accident-du-travail"],
    ["un client dit du mal de nous sur internet", "repondre-a-un-avis"],
    ["la banque veut mes chiffres", "faire-un-dossier-pour-la-banque"],
    ["le boucher a augmenté", "voir-les-hausses-de-prix"],
  ])("contre-audit, 2e et 3e séries : « %s »", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));
  it.each([
    "réserver un hôtel",
    "résultat du match",
    "quelle heure est-il à tokyo",
    "prix du bitcoin",
    "mon mari ronfle",
    "location de ski",
    "renouveler ma carte d'identité",
    "combien pèse un éléphant",
    "trouver une salle de sport",
    "comment perdre du poids",
  ])("hors sujet, aucun guide : « %s »", (q) => expect(searchHelp(q, manager).guides).toEqual([]));
  it.each([
    ["je n'ai plus d'huile d'olive", "regler-les-seuils-de-stock"],
    ["mon serveur part à la fin du mois", "enregistrer-un-depart"],
    ["la chambre froide coule", "signaler-une-panne"],
    ["mon beau-frère reprend l'affaire", "transferer-la-direction"],
    ["il a fait 45 heures la semaine passée", "suivre-la-bande-dheures"],
    ["le boulanger a changé d'adresse mail", "changer-la-fiche-dun-fournisseur"],
    ["metro dit que je leur dois encore de l'argent", "voir-les-factures-a-payer"],
    ["une cliente a eu des boutons après le dessert", "declarer-une-intoxication"],
    ["trente personnes pour un pot de départ", "repondre-a-un-groupe"],
    ["les pompiers passent jeudi", "tenir-le-registre-de-securite"],
    ["le bac de sauce n'a pas de date", "imprimer-une-etiquette-dlc"],
    ["j'ai deux gars absents demain", "faire-le-planning"],
  ])("tour 42, dans les trois premiers : « %s »", (q, slug) =>
    expect(
      searchHelp(q, manager)
        .guides.slice(0, 3)
        .map((g) => g.slug),
    ).toContain(slug),
  );
  it("les phrases de tous les jours visent des guides qui existent", () => {
    const slugs = new Set([...manager, ...SALARIE_GUIDES].map((g) => g.slug));
    expect(PHRASE_SLUGS.filter((x) => !slugs.has(x))).toEqual([]);
  });
  it("le sens rapproche des mots différents, et pas des mots sans rapport", () => {
    const close = (a: string, b: string) => senseOf([a], [[[b]]])![0]!;
    expect(close("chaudiere", "clim")).toBeGreaterThan(0.5);
    expect(close("plombier", "electricien")).toBeGreaterThan(close("plombier", "planning"));
    expect(close("grippe", "malade")).toBeGreaterThan(close("grippe", "facture"));
    expect(senseOf(["zzxqk"], [[["frigo"]]])).toBeNull();
  });
  it("une question ne fait pas attendre : moins de 60 ms en moyenne", () => {
    searchHelp("frigo", manager);
    const start = performance.now();
    for (let i = 0; i < 20; i++) searchHelp(`le plombier est venu réparer la chaudière hier ${i}`, manager);
    expect((performance.now() - start) / 20).toBeLessThan(60);
  });
});

describe("aide : la recherche doute (tour 48)", () => {
  const all = guidesFor({ can: () => true, open: () => true });
  it("un synonyme courant mène au bon guide", () => {
    const top = (q: string) =>
      searchHelp(q, all)
        .guides.slice(0, 3)
        .map((g) => g.slug);
    expect(top("lui donner un blâme")).toContain("faire-un-avertissement");
    expect(top("recadrer un commis qui répond mal")).toContain("faire-un-avertissement");
    expect(top("récurer les sols")).toContain("cocher-le-nettoyage");
  });
  it("sans certitude, des guides sont proposés à part, jamais comme une réponse", () => {
    const hits = searchHelp("arranger les plages de travail du mois", all);
    const doubt = hits.maybe ?? [];
    expect(hits.guides.length + doubt.length).toBeGreaterThan(0);
    for (const q of ["mon chien est malade", "acheter un chat", "combien pèse un éléphant", "horaires de la piscine"])
      expect(searchHelp(q, all).guides, q).toEqual([]);
    expect(foundText({ guides: [], terms: [], missing: null, unknown: [], offTopic: true, maybe: [all[0]!] })).toMatch(
      /^Rien de sûr/,
    );
  });
});

describe("aide : chercher un mot du lexique (tour 49)", () => {
  const first = (q: string) => searchTerms(q)[0]?.slug;
  it.each([
    ["ebe", "ebe"],
    ["EBE", "ebe"],
    ["zéro", "donnee-manquante"],
    ["treso", "tresorerie"],
    ["mercurial", "mercuriale"],
    ["mercruiale", "mercuriale"],
    ["c'est quoi un avoir", "avoir"],
    ["duerp", "duerp"],
    ["onglet", "onglet"],
    ["flasher", "qr-code"],
    ["c'est quoi un brouillon", "brouillon"],
  ])("« %s » → %s", (q, slug) => expect(first(q)).toBe(slug));
  it("rien pour un mot inconnu ou une case vide", () => {
    for (const q of ["", "?", "zzzz", "licorne"]) expect(searchTerms(q), q).toEqual([]);
  });
  it("chaque mot se retrouve par son propre nom", () => {
    for (const t of GLOSSARY)
      expect(
        searchTerms(t.term).map((x) => x.slug),
        t.term,
      ).toContain(t.slug);
  });
});

describe("aide : questions très courtes du salarié (tour 148)", () => {
  const ask = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);
  it.each([
    ["mdp", "changer-mon-mot-de-passe"],
    ["solde congés", "voir-mes-heures"],
    ["combien il me reste de congés", "voir-mes-heures"],
    ["numéro du chef", "voir-la-liste-de-mes-collegues"],
  ])("« %s » → %s", (q, slug) => expect(ask(q).guides[0]?.slug).toBe(slug));
  it.each([
    ["j'ai oublié de pointer hier", "Dire mon heure de départ"],
    ["j'ai pointé deux fois", "l'heure exacte"],
    ["j'ai plus de batterie pour pointer", "borne"],
    ["la géolocalisation marche pas", "position"],
    ["appli blanche", "rouvrez-la"],
  ])("« %s » reçoit une réponse", (q, said) => expect(ask(q).missing).toContain(said));
});

describe("aide : contre-audit du 28/12 (tour 150)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  const mine = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing;
  it.each([
    ["mon patron retient 50 euros pour un verre cassé", "ne se retire pas de votre salaire"],
    ["on m'a enlevé 20 euros parce que j'ai cassé une assiette", "ne se retire pas de votre salaire"],
    ["mon chef m'a retiré 30 euros", "Demandez à quoi"],
    ["j'étais en retard on m'enlève une heure", "à la minute près"],
    ["mon salaire est en retard", "date du virement"],
    ["j'ai cassé un verre", "avec une pelle"],
    ["j'ai 17 ans et je finis à minuit", "22 h"],
    ["j'ai 17 ans combien d'heures", "35 heures"],
    ["la pause d'un mineur", "30 minutes"],
    ["j'ai 16 ans on me fait servir de l'alcool", "service du bar"],
  ])("salarié : « %s »", (q, said) => expect(mine(q)).toContain(said));
  it.each(["j'ai 25 ans combien d'heures", "j'ai cassé mon téléphone", "j'arrive en retard demain"])(
    "salarié : « %s » garde ses guides",
    (q) => expect(mine(q)).toBeNull(),
  );
  it.each([
    ["j'ai reçu une lettre d'avocat", "à chaud"],
    ["un avocat m'écrit", "à chaud"],
    ["j'ai reçu un recommandé", "15 jours"],
    ["le chef a bu une bière pendant le service", "Retirez-le"],
  ])("gérant : « %s »", (q, said) => expect(searchHelp(q, manager).missing).toContain(said));
  it.each([
    "mon cuisinier a bu un café",
    "mon serveur a bu un verre d'eau en salle",
    "j'ai commandé des avocats",
    "un kilo d'avocats",
    "un client demande le remboursement d'un acompte",
  ])("gérant : « %s » ne reçoit pas une réponse à côté", (q) => expect(searchHelp(q, manager).missing).toBeNull());
  it("aucune réponse n'est écrite deux fois (une fusion en avait recopié cinq)", () => {
    const texts = SALARIE_ANSWERS.map((a) => `${a.words.join()} ${a.text}`);
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
  });
});

describe("aide : nouveautés et questions neuves (tour 154)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["j'ai fait une faute dans mon post facebook", "corriger-une-publication-facebook-en-ligne"],
    ["enlever ma publication de facebook", "corriger-une-publication-facebook-en-ligne"],
    ["corriger le texte de l'actualité google déjà en ligne", "corriger-une-actualite-deja-sur-google"],
    ["j'ai marqué un client absent alors qu'il est venu", "corriger-une-venue-mal-notee"],
    ["j'ai supprimé la sonde par erreur", "remettre-un-thermometre-retire"],
    ["j'ai effacé une fiche technique", "retirer-un-plat-de-la-carte"],
    ["délier facebook", "delier-facebook-et-instagram"],
    ["répondre en anglais à un touriste", "repondre-a-un-avis"],
    ["karim a fait combien d'heures cette semaine", "corriger-un-pointage"],
    ["je veux que mon adjoint puisse commander", "changer-les-acces-dun-collegue"],
    ["publier une photo sur facebook", "publier-sur-instagram"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));
  it.each([
    ["mon chef a refusé mes vacances", "une autre date"],
    ["ma collègue veut mon service", "Demandez à votre responsable"],
    ["quand est ce que je suis payé", "date du virement"],
  ])("salarié : « %s »", (q, said) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain(said),
  );
});

describe("aide : changer ce qui existe déjà (tours 155 à 157)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["changer le nom d'un frigo", "changer-un-frigo"],
    ["ajouter un point à ma liste d'ouverture", "changer-une-liste-de-controle"],
    ["le nom du produit est mal écrit", "changer-un-produit"],
    ["modifier une fiche de poste", "changer-une-fiche-de-poste"],
    ["renommer un fichier", "renommer-un-fichier"],
    ["réduire la taille d'un pdf", "alleger-un-pdf"],
    ["mon pdf ne s'ouvre pas", "reparer-un-pdf"],
    ["copier le texte d'une photo", "lire-un-papier-scanne"],
    ["mettre plusieurs photos dans un pdf", "mettre-des-photos-en-pdf"],
    ["signer un pdf", "signer-un-pdf"],
    ["on ferme demain qu'est ce qui va se perdre", "suivre-les-dates-limites"],
    ["le loyer apparaît deux fois", "retirer-une-charge"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));
  it.each([
    ["on me demande de rester plus tard", "moins de 3 jours"],
    ["je peux refuser de travailler dimanche", "un autre jour"],
  ])("salarié : « %s »", (q, said) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain(said),
  );
});

describe("aide : prix, pauses et exports (tours 158 à 160)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["dupliquer une fiche de poste", "copier-une-fiche-de-poste"],
    ["voir les résultats du quiz de l'équipe", "voir-les-resultats-du-qcm"],
    ["un groupe a disparu du site du club", "verifier-un-groupe-disparu"],
    ["exporter les congés de l'équipe", "exporter-les-conges"],
    ["exporter les températures des sondes", "exporter-les-temperatures-des-sondes"],
    ["comparer les rôles", "comparer-les-roles"],
    ["fin de pause oubliée", "corriger-un-pointage"],
    ["ma page de réservation ne propose aucune heure", "prendre-des-reservations-en-ligne"],
    ["ma réponse à un avis a disparu de google", "renvoyer-une-reponse-a-google"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));
  it.each([
    ["ma pause compte trop longtemps", "Dire mon heure de reprise"],
    ["j'ai oublié de dire que j'ai repris", "Dire mon heure de reprise"],
    ["je reviens plus tôt de mes vacances", "nouvelle date de retour"],
  ])("salarié : « %s »", (q, said) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain(said),
  );
  it("offre payante masquée : une question sur le paiement reçoit une réponse franche", async () => {
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    vi.resetModules();
    const h = await import("@/lib/help");
    const guides = h.guidesFor({ can: () => true, open: () => true });
    for (const q of ["altair c'est gratuit", "carte bancaire altair", "période gratuite", "mandat sepa"])
      expect(h.searchHelp(q, guides).missing, q).toContain("ne facture rien aujourd'hui");
    vi.unstubAllEnvs();
  });
});

describe("aide : les questions « pourquoi ? » (tours 161 à 163)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["pourquoi il n'y a pas de marge sur mon plat", "relier-les-ventes-aux-fiches"],
    ["pourquoi la caisse n'apparaît pas", "relier-la-caisse"],
    ["pourquoi je ne vois pas les salaires", "demander-un-acces"],
    ["pourquoi le mois est fermé", "figer-un-mois"],
    ["pourquoi il y a deux fois le même produit", "retirer-un-produit"],
    ["pourquoi mon food cost monte", "voir-les-hausses-de-prix"],
    ["pourquoi je ne peux pas valider le relevé", "relever-les-temperatures"],
    ["on n'a pas de hotte", "dire-ce-que-je-nai-pas"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));
  it.each([
    ["pourquoi le bouton est gris", "attend quelque chose"],
    ["pourquoi je dois me reconnecter", "plusieurs semaines"],
    ["pourquoi c'est lent", "votre réseau"],
    ["pourquoi mon document est refusé", "trop lourd"],
    ["pourquoi le client n'a pas reçu de confirmation", "indésirables"],
  ])("gérant, réponse franche : « %s »", (q, said) => expect(searchHelp(q, manager).missing).toContain(said));
  it.each([
    ["pourquoi mon planning est vide", "pas encore publié"],
    ["pourquoi mon planning a changé", "Horaires modifiés"],
    ["pourquoi ma demande est refusée", "sous la demande"],
    ["pourquoi mon salaire est plus petit", "comparez avec vos heures"],
    ["pourquoi on me demande ma position", "pas l'endroit"],
    ["pourquoi je dois signer", "c'est bien vous"],
    ["pourquoi je ne peux pas demander un acompte", "attend déjà une réponse"],
    ["pourquoi mon compte est bloqué", "Mot de passe oublié"],
    ["j'ai oublié de reprendre après ma pause", "Dire mon heure de reprise"],
  ])("salarié : « %s »", (q, said) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain(said),
  );
  it("« je n'ai plus d'alertes » ne parle pas d'un produit fini", () => {
    for (const q of ["je n'ai plus d'alertes", "j'ai trop d'alertes", "j'ai plus de notifications"])
      expect(knownRule(q), q).toBeNull();
    expect(knownRule("je n'ai plus de tomates")?.titre).toBe("Un produit est fini");
  });
});

describe("aide : « c'est quoi ? », « à quoi ça sert ? » (tour 165)", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["que veut dire ebe", "ebe"],
    ["à quoi sert une fiche technique", "fiche-technique"],
    ["c'est quoi l'écart de caisse", "ecart-caisse"],
    ["c'est quoi le z de caisse", "ticket-z"],
    ["à quoi sert pennylane", "pennylane"],
    ["c'est quoi une non conformité", "non-conformite"],
    ["que veut dire n-1", "annee-n-1"],
    ["c'est quoi la modulation", "bande-dheures"],
    ["c'est quoi le bfr", "bfr"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, manager).terms[0]?.slug).toBe(slug));
  it.each([
    ["que veut dire rc", "repos-compensateur"],
    ["que veut dire en attente", "en-attente"],
    ["c'est quoi heures pointées", "heures-prevues-validees"],
    ["c'est quoi un acompte", "acompte"],
  ])("salarié : « %s » → %s", (q, slug) =>
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).terms[0]?.slug).toBe(slug),
  );
  it("le sens d'un mot ne traîne pas de guides sans rapport", () => {
    expect(searchHelp("que veut dire ebe", manager).guides.map((g) => g.slug)).not.toContain("dire-toujours-en-panne");
  });
});
