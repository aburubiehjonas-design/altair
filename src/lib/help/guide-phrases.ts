/**
 * Comment les gens le disent (tour 41) : des phrases entières, par guide, en plus des mots de chaque guide. La recherche
 * compare la question à chaque phrase. Une question tombe à côté ? Ajoutez une phrase ici, puis lancez les tests de l'aide.
 */
const PHRASES: Record<string, string> = {
  "changer-le-nom-de-la-societe": "je change le nom de ma société | ma société a changé de nom",
  "changer-ou-couper-le-qr-des-allergenes":
    "changer l'adresse de la carte des allergènes | je ne veux plus montrer les allergènes en ligne",
  "ajouter-un-compte-bancaire":
    "j'ai changé de banque | j'ai ouvert un compte dans une autre banque | enregistrer ma banque",
  "ranger-un-papier-de-salarie":
    "importer un document dans le dossier d'un salarié | où mettre la carte d'identité de mon salarié | ranger le diplôme d'un salarié dans son dossier",
  "faire-une-attestation-pour-un-salarie":
    "mon salarié veut une attestation pour son logement | un employé me demande une attestation | attestation pour la caf d'un salarié | prouver qu'un salarié travaille chez moi | mon serveur a besoin d'un papier pour louer",
  "corriger-des-heures-comptees-deux-fois":
    "la borne et le téléphone ont compté deux fois la même arrivée | deux services se chevauchent | heures payées deux fois | le même salarié a deux services en même temps",
  "preter-un-salarie":
    "heures faites en dépannage dans mon autre restaurant | il a dépanné dans mon autre restaurant | prêter un serveur à l'autre établissement | prêter un cuisinier à mon autre restaurant | il travaille dans les deux restaurants | un salarié travaille dans mes deux restaurants | un cuisinier de l'autre restaurant vient aider samedi | heures ailleurs dans le planning",
  "importer-ses-fournisseurs":
    "importer mes fournisseurs avec un tableau excel | importer mes fournisseurs depuis un autre logiciel | j'ai une liste de fournisseurs sur excel | mettre tous mes fournisseurs d'un coup | le prix importé est faux pour un colis",
  "dire-ce-que-je-nai-pas":
    "je n'ai pas de gaz | on n'a pas de hotte | on est tout électrique | je n'ai pas de terrasse | on ne vend pas d'alcool | on me demande un contrôle qui ne me concerne pas | je n'ai pas de friteuse | je n'ai pas de caméras | pas de musique dans mon restaurant",
  "voir-les-resultats-du-qcm": "voir les résultats du quiz de l'équipe",
  "verifier-un-groupe-disparu": "un groupe a disparu du site du club",
  "changer-une-liste-de-controle":
    "ajouter un point à ma liste | ajouter un point à ma liste d'ouverture | ajouter une ligne à la liste d'ouverture",
  "changer-un-produit": "renommer un produit | le nom du produit est mal écrit | changer un produit de rayon",
  "signer-un-pdf": "signer un document pdf | signer un pdf | je dois signer un papier reçu par mail",
  "alleger-un-pdf": "réduire la taille d'un pdf | mon pdf est trop lourd pour le mail",
  "changer-un-frigo":
    "changer le nom d'un frigo | mon frigo a le mauvais nom | la température demandée pour le frigo est fausse",
  "corriger-une-actualite-deja-sur-google":
    "il y a une faute dans mon actualité google | changer le texte d'une actualité publiée",
  "corriger-une-venue-mal-notee":
    "j'ai marqué un client absent alors qu'il est venu | le client noté absent est venu finalement | j'ai touché non venue par erreur",
  "corriger-une-publication-facebook-en-ligne":
    "enlever ma publication de facebook | supprimer mon post facebook | retirer un post de facebook | j'ai publié une bêtise sur facebook",
  "retirer-le-bouton-reserver-de-google":
    "enlever le bouton réserver de google | on ne veut plus de réservation par google",
  "retirer-une-reponse-de-google":
    "retirer ma réponse à un avis google | j'ai mal répondu à un client sur google et c'est en ligne | effacer la réponse que j'ai mise sous un avis",
  "mettre-un-commentaire-de-cote":
    "ne plus voir un commentaire facebook qui ne dit rien | je ne veux pas répondre à ce commentaire | le commentaire est juste un coeur | enlever un commentaire de la liste à répondre | ami identifié en commentaire",
  "completer-le-cout-dun-plat":
    "le coût du plat ne s'affiche plus | pas de coût sur ma fiche technique | la marge du plat est vide",
  "voir-la-liste-de-mes-collegues":
    "numéro du chef | joindre un collègue | c'est quoi le numéro de karim | le téléphone de léa | le numéro de téléphone d'un collègue | comment s'appelle le nouveau | la liste des employés",
  "essayer-mes-notifications":
    "mon téléphone ne sonne pas quand le planning change | je ne reçois rien sur mon téléphone",
  "changer-mon-identifiant":
    "j'ai changé d'adresse mail | me connecter avec un autre mail | choisir un nom d'utilisateur",
  "completer-ma-fiche":
    "il manque des informations sur ma fiche | donner mon rib à mon patron | où mettre mon numéro de sécu | remplir ma fiche de salarié",
  "noter-travaux-et-consignes-incendie": "qui doit appeler les pompiers en cas de feu | qui doit appeler les pompiers",
  "dire-quand-un-fournisseur-livre":
    "jour de livraison du poissonnier | mon fournisseur livre aujourd'hui même | ce fournisseur livre le jour même | il livre en deux jours | changer le délai de livraison",
  "publier-une-photo-deja-la":
    "publier une photo que j'ai déjà | remettre une vieille photo sur instagram | poster une photo de la photothèque",
  "choisir-son-prenom-sur-la-tablette":
    "la tablette est au nom de karim | je me suis trompé de prénom sur la tablette | la tablette demande qui je suis | mauvais prénom sur la tablette | changer de personne sur la tablette | la tablette est restée au nom d'un collègue | le relevé est signé par un autre",
  "reprendre-une-ancienne-actualite":
    "republier une ancienne actualité google | refaire la même annonce | reprendre un vieux texte",
  "scanner-un-carton-fournisseur":
    "scanner l'étiquette d'un carton | code barre du carton | lire le lot avec le téléphone",
  "reagir-apres-une-coupure-de-froid":
    "combien de temps garder la viande après une coupure | le congélateur est tombé en panne cette nuit | le frigo est tombé en panne dans la nuit | la chambre froide ne marchait plus ce matin | le congélateur a dégelé | coupure de courant cette nuit | je dois jeter quoi après une coupure | le frigo s'est arrêté pendant la nuit | la chambre froide est montée à douze degrés cette nuit",
  "donner-les-ventes-au-comptable":
    "mon comptable veut les ventes du mois | exporter les ventes pour le comptable | envoyer le chiffre d'affaires au comptable | télécharger les ventes en excel | sortir les ventes du mois",
  "annuler-une-demande-de-signature":
    "annuler une demande de signature | j'ai envoyé le mauvais contrat à signer | annuler l'envoi du contrat | retirer un document envoyé en signature",
  "changer-un-horaire-type":
    "supprimer un modèle d'horaires | modifier un horaire type | changer le shift prédéfini | enlever un shift tout prêt",
  "produit-fini-ou-jete":
    "le pot de crème est fini | j'ai jeté la sauce périmée | enlever un produit entamé de la liste | la barquette ouverte est terminée | on a fini la mayonnaise ouverte | le produit entamé est déjà à la poubelle",
  "annuler-une-etiquette":
    "je me suis trompé d'étiquette | supprimer une étiquette | étiquette avec une mauvaise date | annuler une photo de traçabilité | mauvaise photo d'étiquette",
  "archiver-un-papier-du-restaurant":
    "supprimer un document de l'entreprise | enlever un vieux papier | retirer un ancien contrat d'assurance | archiver un document du restaurant | ce papier ne sert plus",
  "changer-la-regle-de-fidelite":
    "changer la récompense des clients fidèles | arrêter la fidélité | je ne veux plus de programme de fidélité | mettre 8 visites au lieu de 10 | suspendre la fidélité",
  "annuler-un-repas-du-personnel":
    "annuler un repas du personnel | je me suis trompé de repas | supprimer un repas de l'équipe | repas noté en double",
  "annuler-une-perte":
    "annuler une perte notée par erreur | j'ai noté une perte par erreur | je me suis trompé dans les pertes | supprimer une perte | enlever une casse",
  "copier-une-recette":
    "faire une variante d'un plat | même plat en version végétarienne | recopier une fiche technique",
  "changer-une-recette":
    "changer le nom d'un plat | la recette a changé | remplacer un ingrédient dans un plat | j'ai changé la sauce du plat | corriger les quantités d'une recette",
  "choisir-son-imprimante-detiquettes":
    "l'étiquette sort mal | changer d'imprimante à étiquettes | l'imprimante n'imprime pas les étiquettes | brancher la brother | mauvais rouleau",
  "voir-ce-qua-donne-un-email":
    "mon mail aux clients a servi à quelque chose | l'e-mail aux clients a marché | qui est revenu après l'e-mail",
  "viser-un-benefice": "vendre combien de plus pour gagner plus | je veux gagner mille euros de plus par mois",
  "simuler-un-deuxieme-restaurant":
    "est-ce que j'ai les moyens d'un deuxième restaurant | me payer un deuxième resto | ouvrir une autre adresse | acheter un autre restaurant | combien emprunter pour un deuxième resto",
  "prendre-un-stagiaire":
    "un élève vient en stage | élève de l'école hôtelière | une stagiaire arrive en janvier | stagiaire de troisième | le stage est payé combien | signer une convention de stage",
  "mettre-une-photo-sur-la-fiche-google":
    "refaire la photo refusée par google | google a refusé ma photo | changer la photo du restaurant sur google | envoyer une photo sur google | photo de la devanture sur google | mettre une image sur ma fiche google | les photos google sont moches",
  "chercher-un-avis":
    "où est le commentaire de ce client | retrouver un vieux commentaire | retrouver un avis | les avis qui parlent des frites | avis qui parle d'un plat | chercher un mot dans les avis | où est l'avis de ce client",
  "inscrire-le-restaurant-sur-les-annuaires":
    "on ne me trouve pas sur le gps | les clients ne trouvent pas le restaurant sur leur gps | apparaître sur les cartes | sur quels sites mettre mon restaurant | être sur les pages jaunes | mon restaurant n'est pas sur waze | s'inscrire sur les sites de restaurants",
  "reserver-un-jour-complet-ou-ferme":
    "un habitué veut venir mais c'est plein | le service est plein mais je veux ajouter une table | prendre une table alors que c'est complet | réservation refusée parce que fermé | ajouter une table un jour complet | accepter un client un jour de fermeture | faire une exception pour un client",
  "arreter-une-commission":
    "on arrête la livraison avec la plateforme | je quitte uber eats | plus chez deliveroo | la plateforme a changé son taux | le pourcentage de la plateforme a changé | arrêter la commission uber eats | fini avec la plateforme de livraison",
  "annuler-un-import-de-ventes":
    "mauvais fichier de ventes importé | ventes importées en double | enlever les ventes importées | trompé de fichier de caisse",
  "annuler-un-controle-de-livraison":
    "livraison contrôlée deux fois | supprimer un contrôle de livraison | contrôle de réception en trop | annuler un contrôle de réception",
  "valider-la-reponse-a-un-rappel":
    "l'équipe a jeté le produit rappelé | valider la réponse au rappel | le rappel attend le responsable | l'équipe a répondu au rappel",
  "reverifier-les-allergenes-dun-produit":
    "changé de marque et allergènes | la case allergènes s'est décochée | nouvelle marque nouveaux allergènes | revoir les allergènes d'un produit",
  "changer-la-famille-de-plusieurs-fournisseurs":
    "mes fournisseurs sont mélangés | mettre de l'ordre dans les fournisseurs | classer mes fournisseurs | mettre un fournisseur dans une famille | fournisseurs sans famille | ranger les fournisseurs par métier",
  "accepter-un-avoir-incomplet":
    "on m'a rendu moins que demandé | le fournisseur a rendu une partie de l'argent | remboursé la moitié seulement | le fournisseur ne rembourse pas tout | laisser tomber le reste de l'avoir | l'avoir reçu est trop petit | je ne réclame plus le reste | avoir plus petit que prévu",
  "supprimer-un-brouillon-de-commande":
    "vieille commande jamais partie | commande qui traîne | commande commencée pour rien | je ne veux plus de la commande que j'ai commencée | jeter une commande pas envoyée | commande restée en brouillon | enlever un brouillon",
  "ajouter-un-risque-au-duerp":
    "un risque n'a plus de responsable | risque sans responsable | changer la personne chargée d'une action de prévention | friteuse installée et document unique | nouvelle machine en cuisine et duerp | j'ai acheté une machine dangereuse | ajouter un danger au duerp | il manque un risque | ajouter une pièce au duerp | mettre à jour le duerp après un achat",
  "prevoir-les-ventes-de-la-semaine":
    "combien je vais vendre samedi | écrire le chiffre que je pense faire la semaine prochaine | ventes attendues la semaine prochaine | ce que coûte l'équipe par rapport aux ventes prévues | noter le chiffre d'affaires prévu dans le planning | est-ce que mon planning coûte trop cher | budget de ventes de la semaine | trop de monde pour les ventes prévues",
  "mettre-les-memes-horaires-plusieurs-jours":
    "je dois tout retaper chaque jour | mettre les mêmes heures toute la semaine | mêmes heures du lundi au vendredi | copier l'horaire sur les autres jours | il fait tous les jours pareil | recopier le même shift",
  "planifier-une-coupure":
    "il travaille le midi et revient le soir | de 11h à 15h puis de 19h à 23h | deux horaires dans la même journée | il fait midi et soir | il finit après le service du midi et reprend le soir | mettre une coupure | il reprend à dix-huit heures | service coupé | mettre deux horaires le même jour | journée en deux fois",
  "changer-le-jour-dune-livraison":
    "le poissonnier ne passera que vendredi | le livreur ne viendra que jeudi | le livreur passera demain au lieu d'aujourd'hui | le fournisseur a décalé la livraison | ma commande sera livrée plus tard que prévu | reculer la date de livraison | avancer la livraison d'un jour | la commande est marquée en retard mais c'est normal | le fournisseur livre un autre jour",
  "signer-avec-un-code-recu-par-e-mail":
    "le code pour signer n'arrive pas | je n'ai pas reçu les six chiffres | on me demande un code pour signer mon contrat | signer avec le code du mail | le code de signature est faux | demander un nouveau code pour signer",
  "transmettre-un-avis":
    "je veux qu'un collègue réponde à cet avis | à qui est attribué cet avis | qui s'occupe de cet avis | passer l'avis à mon responsable de salle",
  "suivre-les-heures-dun-etudiant-etranger":
    "combien d'heures peut travailler un étudiant étranger | mon plongeur a un titre étudiant | étudiant avec visa | il est étudiant et il n'est pas français",
  "garder-des-places-pour-un-groupe":
    "j'ai un groupe de 40 et on peut encore réserver en ligne | bloquer des tables pour un groupe | éviter le surbooking | le groupe est dans une salle à part",
  "prendre-rendez-vous-pour-un-entretien":
    "le technicien passe mardi pour la hotte | noter le passage du frigoriste | j'ai pris rendez-vous pour l'entretien | décaler le passage du technicien",
  "noter-un-equipement-rendu":
    "il a rendu ses chaussures de sécurité | elle a rendu son tablier | récupérer la tenue d'un salarié parti | qui a encore une tenue à rendre",
  "renvoyer-une-newsletter-pas-partie":
    "adresse refusée newsletter | adresse e-mail d'un client refusée | ma newsletter n'est pas partie | des clients n'ont pas reçu mon mail | l'envoi est arrêté | renvoyer le mail aux clients",
  "supprimer-des-fournisseurs":
    "j'ai deux fois le même fournisseur | fournisseur en double | enlever plusieurs fournisseurs à la fois | j'ai importé trop de fournisseurs | effacer tous mes fournisseurs | supprimer définitivement un fournisseur",
  "regler-les-heures-du-midi-et-du-soir":
    "combien je fais le midi et combien le soir | séparer le déjeuner et le dîner | mon service du soir finit après minuit | changer l'heure du service dans les ventes",
  "deconnecter-pennylane":
    "je n'utilise plus pennylane | je change de comptable et de logiciel | retirer pennylane d'altair",
  "remplacer-la-cle-pennylane":
    "ma clé pennylane a expiré | pennylane ne se met plus à jour | mettre une nouvelle clé pennylane | la connexion pennylane est tombée",
  "confirmer-une-facture-pennylane":
    "la facture est déjà dans altair | pennylane me demande si c'est la même facture | cette facture a déjà été comptée",
  "comprendre-un-ecart-avec-la-caisse":
    "mon chiffre d'affaires est faux | le chiffre ne correspond pas à ma caisse | j'ai fait 2300 euros hier et altair dit moins | les ventes affichées sont fausses | il manque des ventes hier | les ventes d'hier sont à zéro | altair ne donne pas le même total que cashpad | pourquoi le montant est différent de mon ticket z | le chiffre du jour est trop bas",
  "rendre-les-jours-feries-travailles":
    "jours fériés travaillés par un salarié | les heures du 1er janvier sont payées double | le 1er janvier est payé double | est-ce que je dois payer le 1er mai | un salarié a travaillé un jour férié | il a travaillé le 11 novembre | elle a travaillé le 15 août | il a fait le 8 mai comment je le paye | travaillé le lundi de pâques | il a travaillé le 14 juillet | elle a bossé à noël que lui dois-je | combien de fériés je lui dois | récupérer un jour férié | jours fériés à payer | rendre un férié travaillé | nombre de fériés garantis hcr",
  "compter-le-repos-du-travail-de-nuit":
    "comment je paye les heures de nuit | mon équipe finit à 2 heures du matin | combien d'heures de nuit il a fait | repos pour le travail de nuit | majoration des heures de nuit | il travaille après 22 h",
  "mettre-le-lien-pour-reserver-sur-instagram":
    "mettre un lien dans ma bio instagram | le lien pour réserver une table | réserver depuis ma page facebook | bouton réserver sur mon site internet | où trouver mon lien de réservation | combien de réservations viennent d'instagram",
  "donner-un-prix-a-un-produit":
    "prix à confirmer c'est quoi | hors 1 prix à confirmer | il manque un prix dans ma commande | ce produit n'est pas dans la liste pour commander | un article manque dans la liste des commandes | le prix est à zéro sur le tarif | il manque le prix d'un produit | mon produit n'apparaît pas dans commander | le bon de commande écrit à confirmer | je ne trouve pas un produit pour le commander | mettre un prix sur un article | produit sans tarif",
  "telecharger-mes-donnees":
    "récupérer tous mes pointages | je veux garder une preuve de mes heures | avoir une copie de mes données | je quitte le restaurant et je veux mes documents | exporter mes horaires",
  "bien-demarrer":
    "par quoi commencer | je viens de m'inscrire | premiers réglages | je débute avec altair | comment ça marche altair | expliquez-moi le logiciel | je n'y connais rien en informatique | que faire en premier | je découvre le logiciel | mode d'emploi | je viens d'ouvrir mon compte | tutoriel pour débutant | installer mon restaurant dans altair",
  "trouver-une-page":
    "la mise à jour a tout changé | je suis perdu depuis la mise à jour | comment je fais pour revenir | comment revenir à la page d'avant | je suis perdu dans le menu | où se trouve | je ne retrouve plus l'écran | chercher dans altair | où est passé le bouton | je ne trouve pas la page | où sont les réglages | c'est où pour les stocks | comment revenir au menu | rechercher un nom dans le logiciel | la page a disparu du menu",
  "inviter-un-collegue":
    "j'ai changé de comptable | le nouveau comptable doit recevoir les papiers | donner un accès à mon comptable | mon fils peut m'aider sur altair | ma femme doit pouvoir commander | mon mari doit voir les commandes | je pars en vacances qui gère à ma place | quelqu'un doit me remplacer pendant mes congés | mon comptable veut les factures | mon comptable veut voir mes chiffres | laisser le comptable regarder les factures | donner accès à mon associé | ajouter un manager au compte | mon directeur doit pouvoir se connecter | créer un compte pour quelqu'un | mon associé veut voir les chiffres | ma femme doit avoir accès au logiciel | donner un compte à mon second | ajouter un utilisateur | mon comptable veut se connecter | partager altair avec mon responsable de salle | ouvrir un compte au chef de cuisine | nouvelle directrice à inscrire dans le logiciel | mon mari veut suivre le restaurant | donner les codes à mon gérant | que mon frère puisse regarder les comptes | ma fille va m'aider pour la compta | mon mari veut voir les chiffres | mon frère va m'aider à gérer | changer de comptable | nouveau comptable | donner l'accès au nouveau comptable | mon associé veut se connecter",
  "retirer-un-acces":
    "couper l'accès d'un salarié viré | il est parti mais il a encore accès | couper l'accès d'un ancien collègue | il ne doit plus pouvoir se connecter | bloquer un utilisateur | supprimer un utilisateur | mon ancien manager peut encore se connecter | enlever quelqu'un du compte | l'ancien directeur a toujours ses codes | bloquer l'accès de mon ex associé | il voit encore mes chiffres alors qu'il est parti | désactiver le compte de quelqu'un | un ancien employé entre encore dans altair | mon ex associé se connecte toujours | mon associé s'en va | la personne ne travaille plus ici mais a encore le code",
  "ajouter-un-restaurant":
    "ouvrir un deuxième restaurant | j'ouvre un deuxième restaurant | ouvrir un deuxième établissement | nouvelle adresse dans le groupe | j'ai racheté un restaurant | ajouter un point de vente | j'ouvre une deuxième adresse | on a un nouveau local | créer un autre établissement | nouveau restaurant dans le même compte | ouverture d'une succursale | j'ai deux restaurants",
  "changer-son-mot-de-passe":
    "j'arrive pas à me connecter | je n'arrive pas à me connecter | impossible de me connecter | impossible de me connecter | je n'arrive plus à entrer dans altair | un salarié a perdu son mot de passe | mot de passe oublié | je n'arrive plus à me connecter | mon code ne passe pas | choisir un nouveau mot de passe | je veux un autre code | quelqu'un connaît mon mot de passe | modifier mon code secret | mot de passe refusé | j'ai oublié mon mot de passe | réinitialiser le mot de passe | mdp oublié | mdp perdu | je ne me souviens plus de mon code pour entrer | je ne me rappelle plus mon mot de passe | je n'arrive plus à entrer | j'ai oublié comment me connecter",
  "changer-son-e-mail-de-connexion":
    "je me connecte avec quel nom | choisir un nom d'utilisateur | me connecter sans mon e-mail | changer mon email | j'ai changé d'adresse mail | me connecter avec un autre e-mail | modifier mon adresse de connexion | mon mail n'existe plus | je veux utiliser une autre boîte mail | changer d'adresse e-mail | mon adresse mail est mal écrite | je n'ai plus accès à ma boîte mail",
  "changer-la-fiche-du-restaurant":
    "le nom du restaurant est faux sur google | le restaurant a déménagé | changer le nom du restaurant | nouveau siret | modifier l'adresse et le téléphone du restaurant | changement de société | on a changé d'adresse | corriger le téléphone du restaurant | changer d'enseigne | le nom est mal écrit sur les documents | nouvelle raison sociale | modifier le siret | mettre à jour les coordonnées de l'établissement | le restaurant change de nom | on ne s'appelle plus comme avant",
  "changer-la-signature-du-gerant":
    "ma signature sur les contrats | refaire ma signature | tampon de l'entreprise sur les documents | ajouter mon tampon | mettre ma signature sur les documents | cachet de la société | nouveau gérant qui signe | la mauvaise signature sort sur les papiers",
  "deconnecter-un-appareil-perdu":
    "un employé a perdu son téléphone | téléphone volé avec altair dessus | se déconnecter partout | on m'a volé mon téléphone | tablette volée | j'ai laissé ma session ouverte sur un autre ordinateur | j'ai égaré mon téléphone | je ne retrouve plus mon portable | un ordinateur volé avec altair dessus | fermer ma session à distance | j'ai vendu mon ancien téléphone | on m'a piqué la tablette | déconnecter tous les appareils | mon téléphone est tombé dans l'eau | j'ai oublié la tablette dans le train",
  "choisir-ses-notifications":
    "qui me prévient si le frigo tombe | je veux être prévenu quand un avis arrive | me prévenir quand il y a un nouvel avis | désactiver les mails quand j'ai un nouvel avis | ne plus recevoir d'e-mail à chaque avis | couper les alertes d'avis | je reçois trop d'alertes | mon téléphone sonne tout le temps | mon téléphone vibre sans arrêt | ne plus recevoir de mails | être averti seulement des choses importantes | trop de notifications | couper les notifications | je ne reçois pas d'alerte | être prévenu quand un frigo est trop chaud | arrêter les mails d'altair | recevoir moins de messages | activer les notifications | je veux une alerte seulement pour les urgences | trop de messages le soir | ça sonne tout le temps | je ne veux plus recevoir tous ces mails | trop de mails d'altair",
  "relier-une-tablette":
    "changer de tablette | remplacer la tablette cassée | installer la tablette en cuisine | nouvel ipad pour la cuisine | la tablette demande un code | brancher une tablette | configurer la tablette haccp | code pour la tablette | connecter l'ipad de la cuisine | la tablette n'est plus reliée | remplacer la tablette cassée | nouvelle tablette à installer | la tablette s'est déconnectée | la tablette est cassée il faut la changer | mettre un code sur la tablette | j'ai acheté une tablette neuve pour la cuisine | ouvrir le logiciel sur la tablette du bar | mettre altair sur un ipad",
  "relier-une-tablette-de-commande":
    "tablette pour passer les commandes | commander depuis la réserve avec un ipad | tablette pour que le chef commande | commander sans ordinateur | mettre les commandes fournisseurs sur l'ipad | l'équipe doit pouvoir préparer les commandes sur une tablette",
  "installer-les-applications":
    "altair me demande de me reconnecter tout le temps | je dois retaper mon mot de passe chaque jour | rester connecté | ça me déconnecte tous les jours | télécharger l'appli sur mon téléphone | altair sur iphone | où trouver l'application | mettre altair sur mon portable | application mobile | télécharger sur google play | télécharger sur app store | y a-t-il une appli | installer altair sur android | avoir l'icône sur mon téléphone | j'ai un nouveau téléphone | remettre l'application sur mon portable",
  "envoyer-les-emails-depuis-votre-adresse":
    "que les mails partent de mon adresse | les fournisseurs voient l'adresse d'altair | utiliser ma boîte gmail | les clients reçoivent un mail d'une adresse inconnue | mettre mon adresse comme expéditeur | mes mails arrivent dans les spams | envoyer avec l'adresse du restaurant | brancher ma messagerie",
  "telecharger-ses-donnees":
    "récupérer toutes mes informations | sauvegarder mes données | exporter tout mon compte | exporter toutes les données | faire une sauvegarde | partir avec mes données | copie de tout ce qu'il y a dans mon compte | je change de logiciel et je veux garder mes informations | télécharger l'ensemble de mes fichiers",
  "savoir-qui-a-fait-un-changement":
    "qui a répondu à cet avis | qui a changé le salaire | historique de la fiche d'un salarié | voir ce que mon chef a fait aujourd'hui | qui a fait quoi aujourd'hui | voir ce que mon directeur a modifié | qu'est-ce que mon associé a changé | qui a effacé | qui a modifié ça | l'historique des actions | quelqu'un a touché à mes réglages | qui a supprimé ça | quelqu'un a changé les prix | voir l'historique | qui a annulé la commande | une donnée a disparu | qui a touché au planning | trace des modifications | ma fiche a disparu qui l'a effacée | les horaires ont changé tout seuls",
  "demander-de-laide":
    "allô y a quelqu'un | ma question n'est pas dans la liste | comment vous appeler | le téléphone d'altair | le numéro du support altair | je veux vous parler | parler à quelqu'un | contacter le support | je suis bloqué | j'ai besoin d'un coup de main | j'ai un problème avec le logiciel | téléphoner à altair | envoyer un message à l'équipe d'altair | signaler un bug | j'ai une idée d'amélioration | je ne comprends rien | qui peut m'aider | contacter altair | le site ne marche pas",
  "retrouver-un-texte-non-enregistre":
    "j'ai fermé sans sauver | page fermée sans sauvegarder | j'ai quitté avant d'enregistrer | mon texte a disparu | mon texte n'est plus là | j'ai oublié de sauvegarder | j'ai perdu ce que j'avais écrit | j'ai perdu tout ce que j'ai tapé | téléphone éteint en pleine saisie | plus de batterie en plein comptage | planté en pleine commande | interrompu au milieu d'une commande | ma facture à moitié remplie | ma recette pas terminée est où | j'ai touché la croix sans faire exprès | si je sors je perds tout | plus de batterie pendant que je remplissais | est-ce que ça s'enregistre tout seul | l'enregistrement est automatique ou pas | j'ai cliqué ailleurs et tout s'est effacé | retrouver ce que j'écrivais | reprendre ce que j'avais commencé | je n'ai pas appuyé sur enregistrer | ma commande pas finie a disparu | ma recette commencée a disparu | faut tout retaper | je dois tout recommencer | l'appli s'est fermée pendant que j'écrivais | mon brouillon a disparu | retour en arrière sans valider | la réponse que j'écrivais a disparu | la page s'est fermée toute seule",
  "comprendre-un-message-derreur":
    "erreur | ça charge pas | le bouton ne marche pas | rien ne se passe quand j'appuie | la page ne répond plus | l'appli plante | la page tourne dans le vide | l'application se ferme toute seule | un message rouge s'affiche | ça ne marche pas | la page affiche une erreur | impossible d'enregistrer | ça plante | ça affiche erreur | la page est blanche | le bouton ne fait rien | message d'erreur en rouge | je n'arrive pas à enregistrer | ça tourne sans arrêt | la page ne charge pas | ma saisie n'est pas acceptée | j'ai cliqué et rien ne se passe | tout a disparu de l'écran | l'écran reste bloqué | c'est écrit réessayez | page introuvable | introuvable",
  "garder-une-fiche-plus-longtemps":
    "mes données sont effacées quand | combien de temps vous gardez mes données | conserver les données plus longtemps | combien de temps sont gardées les fiches | durée de conservation des données | les anciennes fiches vont disparaître | ne pas effacer ce relevé | empêcher la suppression automatique | bientôt effacé | garder une preuve plus de trois ans",
  "gerer-son-abonnement":
    "changer ma carte bancaire | changer mon moyen de paiement | donner un autre compte bancaire à altair | je suis engagé combien de temps | durée de l'engagement avec altair | annuler ma demande d'arrêt d'abonnement | retrouver l'autorisation de prélèvement signée | le document signé de l'abonnement | abonner un deuxième restaurant | abonner mon nouveau restaurant | passer à l'offre payante | prendre l'abonnement | changer l'iban de l'abonnement | me désabonner | arrêter de payer altair | mettre fin à l'abonnement | je veux m'abonner | arrêter de payer le logiciel | arrêter le prélèvement du logiciel | signer le mandat sepa | changer de banque pour le logiciel | donner mon rib à altair | résilier l'abonnement au logiciel | continuer après l'essai | annuler mon abonnement | garder mon abonnement",
  "voir-le-prix-daltair":
    "payer moins cher mon abonnement | une remise sur l'abonnement | l'abonnement est trop cher | combien je paie après les mois offerts | combien ça va me coûter après les mois gratuits | altair c'est payant | altair est gratuit ou payant | le prix de l'abonnement | quand est-ce que je commence à payer | fin des mois offerts | ça coûte combien par mois ce logiciel | l'essai gratuit dure combien de temps | la période gratuite finit quand | combien de jours gratuits il me reste | c'est payant après | une réduction pour deux restaurants | tarif pour plusieurs restaurants | je paie combien pour altair | est-ce que le logiciel est gratuit",
  "regler-une-facture-altair":
    "altair m'a débité deux fois | facture altair introuvable | je ne trouve pas ma facture altair | je n'ai pas reçu ma facture altair | mon équipe ne peut plus se connecter à cause d'un impayé | personne ne peut entrer à cause d'une facture | le virement est fait mais l'accès est toujours bloqué | altair me prend de l'argent tous les mois | c'est quoi ce prélèvement altair | accès fermé pour facture impayée | mon accès est bloqué il faut payer | on me demande de payer pour rentrer | ma facture du logiciel | facture du logiciel pour le comptable | payer altair par virement | altair m'a prélevé deux fois | prélèvement d'altair sur mon compte | le prélèvement du logiciel est refusé | toute l'équipe est bloquée faute de paiement | télécharger mes factures altair",
  "fermer-son-compte":
    "résilier altair | je ne veux plus d'altair | supprimer mon compte | arrêter altair | quitter altair pour de bon | effacer mon compte | je ne veux plus utiliser le logiciel | j'ai fermé mon compte par erreur | annuler la fermeture du compte",
  "supprimer-un-restaurant":
    "on a fermé un établissement | enlever un restaurant du groupe | j'ai vendu un de mes restaurants | un établissement créé par erreur | un restaurant en trop dans la liste | fermer définitivement une adresse | effacer un établissement | je vends mon deuxième restaurant | un de mes restaurants a fermé pour toujours",
  "transferer-la-direction":
    "je vends mon affaire | le restaurant change de propriétaire | passer la main au nouveau patron | j'ai vendu le fonds de commerce | nouveau gérant à la tête du restaurant | je prends ma retraite | donner tous les droits à mon associé | changer de propriétaire du compte | mon fils reprend le restaurant | ma fille reprend le restaurant | je vends et je pars | quelqu'un rachète l'affaire | mon frère reprend l'affaire | un beau-frère reprend le restaurant | je vends mon restaurant | je cède mon affaire | un nouveau patron reprend | je pars à la retraite | qui me remplace pendant mon absence | quelqu'un doit gérer à ma place | qui gère le logiciel pendant mes vacances | on part en vacances il faut un remplaçant | laisser les commandes à mon adjoint",
  "comprendre-les-rappels-de-la-nuit":
    "le téléphone vibre la nuit | alerte reçue pendant la nuit | pourquoi un message à trois heures du matin | mon téléphone a sonné pendant que je dormais | pourquoi l'alerte n'arrive qu'à sept heures | pas d'alerte la nuit | rappel reçu tôt le matin | heures de silence",
  "personnaliser-laccueil":
    "changer ce que je vois en premier | déplacer les blocs de l'accueil | enlever un bloc de la page d'accueil | changer la page d'accueil | enlever un bloc du tableau de bord | je veux voir le chiffre d'affaires en premier | organiser l'écran d'accueil | déplacer les cartes de l'accueil | l'accueil est trop chargé | ajouter un raccourci",
  "etre-au-calme-en-conge":
    "je pars en vacances | je pars en vacances et je ne veux rien recevoir | couper les alertes pendant mes congés | être tranquille le dimanche | ne pas être dérangé mon jour de repos | je pars en vacances et je ne veux pas d'alerte | ne pas me déranger | mettre en silencieux pendant mes congés | couper les alertes quelques jours | mode vacances | je suis en repos et ça n'arrête pas de sonner | je veux être tranquille pendant une semaine | je pars et je ne veux rien recevoir | qu'on me laisse en paix pendant mes vacances | je m'absente quinze jours | marre des messages le soir | je ne veux rien recevoir la nuit | je pars deux semaines",
  "changer-de-restaurant-affiche":
    "je me suis trompé de restaurant | je suis dans le mauvais restaurant | le lien ouvre un autre restaurant | je suis dans le mauvais restaurant | le lien m'a ouvert le mauvais restaurant | je vois pas mon deuxième restaurant | mon autre restaurant a disparu | voir l'autre restaurant | je suis sur le mauvais établissement | passer d'un resto à l'autre | voir mon autre restaurant | basculer sur le deuxième restaurant | choisir le restaurant en haut | les chiffres sont ceux de l'autre restaurant",
  "renvoyer-une-invitation":
    "il n'a pas reçu l'invitation | le lien d'invitation a expiré | le mail d'invitation n'est pas arrivé | le lien d'invitation ne marche plus | l'invitation a expiré | mon collègue ne trouve pas le mail pour s'inscrire | relancer l'invitation | je n'ai pas eu le mail pour entrer | le mail d'inscription n'est jamais arrivé | mon associé ne peut pas entrer",
  "afficher-ou-masquer-un-module":
    "je n'utilise pas le stock | j'ai caché le marketing et mes posts partent encore | je veux juste l'hygiène | je veux seulement le planning | je ne me sers pas de cette partie | enlever un module du menu | il me manque un module | je n'utilise pas les réservations | enlever le marketing du menu | cacher ce qui ne me sert pas | activer la finance | il me manque une partie du menu | simplifier le menu | faire réapparaître un module | je ne me sers pas des achats | je n'ai pas besoin de cette partie | trop de choses dans le menu | je ne vois pas la partie finance",
  "regler-le-son-des-alertes-android":
    "la sonnerie est trop forte | je n'entends pas les alertes | changer le bruit de la notification | changer la sonnerie | l'alerte ne fait pas de bruit | mettre une sonnerie plus forte sur samsung | mon android ne sonne pas | son différent pour altair",
  "changer-les-acces-dun-collegue":
    "je veux que mon adjoint puisse commander | que mon chef puisse passer les commandes | cacher le chiffre d'affaires à mon chef | le stagiaire voit les salaires | il voit des chiffres qu'il ne devrait pas voir | il voit trop de choses | qu'elle ne voie pas les salaires | donner plus de droits à mon second | changer son rôle | il ne doit pas voir les salaires | limiter ce que voit le manager | le chef doit seulement voir la cuisine | changer le rôle de quelqu'un | mon responsable a trop d'accès | autoriser quelqu'un à voir les chiffres | promouvoir un employé manager | mon manager ne doit pas voir la banque | cacher les salaires au chef | qu'elle puisse faire le planning mais rien d'autre | qui a accès à mes données | qui peut voir les salaires | empêcher un employé de voir les chiffres",
  "demander-un-acces":
    "je ne vois pas les salaires | je ne peux plus modifier | je ne peux rien modifier | je n'ai pas le droit d'ouvrir la page | accès refusé | on me dit que je n'ai pas l'autorisation | je n'ai pas le droit d'ouvrir cette page | page interdite | je ne vois pas les finances | il manque un bouton chez moi | vous n'avez pas accès à cette page",
  "relever-les-temperatures":
    "où je mets les tickets de température | où noter les températures | je ne peux pas valider le relevé | la température est refusée | noter un relevé de température | remplir le cahier d'hygiène | on écrit où les températures du jour | le cahier haccp papier c'est fini | noter la température du matin | prendre la température des frigos | faire les relevés du jour | noter la température de la chambre froide | faire le relevé du matin | le frigo est trop chaud | le congélateur est remonté en température | j'ai oublié le relevé d'hier | prendre les températures | combien doit faire un frigo | quelle température pour le congélateur | combien il fait dans le frigo | la vitrine est à dix degrés | le frigo est à sept | température anormale dans la chambre froide | thermomètre du frigo trop haut | la glace fond",
  "ajouter-un-frigo":
    "j'ai acheté un nouveau frigo | nouvelle chambre froide | ajouter un congélateur ou une vitrine réfrigérée | nouveau frigo en cuisine | acheté une armoire froide | créer une chambre froide | ajouter un congélateur | mettre la vitrine réfrigérée dans les relevés | un frigo manque dans la liste | changer le nom d'un frigo",
  "controler-une-livraison":
    "la température du camion était trop haute | le camion frigo est trop chaud | la date du produit est déjà dépassée à la livraison | le livreur a apporté des produits périmés | le produit est périmé à la réception | noter une réception | noter une livraison reçue | on m'a livré du poulet trop chaud | viande livrée trop chaude | livré trop chaud | le camion est arrivé chaud | poisson arrivé chaud | vérifier la température à la livraison | le livreur a laissé les produits dehors | produits frais livrés tièdes | refuser un produit abîmé | vérifier la marchandise à l'arrivée | prendre la température du camion | refuser un colis abîmé | le poisson livré n'est pas frais | contrôle à réception | la viande est arrivée tiède | produit livré avec une date trop courte | noter la température à la réception | le poisson sent mauvais | le lait est arrivé chaud | le livreur a laissé la glace au soleil | les cartons sont mouillés | colis ouvert à la livraison | produits surgelés arrivés fondus | les légumes arrivent abîmés | le poisson livré ne sent pas bon | le camion n'était pas froid | la marchandise est arrivée tiède | refuser une livraison | la barquette est ouverte",
  "cocher-le-nettoyage":
    "noter un nettoyage | la hotte n'est pas nettoyée | nettoyer la chambre froide | on a fini le ménage | qui doit nettoyer ce soir | nettoyer les frigos et les sols | valider le nettoyage | valider le ménage du soir | j'ai nettoyé la hotte | dire que le sol est lavé | nettoyage fait | qui a fait le ménage | plan de nettoyage du jour | la plonge est propre | qui a lavé les toilettes | qui a nettoyé la cuisine hier | est-ce que le sol a été lavé | qui a fait le ménage hier soir",
  "changer-le-plan-de-nettoyage":
    "ajouter une tâche de ménage | nettoyer la hotte une fois par mois | modifier qui nettoie quoi | nettoyer la hotte chaque semaine | modifier la fréquence du nettoyage | enlever une zone à nettoyer | créer le plan de nettoyage | changer le produit utilisé | ajouter les toilettes au nettoyage",
  "annuler-un-releve-faux":
    "je me suis trompé de température | j'ai tapé 12 à la place de 2 | mauvaise température notée pour le congélateur | j'ai mal tapé la température | j'ai mis 30 au lieu de 3 | supprimer un relevé faux | modifier un relevé de température | mauvais chiffre dans le relevé | la température notée est fausse | erreur dans les relevés du frigo",
  "imprimer-une-etiquette-dlc":
    "combien de temps on garde une sauce | faut il jeter la sauce de la veille | j'ai congelé de la viande | étiquette pour un produit congelé | étiquettes de la chambre froide | étiqueter les bacs de la chambre froide | imprimer des étiquettes pour le frigo | étiqueter une préparation maison | mettre une date sur un bac | imprimer les étiquettes de la mise en place | faire une étiquette pour un bac | mettre une date sur une préparation | étiqueter la sauce du jour | date limite sur une boîte ouverte | l'imprimante d'étiquettes | jusqu'à quand je peux garder ce produit ouvert | date de fabrication sur le bac | produit entamé | un bac sans date | on ne sait pas quand ça a été fait | noter quand la sauce a été ouverte | boîte ouverte sans étiquette",
  "regler-les-durees-de-conservation":
    "combien de jours se garde une sauce | jusqu'à quand garder un produit ouvert | changer la durée d'une dlc | durée de vie d'une préparation | combien de jours se garde la mayonnaise | la date calculée est fausse | conserver une viande cuite trois jours | dlc secondaire | combien de temps garder une mousse au chocolat | jambon ouvert combien de jours | peut-on resservir ce plat demain | la soupe d'hier est-elle encore bonne | durée de vie du tiramisu",
  "photographier-les-etiquettes":
    "la photo de l'étiquette est illisible | tracer une viande | d'où vient cette viande | garder la photo des étiquettes | prendre en photo le numéro de lot | traçabilité de la viande | prendre en photo l'étiquette de la viande | garder les numéros de lot | étiquette du boucher | où vient le bœuf | conserver les étiquettes des produits | je dois garder les emballages",
  "retrouver-danciens-releves":
    "voir seulement les relevés non conformes | exporter les non conformes en excel | où sont les relevés de l'an dernier | retrouver une température notée la semaine dernière | relire le nettoyage du mois dernier | télécharger les températures en excel | qui a fait le relevé de mardi | tout ce qui n'allait pas ce mois-ci",
  "retrouver-un-lot":
    "d'où vient ce poulet | retrouver l'étiquette d'un produit servi la semaine dernière | chercher un numéro de lot | d'où vient ce produit | quand ai-je reçu ce poulet | quel jour on a servi ce poisson | retrouver l'étiquette d'un produit utilisé la semaine dernière | remonter l'origine d'un produit | de quel fournisseur vient cette viande | d'où viennent mes huîtres | qui m'a livré ce poisson",
  "suivre-un-refroidissement":
    "le plat refroidit depuis des heures | la soupe est encore chaude | refroidir une sauce en cellule | passer un plat en cellule | faire redescendre un bouillon en température | refroidir une marmite de sauce | cellule de refroidissement | faire descendre la température d'un plat cuisiné | combien de temps pour refroidir un plat | le bouillon a mis trop longtemps à refroidir | plat chaud à mettre au froid | moins de deux heures pour refroidir | j'ai laissé la viande refroidir trop longtemps | mettre un plat chaud au frigo | la soupe de midi pour ce soir | mise en cellule de refroidissement",
  "decongeler-un-produit":
    "steak haché décongelé | sortir du poisson du congélateur | mettre à décongeler | combien de temps après décongélation | décongélation au frigo | combien de temps garder un produit décongelé | viande surgelée pour le service | mettre des crevettes à décongeler",
  "controler-un-plat-chaud":
    "température à cœur du poulet | maintien au chaud du plat du jour | cuisson d'un steak haché | plat tenu au bain-marie | vérifier que le poulet est bien cuit | température à cœur | remise en température | le plat n'est pas assez chaud | cuisson du steak haché | maintien au chaud du buffet | réchauffer un plat de la veille | la viande est encore crue | le poulet n'est pas assez cuit | la volaille est rose | réchauffer la soupe de midi | servi froid",
  "controler-lhuile-de-friture":
    "l'huile est noire | changer l'huile de la friteuse | tester le bain de friture | tester l'huile avec une bandelette | bain de friture | quand jeter l'huile | la friteuse fume | huile usagée",
  "traiter-une-action-corrective":
    "le frigo est en rouge | la température est en rouge | clore un écart | fermer un écart d'hygiène | terminer une action corrective | la vitrine réfrigérée est à 9 degrés | la chambre froide est trop chaude | du verre cassé dans les glaçons | un verre s'est cassé dans le bac | coupure de courant cette nuit | panne d'électricité pendant la nuit | plus d'électricité dans les frigos | le frigo est trop chaud que faire | température trop haute | noter ce que j'ai fait après un problème d'hygiène | la chambre froide est montée en température | que faire après une température trop haute | un relevé est en rouge | il y a une non-conformité | noter ce que j'ai fait du produit | fermer une alerte haccp | anomalie à corriger | j'ai jeté le contenu du frigo en panne | le frigo est resté ouvert | des plats sont restés dehors toute la nuit | la viande est restée sur le plan de travail | la chaîne du froid a été coupée | la température est montée que faire des produits | panne de frigo pendant la nuit | produit oublié hors du frigo | le congélateur est à moins dix | congélateur pas assez froid",
  "verifier-les-rappels-de-produits":
    "un produit rappelé à la radio | lot contaminé à la listeria | rappel conso | est-ce que j'ai ce produit dangereux | un produit est rappelé | alerte listeria | un lot dangereux vendu par mon fournisseur | produits retirés de la vente | salmonelle dans des œufs | ai-je un produit concerné par un rappel | une alerte sur un fromage | on parle d'un produit dangereux aux informations | des boîtes de conserve à ne pas manger | camembert contaminé",
  "remplir-une-liste-de-controle":
    "remplir une checklist | remplir une liste de contrôle | la check-list d'ouverture | vérifications avant le service | liste de fermeture | checklist d'ouverture | contrôle avant de fermer | liste des choses à faire à la fermeture | vérifier le gaz avant de partir | tâches du matin avant le service | qui a fermé hier soir",
  "preparer-un-controle-dhygiene":
    "la répression des fraudes arrive | l'inspecteur vient d'entrer | contrôle des services vétérinaires | être prêt pour une inspection | les services vétérinaires sont là | contrôle sanitaire surprise | la ddpp arrive | l'inspectrice d'hygiène demande le classeur | montrer les relevés au contrôleur | quoi montrer aux services d'hygiène | sortir le dossier haccp en pdf | la dame de l'hygiène est arrivée | on m'annonce un contrôle sanitaire demain | il veut voir les températures | un inspecteur est en cuisine | l'inspecteur arrive dans dix minutes | un inspecteur est à la porte | l'inspecteur est là | inspection surprise | comment prouver que la chambre froide est propre | montrer que le nettoyage est fait | prouver mes relevés de température | montrer que tout est aux normes",
  "donner-un-acces-au-controleur":
    "montrer les relevés à l'inspecteur | l'inspecteur veut voir mes papiers d'hygiène | qr code pour l'inspecteur | l'inspecteur veut regarder sur son téléphone | montrer le dossier sans donner mon compte | lien pour le contrôle sanitaire | laisser le contrôleur regarder les relevés",
  "faire-une-visite-blanche":
    "s'entraîner avant une inspection | faire mon propre contrôle d'hygiène | s'entraîner au contrôle | est-ce que je suis prêt pour un contrôle | auto-évaluation hygiène | audit interne hygiène | faire comme si l'inspecteur venait | quelle note j'aurais au contrôle | j'ai peur du contrôle | est-ce que ma cuisine est aux normes",
  "regler-les-heures-haccp":
    "une heure de relevé ne sert à aucun équipement | je pars en vacances qui fait les températures | changer l'heure du relevé | à quelle heure prendre les températures | le rappel sonne trop tôt | relevé seulement le matin | combien de relevés par jour | décaler l'heure des températures | le rappel tombe pendant le service",
  "valider-le-plan-de-maitrise-sanitaire":
    "le classeur hygiène | mon plan de maîtrise sanitaire est-il à jour | écrire le pms | faire mon pms | plan de maîtrise sanitaire | document hygiène obligatoire | classeur haccp à jour | signer le pms | mes procédures d'hygiène | analyse des dangers",
  "importer-un-ancien-historique-haccp":
    "récupérer mes relevés de l'ancien logiciel | reprendre l'historique d'hygiène | j'étais sur un autre logiciel d'hygiène | récupérer mes anciens relevés | transférer l'historique de températures | garder les données de mon ancienne tablette",
  "brancher-une-sonde":
    "qui me prévient si le frigo tombe en panne la nuit | surveiller le frigo tout seul | relevé automatique des frigos | thermomètre connecté | capteur de température | température automatique du frigo | capteur dans la chambre froide | ne plus relever à la main | la sonde n'envoie plus rien | installer un capteur | sonde bluetooth | ma sonde ne marche plus",
  "verifier-un-thermometre":
    "mon thermomètre est-il juste | étalonner la sonde | tester le thermomètre dans la glace | le thermomètre est faux | mon thermomètre n'est pas précis | calibrage | ma sonde donne n'importe quoi | mon thermomètre dit n'importe quoi | la température affichée est fausse | thermomètre déréglé",
  "declarer-une-intoxication":
    "toxi infection | suspicion d'intoxication | plusieurs clients malades | des clients ont été malades | un client a vomi | plainte après un repas | intoxication alimentaire | un client a été malade | des clients ont mal au ventre | quelqu'un a vomi | on m'accuse d'avoir rendu malade un client | plusieurs personnes malades après le repas | repas témoin | une cliente a eu mal au ventre après le repas | un client dit que le poisson l'a rendu malade | une dame a vomi | un client a fait une allergie à table | un client à l'hôpital après avoir mangé ici",
  "indiquer-les-jours-fermes":
    "je veux fermer deux semaines en août | on ferme pour les vacances | fermeture annuelle du restaurant | fermer le lundi définitivement | on n'ouvre plus le lundi | on ferme le 1er janvier | on est ouvert le 1er mai | ouvrir un jour férié | on ouvre exceptionnellement lundi | fermeture annuelle | on ferme en août | le restaurant est fermé le lundi | fermeture exceptionnelle | fermé le lundi | congés annuels du restaurant | on n'ouvre pas demain | jour férié fermé | fermeture exceptionnelle pour travaux | le relevé est demandé alors qu'on est fermé | vacances du restaurant | fermeture pour l'été | on ferme le 25 décembre | on ne travaille pas le premier mai | on sera fermés en août | fermé pour noël | on ferme exceptionnellement jeudi | on va fermer trois semaines en août | le restaurant ferme pour les vacances | fermé pour travaux | fermer le mardi | on ferme un jour de plus par semaine | nouveau jour de fermeture | on n'ouvre plus le dimanche",
  "suivre-les-nuisibles":
    "j'ai vu une souris | des cafards en cuisine | crottes de rat | passage du dératiseur | il y a des cafards | un rat dans la réserve | souris dans la cuisine | traces de rongeurs | contrat de dératisation | insectes dans la farine | piège à souris | une mouche dans l'assiette | des bêtes dans la réserve | des fourmis en cuisine | j'ai vu un cafard | crottes de souris | des guêpes en terrasse | une abeille dans la salle | des moucherons au bar",
  "suivre-la-formation-hygiene":
    "signer les règles d'hygiène | le salarié prêté doit signer les règles d'hygiène | un renfort signe les règles d'hygiène | qui est formé à l'hygiène | attestation de formation haccp | le nouveau doit faire la formation hygiène | qui a fait la formation haccp | certificat hygiène du cuisinier | formation obligatoire en hygiène | attestation de formation périmée | former un commis à l'hygiène",
  "noter-un-prelevement-de-laboratoire":
    "le labo est passé | résultats d'analyse | échantillon envoyé au laboratoire | analyse d'un plat par un labo | résultat de laboratoire | analyse bactériologique | le labo est passé prendre des échantillons | prélèvement de surface",
  "controler-lassiette":
    "vérifier le dressage | l'assiette n'est pas conforme | qualité des plats envoyés | photo du plat avant l'envoi | vérifier la présentation | le plat ne ressemble pas à la photo | contrôle au passe | poids de la portion | qualité des assiettes",
  "travailler-sans-wifi":
    "altair ne répond plus pendant un relevé | mon relevé est-il perdu | gardé sur l'appareil | le contrôle d'huile n'est pas parti | la box est en panne | plus de réseau en cuisine | coupure internet pendant le service | internet est coupé | la connexion saute | hors ligne avec la tablette | le wifi ne va pas jusqu'à la cuisine | enregistrer les températures sans internet | plus d'internet en cuisine | la box a sauté | pas de réseau dans la cave",
  "voir-lhygiene-de-tous-ses-restaurants":
    "comparer l'hygiène de mes établissements | quel restaurant n'a pas fait ses relevés | haccp du groupe | suivre l'hygiène à distance",
  "ajouter-une-personne-au-haccp":
    "mettre un nom sur la tablette hygiène | le nouveau cuisinier n'apparaît pas sur la tablette | mon prénom n'est pas sur la tablette | choisir qui fait le relevé | nouveau cuisinier sur la tablette | enlever un ancien de la tablette | qui signe les relevés",
  "changer-de-prestataire-nuisibles":
    "nouvelle société de dératisation | changer l'entreprise qui vient pour les souris | j'ai changé de dératiseur | le contrat nuisibles est avec quelqu'un d'autre",
  "retirer-un-frigo":
    "le frigo est vide je le coupe | on n'utilise plus ce frigo | on a jeté le frigo | ce congélateur ne sert plus | enlever un frigo de la liste | vieux frigo parti à la benne | le frigo est parti à la casse | on n'utilise plus cette chambre froide | supprimer un congélateur | frigo éteint pour l'hiver | enlever un frigo des relevés | j'ai vendu le congélateur | le frigo est mort je le jette | j'ai remplacé le vieux frigo | jeter un frigo cassé",
  "repondre-a-un-client-allergique":
    "un client ne mange pas de gluten | que peut manger une personne allergique aux fruits à coque | y a-t-il du lait dans ce plat | une cliente ne mange pas de gluten | allergie aux arachides | y a-t-il du lait dedans | plat sans lactose | un client est intolérant | quels plats sans fruits à coque | que contient ce plat | il y a des œufs dans le dessert | est-ce qu'il y a des noix dedans | y a-t-il de l'arachide dans le dessert | une dame est cœliaque | puis-je servir ce plat à quelqu'un d'allergique",
  "faire-le-planning":
    "mettre deux personnes le vendredi soir | mettre plus de monde samedi | mettre quelqu'un en plus dimanche | mon boulanger commence à 3 h | mon pâtissier commence à 4 h | voir le programme de la semaine sur mon téléphone | voir la semaine de l'équipe sur mon téléphone | j'ai supprimé un shift par erreur | remettre un horaire effacé | un salarié veut partir plus tôt vendredi | planning de la semaine prochaine pareil que celle-ci | deux salariés veulent le même week-end de repos | le planning est faux | décaler un service d'une heure | corriger une erreur dans le planning | copier la semaine dernière | refaire le même planning | rentrer les horaires de la semaine prochaine | mettre les horaires de toute l'équipe | planning de la semaine prochaine | créer un planning | planning du mois prochain | mettre quelqu'un samedi soir | besoin de quelqu'un | il me faut du monde ce week-end | mettre quelqu'un sur le service du soir | organiser la semaine de l'équipe | ajouter un shift | organiser les horaires de la semaine | mettre quelqu'un en repos | ajouter un service à un serveur | recopier la semaine dernière | changer l'horaire d'un employé | déplacer un shift | il me manque du monde vendredi soir | remplacer un absent | faire les emplois du temps | mettre un serveur le soir au lieu du midi | qui vient travailler dimanche | je veux deux serveurs samedi | mettre paul en cuisine lundi | deux absents il faut réorganiser | échanger les horaires de deux salariés | changer le jour de repos | je suis en sous-effectif | on ne sera pas assez ce week-end | qui bosse dimanche | qui travaille demain soir | qui est là ce midi | deux jours de repos de suite | donner un week-end de repos | son jour de repos | qui fait la fermeture | quelles heures peut faire un apprenti de 17 ans | heures d'un mineur | un mineur peut-il travailler le soir | qui est de service samedi",
  "trouver-un-remplacant":
    "remplacer quelqu'un de malade ce soir | qui remplace le chef pendant son congé | qui je peux appeler pour ce soir | elle ne vient pas ce soir qui appeler | qui peut venir à sa place | il me manque quelqu'un ce soir | un serveur ne vient pas qui peut le remplacer | trouver quelqu'un au dernier moment | mon cuisinier me lâche ce soir | qui est libre demain | remplacer un absent | un extra pour ce soir | donner son service à un autre",
  "ecrire-une-note-du-jour":
    "écrire un mot pour le jour sur le planning | prévenir l'équipe d'un gros groupe samedi | noter un événement dans le planning | laisser un message sur le planning",
  "publier-le-planning":
    "qu'est-ce qu'il faut vérifier avant de publier le planning | relire le planning avant de l'envoyer | envoyer les horaires à l'équipe | l'équipe ne voit pas la semaine prochaine | prévenir tout le monde des horaires | les salariés ne voient pas le planning | montrer le planning aux employés | prévenir qu'un horaire a changé | mes employés n'ont pas reçu leurs horaires",
  "imprimer-le-planning":
    "imprimer les horaires de la semaine | sortir les horaires sur papier | afficher les horaires en cuisine | planning sur papier | sortir la semaine en pdf | planning en pdf | afficher les horaires au vestiaire | sortir la feuille de la semaine | télécharger le planning | plusieurs copies du planning | mettre le planning au mur | sortir le planning sur papier | coller les horaires sur la porte",
  "faire-signer-le-planning":
    "envoyer les heures à signer à un salarié parti | que chacun signe ses horaires | signature des heures de la semaine | signature des heures | feuille d'heures signée | émargement de l'équipe | preuve que le salarié est d'accord avec ses heures | valider les heures avec le salarié",
  "ajouter-un-salarie":
    "ajouter un salarié | contrat d'un saisonnier en cdd | contrat apprenti | prendre un apprenti | j'embauche quelqu'un | un nouveau commence lundi | recruter un serveur | créer la fiche d'un extra | nouvelle recrue | j'embauche un cuisinier | nouveau serveur | prendre un extra pour samedi | créer la fiche d'un employé | recruter un apprenti | engager quelqu'un | faire un contrat de travail | un saisonnier arrive | premier jour d'un employé | quelqu'un commence demain | un stagiaire arrive | je prends un apprenti | deux extras pour ce week-end | j'ai trouvé un plongeur | entrer une nouvelle personne dans l'équipe | embaucher un cousin | embaucher quelqu'un de la famille | carte vitale d'un nouveau salarié | carte vitale | j'ai pris quelqu'un pour les fêtes | un renfort pour l'été | quelqu'un arrive en septembre | une nouvelle recrue commence demain | j'embauche pour les week-ends | on accueille un jeune en alternance | j'ai trouvé un nouveau cuisinier | je prends du monde pour la saison | quelqu'un remplace la personne en congé maternité | ma nièce vient aider dimanche | un ami vient donner un coup de main | mon fils travaille avec moi cet été | quelqu'un vient aider en cuisine | est-ce que je dois déclarer un membre de ma famille",
  "changer-un-salarie-de-restaurant":
    "déplacer un salarié dans mon autre restaurant | il part travailler dans l'autre restaurant | muter un cuisinier | muter un serveur | il va travailler dans l'autre établissement | transférer un employé",
  "envoyer-la-dpae":
    "un salarié commence demain | il commence lundi que faut-il faire | l'urssaf refuse ma déclaration | dpae sans réponse | la dpae n'est pas passée | déclarer une embauche à l'urssaf | déclaration avant la prise de poste | déclarer un salarié à l'urssaf | déclaration avant embauche | j'ai oublié de déclarer un employé | déclarer un extra | la déclaration d'embauche est-elle partie | accusé de réception urssaf",
  "donner-un-acces-a-un-salarie":
    "je partage mon mot de passe avec mon équipe | toute l'équipe utilise mon mot de passe | former mon équipe à altair | le salarié n'a pas reçu son lien pour se connecter | envoyer le lien de l'appli à un salarié | montrer altair à mon équipe | expliquer l'appli à mes employés | il ne voit pas ses horaires sur son téléphone | mon serveur veut l'application | envoyer le lien à un employé | le salarié veut voir ses horaires sur son téléphone | compte pour un serveur | mon employé n'arrive pas à se connecter | code pour l'application planning | l'équipe doit installer l'appli | envoyer l'accès au nouveau | un serveur ne voit pas ses horaires | mon équipe ne trouve pas l'appli pour ses horaires | les jeunes veulent leurs horaires sur leur portable | envoyer un lien au salarié pour qu'il voie son planning | les salariés ne voient pas le planning | planning pas visible par les employés | un salarié a perdu son accès | mon employé n'arrive plus à entrer dans l'application | une employée ne voit pas son planning | mon équipe n'a pas l'application | il n'a pas reçu ses codes",
  "importer-son-equipe":
    "ajouter tout le monde d'un coup | j'ai la liste du personnel sur excel | j'ai la liste du personnel dans un fichier | ajouter tous les employés d'un coup | fichier excel des salariés | reprendre l'équipe de mon ancien logiciel | trente salariés à entrer",
  "enregistrer-un-depart":
    "envoyer le dernier bulletin à un ancien salarié | envoyer le certificat de travail par mail | envoyer ses papiers à un salarié parti | supprimer quelqu'un de l'équipe | un salarié veut son certificat de travail | le salarié est encore dans la liste alors qu'il est parti | un ancien salarié apparaît encore | virer quelqu'un | je dois licencier un employé | mettre un serveur à la porte | combien de préavis pour une démission | durée du préavis | il part quand s'il démissionne aujourd'hui | mon second part en retraite | départ à la retraite | licencier pour faute grave | je le vire | virer un employé | rupture conventionnelle | je me sépare d'un serveur | rompre une période d'essai | arrêter la période d'essai | mettre fin à l'essai | il a démissionné | licencier quelqu'un | rupture conventionnelle | fin de contrat d'un saisonnier | solde de tout compte | fin de contrat | le cdd se termine | certificat de travail | abandon de poste | il ne vient plus travailler | mon cuisinier me quitte | elle arrête de travailler ici | attestation france travail | elle s'en va | mon chef de rang me quitte | il quitte l'entreprise | un salarié part à la fin du mois | dernier jour d'un employé | mon commis s'est barré | il a trouvé un autre travail | je me sépare d'un employé | quelqu'un ne revient plus | supprimer un salarié | enlever un employé de l'équipe | un commis est parti sans prévenir | il a claqué la porte | il a quitté son poste | elle est partie du jour au lendemain | il ne reviendra plus | le responsable de salle s'en va | mon second s'en va vendredi | mon chef part vendredi | c'est son dernier jour samedi | il quitte le restaurant fin du mois | le stagiaire a fini hier | fin de stage | l'extra ne reviendra plus | son dernier service était samedi | la saison est finie pour lui",
  "suivre-les-visites-medicales":
    "médecine du travail | rendez-vous chez le médecin du travail | visite d'embauche | rendez-vous médical d'un salarié | le médecin du travail a écrit | visite de reprise | elle doit voir le médecin du travail | retour après un long arrêt | un salarié doit passer sa visite | convocation à la médecine du travail | elle revient de congé maternité | retour de congé maternité | elle rentre de son congé mat | un salarié revient de congé maternité",
  "ajouter-une-mutuelle":
    "il refuse la mutuelle | affilier un salarié à la complémentaire santé | dispense de mutuelle | il ne veut pas de la mutuelle | complémentaire santé | inscrire à la mutuelle | justificatif de mutuelle | affilier un employé | la mutuelle de l'entreprise rembourse quoi | un salarié refuse la mutuelle | il a déjà la mutuelle de sa femme | carte de mutuelle d'un employé",
  "repondre-a-une-absence":
    "combien de congés il lui restera si j'accepte | son solde de congés passe sous zéro si j'accepte | voir le solde avant d'accepter un congé | elle demande si elle peut avoir son lundi | un salarié demande son lundi pour un rendez-vous | un serveur veut son samedi | il demande son samedi | accepter une demande de congé | refuser des vacances | quelqu'un demande son vendredi | un salarié demande des congés | demande de vacances | elle veut poser son samedi | valider un congé | j'ai une demande d'absence en attente | il demande un jour de repos | ils veulent tous partir en août | il veut partir en juillet | elle demande si elle peut avoir son lundi | un employé veut son week-end | puis-je refuser des congés | il veut ses vacances pendant noël | paul veut poser trois jours | mon chef veut trois jours | mon second demande son samedi | il veut partir une semaine en février | elle demande un jour de repos | mon serveur veut ses vacances en août",
  "poser-un-arret-recu":
    "un salarié m'a envoyé son arrêt maladie | j'ai reçu un arrêt maladie | l'arrêt reçu n'est pas au planning | mettre l'arrêt de karim au planning | que faire d'un arrêt reçu",
  "poser-une-absence":
    "mettre une absence depuis mon téléphone | poser un congé avec le téléphone | il y a eu un décès dans la famille d'un salarié | comment on fait pour les congés | congé sans solde | mettre un salarié en congé sans solde | donner un jour de congé | mon cuisinier est malade | mon apprenti est absent demain | noter un arrêt de travail | mettre un salarié en vacances | absence injustifiée | un serveur est malade | arrêt de travail | congé maternité | il est en vacances la semaine prochaine | elle ne vient pas aujourd'hui | noter une absence injustifiée | accident du travail d'un employé | jour férié posé | congé paternité | grossesse d'une salariée | enfant malade | elle s'est foulé la cheville | il est à l'hôpital | mon cuisinier a la grippe | un salarié s'est cassé la jambe | il a un certificat du médecin | absente depuis trois jours | elle est en arrêt | le chef n'est pas là aujourd'hui | un employé attend un bébé | mon serveur ne vient pas ce soir | un employé ne vient pas demain | ma serveuse est enceinte | elle part en congé maternité | mon cuisinier prend sa semaine | il est absent toute la semaine | congé paternité d'un employé | son fils est malade elle ne vient pas | un salarié est à l'hôpital | il a été hospitalisé | elle s'est fait opérer | il est immobilisé un mois",
  "corriger-un-solde-de-conges":
    "les congés de l'an dernier ont disparu | reprendre les soldes de congés du bulletin | le nombre de jours de congés est faux | combien de jours il lui reste | ajouter des congés payés | le nombre de congés est faux | combien de congés payés lui reste-t-il | il a droit à combien de jours | ajouter des jours de congé | congés de l'année dernière | compteur de vacances",
  "regler-le-report-du-matin":
    "couper le report automatique | le report du matin ne marche plus | les heures ne se reportent plus toutes seules | valider les heures automatiquement chaque matin",
  "voir-le-mois-au-planning":
    "voir qui est en congé en août | qui est en vacances en juillet | voir tout le mois du planning | combien de personnes absentes ce mois | voir les congés de toute l'équipe",
  "installer-la-pointeuse":
    "code de la pointeuse | faire badger l'équipe à l'entrée | tablette de pointage | mettre en place la badgeuse | pointer en arrivant | badgeuse | tablette pour pointer à l'entrée | faire pointer l'équipe | horodateur | mettre une pointeuse | les salariés signent en arrivant | comment les salariés pointent | montrer à un nouveau comment badger | je veux savoir à quelle heure ils arrivent | contrôler les heures d'arrivée | l'équipe pointe sur une feuille | apprendre à pointer | un nouveau ne sait pas pointer | comment on badge",
  "corriger-un-pointage":
    "alerte de retard alors qu'il est arrivé | départ pointé trop tard | il est parti plus tôt que son pointage | départ pointé deux heures après | un salarié part plus tôt ce soir | il manque des heures à un salarié | le salarié a oublié de reprendre après sa pause | fin de pause oubliée | youssef dit qu'il est parti à 23 h | un salarié me donne son heure de départ | karim a fait combien d'heures cette semaine | combien d'heures il a fait | modifier les heures d'une personne après coup | changer les heures déjà faites | un serveur a pointé mais il était pas là | quelqu'un a pointé à sa place | il a oublié de badger | mauvaise heure d'arrivée | elle est partie plus tôt que noté | ajouter des heures oubliées | il n'a pas pointé | heure d'arrivée fausse | elle a oublié de pointer en sortant | le pointage est faux | ajouter une pause oubliée | valider les heures de la semaine | il a pointé deux fois | l'heure de fin manque | la badgeuse dit neuf heures alors qu'il est venu à huit | il est parti plus tôt | heure de départ oubliée | la tablette a mis la mauvaise heure | il conteste ses heures | le retard compté est faux | il est arrivé une heure en retard | elle est partie plus tôt que prévu | il dit avoir fini à minuit | l'heure d'arrivée est fausse | un employé a oublié de badger en partant | les heures d'hier sont fausses | le chef est arrivé à 19h au lieu de 18h | il a badgé deux fois | qui était présent hier",
  "envoyer-la-paie-a-la-comptable":
    "heures complémentaires d'un salarié | jours fériés dans l'export de la paie | combien d'heures a fait un salarié ce mois-ci | total des heures d'un salarié sur le mois | fermer le mois de paie | boucler la paie du mois | transmettre les heures du mois | variables de paie | la comptable attend les éléments de salaire | éléments variables de paie | envoyer les heures au comptable | faire la paie | fin de mois des salaires | le cabinet attend les heures | préparer les salaires | récapitulatif des heures du mois | clôturer les heures | la comptable a besoin des heures | le cabinet me réclame les absences | transmettre les primes au comptable | tout envoyer pour faire les paies | les heures du mois pour le bulletin | la comptable part en vacances et veut les heures avant",
  "distribuer-les-bulletins":
    "j'ai déposé les bulletins mais personne ne les voit | les salariés n'ont pas reçu leur bulletin | envoyer les fiches de paie | donner les bulletins à l'équipe | donner les fiches de paie | envoyer les bulletins de salaire | un employé réclame sa fiche de paie | déposer les bulletins | mettre les fiches de paie en ligne | mail avec la fiche de salaire | les employés n'ont pas reçu leur paie | envoyer les fiches de paye | mes salariés veulent leurs fiches de paye | il n'a pas eu son bulletin | où déposer les paies reçues du cabinet",
  "suivre-les-navigo":
    "rembourser le transport | pass navigo d'un employé | justificatif de métro | remboursement transport | carte de métro d'un salarié | pass navigo | rembourser la moitié du transport | justificatif de transport | abonnement de bus d'un employé | elle veut se faire rembourser son métro | il réclame son titre de transport | rembourser la carte de bus d'un employé",
  "fixer-les-objectifs-du-planning":
    "supprimer un objectif du planning | enlever l'objectif de masse salariale | retirer un objectif | fixer un objectif de masse salariale | limiter les heures par semaine | budget d'heures | combien d'heures je peux planifier | ne pas dépasser un budget de salaires | plafond de masse salariale | être averti si le planning coûte trop cher | pourcentage de personnel à ne pas dépasser | nombre d'heures maximum par semaine",
  "preparer-un-controle-urssaf":
    "l'urssaf vient | inspection du travail | dossier pour un contrôle social | l'inspection du travail débarque | contrôle de l'urssaf | papiers des salariés à montrer | l'inspecteur du travail demande les contrats | travail au noir contrôle",
  "faire-le-duerp":
    "document unique | évaluer les risques du métier | risques professionnels | document unique d'évaluation des risques | risques au travail | évaluer les dangers en cuisine | document obligatoire sécurité des salariés | mettre à jour le document unique | brûlures et coupures risques",
  "traiter-un-acompte":
    "un salarié veut un acompte | il veut une avance sur sa paie | donner de l'argent avant la fin du mois | verser un acompte | avance sur salaire | un employé demande une avance | il veut être payé avant | demande d'argent d'un salarié | il a besoin d'argent avant sa paie | donner une avance de 200 euros | acompte | donner un acompte à un salarié | il veut son argent avant la fin du mois",
  "noter-une-saisie-sur-salaire":
    "un huissier réclame une partie du salaire | pension alimentaire retenue sur la paie | lettre d'huissier pour un employé | retenue sur salaire | pension alimentaire à prélever | dette d'un salarié à retenir | courrier du tribunal sur la paie d'un employé | saisie attribution",
  "faire-un-avenant":
    "un salarié veut travailler moins | un salarié veut faire plus d'heures | passer un salarié à mi-temps | réduire les heures d'un salarié | je veux augmenter tout le monde de 3 pour cent | augmenter un salarié | augmenter les salaires | l'apprenti a eu 21 ans | mon apprenti change d'âge | augmenter le salaire de l'apprenti | le contrat de quelqu'un se termine bientôt | son cdd finit à la fin du mois je veux le garder | prolonger un contrat qui se termine | augmenter un salarié | passer à temps plein | changer les heures du contrat | nouveau poste pour un employé | augmentation de salaire | passer à temps partiel | il devient chef de rang | changer de poste | modifier le contrat | augmenter le taux horaire | prolonger un cdd | baisser ses heures | passer en cdi | il passe chef | augmenter quelqu'un | elle veut faire plus d'heures | passer un cdd en cdi | il veut passer à mi-temps | changer son contrat | nouvelle fonction pour un salarié | ma serveuse change de poste | il passe chef de rang | elle passe à temps partiel après sa maternité | plus de responsabilités et meilleur salaire | il gagne plus à partir de mars | augmenter le salaire de mon second",
  "saisir-une-prime":
    "récompenser un serveur | prime de fin d'année | bonus exceptionnel | bonus pour l'équipe | récompenser un employé | prime exceptionnelle | treizième mois | verser un 13e mois | payer le 13e mois à un salarié | ajouter une prime sur la paie | gratification | donner 200 euros de plus à quelqu'un | donner un bonus | remercier un employé avec de l'argent | un petit plus sur la paie | je veux récompenser mon équipe | cadeau de fin d'année en argent | primer le chef | primes de fin d'année | prime de noël | donner une prime à toute l'équipe",
  "voir-le-cout-de-lequipe":
    "combien coûte vraiment une heure de travail | le vrai coût d'une heure de serveur | prix d'une heure de personnel | combien me coûte mon personnel | masse salariale du mois | poids des salaires | combien je paie de salaires | coût du personnel aujourd'hui | combien coûte une soirée en personnel | charges patronales | coût horaire d'un employé | combien je paie de cotisations | combien me coûtent les extras | ce que me coûte un serveur avec les charges | le coût des intérimaires",
  "suivre-un-titre-de-sejour":
    "sa carte de séjour expire | papiers d'un salarié étranger | autorisation de travail | autorisation de travail d'un étranger | titre de séjour périmé | récépissé de la préfecture | permis de travail | renouvellement de carte de séjour | ses papiers ne sont plus valables | il n'a pas encore ses papiers | a-t-il le droit de travailler en france | un salarié sans papiers | la préfecture a renouvelé son titre",
  "telecharger-le-registre-du-personnel":
    "imprimer la liste des salariés | liste de mes employés sur papier | liste des entrées et sorties | registre unique du personnel | liste de tous les salariés | entrées et sorties du personnel | registre obligatoire des employés | qui a travaillé ici depuis l'ouverture | liste des gens passés dans l'équipe",
  "faire-signer-un-contrat":
    "imprimer le contrat d'un salarié | envoyer le contrat à signer | signature électronique | son contrat est perdu | faire un cdi | envoyer un contrat à signer | le salarié signe sur son téléphone | contrat de travail à signer | faire signer un document à un employé | signer à distance | le stagiaire n'a rien signé | il travaille sans contrat | envoyer la promesse d'embauche | préparer un contrat pour un extra",
  "enregistrer-des-horaires-types":
    "toujours les mêmes horaires | copier la semaine dernière | créer un modèle de semaine | coupure midi et soir | créer un modèle de shift | horaires du midi et du soir | semaine type | raccourci pour les horaires | service coupé",
  "faire-proposer-le-planning":
    "j'arrive pas à finir le planning | je n'arrive pas à finir mon planning | combien de serveurs pour samedi | combien de personnes en salle ce week-end | que le planning se fasse tout seul | remplir la semaine automatiquement | planning automatique | altair fait le planning à ma place | générer les horaires | je n'ai pas le temps de faire le planning | combien de personnes il me faut samedi",
  "deposer-ses-modeles-de-contrat":
    "utiliser le contrat de mon avocat | mettre mon propre contrat type | mon avocat a fait un contrat | utiliser mon contrat word | importer un modèle | contrat type du restaurant | mon propre contrat de travail",
  "reprendre-un-ancien-salarie":
    "j'ai supprimé un salarié par erreur | remettre un salarié archivé | réembaucher quelqu'un | le saisonnier de l'an dernier revient | il revient travailler chez nous | réembaucher un ancien | le saisonnier de l'année dernière revient | remettre un salarié archivé | elle reprend son poste",
  "suivre-la-bande-dheures":
    "qui a fait trop d'heures | compteur d'heures de l'équipe | heures en plus et en moins | heures supplémentaires | il a trop travaillé | compteur d'heures | elle me doit des heures | combien d'heures sup ce mois | modulation | heures à récupérer | il dépasse 39 heures | elle a fait cinquante heures | il fait trop d'heures | combien d'heures il a faites | des heures en trop cette semaine | il n'a pas fait toutes ses heures | heures dues",
  "convertir-les-heures-sup-en-repos":
    "récupérer ses heures | donner un jour de repos à la place | ne pas payer les heures supplémentaires mais les rendre | récupérer ses heures en jour de repos | repos compensateur | ne pas payer les heures supplémentaires | donner un jour de récupération | transformer des heures en repos | un salarié veut récupérer ses heures | rendre des heures en jours de repos",
  "accepter-les-pointages-hors-ligne":
    "badgé pendant la coupure | la badgeuse n'avait plus de réseau | pointages en attente | la pointeuse n'avait pas internet | pointage fait sans connexion | heures envoyées plus tard par la tablette",
  "relancer-une-signature":
    "elle n'a pas encore signé | rappeler de signer | le contrat attend toujours | le salarié ne signe pas | contrat toujours pas signé | document en attente de signature | qui n'a pas encore signé | le plongeur a refusé de signer | il ne veut pas signer",
  "supprimer-un-acompte-non-verse":
    "l'acompte n'a jamais été payé | annuler l'avance d'un salarié | l'avance n'a finalement pas été donnée | annuler un acompte | acompte saisi par erreur | je n'ai pas fait le virement de l'avance",
  "controler-les-bulletins":
    "vérifier les fiches de paie | erreur sur un bulletin | la paie est-elle juste | le salaire du bulletin est-il juste | comparer le bulletin et les heures | la comptable s'est trompée sur une paie",
  "renouveler-une-periode-dessai":
    "il a été malade pendant son essai | l'essai est repoussé par une absence | quand finit vraiment l'essai | prolonger l'essai | l'essai se termine bientôt | prolonger la période d'essai | fin de la période d'essai | je ne suis pas sûr de le garder | essai de deux mois | date limite d'essai",
  "faire-un-avertissement":
    "un salarié refuse de se laver les mains | il refuse les consignes d'hygiène | un salarié arrive en retard tous les jours | sanctionner un salarié | il arrive toujours en retard | lettre de reproche | mise à pied | sanctionner un employé | courrier disciplinaire | il est toujours en retard | il a mal parlé à un client | faute d'un salarié | convoquer un employé | insolence | il ne prévient jamais quand il est absent | il refuse de travailler | il boit pendant le service | elle est insolente avec le chef | il a volé dans la caisse | absence sans prévenir | il répond mal | un employé a mal parlé à un collègue | un salarié a insulté quelqu'un | un cuisinier s'est battu | il refuse d'obéir | il se moque des consignes | elle est tout le temps en retard | un salarié vole dans la caisse | il manque de respect aux clients | sanctionner un comportement | recadrer un salarié par écrit | il a abandonné son poste | il fume devant les clients | il est sur son téléphone tout le service | il casse le matériel exprès",
  "changer-les-infos-dun-salarie":
    "apprenti sans date de naissance | la date de naissance manque sur la fiche | stagiaire sans date de naissance | il manque des infos sur la fiche de mon nouveau salarié | nouveau rib d'un employé | elle s'est mariée et change de nom | corriger son numéro de sécu | un employé a déménagé | nouveau rib d'un salarié | changer son numéro | son nom a changé après le mariage | numéro de sécurité sociale | corriger la fiche d'un employé | contact d'urgence",
  "passer-une-commande":
    "plus de papier toilette | j'ai plus de papier toilette | comment ça marche la commande | j'ai commandé par téléphone et je veux le noter | commander par téléphone et le noter | il manque des verres je les commande où | la commande minimum n'est pas atteinte | je n'atteins pas le franco | commander du poisson pour vendredi | il faut que je commande | commander des légumes | racheter du café | il me faut du beurre pour demain | faire les courses | commander chez metro | commander de la viande | il me faut des légumes pour demain | faire une commande fournisseur | envoyer un bon de commande | je n'ai plus de lait il faut en racheter | acheter de la marchandise | commander à boire | il n'y a plus de sel | on n'a plus de pain | il manque des citrons pour ce soir | faut que je rachète des serviettes | je dois refaire le plein de boissons | commander des œufs | plus de sucre | on n'a plus de gobelets | on n'a plus de serviettes en papier | il n'y a plus de produit vaisselle | plus de gaz pour les siphons | on manque de tout | je n'ai plus d'huile",
  "programmer-une-commande-habituelle":
    "arrêter les commandes automatiques pendant les vacances | commander la même chose chaque semaine | commande automatique | arrêter la commande du mardi | la même commande toutes les semaines | commande automatique du lundi | commande récurrente | commander le pain chaque jour | répéter une commande | le boulanger livre tous les matins | recommander comme la semaine dernière | toujours la même liste le vendredi",
  "recevoir-une-livraison":
    "le fournisseur a remplacé un produit par un autre | le livreur a mis un autre produit à la place | la photo du bon de livraison est mal lue | il manque des articles dans la livraison | on a commandé 2 et reçu 0 | le livreur a repris des bouteilles | le livreur a laissé la moitié de la commande | il manque la moitié des cartons | livraison incomplète | le maraîcher a livré trop de salades | livré en trop | la marchandise est arrivée | cocher ce qui est livré | le bon de livraison | le livreur est là | ranger la marchandise dans le stock | valider un bon de livraison | la commande est arrivée | entrer les produits reçus | livraison incomplète | colis reçu | le livreur attend | un camion est devant la porte | metro vient de livrer | bon de livraison | revoir la photo du bon de livraison | retrouver le bon du livreur",
  "demander-un-avoir":
    "le fournisseur a livré un autre produit | ce n'est pas le bon produit | deux caisses oubliées et livreur reparti | faire un avoir au poissonnier | le poisson n'était pas frais je veux un avoir | me faire rembourser par le fournisseur | légumes abîmés à la livraison | produit facturé mais pas reçu | produit abîmé à rembourser | le fournisseur doit me rembourser | tomates pourries à la livraison | il manque un carton | marchandise renvoyée | note de crédit | on m'a facturé un produit non livré | les salades sont pourries | les fruits livrés sont trop mûrs | la moitié est abîmée | marchandise immangeable | je veux être remboursé par mon fournisseur | ils ont oublié la moitié de la commande | les fruits sont noirs | des légumes abîmés sont arrivés | les herbes sont fanées | j'ai payé deux fois le même boucher | réglé la même facture deux fois | payé en double | mon fournisseur me doit de l'argent | me faire rembourser par un fournisseur | j'ai trop payé mon fournisseur | facture réglée en double",
  "exporter-les-prix":
    "exporter la mercuriale d'un fournisseur | récupérer mes prix dans un fichier excel | imprimer la liste des prix | envoyer mes tarifs au chef | sortir tous mes prix d'achat | télécharger la liste des prix fournisseurs",
  "copier-ses-fournisseurs":
    "reprendre les fournisseurs de mon autre restaurant | j'ouvre un deuxième restaurant avec les mêmes fournisseurs | copier mes fournisseurs | transférer les fournisseurs vers un autre établissement | exporter la liste des fournisseurs",
  "convertir-un-pdf":
    "transformer un pdf en powerpoint | passer un pdf en word | mettre un pdf dans excel | récupérer un tableau d'un pdf | changer un word en pdf | faire un pdf avec des photos | convertir un fichier | mettre mon menu word en pdf",
  "mettre-un-mot-de-passe-sur-un-pdf":
    "protéger un pdf avec un code | verrouiller un document pdf | que personne n'ouvre mon pdf | enlever le mot de passe d'un pdf",
  "verifier-les-durees-de-travail":
    "combien d'heures max par jour | il a fait trop d'heures dans la journée | pause obligatoire non respectée | il fait 45 heures cette semaine c'est légal | est ce qu'il travaille trop d'heures | employé mineur | un mineur peut travailler le soir | horaires d'un apprenti de 17 ans | il a fait 50 heures la semaine dernière | elle a travaillé trop longtemps | il a travaillé sans pause | quelqu'un a fait plus de 48 heures cette semaine | le repos entre deux services est trop court | mon cuisinier a trop travaillé | qui a dépassé les heures autorisées | pas assez de repos entre deux journées | est-ce que je respecte le temps de travail | plus de onze heures dans la journée | il a fait trop d'heures | il finit à minuit et reprend à 8 h | combien d'heures maximum par semaine | fini tard et reprend tôt le lendemain",
  "depublier-le-planning":
    "annuler le planning envoyé | j'ai publié le planning trop tôt | annuler la publication du planning | le planning est parti avant que je finisse | cacher le planning à l'équipe | je veux reprendre le planning publié",
  "supprimer-des-shifts-en-masse":
    "vider toute la semaine au planning | effacer tous les horaires de la semaine | enlever les horaires de tout le monde | on ferme une semaine il faut enlever les horaires",
  "annuler-des-heures-validees":
    "j'ai validé de mauvaises heures | je me suis trompé en validant les heures | revenir sur des heures validées | modifier un pointage déjà validé",
  "corriger-un-contrat":
    "je me suis trompé dans le contrat | mauvais salaire dans le contrat | corriger la date d'embauche | faute dans le contrat",
  "supprimer-une-fiche-salarie":
    "effacer un employé créé par erreur | j'ai créé deux fois le même salarié | supprimer une fiche en double de l'équipe | enlever quelqu'un que je n'ai jamais embauché",
  "noter-les-disponibilites-dun-salarie":
    "mon étudiant a cours le mardi | elle ne peut pas travailler le mercredi | un extra disponible seulement le week-end | jours où il n'est pas libre",
  "annuler-une-facture-dachat":
    "je me suis trompé de prix sur une facture déjà enregistrée | corriger une facture déjà validée | la facture n'est pas au bon restaurant | facture saisie dans le mauvais restaurant | j'ai saisi une facture par erreur | je me suis trompé dans une facture fournisseur | supprimer une facture d'achat | facture enregistrée deux fois à la main",
  "retirer-un-plat-de-la-carte":
    "j'ai effacé une recette par erreur | j'ai archivé un plat par erreur | retrouver une recette supprimée | rupture ce soir on enlève le plat | je veux arrêter un plat | arrêter de vendre un plat | j'ai effacé une fiche technique | retrouver une fiche technique archivée | ma recette a disparu | plus de tartare ce midi comment je le dis en salle | mettre un plat en rupture | le plat du jour est fini | il n'y a plus de dorade ce soir | plus de ce plat pour ce soir | un plat est épuisé | ce plat n'est plus à la carte | enlever un plat | supprimer une recette | on ne fait plus ce dessert | changer de carte pour l'hiver",
  "supprimer-les-prix-dun-fournisseur":
    "effacer tous les tarifs d'un fournisseur | j'ai importé le mauvais fichier de prix | vider la mercuriale",
  "mettre-une-facture-en-attente":
    "je ne veux pas payer cette facture tout de suite | bloquer le paiement d'une facture | je conteste une facture | attendre avant de payer le fournisseur",
  "corriger-les-visites-dun-client":
    "j'ai oublié de tamponner la carte | j'ai mis un tampon de trop | ajouter une visite à un client | corriger les points de fidélité",
  "passer-un-cadre-au-forfait-jours":
    "un cadre au forfait jours | passer un cadre au forfait en jours | mon directeur ne compte pas ses heures | cadre sans heures supplémentaires",
  "importer-une-mercuriale":
    "importer mes produits | ma mercuriale en photo | j'ai les prix du fournisseur en photo | prix au carton et produit au kilo | le prix importé n'est pas dans la bonne unité | les prix du saumon | charger la liste de prix du fournisseur | nouveau tarif en pdf | catalogue du grossiste | liste de prix du fournisseur | nouveaux tarifs | tarif en pdf | mettre à jour les prix du grossiste | catalogue fournisseur | fichier excel de prix | j'ai reçu les nouveaux tarifs | le fournisseur m'a donné sa grille de prix | prix du poisson chez mon fournisseur | prix du saumon au kilo | le tarif du poissonnier",
  "ajouter-un-fournisseur":
    "mon fournisseur n'est pas dans la liste | je ne trouve pas mon fournisseur | je change de fournisseur de légumes | on change de fournisseur | nouveau boucher | travailler avec un nouveau maraîcher | créer un fournisseur | je travaille avec un nouveau grossiste | jours de livraison du fournisseur | je prends un autre boucher | un nouveau maraîcher me livre | j'ai changé de grossiste | je veux travailler avec quelqu'un d'autre pour le poisson",
  "comparer-les-prix":
    "fournisseur trop cher | mon fournisseur est trop cher | chez qui c'est le moins cher | quel fournisseur choisir | trouver moins cher | qui vend le moins cher | meilleur prix pour le beurre | où acheter mes tomates | différence de prix entre deux fournisseurs | je paie trop cher mon huile | trouver moins cher ailleurs | qui a les meilleurs tarifs | chez qui prendre mon café",
  "voir-les-hausses-de-prix":
    "mon food cost monte | mon coût matière augmente | d'où vient le prix du beurre | le beurre a augmenté | tout devient plus cher | les prix ont grimpé | la viande a pris cher | tout augmente | quels produits coûtent plus cher qu'avant | évolution du prix de la viande | mon fournisseur a monté ses prix | inflation des achats | un fournisseur a augmenté ses tarifs | le café a pris vingt pour cent | l'huile n'arrête pas de monter | pourquoi je paie plus cher qu'avant | le prix du saumon explose | tout augmente en ce moment | le prix de l'huile a doublé",
  "faire-un-inventaire":
    "comment ça marche le stock | stock de vin | combien il me reste de vin | stock | comment je fais un inventaire | faire un inventaire | lancer un inventaire | commencer un inventaire | compter la réserve | compter les bouteilles de la cave | comptage de fin de mois | qu'est-ce qui reste en stock | compter le stock | inventaire de fin de mois | compter les bouteilles | valeur de mon stock | faire l'état du stock | combien j'ai en marchandise | combien il reste de bouteilles | ce qu'il y a dans la cave | qu'est-ce qu'il me reste en stock | inventaire | faire mon inventaire | j'ai compté deux fois la même chose | recommencer le comptage | compter à deux | corriger une ligne du comptage | compter ce qu'il y a dans la chambre froide | compter la marchandise des frigos",
  "faire-un-inventaire-express":
    "stock | compter vite quelques produits | recompter juste les viandes | vérifier quelques produits | compter juste les produits chers | petit inventaire | contrôle rapide du stock | compter seulement la viande",
  "declarer-une-perte":
    "repas offert à un client | bouteille offerte | combien j'ai perdu en poubelle ce mois | ce qu'on a jeté ce mois | je jette trop de nourriture | on a jeté des plats ce soir | le poulet a une drôle d'odeur | la viande sent mauvais | deux kilos de saumon à jeter | j'ai de la viande à jeter | jeter de la marchandise | j'ai cassé des bouteilles | plat renversé | produits périmés à la poubelle | j'ai jeté de la viande | produit périmé à la poubelle | assiette cassée | gaspillage | une bouteille s'est brisée | plat renvoyé par un client et jeté | vol de marchandise | nourriture perdue | j'ai fait brûler un gratin | la salade ne sent pas bon | j'ai fait tomber une caisse | œufs périmés | mon apprenti a renversé la sauce | le plat est raté | tout le bac est à jeter | casse de verres | les avocats sont trop mûrs | fruits pourris | légumes fanés à jeter | les légumes sont pourris | des fruits abîmés à jeter | la marchandise a tourné | on a brûlé une plaque | un plat est tombé par terre | des bouteilles cassées | les fruits sont trop mûrs | tout le bac est à la poubelle | la viande sent mauvais | le frigo est tombé en panne et tout est perdu | on a trop cuisiné hier | il reste trop de plats en fin de service | trop de préparation à jeter | j'ai commandé trop de poisson il part à la poubelle | trop de légumes ils vont pourrir | on m'a volé une bouteille | il manque une bouteille au bar | tout ce qu'on a jeté cette semaine | invendus du jour",
  "creer-une-fiche-technique":
    "je veux mettre un plat du jour | ajouter un plat du jour | créer un menu à 25 euros | faire une formule entrée plat dessert | créer la formule du midi | combien de verres par bouteille de vin | coût d'un verre de vin | mettre un menu enfant | ajouter un plat à la carte | faire un nouveau plat | écrire la recette d'un plat | nouveau plat à la carte | combien me coûte un plat | quantités d'une recette | écrire une recette | calculer le coût d'un plat | ingrédients d'un plat | nouvelle recette à la carte | coût matière | ajouter un nouveau dessert | grammage | c'est quoi une fiche technique | modifier une recette | j'ai changé un ingrédient dans mon plat | combien me revient ma pizza | ce que me rapporte un plat | coût d'une assiette | combien de portions je fais avec dix kilos | la part de gâteau me revient à combien | mettre ma carte dans le logiciel | recette du jour | la recette d'un dessert | une recette de mousse au chocolat | combien me coûte vraiment un plat | le coût d'une assiette | combien coûte mon steak frites | ce que me revient un dessert | calculer le coût des ingrédients | coût matière d'une pizza | changer le menu du midi | mettre un nouveau plat à la carte | je change ma carte | on ne sert plus ce plat | enlever un plat de la carte | arrêter un plat | retirer un dessert du menu",
  "suivre-une-fiche-de-fabrication":
    "faire la recette pour 40 personnes | recette pour 40 personnes | préparer dix litres de sauce | faire une recette pas à pas | adapter les quantités à cinquante couverts | faire dix litres de sauce | multiplier une recette | préparer une recette pour cinquante personnes | peser les ingrédients | suivre la recette étape par étape | production du jour",
  "trouver-son-prix-de-vente":
    "à combien vendre un plat | quel prix sur la carte | ma marge sur un dessert | coefficient | à combien vendre mon plat | fixer le prix d'un menu | coefficient multiplicateur | quel prix mettre sur la carte | mon plat est-il assez cher | marge sur un cocktail | combien je gagne sur un café | combien me rapporte mon plat du jour | mon plat est-il rentable | quelle marge je fais sur une bière | je vends trop bon marché",
  "relier-les-ventes-aux-fiches":
    "il n'y a pas de marge sur mon plat | la marge du plat est vide | le café n'est pas un plat dans mes ventes | une vente qui n'est pas une recette | mettre un article hors stock | que le stock baisse quand je vends | associer un plat de la caisse à sa recette | les plats de la caisse ne correspondent pas | associer un plat vendu à sa recette | la marge du plat est vide | plat sans fiche technique | noms différents entre la caisse et mes recettes",
  "montrer-les-allergenes":
    "est-ce qu'il y a du sésame dans le burger | y a-t-il des fruits à coque dans ce dessert | y a-t-il du gluten dans la sauce | un produit à vérifier dans les allergènes | allergènes à vérifier | liste des allergènes pour les clients | liste des allergènes pour les clients | affiche allergènes en salle | affiche des allergènes | tableau allergènes obligatoire | menu avec allergènes | document allergènes à imprimer",
  "fixer-un-budget-dachat":
    "ne pas dépenser trop en marchandises | limite d'achats du mois | ne pas dépenser trop chez les fournisseurs | limite d'achats par semaine | être prévenu si je commande trop | plafond de dépenses en marchandise | enveloppe pour les courses",
  "verifier-que-la-commande-est-partie":
    "ma commande n'est pas partie par mail | l'e-mail de commande n'est pas parti | le fournisseur n'a rien reçu | ma commande est-elle bien envoyée | pas de réponse du fournisseur | le mail de commande n'est pas arrivé | le livreur dit qu'il n'a pas de commande | renvoyer la commande | les légumes arrivent toujours en retard | le livreur ne vient pas | ma commande n'est pas arrivée | toujours pas livré | le camion a deux heures de retard | mon fournisseur livre en retard",
  "annuler-une-commande":
    "j'ai commandé deux fois la même chose | commande partie au mauvais fournisseur | je me suis trompé dans ma commande | commandé en double | trop commandé | stopper une commande envoyée | j'ai commandé trop | erreur dans ma commande | commande en double | changer la quantité après l'envoi | je ne veux plus de cette livraison | ajouter un produit à une commande déjà partie | j'ai commandé quarante au lieu de quatre | j'ai cliqué deux fois sur envoyer | je me suis trompé de fournisseur | trop de tomates commandées | commande partie deux fois",
  "commander-pour-plusieurs-restaurants":
    "la commande groupée n'est pas partie | valider la commande groupée | grouper les achats | une seule commande pour tous mes restaurants | grouper les commandes | une seule commande pour mes deux restaurants | achats du groupe | commander pour tout le monde",
  "comparer-ses-restaurants":
    "comparer mes deux restaurants | quel restaurant marche le mieux | mes établissements côte à côte | lequel de mes restaurants gagne le plus | chiffres du groupe | quel établissement marche le mieux | vue d'ensemble de mes restaurants | classement de mes restaurants",
  "transferer-un-produit":
    "envoyer des produits à l'autre restaurant | prêter de la marchandise entre établissements | dépanner l'autre resto | dépanner mon autre restaurant | prêter des caisses de vin à l'autre adresse | envoyer du stock ailleurs | déplacer de la marchandise entre deux restaurants",
  "retirer-un-produit":
    "il y a deux fois le même produit | produit en double | le produit apparaît deux fois | rayer un produit que je ne commande plus | ne plus acheter un article | enlever un produit du stock | je n'achète plus ce produit | supprimer un article du stock | un produit en double | produit arrêté | nettoyer la liste des produits | enlever un ingrédient de la liste | je ne veux plus voir ce produit dans la liste",
  "creer-un-produit":
    "ajouter un nouvel article | le produit n'est pas dans la liste | nouvel article | ajouter un ingrédient | un produit n'est pas dans la liste | ajouter une bouteille au stock | créer une référence",
  "regler-les-seuils-de-stock":
    "recevoir un mail quand le stock est bas | me prévenir quand il manque du lait | alerte rupture | stock minimum | ne plus tomber à court | être prévenu quand il n'y en a plus | rupture de stock | il n'y a plus de café | alerte quand le stock est bas | on est toujours à court de pain | je tombe en panne de produits | quantité à garder d'avance | on découvre trop tard qu'il n'y en a plus | personne ne m'a dit qu'il manquait du vin | savoir quoi racheter | le produit part trop vite | il n'y avait plus de bière hier soir | je n'ai plus d'huile et personne ne m'a prévenu | on n'a plus de beurre et personne n'a rien dit",
  "reperer-le-stock-qui-dort":
    "stock trop élevé | j'ai trop de stock | produits qu'on n'utilise jamais | marchandise qui traîne depuis des mois | bouteilles jamais vendues | produits qu'on n'utilise pas | trop de stock | des produits traînent en réserve | argent bloqué dans le stock | marchandise qui ne tourne pas | bouteilles invendues | j'ai trop de tomates en réserve | des conserves que personne ne prend | le frigo est plein de choses oubliées | plus de place dans le congélateur",
  "ajouter-les-photos-des-produits":
    "où sont passées mes photos | mettre une image sur un article | reconnaître les produits en photo | mettre des images sur les produits | photo d'un article | images du catalogue",
  "ranger-les-categories-de-produits":
    "classer mes produits | mettre les boissons ensemble | classer les produits | trier par famille de produits | créer une catégorie | un produit est dans la mauvaise catégorie",
  "saisir-une-facture-a-la-main":
    "ajouter ma note d'essence | noter un ticket d'essence | ajouter un ticket de péage | taper une facture papier | la facture n'est pas dans altair | entrer une facture papier | taper une facture | facture sans pdf | ajouter un ticket de caisse d'achat | je n'ai que la version papier | j'ai payé en liquide | j'ai acheté au marché en espèces | j'ai juste un ticket de caisse | des courses payées avec ma carte | un achat au supermarché | entrer un petit achat | j'ai acheté au marché | un achat fait au marché",
  "mettre-a-jour-les-prix-avec-les-factures":
    "les prix de mes produits sont vieux | actualiser les prix d'achat | les prix se mettent à jour tout seuls | le prix de la facture n'est pas le bon dans le stock | prix d'achat pas à jour | changer les prix d'après la facture",
  "noter-un-repas-du-personnel":
    "panier repas | ce que mange l'équipe | repas des employés | le staff a mangé | l'équipe a mangé | plat mangé par un serveur | avantage en nature | repas offert au staff | manger du personnel | les cuisiniers mangent sur place | le chef mange ici le midi",
  "comprendre-un-stock-qui-ne-bouge-pas":
    "le stock ne descend pas | les quantités restent les mêmes après les ventes | le stock reste pareil après les ventes | mes ventes ne baissent pas le stock | le stock ne diminue pas | stock toujours identique | quantité en stock fausse | stock négatif | le stock affiche zéro alors qu'il en reste | altair dit que j'en ai dix et j'en ai deux | le nombre de bouteilles n'est pas juste | le champagne affiché est faux, j'en ai plus que ça",
  "negocier-un-prix":
    "demander une remise au fournisseur | faire baisser le prix de la viande | demander une remise | obtenir un rabais | faire baisser le prix du poisson | mail pour discuter les tarifs | menacer de changer de fournisseur | mon grossiste est trop cher | mon boucher abuse sur les prix | mon fournisseur est hors de prix | c'est devenu trop cher chez lui | je veux payer moins cher mon poisson | faire baisser le prix du café",
  "corriger-un-inventaire-valide":
    "j'ai compté dix au lieu de cent | je me suis trompé de chiffre en comptant | je me suis trompé dans l'inventaire | erreur de comptage après validation | erreur dans l'inventaire | je me suis trompé en comptant | rouvrir l'inventaire | modifier un comptage terminé",
  "reclamer-un-ecart-au-fournisseur":
    "deux caisses oubliées et livreur reparti | il manque des cartons | facturé plus que livré | la quantité livrée est fausse | la facture ne correspond pas à la livraison | on m'a facturé plus que reçu | prix différent entre commande et facture | erreur de facturation du fournisseur | trop facturé | le fournisseur m'a volé | on m'a compté un carton de trop | il a facturé dix au lieu de huit | le prix de la facture n'est pas celui prévu | je paie des choses que je n'ai pas eues | le montant de la facture fournisseur est faux | il manque des légumes dans la livraison | il manque deux cartons | on m'a livré moins que prévu | j'ai payé plus que ce que j'ai reçu | la quantité livrée n'est pas la bonne | on m'a compté trop de bouteilles",
  "retrouver-une-saisie-sans-reseau":
    "ce que j'ai tapé sans internet a disparu | ma saisie n'est pas partie | ma réception a disparu | livraison saisie sans internet | la saisie n'est pas partie | brouillon perdu dans la chambre froide | j'ai fermé la page avant d'enregistrer | j'ai quitté la page sans enregistrer",
  "archiver-un-fournisseur":
    "mon fournisseur a déposé le bilan | on ne travaille plus avec lui | je n'achète plus chez lui | on a arrêté avec ce grossiste | supprimer un fournisseur | je ne travaille plus avec lui | fournisseur en faillite | enlever un grossiste de la liste | arrêter avec un fournisseur | mon fournisseur a fermé | je ne travaille plus avec ce grossiste | je change de fournisseur de pain | il ne livre plus chez nous",
  "compter-un-produit-en-litres":
    "changer l'unité d'un produit | en kilos au lieu de pièces | compter au litre | passer de carton à kilo | acheter en caisse et compter en bouteille | combien de pièces dans un carton | unité de mesure fausse | les bouteilles sont comptées en cartons | le stock compte en caisses | un fût fait trente litres",
  "recevoir-les-prix-par-email":
    "le fournisseur envoie ses tarifs par mail | prix du jour reçus par mail | le fournisseur m'envoie ses tarifs par mail | lire les prix dans mes mails | transférer un tarif reçu | tarifs automatiques",
  "relier-pennylane":
    "connecter ma compta | brancher le logiciel du comptable | brancher pennylane | clé pennylane | synchroniser les factures | relier mon logiciel de comptabilité | pennylane ne se connecte pas",
  "relier-la-caisse":
    "la caisse n'apparaît pas | je ne vois pas ma caisse | la caisse n'est pas là | le z de caisse | connecter la caisse enregistreuse | les ventes n'arrivent pas toutes seules | brancher cashpad | ventes automatiques depuis la caisse | recevoir le chiffre d'affaires de la caisse | quelle caisse est compatible | relier mon tpe | je ne vois pas les ventes de ma caisse | faire arriver les tickets de caisse tout seuls",
  "importer-les-ventes":
    "importer le z de caisse | entrer le chiffre d'affaires à la main | fichier de caisse | entrer mon chiffre d'affaires | ajouter les ventes à la main | fichier de ventes excel | mes ventes ne sont pas dans altair | charger un export de caisse | noter la recette du jour | mes ventes d'hier ne sont pas là | il manque les ventes de samedi | les ventes ne sont pas arrivées",
  "savoir-si-je-gagne-de-largent":
    "où je vois le bénéfice | charges du mois trop élevées | comparer avec l'année dernière | est-ce que je fais mieux que l'an dernier | est-ce que je gagne plus que l'an dernier | je gagne moins que l'année dernière | mon bénéfice est négatif | pourquoi je perds de l'argent | combien je peux me payer | me verser un salaire | combien je peux prendre pour moi | est-ce que je suis rentable | combien il me reste à la fin du mois | je perds de l'argent | mon bénéfice | combien je gagne par mois | résultat du mois | est-ce que le restaurant marche | perte ou profit | combien il me reste à la fin | je travaille à perte | est-ce que je m'en sors | est-ce que je gagne ma vie | mon affaire tourne-t-elle | où passe mon argent | je travaille beaucoup et je n'ai rien | est-ce que je gagne des sous | est-ce que je perds des sous",
  "completer-une-donnee-manquante":
    "mes chiffres sont bizarres | pourquoi mon bénéfice est vide | mon résultat ne s'affiche pas | il n'y a pas de bénéfice affiché | pourquoi il n'y a pas de chiffre | donnée manquante | un chiffre est vide | il n'y a pas de chiffre affiché | pourquoi c'est écrit donnée manquante | information absente | la case reste vide | aucun résultat dans le tableau",
  "ajouter-une-charge-fixe":
    "mon loyer a augmenté | noter l'électricité et l'assurance | frais de tous les mois | entrer le loyer | abonnement internet du restaurant | assurance mensuelle | frais fixes | électricité tous les mois | ajouter une dépense régulière | noter l'expert-comptable dans les charges | l'électricité me coûte cher | noter edf | facture d'eau tous les mois | ajouter le gaz | je paie un leasing | abonnement téléphone | payer edf | payer le gaz et l'électricité | mon loyer augmente | le loyer change | mon assurance a augmenté",
  "arreter-une-charge-fixe":
    "j'ai fini de payer le leasing | je ne paie plus cette assurance | le loyer a augmenté | résilier un abonnement payé tous les mois | la charge n'existe plus | changer le montant de l'assurance | fin d'un leasing | edf a augmenté | mon loyer passe à cinq mille | l'assurance coûte plus cher maintenant | j'ai changé d'opérateur internet | mon loyer a pris 200 euros | l'électricité a pris 50 euros | mon assurance a pris 10 % | le loyer passe à 3000 | l'électricité a doublé | mon loyer a changé | l'assurance a augmenté | je paie plus de gaz qu'avant",
  "voir-les-factures-a-payer":
    "je dois de l'argent à qui | à qui je dois de l'argent | ce que je dois aux fournisseurs | combien je dois à metro | qu'est-ce que je dois aux fournisseurs | factures en retard | échéances de la semaine | ce que je dois aux fournisseurs | facture impayée | qui dois-je payer | payer mes fournisseurs | on me relance pour une facture | je dois combien à metro | mon fournisseur dit que je n'ai pas payé | combien je dois en tout | facture à régler avant vendredi | j'ai oublié de payer quelqu'un | le chèque du fournisseur est parti | combien on doit au grossiste | ce qui reste à régler",
  "retrouver-une-facture":
    "retrouver la facture de mon fournisseur de poisson du mois de novembre | retrouver la facture qui était trop chère | le comptable me demande les factures du mois | envoyer mes factures au comptable | où est la facture du boucher | chercher une vieille facture | je ne trouve plus une facture | facture d'un fournisseur l'an dernier | où sont mes factures | copie de facture | voir la facture de la viande | où est ma facture de boisson | une facture a disparu | revoir ce que j'ai payé au boucher | où est la facture du plombier | où est passée la facture de l'électricien | la facture de mars dernier | chercher la facture d'une réparation | facture de l'année dernière",
  "deposer-une-facture":
    "la facture est en anglais | prendre une facture en photo | scanner une facture | envoyer une facture reçue par mail | envoyer un pdf au comptable | ajouter une facture reçue par mail | photo d'une facture | mettre une facture dans la compta | transmettre un ticket à pennylane | une facture vient d'arriver | j'ai reçu la facture d'eau | que faire d'une facture reçue | où je mets la facture du plombier | ranger la facture d'un artisan | où mettre une facture reçue",
  "suivre-la-tresorerie":
    "la banque ne se met pas à jour | combien j'ai en banque | argent sur le compte | est-ce que je vais finir dans le rouge | solde du compte | est-ce que je vais être à découvert | solde de la banque | combien j'aurai dans un mois | prévision de trésorerie | est-ce que je peux payer les salaires | relevé bancaire | je suis dans le rouge | est-ce que j'aurai assez pour payer la fin du mois | combien il y a à la banque | combien il restera sur le compte | je n'ai plus d'argent | la banque m'appelle pour un découvert | prévisionnel de trésorerie | assez d'argent pour payer les salaires | pourrai-je payer tout le monde | est-ce que je peux tenir jusqu'au mois prochain | aurai-je assez d'argent en banque | être prévenu quand le compte en banque est bas | alerte quand il reste peu d'argent en banque",
  "fixer-les-objectifs-de-couts":
    "fixer un objectif de coût matière | mettre un objectif de food cost | je veux dépenser moins de trente pour cent en nourriture | objectif de masse salariale du mois | préparer le budget de l'année | faire un budget mensuel | mettre une limite à mes coûts | mes objectifs de l'an prochain | être prévenu si la nourriture coûte trop cher | budget du restaurant pour janvier",
  "simuler-un-changement-de-prix":
    "si j'augmente mes prix | si je passe la formule à vingt euros | effet d'une hausse de la carte | et si j'augmente mes prix | effet d'un euro de plus sur le menu | tester un nouveau tarif | baisser le prix du plat du jour | combien je gagnerais en plus | passer le menu à vingt euros | si je mets le café à trois euros | augmenter la carte de cinq pour cent | qu'est-ce que je gagne si je monte mes prix",
  "repondre-a-un-avis":
    "où voir mes avis | lire mes avis | un avis sur tripadvisor | répondre en anglais à un touriste | ma réponse à un avis n'a pas été publiée | mon avis google n'a pas été publié | google a refusé ma réponse | répondre à un avis méchant | un client a mis une étoile | mauvais commentaire sur google | un client se plaint en ligne | une étoile | critique injuste | un client a laissé un mauvais avis | répondre à un commentaire google | client mécontent sur internet | quoi répondre à une critique | avis négatif | remercier pour un avis | note de deux étoiles | on nous a mis une étoile | un client se plaint sur google | une critique injuste | client déçu qui écrit sur internet | un client se plaint d'un cheveu dans l'assiette | un client mécontent | un client dit qu'il a trop attendu | une cliente s'est plainte du service | réclamation d'un client",
  "automatiser-les-reponses-aux-avis":
    "répondre tout seul aux avis | réponse automatique | que altair réponde à ma place | je n'ai pas le temps de répondre aux avis | répondre tout seul aux cinq étoiles",
  "obtenir-plus-davis":
    "faire laisser un avis à mes clients | avoir plus d'étoiles | qr code pour les avis | avoir plus de commentaires | demander aux clients de noter | qr code sur l'addition | faire monter ma note | je n'ai que dix avis | inciter les clients à donner leur avis | personne ne laisse de commentaire sur google | les clients ne mettent pas d'avis | je n'ai pas assez d'étoiles | faire parler de nous sur google | changer le logo de l'affiche | mettre mon logo sur l'affiche | changer le logo",
  "publier-une-actualite-google":
    "mettre une image avec mon annonce google | ajouter une photo à mon actualité google | annoncer un événement sur google | prévenir d'une soirée spéciale | mettre le menu de noël sur google | mettre une offre sur ma fiche google | parler du plat du jour sur google | concert au restaurant | post google | annoncer la fête de la musique | dire sur google qu'on a une nouvelle carte | faire savoir qu'on ouvre une terrasse | prévenir que la terrasse est ouverte | annoncer un nouveau plat",
  "relier-google-et-les-reseaux":
    "je relie un autre compte google mes avis vont partir | ma fiche google a changé de compte | ma fiche google est passée à un autre compte | j'ai changé de page facebook | changer de page facebook | relier ma nouvelle page instagram | connecter facebook | ajouter mon compte instagram | relier ma fiche google | connecter ma page facebook | brancher instagram | autoriser altair à publier | compte google business",
  "envoyer-une-newsletter":
    "ma newsletter validée le soir part quand | newsletter envoyée la nuit | la newsletter attend 9 heures | écrire à tous mes clients | mail de promotion | faire revenir les clients | mail à tous mes clients | prévenir les clients de la nouvelle carte | envoyer une promotion par mail | campagne d'e-mailing | souhaiter la bonne année aux clients | inviter mes clients à une soirée | dire à mes clients qu'on rouvre | faire revenir du monde en semaine | prévenir les habitués | attirer des clients le mardi | écrire à ceux qui ne viennent plus | envoyer un message à tous mes clients | faire revenir les anciens clients | relancer les clients perdus | une réduction pour les étudiants | faire une offre aux habitués",
  "changer-les-horaires-sur-facebook":
    "changer les horaires sur facebook | mes heures sont fausses sur facebook | facebook dit que je suis fermé | mettre à jour ma page facebook | changer le téléphone sur facebook | corriger l'heure d'ouverture sur facebook",
  "recopier-une-publication":
    "recopier une publication vers un autre restaurant | mettre le même post dans mes deux restaurants | copier un post instagram pour l'autre restaurant | partager ma publication avec mon autre établissement | publier la même photo dans tous mes restaurants",
  "publier-sur-instagram":
    "faire une publication pour la saint valentin | faire une publication pour la st valentin | publication pour noël | post pour la fête des mères | mettre une photo du plat du jour | poster sur facebook | programmer un post | faire une story | poster une photo | publier une story | mettre un plat sur facebook | faire de la pub sur les réseaux | annoncer le menu du jour sur instagram | poster une vidéo | montrer une vidéo du chef | mettre une photo de la terrasse sur les réseaux | faire connaître mon plat du jour | attirer du monde avec instagram",
  "prendre-des-reservations-en-ligne":
    "ma page de réservation ne propose aucune heure | les clients ne trouvent pas d'heure pour réserver | passer le nombre de couverts à 40 | changer le nombre de places en ligne | réservation de vingt personnes | réserver une table | que les clients réservent sur internet | bouton réserver | réservations sur le site | les clients réservent sur internet | lien de réservation | réservation depuis mon site | recevoir des réservations | arrêter le carnet papier de réservation | noter une table pour ce soir | on m'appelle pour réserver | six personnes pour ce soir | mettre un message sur la page de réservation | texte d'accueil de ma page de réservation | changer le texte de ma page de réservation | limiter le nombre de personnes par réservation en ligne | mettre un bouton réserver sur mon site | ajouter des tables en terrasse",
  "fermer-les-reservations-un-jour":
    "plus de réservations pendant les travaux | la réservation en ligne est ouverte alors que je suis en congé | fermé dans haccp mais les gens réservent encore | on peut réserver alors qu'on est fermé | trop de réservations | on est complet samedi | plus de place samedi | on est complet samedi | ne plus prendre de réservations ce soir | bloquer une date | bloquer les réservations | ne plus prendre de réservation ce soir | pas de réservation pendant les vacances | la terrasse est fermée aux réservations | on est plein ce soir | plus de place samedi | bloquer des tables | on ne prend plus personne | la salle est pleine",
  "changer-ou-annuler-une-reservation":
    "deux réservations se chevauchent | deux réservations pour la même table | remettre une réservation annulée | le client du midi est toujours à confirmer | retrouver la résa de madame dupont | chercher une réservation par le nom | chercher une réservation par téléphone | le client n'est jamais venu | une demande de réservation restée sans réponse | le client n'a pas répondu à ma confirmation | classer une demande de réservation passée | ils seront six au lieu de quatre | la table ne vient plus | client qui n'est pas venu | décaler une réservation | un client annule sa table | ils seront huit au lieu de quatre | le client n'est pas venu | changer l'heure d'une table | un client a appelé pour annuler | noter une réservation prise au téléphone | la table de ce soir ne vient plus | ils viennent à six au lieu de quatre | une table veut arriver plus tôt | monsieur martin a décommandé | ils arrivent plus tard que prévu | personne ne s'est présenté | table pour deux ce soir | ils seront neuf finalement | ils arrivent à huit | deux personnes de plus à la table | la table de 20h veut venir à 21h | un client veut décaler sa table | deux personnes de plus sur la réservation",
  "lancer-une-carte-de-fidelite":
    "récompenser les habitués | un café offert après dix visites | récompenser les clients fidèles | un repas offert au bout de dix | programme de fidélité | carte à points | faire revenir les clients | carte sur téléphone pour les habitués | offrir un dessert aux habitués | un café gratuit après dix visites | récompenser ceux qui reviennent",
  "modifier-un-pdf":
    "regrouper deux pdf | mettre deux pdf ensemble | écrire sur un pdf | assembler plusieurs pdf en un seul | remplir un formulaire pdf | réunir deux pdf | fusionner des fichiers | assembler plusieurs pdf | signer un pdf | mettre deux scans en un seul | corriger un document pdf | mettre plusieurs scans dans un fichier | coller deux documents l'un après l'autre | ajouter une page à un contrat | mes photos iphone en pdf | transformer une photo en pdf | une photo en pdf",
  "ranger-les-papiers-du-restaurant":
    "contrat sacem | droit de terrasse | musique dans la salle | autorisation de terrasse | mon bail se termine | fin du bail | bail commercial | où mettre le bail | classer mes documents | garder l'assurance et le kbis | où ranger le bail | garder le kbis | archiver un contrat d'assurance | déposer un papier important | retrouver un document administratif | attestation d'assurance | où est le bail | où je range mes assurances | j'ai perdu un papier important | l'autorisation de terrasse | garder le bail | où mettre le permis d'exploitation | ranger la licence | garder un courrier de la mairie",
  "preparer-un-controle":
    "j'ai un contrôle demain et je veux mes papiers prêts | l'inspection du travail vient demain | le contrôleur est là maintenant | la mairie vient | visite des pompiers | contrôle de la sacem | commission de sécurité | quels papiers montrer | contrôle de la répression des fraudes | documents obligatoires d'un restaurant | la police demande la licence | la dgccrf arrive | licence de débit de boissons | un contrôleur demande nos papiers | la mairie vient voir le restaurant | quelqu'un du ministère est là | un inspecteur du travail vient | l'inspecteur demande mes papiers | la mairie vient voir la terrasse | visite de la commission | on vient vérifier mes papiers | un agent de l'état arrive",
  "tenir-le-registre-de-securite":
    "le contrôle technique de la hotte | faire ramoner la hotte | ramonage de la hotte | faire ramoner le conduit | ramonage | contrôle de la hotte | noter un accident au registre | la mairie demande mon registre de sécurité | brûlure en cuisine | quelqu'un s'est coupé | petit accident dans la cuisine | extincteurs | vérifier les extincteurs | exercice d'évacuation | alarme incendie | extincteurs contrôlés | alarme incendie vérifiée | vérification électrique | registre incendie | passage des pompiers | contrôle du gaz | sortie de secours | les pompiers viennent | l'électricien a tout vérifié | le gaz a été contrôlé | extincteur à changer | un début d'incendie | la friteuse a pris feu | le feu en cuisine | la commission de sécurité passe | les issues de secours | l'alarme incendie a été testée | quels points de sécurité restent à faire",
  "noter-equipements-et-attestations":
    "chaussures à remplacer d'un salarié | une attestation pour mon serveur | attestation de ramonage | certificat de l'électricien | contrôle du gaz | donner une tenue à un salarié | chaussures de sécurité | gants anti-coupure | attestation de vigilance | clés remises à un employé | la société de ménage doit fournir une attestation | blouse et tablier | tenue de travail donnée au cuisinier | donner des gants à un salarié | les cuisiniers veulent des chaussures antidérapantes",
  "suivre-une-panne":
    "le dépanneur vient pendant ma fermeture | rendez-vous du réparateur un jour de fermeture | quand passe le dépanneur | qui s'occupe de la panne | qui gère la panne du four | est-ce que la panne est prise en charge | où en est la réparation | le réparateur est venu | le technicien passe quand | le réparateur est passé | devis de réparation | où en est la réparation du four | pièce commandée pour le lave-vaisselle | facture du dépanneur | le technicien vient demain | le dépanneur ne vient pas | quand vient le réparateur | combien veut le réparateur | la panne est-elle réparée",
  "prevoir-lentretien-dun-equipement":
    "l'appareil est encore sous garantie | date de fin de garantie du four | le frigoriste a vérifié tous les frigos aujourd'hui | le technicien est passé pour l'entretien | faire réviser la chaudière | entretien annuel de la clim | contrat de maintenance | révision de la chaudière | ramonage | entretien de la hotte | vidange du bac à graisse | prochain passage du technicien | rappel d'entretien | quand passe le ramoneur | faire réviser le four tous les ans | nettoyage professionnel de la hotte | contrat d'entretien de l'ascenseur | quand passe le prestataire du gaz | quand vient le ramoneur",
  "voir-ce-que-coutent-les-reparations":
    "réparation gratuite sous garantie | réparation prise en charge par la garantie | combien j'ai dépensé en dépannage | cette machine me coûte trop cher | le four coûte trop cher à réparer | faut-il le changer ou le réparer | budget maintenance | dépenses de réparation cette année",
  "imprimer-laffichage-obligatoire":
    "imprimer toutes les affiches d'un coup | les affiches à mettre au mur | que dois-je afficher aux murs | panneaux obligatoires | affichage des prix et de l'alcool | affiches obligatoires pour les salariés | afficher la convention collective | quoi afficher dans le restaurant | panneau interdiction de fumer | affichage des prix | affiche alcool mineurs | qu'est-ce qui doit être affiché au vestiaire | interdit de fumer en terrasse | quelles affiches mettre au mur | mineurs et alcool panneau | affiche des droits des salariés | quels papiers accrocher au mur du vestiaire | où afficher les numéros d'urgence | quelles affiches dans le vestiaire | l'affiche pour les pompiers | l'affiche interdit de fumer | ce que je dois mettre au mur | le papier à afficher pour les salariés | où est l'affiche à mettre dans le vestiaire | les affiches que la loi demande | afficher les prix",
  "creer-les-fiches-de-poste":
    "décrire le travail d'un commis | missions du chef de rang | décrire le travail d'un serveur | qui fait quoi | rôle de chacun | définir les tâches d'un poste | description de poste | qui s'occupe de quoi | dire à chacun ce qu'il doit faire",
  "fixer-lobjectif-du-mois":
    "chiffre d'affaires à atteindre | but du mois pour l'équipe | objectif de chiffre d'affaires | viser 80 000 euros ce mois | combien je dois vendre par jour | est-ce que je suis en avance sur mon objectif | motiver l'équipe avec un objectif | objectif du mois",
  "demander-un-chiffre":
    "combien de temps pour rembourser mon four | rentabiliser une machine | comparer ce mois avec le mois dernier | on a fait un gros service combien on a fait | combien on a fait hier | taux de conformité haccp | combien d'écarts d'hygiène ce mois | quel jour j'ai le meilleur ticket moyen | top 5 des meilleurs jours | je veux voir les chiffres d'hier | combien on a fait hier | le total des ventes de l'année dernière | combien on a vendu l'an dernier | mon chiffre d'affaires de l'année | quel est mon meilleur plat | prévoir mon chiffre de noël | comparer avec l'année dernière | combien je vais faire le mois prochain | chiffre d'affaires du mois | comparer deux mois de ventes | comparer juillet et août | combien j'ai fait hier | chiffre d'affaires de samedi | combien de couverts la semaine dernière | poser une question sur mes ventes | quel est mon ticket moyen | meilleur jour du mois | mes ventes d'aujourd'hui | qu'est-ce qu'on a fait hier soir | on a fait combien ce week-end | combien de clients samedi | c'était une bonne journée | mon record de ventes | combien de gens ont mangé ici | chiffre du mois dernier | est-ce qu'on a bien travaillé hier | on a fait un bon chiffre | quel plat me rapporte le plus | mon plat le plus vendu | le chiffre d'affaires du mois | mon chiffre d'affaires | est-ce que ma terrasse rapporte | les ventes du midi baissent | combien de cocktails vendus | combien d'heures d'extras ce mois | combien je paie de charges sociales | ce que j'ai encaissé samedi | le ticket moyen baisse | combien de couverts hier | est-ce que le dimanche vaut le coup | combien j'ai dépensé en viande | la recette du jour | la recette de samedi | les recettes de la semaine | la recette d'hier soir | la recette du midi | est-ce que les pauses sont payées | combien d'heures maximum par jour | délai pour prévenir d'un changement de planning | un mineur peut servir de l'alcool | ca du mois en cours | quel vin rapporte le plus | quel plat rapporte le plus | le plat le plus vendu | chiffre d'affaires de ce mois | mon chiffre d'affaires du mois dernier",
  "prevoir-la-tva":
    "je suis perdu avec les taxes | comment récupérer la tva | récupérer la tva sur mes achats | combien de tva je récupère | combien de tva je vais payer | mettre de côté pour la tva | déclaration de tva | tva à mettre de côté | tva collectée | impôts à payer ce mois | tva du trimestre | tva du mois",
  "ajouter-des-photos":
    "retrouver une photo par son nom | chercher une photo | ajouter une photo sur ma fiche google | mettre des photos sur google | photos du restaurant | ajouter des images pour la communication | photos de la salle | mettre des photos de plats | banque d'images du restaurant | déposer des photos | photo de la devanture | images pour les réseaux | la photo de couverture est moche | changer la photo principale | mettre de plus belles photos",
  "repondre-a-un-groupe":
    "un client veut verser un acompte pour un groupe | demander des arrhes | un séminaire de cinquante couverts | repas de fin d'année d'une société | privatiser le restaurant | demande pour quarante personnes | repas d'entreprise | devis pour un mariage | mariage de cinquante personnes | devis pour un anniversaire | un car de touristes | menu de groupe | demande de séminaire | baptême dimanche | fêter un anniversaire chez nous | trente personnes pour un repas | un pot d'entreprise | une famille veut toute la salle | cinquante couverts d'un coup | fêter un départ à la retraite | privatisation | privatisation de la salle",
  "ecrire-sur-whatsapp":
    "envoyer un whatsapp à un client | répondre aux messages whatsapp | envoyer un whatsapp aux clients | message whatsapp | répondre aux clients sur whatsapp | relier whatsapp",
  "envoyer-sa-publication-xiaohongshu":
    "mettre en ligne ma publication xiaohongshu | mon téléphone sonne pour publier en chinois | comment envoyer la publication chinoise | copier le texte chinois dans l'application | la publication xiaohongshu est prête et maintenant | dire que c'est publié sur xiaohongshu",
  "repondre-a-un-commentaire-xiaohongshu":
    "un client m'a écrit en chinois | répondre à un commentaire chinois | je comprends pas le commentaire en chinois | que répondre à un client chinois",
  "noter-les-vues-xiaohongshu":
    "combien de vues sur xiaohongshu | noter les statistiques xiaohongshu | est-ce que mes publications chinoises marchent | j'aime sur xiaohongshu",
  "ranger-ses-plats-par-categorie":
    "créer une catégorie de plats | mettre les desserts à part | changer l'ordre entrées plats desserts | renommer une catégorie de la carte | ajouter une catégorie cocktails | supprimer une catégorie de plats | mes fiches techniques sont en vrac",
  "creer-une-liste-de-controle":
    "ajouter sortir les poubelles à la checklist du soir | photo obligatoire dans la liste de fermeture | rajouter une ligne à la checklist | faire ma propre checklist | ajouter un point à la liste d'ouverture | modifier la liste de fermeture | créer une liste de tâches de fin de service | demander une photo dans la checklist | changer les questions du contrôle d'ouverture",
  "remplir-les-mentions-employeur":
    "où mettre mon numéro urssaf | numéro de cotisant urssaf | mettre le siret sur les contrats | changer le nom de celui qui signe les contrats | l'adresse de l'employeur est fausse sur le contrat | renseigner la mutuelle et la prévoyance de la société | code santé au travail pour la dpae | caisse de retraite sur le contrat",
  "reporter-les-heures-pointees":
    "mettre les heures pointées dans le planning | les heures de la pointeuse vont pas dans le planning | valider la journée avec les pointages | reprendre les heures réelles de la badgeuse",
  "ecrire-son-numero-client":
    "mon fournisseur me demande mon code | où mettre mon numéro client | mon code client chez le grossiste | le fournisseur demande mon numéro de client | numéro client sur le bon de commande",
  "remettre-un-appareil-en-service":
    "la tablette s'est arrêtée comment la remettre en service | la tablette ne marche plus depuis que le chef est parti | une tablette arrêtée parce que la personne est partie | remettre en service un téléphone | l'appareil est marqué arrêté | relancer la borne arrêtée | la pointeuse est arrêtée depuis le départ du responsable",
  "refaire-le-code-dune-tablette":
    "le code de la tablette a expiré | la tablette redemande un code | j'ai perdu le code de la tablette | refaire un code pour la tablette | la tablette s'est déconnectée",
  "ajouter-ses-equipements":
    "j'ai acheté un four comment je l'enregistre | rentrer une nouvelle machine | ajouter mes machines | mettre la liste de mes équipements | ajouter la hotte et le four | enregistrer le lave-vaisselle | j'ai acheté un nouveau four",
  "noter-un-rendez-vous-dentretien":
    "le ramonage est reporté | le ramonage est décalé à une autre date | le passage du technicien est décalé | le ramoneur vient mardi | noter le passage pour la hotte | déplacer le rendez-vous de la maintenance | annuler le rendez-vous d'entretien | le technicien de la clim passe la semaine prochaine",
  "voir-ce-que-rapporte-un-plat":
    "quel plat je dois enlever de la carte | quel plat ne rapporte rien | quel plat garder | combien je gagne sur mon burger une fois tout payé | je ne vois pas la marge d'un plat | combien je gagne sur le tartare | combien me rapporte un dessert | ce que je gagne sur une entrecôte | quel plat me rapporte le plus | sur quel plat je gagne le plus | ma marge sur chaque plat | quels plats sont rentables | ce plat me fait perdre de l'argent | combien je gagne sur une pizza | classer mes plats par marge",
  "retrouver-un-document-dun-salarie":
    "un salarié a perdu son contrat | il veut une copie de son contrat | le contrat de mon plongeur il est où | je cherche le contrat de ma serveuse | retrouver le contrat signé d'un salarié | où est le contrat de mon serveur | voir le dossier d'un employé | la carte d'identité de mon cuisinier | les papiers d'un ancien salarié | où est rangé le titre de séjour",
  "relier-xiaohongshu":
    "brancher mon compte xiaohongshu | connecter xiaohongshu | mon compte chinois n'est pas relié | délier xiaohongshu | changer de compte xiaohongshu",
  "ranger-une-operation-et-les-suivantes":
    "ranger tous les prélèvements edf pareil | cette dépense est mal classée à la banque | mettre une catégorie sur un prélèvement | classer cette opération et les prochaines",
  "annuler-une-liste-de-controle-remplie":
    "je me suis trompé dans la checklist du matin | annuler la liste de contrôle de ce matin | j'ai coché oui au lieu de non | refaire la checklist d'ouverture",
  "corriger-une-actualite-avant-envoi":
    "l'annonce google a une faute | corriger une faute dans l'annonce google | modifier l'actualité google avant qu'elle parte | l'actualité google est en brouillon | google a refusé mon actualité | changer le texte de l'annonce google | annuler l'actualité prévue demain",
  "donner-une-carte-de-fidelite-a-un-client":
    "inscrire madame martin à la fidélité | un client veut s'inscrire à la fidélité | inscrire un habitué",
  "retirer-une-fiche-de-poste":
    "supprimer une fiche de poste | cette fiche de poste ne sert plus | enlever l'ancienne fiche de poste",
  "annuler-une-commande-groupee":
    "annuler la commande des trois restaurants | arrêter la commande groupée | la commande groupée est une erreur | supprimer une commande groupée",
  "signaler-un-probleme-dhygiene":
    "noter un problème d'hygiène | le colis était ouvert à la livraison | j'ai vu quelque chose de pas propre en cuisine | déclarer une non-conformité | signaler un écart haccp",
  "annuler-un-refroidissement":
    "je me suis trompé dans le refroidissement | annuler le refroidissement de la sauce | j'ai mis une mauvaise température au refroidissement | supprimer une mesure de refroidissement",
  "accueillir-une-recrue-en-cuisine":
    "un nouveau commence en cuisine | que montrer au nouveau cuisinier | faire signer les règles d'hygiène au nouveau | premier jour d'un commis | l'extra doit signer les règles d'hygiène",
  "ajouter-une-facture-dentretien":
    "où mettre la facture du ramonage | ranger la facture de la maintenance de la clim | joindre la facture du technicien à la hotte | facture du contrat d'entretien",
  "voir-ses-abonnements":
    "combien je paie d'abonnements | la liste de mes abonnements | mettre canal plus dans les abonnements | l'abonnement internet du restaurant a augmenté | trouver un abonnement que je n'utilise plus | combien me coûtent mes logiciels par mois",
  "preparer-xiaohongshu":
    "attirer des clients chinois | réseau social chinois | attirer les clients chinois | publier en chinois | petit livre rouge | touristes chinois | traduction xiaohongshu | traduire pour xiaohongshu",
  "trouver-un-numero-utile":
    "numéro d'un plombier | appeler une urgence | téléphone de la mairie | numéro du plombier | téléphone de l'électricien | qui appeler en urgence | annuaire | numéro de la mairie | contact du serrurier | trouver un plombier | je cherche un électricien | contact supprimé par erreur | j'ai supprimé un contact | mon fournisseur ne répond plus | le numéro du plombier | contacter le dépanneur",
  "former-la-salle-a-vendre":
    "modifier un qcm | changer les questions du qcm | ajouter une étape de vente | apprendre aux serveurs à proposer un dessert | faire monter le ticket moyen | étapes de service | apprendre à proposer un dessert | les serveurs ne vendent pas assez | étapes du service | comment accueillir un client | vendre plus de vin | questionnaire pour les serveurs | former un nouveau serveur | mes serveurs ne proposent pas de café | faire vendre plus de desserts | expliquer le service au nouveau",
  "faire-une-facture-client":
    "envoyer la facture au client par mail | le client n'a pas reçu sa facture | ma facture client reste en brouillon | finaliser une facture | une société veut une facture | facturer un repas d'affaires | un client veut une facture | facture pour une entreprise | facture au nom de la société | note de restaurant avec tva | éditer une facture de repas | faire un devis | on me demande un reçu avec la tva | une société est venue manger et veut un papier | note de frais pour un client | justificatif de repas | un client veut une note pour ses frais | une facture au nom de sa société | justificatif pour note de frais | le client veut un reçu pour son entreprise | facture avec tva pour un repas d'affaires",
  "changer-ses-horaires-google":
    "changer l'heure de fermeture au dernier moment | mettre mes horaires sur google | horaires sur google | google dit qu'on est fermé | horaires de noël sur google | mauvais horaires sur internet | les heures sont fausses sur google | changer l'heure d'ouverture | on ouvre plus tard maintenant | google affiche les mauvaises heures | google met fermé alors qu'on est ouvert | dire à google qu'on ferme plus tard | changer mon numéro de téléphone sur google | mes coordonnées sur google | on ferme plus tôt en hiver | nouveau jour de fermeture à dire aux clients | on n'ouvre plus le lundi",
  "choisir-ses-mots-cles":
    "le restaurant n'apparaît pas sur google | être premier sur google | on ne me trouve pas sur internet | référencement | mon restaurant n'apparaît pas dans les recherches | être mieux classé | restaurant italien près de moi | les gens ne nous connaissent pas | on n'est pas visible sur internet | les touristes ne nous trouvent pas",
  "repondre-aux-commentaires":
    "commentaires sous mes photos instagram | répondre sur facebook | commentaire sous ma photo | on m'a écrit sur facebook | répondre à un commentaire instagram | message sur les réseaux | cacher un commentaire méchant",
  "completer-une-fiche-client":
    "retrouver un client | noter les goûts d'un habitué | ajouter le téléphone d'un client | un client préfère la terrasse | noter qu'un client est allergique | date d'anniversaire d'un client | retrouver le numéro d'un client | préférences d'un habitué | client important | ajouter un client | une cliente a un nouveau numéro | monsieur martin a changé d'adresse mail | noter les goûts d'un client | un habitué préfère la table du fond | noter une allergie d'un habitué",
  "reunir-deux-fiches-client":
    "le même client est noté deux fois | client en double | deux fois le même nom | fusionner des clients | le client apparaît deux fois",
  "compter-les-commissions":
    "mettre la commission de la plateforme | où je mets la commission uber eats | combien prennent les plateformes de livraison | uber eats me coûte combien | frais de carte bancaire | combien me coûte uber eats | commission deliveroo | livraison à domicile frais de plateforme | ce que prennent les plateformes | est-ce que la livraison rapporte | uber mange toute ma marge | les livraisons me coûtent cher",
  "figer-un-mois":
    "le mois est fermé | le mois est clôturé | je ne peux plus modifier le mois dernier | rouvrir un mois fermé | verrouiller le mois | que les chiffres ne bougent plus | clôturer janvier | clôturer le mois | verrouiller les chiffres | que personne ne change le mois dernier | mois terminé",
  "voir-les-ventes-par-serveur":
    "quel serveur vend le plus | classement des serveurs | qui vend le mieux | chiffre d'un serveur | meilleur vendeur | comparer les serveurs | ventes de chaque employé",
  "reparer-une-connexion":
    "renouveler l'accès meta | relier de nouveau instagram | l'accès à instagram s'arrête bientôt | renouveler l'accès facebook | instagram ne marche plus | google est déconnecté | reconnecter un compte | la caisse ne remonte plus | pennylane est déconnecté | instagram s'est déconnecté | reconnecter google | les données ne se mettent plus à jour | connexion expirée | les ventes d'hier ne sont pas arrivées | les ventes de la semaine dernière manquent | les chiffres sont bloqués depuis trois jours | plus rien n'arrive de la caisse | les données d'hier manquent | la banque ne se met plus à jour | il manque des jours de vente",
  "faire-un-dossier-pour-la-banque":
    "demander un prêt | demander un prêt | mon banquier veut des documents | crédit pour des travaux | la banque veut des documents | dossier pour l'assurance | mon conseiller veut mes chiffres | rendez-vous à la banque | documents pour un crédit | sinistre à déclarer à l'assurance | mon propriétaire veut des garanties | on me demande mes comptes | prouver que mon restaurant va bien | documents pour un bailleur | la banque veut un prévisionnel",
  "suivre-les-factures-client":
    "un client ne m'a pas payé | qui me doit de l'argent | relancer une facture impayée | facture client impayée | relancer une entreprise qui doit de l'argent | acompte d'un client reçu | l'entreprise n'a toujours pas réglé | une entreprise tarde à payer | la société n'a pas réglé son repas | on me doit de l'argent | un client professionnel paie en retard",
  "comparer-les-salaires-aux-ventes":
    "trop de personnel pour les ventes | ratio du personnel | salaires par rapport au chiffre d'affaires | mes salaires sont-ils trop élevés | part du personnel dans le chiffre d'affaires | ratio de masse salariale | les salaires mangent mes ventes | est-ce que j'ai trop de monde pour ce que je vends | le personnel coûte plus que ce que je gagne | rapport entre salaires et chiffre | combien pèsent les salaires | je paye trop de personnel | trop de salaires",
  "preparer-son-bilan":
    "fin d'exercice | documents pour le bilan annuel | bilan annuel | clôture des comptes | résultat de l'année | qu'est-ce que le comptable va me demander en fin d'année | l'année se termine | mon comptable prépare les comptes de l'année",
  "telecharger-le-fec":
    "exporter la compta | fichier des écritures comptables | contrôle fiscal | le comptable veut les écritures | grand livre | exporter la comptabilité | les impôts demandent un fichier | contrôle des impôts | les impôts veulent ma comptabilité | le fisc vient me voir | contrôle du fisc | envoyer les écritures à l'administration | exporter le fec pour mon exercice | sortir le fec de l'année",
  "corriger-le-classement-des-factures":
    "facture rangée dans la mauvaise catégorie | mauvais compte comptable | une facture est dans la mauvaise catégorie | la facture d'électricité est comptée en nourriture | changer la catégorie d'une dépense | mal classé | dépense au mauvais endroit",
  "prevenir-un-fournisseur-paye":
    "le grossiste me réclame une facture déjà payée | le fournisseur dit que je n'ai pas payé | dire au fournisseur que le virement est fait | envoyer la preuve du paiement | avis de paiement | le fournisseur demande si je l'ai payé | envoyer une preuve de paiement | j'ai payé deux fois mon fournisseur",
  "lancer-une-campagne-de-groupe":
    "même publication pour tous mes restaurants | promotion dans tout le groupe | poster dans tous mes restaurants | même promotion partout | annonce commune | communication du groupe",
  "surveiller-son-budget-publicite":
    "la publicité facebook ne marche plus | les chiffres de la publicité sont vieux | la publicité ne se lit plus | la pub me coûte trop cher | je dépense trop en publicité | mes annonces coûtent cher | la pub tourne alors qu'on est fermé | annonces qui tournent pendant les vacances | combien je dépense en pub | publicité facebook trop chère | la pub rapporte-t-elle | budget de communication | google ads",
  "recevoir-le-rapport-marketing":
    "résumé de ma communication par mail | rapport mensuel des réseaux | résumé du mois sur les avis et les réseaux | bilan de ma communication | rapport par mail",
  "trouver-quoi-publier":
    "je n'ai pas d'idée de post | quoi mettre sur instagram cette semaine | quand publier | calendrier des fêtes | idées pour les réseaux | que dire sur instagram | à quelle heure poster | comment attirer plus de monde | faire venir des clients | remplir la salle en semaine",
  "lire-ses-statistiques-instagram":
    "combien de gens voient mes posts | nombre d'abonnés | nombre de vues | combien d'abonnés | ma publication a-t-elle plu | statistiques des réseaux | likes de mes photos | est-ce que mes posts servent à quelque chose",
  "ranger-les-ventes-par-famille":
    "séparer boissons et plats dans les ventes | ventes par catégorie | ventes de boissons | part des desserts | combien de vin vendu | séparer nourriture et boissons | chiffre par type de plat | les desserts ne se vendent pas | je vends plus de vin ou de bière | ce que rapportent les boissons",
  "noter-resultat-rapport":
    "le rapport de la hotte signale des défauts | le contrôle des extincteurs n'est pas conforme | l'électricien a mis des réserves | où noter que le contrôle est non conforme | le rapport dit qu'il y a des anomalies | le contrôleur a trouvé un défaut",
  "remettre-une-ligne-annulee":
    "je me suis trompé d'année sur un contrôle | accident noté avec la mauvaise date | mauvaise date sur le contrôle de l'extincteur | corriger la date d'un accident | j'ai annulé par erreur | récupérer une ligne supprimée | j'ai annulé une vérification par erreur | corriger le registre incendie | erreur dans le registre de sécurité",
  "retirer-un-equipement":
    "on n'a plus ce four | machine vendue | enlever un appareil de la liste | j'ai jeté le vieux four | machine remplacée | appareil qu'on n'a plus | j'ai vendu une machine | j'ai revendu le four | la machine est partie à la casse | le vieux frigo n'est plus là | on a vendu la machine à café | la machine est irréparable | remplacer un appareil en fin de vie | je change de lave-vaisselle | le micro-ondes part à la déchetterie | jeter un vieux four",
  "relancer-une-publication":
    "ma publication est en attente d'envoi | envoi en attente instagram | mon post n'est pas parti | publication échouée | publication en échec | la photo n'a pas été publiée | réessayer de publier | erreur de publication instagram",
  "numeroter-ou-marquer-un-pdf":
    "ajouter des numéros de page | écrire copie en travers | écrire confidentiel sur un document | filigrane copie | logo sur chaque page | mettre des numéros sur mes feuilles",
  "verifier-une-facture-recue":
    "la facture me paraît fausse | facture en double | prix différent de la commande | le total de la facture est-il juste | facture mal calculée | vérifier la tva d'une facture | erreur d'addition sur une facture",
  "savoir-si-je-peux-embaucher":
    "est-ce que je peux embaucher | ai-je les moyens de prendre quelqu'un | ai-je les moyens de prendre quelqu'un | combien coûte un serveur de plus | ai-je les moyens de recruter | combien coûte un salarié de plus | prendre un cuisinier de plus | assez de chiffre pour embaucher | combien de ventes en plus pour payer un serveur | prendre quelqu'un en plus | combien me coûterait un cuisinier | est-ce raisonnable de recruter | un temps plein ça coûte combien | j'ai besoin de bras mais ai-je l'argent",
  "comparer-avec-le-comptable":
    "mes chiffres sont différents de ceux du comptable | mon comptable n'a pas les mêmes chiffres | différence avec la comptabilité | pourquoi le résultat est différent | altair et pennylane ne disent pas pareil | mon comptable dit que je perds de l'argent et altair dit l'inverse",
  "rouvrir-une-panne":
    "la panne est revenue | c'est encore cassé après la réparation | retombé en panne | encore en panne après réparation | j'ai fermé la panne trop vite | devis mal tapé",
  "comparer-son-instagram":
    "voir les autres restaurants sur instagram | mes concurrents font mieux | ce que font les concurrents | mes concurrents ont plus d'abonnés | regarder l'instagram du voisin | comparer avec un autre restaurant",
  "valider-une-publication":
    "relire un post avant qu'il parte | approuver une publication | approuver un post | relire avant de publier | mon community manager prépare les posts | rien ne doit partir sans mon accord",
  "ajouter-une-hotte":
    "nouveau lave-vaisselle | ajouter une machine à café | j'ai acheté un four | nouvel appareil en cuisine | enregistrer le lave-vaisselle | acheté une machine | garantie du four | liste du matériel | nouvelle friteuse | j'ai un nouveau four | on m'a installé un lave-vaisselle | mettre la garantie d'une machine | jusqu'à quand mon four est garanti",
  "signaler-un-avis-faux":
    "retirer un avis méchant | faire enlever un avis injuste | un avis une étoile alors qu'il n'est jamais venu | ce client n'est jamais venu chez moi | on me demande d'enlever un avis | faire enlever un avis | un concurrent met de faux avis | cet avis est mensonger | faire supprimer un avis | faux commentaire sur google | cette personne n'est jamais venue | avis injurieux | supprimer un avis google | un concurrent met de mauvais avis | avis mensonger | insulte dans un avis | quelqu'un ment sur nous | un ancien employé se venge sur google | elle raconte des mensonges sur le restaurant | un client invente une histoire | on m'a mis une étoile sans jamais venir | cette personne n'est jamais venue chez nous | un concurrent me met de mauvaises notes | une note d'un inconnu",
  "analyser-sa-clientele":
    "qui sont mes clients | clients qui ne reviennent plus | combien d'habitués | clients perdus | qui sont mes habitués | combien de clients reviennent | nouveaux clients ce mois | clients qui ne reviennent pas | meilleurs clients",
  "voir-les-heures-qui-marchent":
    "mettre moins de personnel le lundi | quel jour il y a le moins de monde | quel jour il y a le plus de monde | à quelle heure on est plein | jour le plus calme | faut-il ouvrir le lundi | quel jour je fais le plus | heure de pointe | est-ce rentable d'ouvrir le lundi | heures creuses | quel service marche le mieux | ouvrir le midi vaut-il le coup | faut-il fermer le lundi | le mardi c'est vide | quel soir je travaille le plus | quel jour je devrais fermer | est-ce que ça vaut le coup le dimanche | mes jours les plus calmes | le midi marche moins bien | quel service rapporte le plus | est-ce que ça vaut le coup d'ouvrir le lundi | le soir est vide",
  "retrouver-un-fichier-retire":
    "document supprimé par erreur | corbeille | récupérer un papier effacé | j'ai supprimé un document par erreur | récupérer un fichier effacé | document disparu",
  "effacer-les-donnees-dun-client":
    "un client veut disparaître du fichier | rgpd | un client demande qu'on supprime ses coordonnées | un client veut disparaître de mes fichiers | supprimer un client | droit à l'oubli | un client ne veut plus être dans ma base | une cliente veut qu'on oublie son numéro | supprimer le numéro d'un client | un client veut disparaître de vos fichiers | retirer un client de la base | elle ne veut plus qu'on garde ses coordonnées",
  "rapprocher-une-facture-de-la-banque":
    "cette facture est-elle payée | relier un paiement à une facture | facture réglée deux fois | cette facture est déjà payée | le virement ne correspond pas à la facture | à quoi correspond ce prélèvement | pointer le relevé bancaire | débit inconnu sur le compte | facture affichée impayée alors que je l'ai payée | une somme est partie de mon compte | c'est quoi ce débit | un prélèvement que je ne connais pas | j'ai déjà payé cette facture | j'ai payé deux fois | la banque a pris de l'argent je ne sais pas pourquoi | d'où vient ce virement",
  "voir-ses-emprunts":
    "mon prêt se termine quand | combien il me reste à rembourser | combien je dois encore à la banque | mensualités du prêt | combien il me reste à rembourser | mensualité du crédit | prêt de la banque | fin du crédit | dette du restaurant",
  "effacer-une-conversation-ialtair":
    "supprimer ma discussion | effacer ce que j'ai écrit à ialtair | supprimer mes messages ia.ltair | effacer ce que j'ai écrit | retirer une demande envoyée",
  "renvoyer-une-reponse-a-google":
    "ma réponse n'apparaît pas sur google | réponse à un avis bloquée | la réponse n'est pas publiée",
  "retirer-des-pages-dun-pdf":
    "enlever une page blanche | garder seulement la première page | supprimer une page | couper un pdf | séparer un document | extraire une page | garder deux pages d'un document trop long | le pdf a une page en trop",
  "comparer-deux-pdf":
    "comparer deux scans | comparer deux documents scannés | voir ce qui a changé entre deux contrats | différences entre deux versions | différences entre deux contrats | qu'est-ce qui a changé dans le nouveau contrat | deux versions d'un document | le bail a-t-il été modifié",
  "verifier-la-signature-dun-pdf":
    "ce document est-il vraiment signé | signature valable | la signature est-elle vraie | document signé modifié | preuve de signature | est-ce un faux",
  "exporter-ses-clients":
    "récupérer les mails des clients | liste des clients en excel | télécharger mon fichier clients | liste des clients dans excel | télécharger mes clients | fichier clients | sortir les adresses mail de mes clients",
  "savoir-quoi-reimprimer":
    "quelles affiches sont périmées | mes affichages sont-ils à jour | mes affiches sont-elles à jour | affiche périmée | le smic a changé sur l'affiche | remplacer une affiche ancienne",
  "cacher-un-nom-dans-un-pdf":
    "masquer un salaire sur un document | barrer une information confidentielle | masquer une information | rayer un salaire sur un document | flouter un numéro | noircir un texte | cacher le rib avant d'envoyer | enlever le salaire d'un papier avant de le montrer | qu'on ne voie pas mon adresse sur le document",
  "ne-plus-utiliser-une-photo":
    "retirer une photo de la bibliothèque | cette photo est moche | retirer une photo | une personne ne veut plus être sur la photo | vieille photo à enlever | supprimer une image",
  "noter-un-refus-de-messages":
    "un client ne veut plus de messages | un client ne veut plus de mails | se désinscrire de la newsletter | un client se plaint de recevoir des mails | désinscrire un client | stop publicité | ne plus écrire à ce client | monsieur martin ne veut plus de sms | un client ne veut plus de mes mails | elle en a marre de mes messages | client qui dit stop | une personne ne veut plus de sms | elle ne veut plus recevoir de pub",
  "imprimer-le-registre-des-accidents":
    "la liste des accidents de l'année | sortir le registre des accidents | un cuisinier s'est coupé | petite blessure au travail | brûlure en cuisine | registre des accidents bénins | un employé s'est blessé | chute d'un salarié | glissade en cuisine | un salarié est tombé | il s'est fait mal au bras | elle s'est ébouillantée | un serveur a glissé | il s'est ouvert le doigt",
  "remettre-un-pdf-a-lendroit":
    "page à l'envers | tourner un scan | document de travers | tourner une page | scan couché",
  "delier-facebook-et-instagram":
    "déconnecter mon compte facebook | enlever instagram | déconnecter instagram | altair ne doit plus publier | enlever ma page facebook | changer de compte instagram | supprimer mon compte instagram | enlever facebook de altair | ne plus publier sur facebook depuis altair",
  "noter-une-depense-a-venir":
    "j'ai une amende à payer | une amende | acheter un four | je vais acheter un four le mois prochain | gros achat prévu | travaux prévus dans deux mois | achat d'un four le mois prochain | grosse facture qui arrive | prévoir une dépense | impôt à payer en décembre | acheter un four neuf l'année prochaine | le 13e mois dans la trésorerie | prévoir les primes de fin d'année dans la trésorerie",
  "savoir-si-un-email-est-parti":
    "le mail est-il bien arrivé | il dit n'avoir rien reçu | le client n'a pas reçu mon mail | mail envoyé ou pas | mail en erreur | voir les e-mails envoyés | le mail est-il arrivé | personne ne reçoit les mails",
  "verrouiller-le-mois-de-paie":
    "verrouiller le mois de novembre | le mois est verrouillé je peux plus modifier | débloquer le mois de paie | la comptable a fini les bulletins",
  "faire-signer-le-technicien-nuisibles":
    "le dératiseur doit signer où | le technicien n'a pas signé | envoyer le lien au dératiseur",
  "travailler-un-jour-note-ferme":
    "l'application hygiène dit qu'on est fermé | on ouvre exceptionnellement lundi | altair croit qu'on est fermé aujourd'hui | les relevés ne s'affichent pas on est ouvert",
  "mettre-son-logo-sur-la-carte-davis": "mettre notre logo sur le chevalet | logo sur le qr code des avis",
  "signaler-une-panne":
    "faire réparer le frigo | faire réparer un appareil | appeler quelqu'un pour réparer le four | prendre une vieille photo pour signaler la panne | mettre une photo déjà prise sur la panne | le frigo est tombé en panne cette nuit | la machine à glaçons est cassée | le four fait un bruit bizarre | fuite d'eau | plus de courant | ça ne s'allume plus | le four ne chauffe plus | le lave-vaisselle est cassé | plus d'électricité en cuisine | la friteuse ne s'allume pas | appareil en panne | la climatisation ne marche plus | l'évier est bouché | la machine à café est tombée en panne | le frigo fait du bruit | la hotte ne tourne plus | il y a de l'eau par terre | la chambre froide fuit | ça sent le gaz | une lumière clignote sur la machine | la plaque ne marche plus | le frigo à boissons ne refroidit plus | court-circuit | la chasse d'eau coule | un voyant clignote sur le four | ça fuit sous le lavabo | la machine à laver la vaisselle est cassée | la porte du frigo ne ferme plus | plus d'eau chaude | une prise ne marche plus | les toilettes sont bouchées | un robinet goutte",
  "tamponner-une-carte-de-fidelite":
    "ajouter une visite au client | scanner la carte d'un habitué | ajouter un point à un client | valider un passage | le client montre sa carte | scanner la carte fidélité | donner la récompense",
  "retirer-sa-page-publique":
    "je ne veux plus de page de réservation | enlever mon site | enlever mon restaurant d'internet | cacher ma page | je ne veux plus de page en ligne | supprimer mon site",
  "voir-mon-planning":
    "je suis en vacances quand | c'est quand mes vacances | quand commencent mes congés | mon chef m'a mis deux services le même jour | j'ai deux services le même jour | j'ai reçu une invitation mais je commence plus tard | voir ma première semaine avant de commencer | mon responsable m'a oublié sur le planning | je ne suis pas sur le planning | j'ai pas reçu le planning | je vois pas le planning de la semaine prochaine | le planning n'est pas encore sorti | on m'a changé mes horaires sans me prévenir | mes horaires ont changé | quand est-ce que je travaille | je commence à quelle heure demain | mes jours de repos | mes horaires de samedi | à quelle heure je finis ce soir | est-ce que je travaille dimanche | mon emploi du temps | je suis de service quand | mes jours off | quand est-ce que je reprends | mes horaires de la semaine prochaine | je travaille le midi ou le soir | est-ce que je travaille un jour férié | mon patron a changé mes heures | je finis à quelle heure",
  "demander-une-absence":
    "récupérer un jour férié | j'ai eu un bébé | mon enfant est né | congé pour la naissance | ma femme a accouché | je veux deux semaines en août | je vais être papa | je vais être père | je me marie | naissance de mon enfant | je suis enceinte | congé maternité | je voudrais mon samedi | prendre des vacances | poser un jour | combien il me reste de congés | mon solde de congés | mes jours de congés restants | il me reste combien de jours | mes congés de cet été | je voudrais partir en vacances | j'ai besoin d'un jour | prendre mon lundi | partir plus tôt vendredi | un mariage dans la famille | un enterrement | un rendez-vous chez le médecin | aller chercher mon enfant plus tôt | mon enfant est malade | congé paternité | congé sans solde | poser des congés | je ne pourrai pas venir ce jour là | demander un jour de repos | naissance de mon bébé | mon père est décédé | un décès dans la famille | je me marie il me faut des jours | ma mère est à l'hôpital je ne peux pas venir | je dois m'absenter demain | urgence familiale",
  "envoyer-mon-arret-maladie":
    "j'ai la grippe | je suis malade et je ne peux pas venir | je suis malade | le médecin m'a arrêté | au lit avec de la fièvre | je suis chez le docteur | je me suis blessé | je me suis cassé le bras | envoyer mon arrêt de travail | arrêt prolongé par le médecin | je suis hospitalisé | je ne me sens pas bien | je tousse | papier du médecin | je suis arrêté une semaine | j'ai le covid | j'ai une entorse | je me suis fait opérer | j'ai mal au dos je ne peux pas travailler",
  "retirer-ma-demande":
    "je ne veux plus de ces congés | annuler mes vacances | je ne pars plus en vacances | je me suis trompé de dates de congés | annuler mon jour de congé | changer mes dates de vacances | finalement je travaille ce jour là | enlever ma demande | je ne veux plus partir en août",
  "supprimer-mon-compte":
    "je ne veux plus de mon compte | effacer mon compte | je quitte le restaurant | j'ai démissionné | je pars définitivement | effacer mes données | je ne travaille plus ici | mon contrat est fini que devient mon compte | je pars pour de bon",
  "signer-mes-heures":
    "mon chef m'a dit que je devais signer mes heures | je ne trouve pas où signer mes heures | valider ma semaine | confirmer mes heures | il manque des heures | mes heures sont fausses | le patron veut ma signature sur les heures | signer ma feuille d'heures | signer mon planning | il manque une heure sur mon relevé | je ne suis pas d'accord avec mes heures | feuille d'émargement | mon patron a oublié deux heures | on ne m'a pas compté mon heure de samedi",
  "trouver-ma-fiche-de-paie":
    "les repas sont retenus sur ma paie | je mange au restaurant c'est retenu | pourquoi j'ai été moins payé | ma paye est plus petite | mon salaire a baissé | je ne comprends pas ma paye | mon bulletin de salaire | combien je suis payé ce mois | mon salaire est faux | bulletin de novembre | mes anciennes fiches de paie | combien j'ai gagné | où est ma paie | mon salaire de ce mois | je n'ai pas reçu ma fiche de paie | télécharger mon bulletin | il me faut mes trois dernières fiches de paie | salaire net | ma prime n'est pas sur ma paie | il manque quelque chose sur ma paie | mon salaire est plus bas que d'habitude | combien je touche ce mois | combien je vais toucher",
  "demander-un-acompte":
    "je veux un acompte | être payé en avance | une avance sur mon salaire | j'ai besoin d'argent avant la fin du mois | besoin de 200 euros | je n'ai plus d'argent | je suis à découvert | être payé plus tôt | avoir une partie de mon salaire maintenant | avancer ma paie | payer mon loyer avant la paie | demander de l'argent au patron | mon acompte est arrivé | où en est mon acompte | mon acompte est accepté | j'ai besoin de 200 euros tout de suite | il me faut de l'argent vite | besoin d'argent pour noël",
  "annuler-mon-acompte":
    "je n'ai plus besoin de l'avance | finalement pas besoin d'acompte | je me suis trompé de montant pour l'acompte | retirer ma demande d'avance | je ne veux plus d'avance | je préfère être payé normalement | je préfère attendre la fin du mois | j'attends la paie finalement",
  "envoyer-mon-justificatif-de-transport":
    "je me suis trompé de prix pour mon pass | mauvais montant de mon navigo | remboursement de mon navigo | envoyer mon abonnement de métro | j'ai mon titre de transport | ma carte de bus | abonnement de train | mon pass navigo | on me rembourse la moitié du transport | justificatif de vélo | facture du navigo",
  "donner-mes-disponibilites":
    "je veux deux jours de repos ensemble | je veux mes jours de repos à la suite | je ne peux pas travailler le mardi | j'ai cours le lundi | je suis étudiant | j'ai école | je suis libre seulement le soir | je peux travailler le week-end | je ne suis pas disponible le jeudi | mes jours possibles | je garde mes enfants le mercredi | j'ai un autre travail le matin",
  "voir-mes-heures":
    "je suis parti à 6 h du matin | mes heures de service de nuit | j'ai une question sur mes heures | mon retard est noté | il me reste zéro congé | mes heures sont pas bonnes | mes heures sont fausses | solde congés | combien il me reste de congés | mes congés restants | il manque des heures sur ma paye | mes heures ne sont pas justes | on m'a compté moins d'heures | je travaille trop | j'ai trop d'heures | combien d'heures j'ai fait | mes heures supplémentaires | combien de jours j'ai travaillé | mes heures sup sont payées | total de mes heures | mes heures de la semaine dernière | j'ai travaillé plus que prévu | compter mes heures | le compteur d'heures est faux | heures de nuit",
  "pointer-avec-mon-telephone":
    "je suis à la cave je ne peux pas pointer | pointer au sous-sol sans réseau | où je pointe | je suis arrivé en avance | j'ai pas de badge | le bouton arrivée est gris | je ne peux pas appuyer sur arrivée | pourquoi je dois signer pour pointer | le bouton départ ne marche pas | je viens de finir mon service | badger avec mon portable | je suis arrivé | je suis trop loin du restaurant | le téléphone ne trouve pas ma position | le gps ne marche pas | je commence mon service | j'ai fini mon service | pointer ma pause | dire que je suis là | enregistrer mon départ | le bouton arrivée ne marche pas | je suis sur place mais ça refuse",
  "changer-mes-coordonnees":
    "nouveau numéro de téléphone | je change de compte bancaire | nouveau compte bancaire | mon nouveau rib | mon code postal est faux | mon adresse est mal écrite | mon nom est mal écrit | j'ai déménagé | nouveau rib | mon numéro a changé | changer mon adresse mail | nouvelle adresse | nouveau portable | je me suis marié | contact d'urgence | changer de numéro | mon adresse est fausse | mettre à jour mes infos | qui prévenir s'il m'arrive quelque chose | personne à prévenir en cas d'accident",
  "changer-mon-mot-de-passe":
    "mdp | mdp oublié | j'ai pas de lien pour rentrer dans l'appli | le lien pour créer mon mot de passe ne marche plus | j'ai oublié mon mot de passe | mon code ne marche pas | choisir un autre code | quelqu'un connaît mon mot de passe | mot de passe trop compliqué | je n'arrive plus à me connecter | nouveau mot de passe | on a volé mon téléphone | je veux un code plus simple",
  "changer-ma-photo-de-profil":
    "mettre une autre photo de moi | ma photo est moche | changer ma tête | ajouter mon portrait | enlever ma photo | une image de moi | changer mon avatar",
  "signer-un-document":
    "le contrat est arrivé | j'ai un contrat à signer | je ne veux pas signer | refuser de signer | refuser un document | signer mon contrat | on m'a envoyé un papier à signer | le patron veut que je signe un document | signer un avenant | j'ai reçu un contrat | je ne trouve pas le papier à signer | signer sur mon téléphone | un document m'attend",
  "recevoir-un-rappel-avant-mon-service":
    "je veux un rappel avant mon service | une alarme avant de travailler | me prévenir deux heures avant | j'oublie mes horaires | rappelle moi que je travaille demain",
  "etre-prevenu-sur-mon-telephone":
    "j'ai un nouveau téléphone | j'ai changé de téléphone | installer l'appli sur mon nouveau téléphone | recevoir une alerte quand le planning change | l'appli ne sonne pas | je ne reçois pas d'alerte | activer les notifications | je n'ai pas été prévenu du changement | on a changé mon planning sans me le dire | recevoir un message quand il y a du nouveau | trop de notifications | couper les alertes",
  "prevenir-dun-retard":
    "je peux pas venir ce soir | je ne pourrai pas venir travailler | je ne viens pas demain | empêchement de dernière minute | j'ai oublié de badger en partant | pas pointé le départ | j'ai pointé deux fois | je me suis trompé en pointant | je vais arriver en retard | mon train est bloqué | je serai là dans vingt minutes | j'arrive dans dix minutes | je suis en retard | je n'ai pas entendu mon réveil | bloqué sur la route | il y a des embouteillages | grève des transports | mon métro est en panne | je n'arrive pas à être à l'heure | dites au chef que j'arrive | ma voiture ne démarre pas | j'ai raté mon bus | j'ai oublié de badger en partant | j'ai oublié de pointer | je n'ai pas pointé hier | je n'ai pas badgé",
  "deconnecter-mon-telephone-perdu":
    "on m'a volé mon téléphone | mon téléphone est cassé | j'ai perdu mon téléphone | quelqu'un est connecté à mon compte | déconnecter mon ancien téléphone | j'ai vendu mon téléphone",
  "mettre-mon-planning-dans-mon-agenda":
    "mettre le planning dans l'agenda de mon téléphone | mes horaires dans google agenda | ajouter mes shifts au calendrier | mon planning dans mon iphone | être rappelé une heure avant mon service | synchroniser mon planning",
  "lire-ses-controles-officiels":
    "note alim confiance | ma note d'hygiène sur internet | le smiley du contrôle sanitaire | quel résultat j'ai eu au contrôle d'hygiène | les clients voient ma note d'hygiène",
  "payer-au-minimum-legal":
    "le smic change en janvier je fais quoi | le smic augmente | un apprenti ça se paye combien | le smic a augmenté | salaire minimum d'un serveur | grille des salaires hcr | est-ce que je paie assez mes salariés | combien je dois payer un commis | convention hcr salaire | taux horaire minimum",
  "appeler-le-depanneur":
    "en panne qui j'appelle | quel dépanneur appeler | c'est qui le dépanneur de la hotte | numéro de celui qui répare le four | appeler le dépanneur | qui appeler pour réparer le four | le numéro du frigoriste | quel est le modèle de mon lave-vaisselle | numéro de série de la machine | envoyer un sms au réparateur | est-ce encore sous garantie",
  "ajouter-les-jours-de-fractionnement":
    "jours de fractionnement | congés pris en hiver jours en plus | il a pris ses congés en novembre | deux jours de congé supplémentaires",
  "planning-sans-internet":
    "voir mes horaires dans le métro | il n'y a plus de réseau | je n'ai plus de forfait | pas de wifi au sous-sol | voir mon planning en avion | internet ne marche pas | plus de connexion | mon planning ne s'affiche plus | je ne vois plus rien sur mon téléphone",
  "faire-mon-attestation-employeur":
    "un papier pour mon propriétaire | un papier pour mon logement | prouver que je travaille ici | attestation pour la caf | attestation de travail | un papier pour la banque | justificatif d'emploi | dossier pour louer un appartement | preuve de mon emploi | certificat de travail | pôle emploi me demande un papier | papier pour la préfecture",
  "envoyer-un-papier-a-mon-responsable":
    "carnet de vaccination | envoyer mon diplôme | justificatif de domicile | j'ai eu mon permis de conduire | donner ma carte vitale | envoyer mon titre de séjour | donner mon rib | j'ai changé de banque | donner ma carte d'identité | envoyer un certificat | mon diplôme | mon permis de séjour est renouvelé | le chef veut mes papiers | attestation de sécurité sociale | prendre un papier en photo | je suis enceinte | annoncer ma grossesse | donner mon certificat de grossesse",
  "voir-qui-travaille-avec-moi":
    "qui remplace marie ce soir | avec qui je suis ce soir | qui est de service | qui est le chef ce soir | mes collègues de demain | avec qui je travaille | qui est en cuisine ce soir | qui ouvre demain | qui ferme avec moi | est-ce que paul travaille samedi | l'équipe du soir | je bosse avec qui demain | je suis avec qui ce midi | qui est le responsable aujourd'hui | qui est là ce soir | qui est là demain",
  "repondre-au-qcm":
    "répondre aux questions de service | quiz de vente | quizz | le questionnaire du chef | faire le test | quiz sur les vins | mieux vendre en salle | comment proposer un dessert | les étapes du service | ma note au quiz | formation de vente",
  "me-deconnecter":
    "je quitte altair | sortir de l'application | quitter ma session | j'ai perdu mon téléphone | je rends le téléphone | ce n'est pas mon téléphone | mon collègue utilise le même téléphone | fermer ma session | changer de compte",
  "retirer-un-document-envoye":
    "j'ai envoyé le mauvais papier | je me suis trompé de document | j'ai envoyé la mauvaise photo | retirer la photo que j'ai envoyée | supprimer un papier envoyé | mauvais fichier envoyé | envoyé par erreur | effacer un document",
  "passer-a-mon-autre-employeur":
    "je travaille dans deux restaurants | j'ai deux patrons | j'ai deux employeurs | je travaille aussi ailleurs | voir mon autre restaurant | je travaille aussi dans une autre société | changer de restaurant | mon deuxième travail | mes deux emplois | je ne vois pas mon autre planning",
  "voir-mon-contrat":
    "je comprends rien à mon contrat | mon contrat est compliqué | le contrat s'ouvre pas | quel est mon taux horaire | combien je gagne de l'heure | où est mon contrat | retrouver mon contrat | relire mon contrat | combien d'heures sur mon contrat | relire mon contrat | quand finit mon cdd | je suis en cdi ou en cdd | combien d'heures dans mon contrat | mon type de contrat | ma période d'essai | copie de mon contrat | mon poste | ma date d'embauche | je suis embauché jusqu'à quand | avoir mon contrat en papier | une copie de mon contrat",
  "lire-les-risques-au-travail":
    "les dangers de mon poste | risques de mon métier | document sur la sécurité au travail | est-ce que mon travail est dangereux | consignes de sécurité pour les salariés | risque de brûlure | produits dangereux | se protéger au travail | risque de coupure | porter des charges lourdes",
  "informer-apres-un-arret-maladie":
    "il revient après son arrêt | mon salarié reprend le travail | le plongeur est revenu après sa jambe cassée | retour après un accident | elle reprend après sa maladie | lettre pour les congés après maladie | que faire quand un salarié revient d'arrêt | combien de congés après une longue maladie | fin d'un arrêt de travail | il revient de congé parental",
  "retirer-une-absence-notee-par-erreur":
    "une absence en double | elle était notée absente mais elle a travaillé | effacer des vacances posées au mauvais endroit | je l'ai mis absent par erreur | finalement il est venu travailler | effacer un congé du planning | enlever un arrêt maladie noté par erreur | il est venu alors qu'il était absent | je me suis trompé de jour pour son congé | annuler les vacances d'un salarié | ses heures ne comptent pas car il est marqué absent",
  "remplacer-un-papier-expire":
    "mon attestation n'est plus valable | mon kbis est trop vieux | mon assurance est finie | j'ai reçu la nouvelle attestation | un document n'est plus à jour | mettre à jour mon assurance | on me dit que mon document est expiré | renouveler ma licence | la licence de débit de boissons arrive à la fin | un papier à renouveler | mon permis d'exploitation n'est plus valable | mon kbis est périmé | le contrat de la hotte est périmé | l'attestation d'assurance est dépassée",
  "nettoyer-un-pdf-avant-envoi":
    "enlever mon nom d'auteur d'un pdf | envoyer un pdf sans traces | on voit qui a écrit le pdf | enlever les commentaires d'un pdf | pdf propre avant envoi",
  "trouver-les-livraisons-sans-facture":
    "un mois sans facture d'achat | pourquoi le bénéfice est trop beau | mon bénéfice me paraît trop beau | je gagne trop d'après altair | on a livré mais pas envoyé la facture | le fournisseur n'a jamais envoyé sa facture | livraisons pas facturées | est-ce que j'ai toutes mes factures | des achats manquent dans le résultat",
  "importer-un-inventaire":
    "j'ai compté le stock sur une feuille excel | mon stock est dans un tableur | reprendre mon ancien stock | charger mon inventaire | envoyer mon fichier de stock | mettre mon fichier excel dans le stock",
  "importer-ses-fiches-techniques":
    "j'ai mes recettes dans un tableur | mes recettes sont dans excel | reprendre mes plats d'un autre logiciel | charger toutes mes recettes d'un coup | ne pas retaper mes recettes | mettre mon fichier de recettes",
  "noter-un-secouriste":
    "un salarié a passé son diplôme de secouriste | qui est secouriste chez nous | formation aux premiers secours | formation incendie de l'équipe | habilitation électrique du second",
  "declarer-un-accident-du-travail":
    "un salarié s'est blessé et il est arrêté | il est tombé et le médecin l'a arrêté | combien de temps pour déclarer un accident | accident sur le trajet du travail | mon plongeur est tombé dans l'escalier | il s'est ouvert la main à l'hôpital | déclarer à la sécurité sociale un accident | un salarié est en arrêt après une chute | arrêt après une brûlure grave",
  "mettre-la-tva-des-produits":
    "quel taux de tva pour le vin | mes produits n'ont pas de tva | la tva n'est pas remplie | mettre 5,5 sur les légumes | tva des boissons | corriger la tva d'un produit",
  "preparer-xiaohongshu-automatiquement":
    "est-ce que xiaohongshu publie tout seul | programmer xiaohongshu chaque semaine",
  "corriger-un-signalement-de-panne":
    "je me suis trompé de photo pour la panne | j'ai signalé la panne avec une faute | la panne est plus grave que ce que j'ai mis | enlever une photo floue de la panne | modifier un signalement",
  "dater-un-papier-a-verifier":
    "mon kbis est marqué à vérifier | il manque la date sur un document | le rapport de la hotte n'a pas de date | pourquoi mon papier est à vérifier | mettre la date d'un certificat | renseigner la date de mon attestation | écrire la date du contrôle sur le papier déposé",
  "envoyer-le-duerp-a-la-medecine-du-travail":
    "à qui envoyer le document unique | la médecine du travail veut le duerp | on est douze, que faire du duerp | noter que le duerp est envoyé",
  "masquer-un-produit-dun-fournisseur":
    "je ne veux plus voir cet article quand je commande | cacher les produits que je n'achète jamais chez metro | l'équipe commande un produit trop cher, je veux le cacher | remettre un article caché | trop d'articles dans la mercuriale",
  "preparer-la-mise-en-place":
    "combien de steaks à sortir pour ce midi | combien de portions sortir ce soir | quoi sortir avant le service | la liste de mise en place | la mise en place d'hier | qu'est-ce que je dois préparer pour ce soir | combien de sauce préparer pour cinquante couverts | la liste des produits à sortir du frigo | préparer le service de demain | quantités pour quatre-vingts personnes | la liste pour les cuisiniers | combien de kilos préparer pour samedi | calculer les quantités pour un groupe",
  "suivre-les-dates-limites":
    "on ferme demain qu'est ce qui va se perdre | quels produits vont périmer pendant la fermeture | quels produits vont périmer | qu'est-ce qui périme bientôt | la date est dépassée | être prévenu avant la date | noter la date limite d'un produit | des yaourts arrivent à leur date | les produits à utiliser en premier | alerte de péremption | suivre les lots",
  "changer-le-prix-dun-plat":
    "le prix de la carte n'est pas celui de la caisse | je veux changer mon prix d'un plat | je veux changer le prix d'un dessert | changer le prix de la pizza | mettre la pizza à 14 euros | mettre mes tarifs à jour | mes prix ne sont plus bons | revoir tous mes prix de vente | passer le café à deux euros vingt | nouveau tarif pour l'entrecôte | la formule du midi augmente | changer le prix d'un plat | j'augmente mes prix | le burger passe à seize euros | modifier un tarif de la carte | augmenter le prix du menu | baisser le prix d'un dessert | mon prix de vente a changé | mettre le nouveau prix",
  "mettre-la-photo-dun-plat":
    "ajouter une photo sur un plat | changer la photo de la recette | mettre l'image du dessert | photographier un plat pour la fiche | la photo du plat est moche",
  "voir-les-calories-dun-plat":
    "combien de sucre dans ma glace | valeurs nutritionnelles d'un dessert | combien de calories dans mon burger | un client demande les calories | valeurs nutritionnelles de la recette | combien de protéines dans ce plat | le plat est-il gras | taux de sucre du dessert",
  "poser-le-qr-des-allergenes":
    "le qr code pour les allergènes | mettre un qr allergènes sur les tables | les clients scannent les allergènes | afficher les allergènes sur le téléphone des clients | lien allergènes pour les clients | page publique des allergènes",
  "ajouter-un-deuxieme-fournisseur-a-un-produit":
    "mon fournisseur est en rupture je commande où | le grossiste n'a plus mon produit | trouver le produit ailleurs | je prends mes tomates chez deux grossistes | j'achète le beurre chez deux fournisseurs | acheter un produit ailleurs | ajouter un prix d'un autre fournisseur | le même produit chez un autre grossiste | changer le fournisseur d'un produit | mettre un second fournisseur sur un article",
  "voir-ses-depenses-par-fournisseur":
    "combien m'a coûté la viande ce mois ci | combien j'ai dépensé en poisson | quel est mon plus gros fournisseur | mes principaux fournisseurs | combien j'ai dépensé chez metro | combien je dépense chez mon boucher | le total de mes achats du mois | chez qui je dépense le plus | combien m'a coûté le poissonnier cette année | quel fournisseur me coûte le plus | quel produit me coûte le plus cher",
  "changer-la-fiche-dun-fournisseur":
    "changer l'adresse mail d'un fournisseur | contact du poissonnier | mettre le mail du fournisseur | changer le numéro du livreur | coordonnées d'un fournisseur | le boucher a un nouveau numéro | mon maraîcher a changé de compte bancaire | nouveau rib du fournisseur | le fournisseur a changé de numéro de téléphone | le fournisseur a changé de mail | mon boucher a une nouvelle adresse mail | le commercial a changé | nouveau numéro du poissonnier | corriger le téléphone d'un fournisseur | mes commandes partent à la mauvaise adresse",
  "compter-en-scannant":
    "scanner les bouteilles du bar | scanner les produits pour l'inventaire | la réserve est sombre le scan ne marche pas | le code-barres n'est pas reconnu | la caméra ne lit pas le code | allumer la lampe pour scanner | compter avec le téléphone | le scan ne marche pas",
  "voir-qui-travaille":
    "qui est en repos samedi | combien de personnes en salle samedi | le chef d'hier soir c'était qui | qui travaille ce soir | qui travaille demain | qui est là ce midi | qui bosse aujourd'hui | qui est de service dimanche | qui fait la fermeture | combien on est ce soir | qui est en cuisine demain | l'équipe de samedi soir",
  "remettre-ses-donnees-a-un-salarie":
    "une salariée veut toutes ses données | un ancien employé demande son dossier | un salarié réclame une copie de ses informations | donner ses données à un employé | demande de données personnelles d'un salarié",
  "remettre-ses-donnees-a-un-client":
    "un client veut savoir ce que j'ai sur lui | un client demande ses données | envoyer ses informations à un client | un client réclame ses données personnelles",
  "vider-ses-notifications":
    "supprimer toutes les notifications | effacer les alertes | enlever le chiffre sur la cloche | la cloche est pleine | tout mettre en lu | il y a trop de vieilles notifications",
  "imprimer-ou-envoyer-une-page":
    "imprimer un rapport pour mon associé | sortir la recette sur papier | envoyer la recette par whatsapp | imprimer depuis l'appli | imprimer depuis mon téléphone | je n'arrive pas à imprimer | envoyer la fiche en pdf | partager un document par whatsapp | le bouton imprimer ne fait rien | imprimer une recette",
  "garder-un-plat-temoin":
    "buffet de mariage je garde quoi comme échantillon | plat témoin | garder un échantillon du banquet | l'échantillon obligatoire pour un traiteur | combien de jours garder un plat témoin | étiquette de plat témoin",
  "voir-les-soldes-de-conges":
    "combien de jours de congés il reste à un salarié | combien de jours de congé restent à karim | mes employés ont-ils tous pris leurs vacances | qui a pris ses congés | combien de congés il reste à marie | les congés de l'été | solde des congés de l'équipe | qui part en vacances | combien de jours de vacances il lui reste | qui n'a pas encore posé ses vacances",
  "traiter-une-facture-en-double":
    "facture en double chez un fournisseur | la facture est en double | j'ai payé deux fois metro | j'ai reçu deux fois la même facture | le fournisseur m'a facturé deux fois | refuser une facture",
  "regler-la-borne-de-pointage":
    "mes employés pointent pour les autres | il pointe à la place de son collègue | enlever la photo quand on pointe | la photo de la pointeuse gêne mes salariés | pointer avec un qr code | supprimer la photo de la borne | mettre la photo à chaque pointage | mes employés ne veulent pas être pris en photo",
  "comparer-deux-inventaires":
    "combien j'ai consommé ce mois ci | combien de marchandise j'ai utilisée | consommation du mois | différence entre deux inventaires | ce que la cuisine a vraiment consommé",
  "remettre-une-publication-annulee":
    "j'ai annulé une publication instagram par erreur | récupérer un post annulé | j'ai annulé mon post facebook sans faire exprès",
  "changer-ladresse-des-factures-altair":
    "changer l'adresse des factures altair | recevoir la facture altair sur un autre mail | mon comptable veut recevoir les factures altair",
  "voir-la-feuille-de-presence":
    "à quelle heure mon salarié est arrivé ce matin | à quelle heure il est arrivé | qui était en retard cette semaine | qui est arrivé en retard | les retards du mois | qui était là mardi dernier | qui a travaillé le mois dernier | preuve de présence | feuille d'émargement du mois | prouver les heures travaillées",
  "comprendre-un-ecart-de-stock":
    "stock négatif | mon stock est en dessous de zéro | l'unité du produit a changé entre deux inventaires | produit dont l'unité a changé | on me vole des bouteilles | il me manque des bouteilles | il manque des bouteilles de vin | il manque de la viande dans le stock | des bouteilles disparaissent | on me vole de l'alcool | mon stock ne correspond pas aux ventes | où part la marchandise",
  "importer-un-releve-de-banque":
    "le solde de la banque ne tombe pas juste | le solde ne correspond pas à celui de la banque | il manque un relevé dans la banque | mettre mon relevé de banque | déposer le relevé bancaire | importer le fichier de la banque | relevé de compte",
  "publier-automatiquement-sur-google":
    "publier tout seul sur google | google se remplit tout seul | actualités google chaque semaine",
  "repondre-aux-anciens-avis":
    "combien de réponses aux anciens avis attendent encore | arrêter l'envoi des réponses aux avis | répondre à tous les vieux avis | rattraper les avis sans réponse | répondre à tous les avis d'un coup",
  "verifier-ses-infos-en-ligne":
    "mon restaurant n'apparaît pas sur google maps | mauvaise adresse sur google | mon numéro est faux sur internet | mes horaires sont faux sur tripadvisor | mauvais numéro sur les pages jaunes | mon adresse est fausse sur internet | mettre à jour mes infos partout",
  "noter-une-reservation-par-telephone":
    "réserver une table pour ce soir | noter une table pour ce soir | réserver pour douze samedi soir | une table de dix samedi | noter une table pour ce soir | prendre une réservation par téléphone | un client appelle pour réserver une table | enregistrer une réservation | mettre une réservation au nom d'un client",
  "couper-un-pdf-en-plusieurs":
    "scinder un pdf en deux | mon pdf est trop long je veux le couper | garder quelques pages d'un pdf",
  "retirer-une-photo-de-google":
    "supprimer une photo sur ma fiche google | enlever une photo de google | une vieille photo est encore sur google | photo moche sur google",
  "arreter-mon-abonnement-de-transport":
    "je n'ai plus d'abonnement navigo | j'ai arrêté mon pass | je viens au travail à vélo maintenant | je ne prends plus le métro | résilier mon navigo",
  "enregistrer-ma-signature":
    "enregistrer ma signature | refaire ma signature | ma signature est moche | changer mes initiales",
  "lire-laffichage-du-restaurant":
    "où sont les consignes | où sont les règles du restaurant | il est où le règlement | lire le règlement intérieur | où est l'adresse de l'inspection du travail | contacter la médecine du travail | numéro de l'inspecteur du travail | convention collective du restaurant",
  "quitter-la-borne-de-pointage":
    "quitter le mode borne de la tablette | je suis coincé dans la borne | comment sortir de l'écran de pointage | revenir au menu depuis la pointeuse | l'écran de la borne est bloqué | fermer la pointeuse",
  "retirer-un-contact-de-lannuaire":
    "remettre une société retirée de l'annuaire | où est le dépanneur que j'ai retiré | retrouver un contact retiré | remettre un numéro supprimé dans l'annuaire | retirer un contact de l'annuaire | le plombier a changé de numéro | changer le numéro d'un dépanneur | on ne travaille plus avec cet électricien | corriger un numéro de téléphone dans l'annuaire",
  "supprimer-un-compte-bancaire":
    "supprimer un compte bancaire et ses opérations | j'ai changé de banque | on est passé d'une banque à une autre | je suis passé à la bnp | je suis passé du crédit agricole à une autre banque | j'ai fermé mon compte en banque | enlever un compte bancaire | mauvais compte bancaire ajouté",
  "classer-la-banque-toute-seule":
    "règles toutes faites pour la banque | ajouter les règles courantes | ajouter une règle automatique pour l'urssaf en banque | retirer une règle automatique de banque | ranger les lignes de la banque toutes seules | classer automatiquement les opérations | les prélèvements ne sont pas dans la bonne catégorie | catégoriser le relevé",
  "ajouter-une-societe":
    "créer une nouvelle société dans mon compte | j'ai ouvert une deuxième société | j'ai créé une deuxième boîte | monter une autre boîte | ajouter une autre entreprise | mon nouveau restaurant est dans une autre société | créer une sarl dans altair",
  "noter-qui-detient-une-societe":
    "enregistrer une participation dans une autre société | ma holding possède mon restaurant | déclarer une holding | noter une filiale | ma société détient des parts d'une autre",
  "supprimer-une-societe":
    "supprimer une société | effacer une société créée par erreur | la société n'existe plus | j'ai vendu ma société | une boîte qui n'existe plus dans altair",
  "refuser-un-devis-de-reparation":
    "refuser un devis de réparation | le devis du réparateur est trop cher | je refuse de payer ce prix pour réparer | dire non au réparateur | valider le devis du frigoriste | donner mon accord pour une réparation | devis à valider",
  "dire-toujours-en-panne":
    "le four est toujours en panne | la réparation n'a pas tenu | c'est marqué réparé mais ça ne marche pas | le frigo est encore en panne après la réparation | rouvrir une panne",
  "annuler-une-intervention":
    "annuler une intervention de maintenance | intervention saisie par erreur | je me suis trompé dans le montant de la réparation | supprimer une réparation notée",
  "corriger-une-livraison-controlee":
    "corriger un contrôle de réception déjà enregistré | je me suis trompé de température à la livraison | j'ai tapé une mauvaise température à la réception | mauvais degré noté à la livraison | j'ai mal noté la température d'une livraison | changer une réception enregistrée | erreur dans le contrôle de livraison | modifier une réception",
  "retirer-une-contestation":
    "retirer la contestation d'une facture | contester une facture fournisseur | la facture ne correspond pas à la livraison | je ne suis plus en désaccord avec la facture | annuler un litige",
  "prevoir-un-evenement":
    "organiser une soirée | la terrasse ouvre en avril | soirée match | il pleut on n'a personne | ajouter un événement dans les prévisions | il y a un match la semaine prochaine | il y a un marathon dimanche | course à pied devant le restaurant | manifestation dans la rue | il y aura des travaux devant le restaurant | un concert à côté du restaurant | un salon va amener du monde | la rue sera fermée",
  "retirer-une-charge":
    "le loyer apparaît deux fois | une charge est comptée deux fois | supprimer une charge saisie par erreur | j'ai mis deux fois le loyer | l'électricité est comptée en double ce mois ci | enlever une charge en double | charge en trop",
  "supprimer-un-comptage-en-cours":
    "supprimer un inventaire en brouillon | j'ai commencé un inventaire par erreur | recommencer l'inventaire à zéro | effacer un comptage | deux inventaires ouverts",
  "annuler-un-transfert":
    "annuler un transfert de stock entre restaurants | je me suis trompé de quantité dans le transfert | transfert fait par erreur",
  "retirer-une-actualite-de-google":
    "retirer une actualité de google | enlever une offre de ma fiche google | supprimer un post google | l'offre est finie mais encore sur google | une ancienne annonce est toujours affichée",
  "arreter-une-reponse-a-un-avis":
    "annuler la publication d'une réponse à un avis | empêcher une réponse de partir | la réponse automatique ne me plaît pas | arrêter une réponse prévue",
  "annuler-un-versement-dacompte":
    "annuler le versement d'un acompte | j'ai marqué un acompte versé par erreur | acompte noté payé mais pas payé",
  "annuler-un-depot-de-bulletins":
    "annuler le dépôt d'un bulletin de paie | j'ai envoyé le mauvais pdf de paie | j'ai déposé les bulletins du mauvais mois | bulletins déposés deux fois",
  "supprimer-un-produit-des-prix":
    "supprimer un produit de la mercuriale | supprimer une offre fournisseur sur un produit | le fournisseur ne vend plus ce produit | ce grossiste n'a plus cet article | enlever une ligne de prix | un produit est en double chez mon fournisseur",
  "noter-le-resultat-du-laboratoire":
    "enregistrer un résultat d'analyse de laboratoire | le labo a envoyé ses résultats | les analyses sont revenues | les analyses sont arrivées | résultats du labo reçus | le rapport d'analyse est arrivé",
  "regler-les-methodes-de-refroidissement":
    "ajouter une méthode de refroidissement | j'ai acheté une cellule de refroidissement | on refroidit dans un bain glacé",
  "arreter-les-envois-depuis-votre-boite":
    "délier la boite mail qui envoie | envoyer un e-mail de test | ne plus utiliser mon gmail pour envoyer | vérifier que mes mails partent bien",
  "verifier-le-journal":
    "vérifier que le journal n'a pas été modifié | quelqu'un a pu effacer des traces | prouver que rien n'a été trafiqué | contrôler le journal",
};

/** Phrases d'un guide. */
export const phrasesOf = (slug: string): string[] => PHRASES[slug]?.split(" | ") ?? [];
/** Pour le test : chaque clé doit être un guide qui existe. */
export const PHRASE_SLUGS = Object.keys(PHRASES);

/** Hors sujet : ce qu'un restaurateur peut taper par erreur. Si la question ressemble plus à cela, aucun guide n'est donné. */
export const OFF_TOPIC: readonly string[][] = [
  "recette du bœuf bourguignon | comment faire une mayonnaise | comment réussir un soufflé | recette de la pâte à crêpes | comment cuire un œuf mollet | temps de cuisson du gigot | recette de grand-mère | comment monter des blancs en neige | cuire des pâtes al dente | remplacer les œufs dans un gâteau | recette de la sauce béarnaise | quel vin avec le fromage | prix d'une moto | acheter un meuble | canapé pas cher | soigner un rhume | mal de gorge | mal de dos | quel médicament prendre",
  "est-ce qu'il va pleuvoir demain | météo de la semaine | il fait beau aujourd'hui | température dehors | va-t-il neiger | quel temps pour ce week-end | prévisions météo | soleil et nuages | orage ce soir | tempête | lever du soleil | étoiles dans le ciel | planète mars | tremblement de terre | arc-en-ciel",
  "score du match de football | résultat du match | classement de la ligue des champions | qui a gagné la coupe du monde | regarder le tour de france | salle de sport | match de rugby | jeux olympiques | tennis | basket | natation | course à pied | marathon | ski | randonnée | formule 1 | boxe | équipe de france | équipe de foot préférée | entraînement sportif | piscine municipale",
  "billet de train | billet d'avion | réserver un hôtel | chambre d'hôtel pour les vacances | aller à la gare | horaire du bus | trajet en voiture | itinéraire | location de voiture | louer un vélo | agence de voyage | visiter un musée | camping | croisière | visa de tourisme | vol pour le maroc | avion pour l'espagne | week-end à londres | voyage en italie | plage | visiter une ville | train pour marseille | métro ligne 4 | taxi | covoiturage | péage d'autoroute | embouteillages | valise | ambassade | auberge de jeunesse",
  "raconte une blague | histoire drôle | quel film voir au cinéma | série à regarder | programme de la télévision | écouter de la chanson | paroles d'une chanson | jouer de la guitare | apprendre le piano | jeu vidéo | horoscope du jour | lire un livre | roman | concert de rock | film d'action | acteur célèbre | chanteur | album de musique | théâtre | exposition de peinture | billet pour un concert | youtube | console de jeux | mots croisés | signe astrologique | interprétation des rêves | dessin animé | karaoké",
  "capitale d'un pays | qui a inventé | en quelle année est né | combien d'habitants en chine | plus haute montagne du monde | histoire de france | président de la république | résultat des élections | actualité politique | guerre | informations du journal | définition d'un mot du dictionnaire | sens de la vie | qui est le roi | quelle est la distance de la lune | ministre | roi d'angleterre | seconde guerre mondiale | homme célèbre | géographie | océan | fleuve | désert | population d'une ville | animal le plus rapide | dinosaures | révolution française | drapeau d'un pays | quelle heure est-il à l'étranger | combien de kilomètres | décalage horaire | vacances scolaires",
  "combien font sept fois huit | calculer une racine carrée | exercice de maths | devoirs de mon fils | convertir des dollars en euros | théorème | leçon de grammaire | dissertation de philosophie | géométrie | fraction | exercice de physique | chimie | réviser un examen | réviser mes cours | orthographe | conjugaison | rédaction | université | professeur particulier | multiplier deux nombres",
  "traduire une phrase en japonais | dire bonjour en chinois | apprendre l'espagnol | cours d'allemand | traduction en anglais d'une chanson | parler italien | alphabet russe | apprendre l'arabe | langue des signes",
  "cours du bitcoin | acheter des actions en bourse | jouer au loto | numéros gagnants du loto | gagner au casino | impôt sur le revenu | placer mon épargne | crédit immobilier pour ma maison | cryptomonnaie | dividendes | assurance vie | livret a | pari sportif | loterie | héritage | testament | impôts personnels | emprunt pour ma maison | taux immobilier",
  "louer un appartement | acheter une maison | déménager mes meubles | repeindre ma chambre | monter une armoire | planter des fleurs dans le jardin | tondre la pelouse | arroser les plantes | tricoter un pull | coudre un bouton | laver mon linge | potager | gazon | piscine | rideaux | papier peint | cheminée | colocation | agence immobilière | voisin bruyant | ménage chez moi | lessive | repassage | couture | broderie | bricolage",
  "acheter une voiture d'occasion | changer un pneu | réparer mon vélo | carte grise | permis de conduire | contrôle technique auto | faire le plein d'essence | vidange de la voiture | trottinette | moto | trouver un parking | scooter | batterie de voiture | garage automobile | assurance auto | amende de stationnement | code de la route | points de permis | essence | voiture électrique | accident de voiture | mécanicien auto",
  "comment maigrir | perdre du poids | régime | mal à la tête | mal au dos | mal de dents | dormir mieux | trouver un dentiste | médecin de garde | pharmacie ouverte | arrêter de fumer | prendre des vitamines | musculation | yoga | grossesse symptômes | calories d'un fruit | mal aux articulations | rhumatisme | tension artérielle | médicament | ordonnance | hôpital | psychologue | kinésithérapeute | opticien | lunettes | abdominaux | méditation | cheveux | peau sèche | vernis | acné",
  "idée de cadeau d'anniversaire | cadeau pour ma mère | fête des mères | inscrire mon enfant à l'école | crèche pour bébé | se marier | divorcer | rencontrer l'amour | écrire une lettre d'amour | prénom de bébé | mon chat est malade | vétérinaire pour mon chien | adopter un animal | poème | rupture amoureuse | baby-sitter | collège de mon fils | jouets | poussette | ma grand-mère | mariage de ma sœur | robe de mariée | site de rencontre | mon petit ami | poisson rouge | cheval | hamster | nom pour un chien | déguisement",
  "renouveler mon passeport | refaire ma carte d'identité | carte d'électeur | allocations familiales | aide au logement | retraite personnelle | carte de bibliothèque | nationalité française | acte de naissance | casier judiciaire | allocation chômage pour moi | bourse d'étudiant",
  "acheter un ordinateur | acheter des chaussures | acheter un téléphone neuf | commander des vêtements | acheter un canapé | parfum | bijou | soldes | coiffeur | tatouage | manucure | télévision | jeux de société | montre | sac à main | baskets | prix d'un téléphone neuf | nœud papillon | manteau | robe | livraison de colis amazon | rembourser un vêtement | brocante | vendre des objets d'occasion",
  "réinstaller windows | virus sur mon ordinateur | programmer en python | écrire un programme | réparer mon écran de téléphone | intelligence artificielle | créer une chaîne youtube | changer d'opérateur téléphonique | mon ordinateur personnel est lent | forfait téléphonique | box internet à la maison | logiciel de montage vidéo | photoshop | drone | robot",
  "azerty | script informatique | qui a inventé cet objet | blabla | test test | n'importe quoi | bonjour ça va | comment tu t'appelles | je t'aime | tu es bête | salut | merci beaucoup | au revoir | tu fais quoi | qui es-tu | je m'ennuie | je suis triste | dis quelque chose | hello world | lorem ipsum | fantôme | extraterrestre | licorne",
].map((l) => l.split(" | "));
