import { describe, expect, it } from "vitest";
import { SALARIE_ANSWERS, SALARIE_GUIDES, guidesFor, searchHelp } from "@/lib/help";

/** Tour 5 de l'audit 360° (chantier 17) : questions tapées vite, sans accent, comme en plein service. */
const QUESTIONS: Record<string, string[]> = {
  "comparer-les-salaires-aux-ventes": ["salaires sur ventes"],
  "preparer-son-bilan": ["bilan de l'année"],
  "telecharger-le-fec": ["FEC", "grand livre"],
  "corriger-le-classement-des-factures": ["facture mal rangée"],
  "prevenir-un-fournisseur-paye": ["prevenir un fournisseur qu'il est payé"],
  "surveiller-son-budget-publicite": ["budget pub"],
  "trouver-quoi-publier": ["quoi poster"],
  "lire-ses-statistiques-instagram": ["statistiques instagram", "combien d'abonnés"],
  "ranger-les-ventes-par-famille": ["ventes par famille"],
  "reperer-le-stock-qui-dort": ["stock qui dort", "trop de stock"],
  "ajouter-les-photos-des-produits": ["photos des produits"],
  "saisir-une-facture-a-la-main": ["recopier une facture"],
  "suivre-la-bande-dheures": ["bande d'heures", "heures à recuperer"],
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
  "reprendre-un-ancien-salarie": ["reembaucher", "salarié qui revient"],
  "brancher-une-sonde": ["nouveau jeton sonde"],
  "changer-la-signature-du-gerant": ["changer de gérant", "tampon de la société"],
  "savoir-qui-a-fait-un-changement": ["qui a modifié le planning", "qui a supprimé", "corbeille"],
  "suivre-une-fiche-de-fabrication": ["fiche de fabrication", "peser les ingredients"],
  "comprendre-un-message-derreur": ["erreur technique", "rien ne s'enregistre", "introuvable"],
  "reunir-deux-fiches-client": ["client en double", "fusionner deux clients"],
  "noter-une-saisie-sur-salaire": ["saisie sur salaire", "arreter une saisie sur salaire"],
  "verifier-un-thermometre": ["thermometre faux"],
  "faire-une-visite-blanche": ["visite blanche"],
  "changer-ou-annuler-une-reservation": [
    "annuler une reservation",
    "le client n'est pas venu",
    "un client appelle pour réserver",
  ],
  "fermer-les-reservations-un-jour": ["fermer les reservations", "bloquer les reservations samedi", "salle privatisée"],
  "arreter-une-charge-fixe": ["arreter une charge", "j'ai changé d'assurance"],
  "corriger-un-solde-de-conges": ["les conges ne correspondent pas a la fiche de paie", "corriger le solde de congés"],
  "changer-un-salarie-de-restaurant": ["un salarié change de restaurant", "muter un salarié"],
  "retirer-un-acces": ["retirer l'acces d'une tablette d'un ancien employé", "supprimer un membre"],
  "retrouver-une-facture": ["retrouver une facture par son montant"],
  "trouver-son-prix-de-vente": ["combien vendre mon burger", "prix de vente conseillé"],
  "trouver-une-page": ["ou est la notice", "je suis perdu"],
  "deconnecter-un-appareil-perdu": [
    "j'ai perdu mon telephone",
    "on m'a volé mon iphone",
    "quelqu'un est entré sur mon compte",
    "tablette perdue",
  ],
  "transferer-un-produit": ["preter des tomates a l'autre resto", "envoyer du vin au deuxieme restaurant"],
  "compter-les-commissions": ["commission uber eats", "deliveroo prend combien"],
  "voir-les-ventes-par-serveur": ["qui vend le mieux", "quel serveur vend le plus"],
  "faire-proposer-le-planning": ["planning automatique", "faire le planning tout seul"],
  "enregistrer-des-horaires-types": ["horaires types"],
  "deposer-ses-modeles-de-contrat": ["utiliser mon contrat word"],
  "regler-les-seuils-de-stock": ["etre prevenu quand il y a plus de lait", "alerte stock bas"],
  "creer-un-produit": ["creer un article", "nouveau produit"],
  "repondre-aux-commentaires": ["repondre a un commentaire instagram"],
  "choisir-ses-mots-cles": ["etre premier sur google"],
  "changer-ses-horaires-google": [
    "ferme le 25 decembre google",
    "modifier horaires google noel",
    "changer les horaires sur google",
  ],
  "completer-une-fiche-client": ["retrouver un client", "client regulier"],
  "figer-un-mois": ["clôturer novembre", "bloquer un mois"],
  "noter-un-prelevement-de-laboratoire": ["analyse labo"],
  "controler-lassiette": ["peser les assiettes"],
  "changer-la-fiche-du-restaurant": ["adresse du resto fausse", "mettre mon siret", "changer le nom du restaurant"],
  "traiter-une-action-corrective": [
    "le frigo est trop chaud",
    "frigo 7 degres",
    "le frigo est a 9 degres je fais quoi",
  ],
  "suivre-une-panne": [
    "panne du four",
    "la chambre froide est en panne",
    "le frigo marche plus",
    "le lave vaisselle est cassé",
  ],
  "relever-les-temperatures": ["temperature du congelateur", "j'ai oublié de relever la température ce matin"],
  "imprimer-une-etiquette-dlc": [
    "etiqueter les barquettes",
    "barquette ouverte",
    "imprimante etiquette marche pas",
    "date limite sauce maison",
  ],
  "declarer-une-perte": ["poulet perimé", "jeter des produits", "j'ai cassé des verres"],
  "regler-les-durees-de-conservation": [
    "combien de temps garder un poulet cuit",
    "combien de jours je garde une sauce",
  ],
  "poser-une-absence": [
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
    "periode essai",
    "mon cuisinier demissionne",
    "licencier quelqu'un",
    "fin de contrat",
    "solde de tout compte",
  ],
  "ajouter-un-salarie": [
    "un salarié revient",
    "contrat apprenti",
    "je veux embaucher un plongeur",
    "nouveau serveur commence demain",
    "contrat cdd saisonnier",
    "extra pour samedi",
  ],
  "envoyer-la-paie-a-la-comptable": ["payer les salaires", "virement salaire", "exporter les heures pour le comptable"],
  "indiquer-les-jours-fermes": [
    "je ferme une semaine en aout",
    "jours feries",
    "on est fermé le lundi",
    "vacances du restaurant en aout",
  ],
  "donner-un-acces-a-un-salarie": ["les salariés ne voient pas le planning", "planning pas visible par les employes"],
  "publier-le-planning": ["envoyer le planning par whatsapp"],
  "installer-la-pointeuse": ["badgeuse sur ipad", "code de la pointeuse", "la pointeuse marche pas"],
  "recevoir-une-livraison": ["livraison en retard", "fournisseur livre pas", "il manque des cartons dans la livraison"],
  "demander-un-avoir": ["facture en double", "erreur sur une facture"],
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
  "repondre-a-un-avis": ["tripadvisor", "mauvais avis google", "quelqu'un a mis une etoile", "avoir plus d'etoiles"],
  "prendre-des-reservations-en-ligne": ["liste d'attente", "reservation pour 4"],
  "lancer-une-carte-de-fidelite": ["points fidelite", "carte de fidelite"],
  "envoyer-une-newsletter": ["campagne noel", "faire une promo", "newsletter"],
  "modifier-un-pdf": ["pdf en excel", "mot de passe sur un pdf", "word en pdf", "fusionner deux pdf"],
  "faire-signer-un-contrat": ["signer un document"],
  "ranger-les-papiers-du-restaurant": [
    "photographier un papier de plusieurs pages",
    "autorisation de terrasse",
    "licence iv",
    "reglement interieur",
    "ou est mon kbis",
    "ranger le bail",
  ],
  "preparer-un-controle": ["commission de securite", "pompiers"],
  "tenir-le-registre-de-securite": [
    "trousse de secours perimee",
    "defibrillateur",
    "brulure cuisine",
    "exercice incendie",
  ],
  "faire-le-duerp": ["duerp"],
  "ajouter-une-mutuelle": ["changer de mutuelle", "mutuelle", "mutuelle refusée"],
  "suivre-la-formation-hygiene": ["formation", "formation haccp obligatoire"],
  "telecharger-ses-donnees": [
    "abonnement altair",
    "arreter altair",
    "sauvegarde",
    "rgpd",
    "supprimer mon compte",
    "exporter mes données",
  ],
  "inviter-un-collegue": [
    "ajouter un deuxieme compte",
    "ajouter mon associé",
    "donner acces au comptable",
    "enlever l'acces d'un ancien",
  ],
  "choisir-ses-notifications": [
    "notification sur iphone",
    "son de notification",
    "trop de notifications",
    "je recois pas les notifications",
  ],
  "prevoir-lentretien-dun-equipement": ["ramonage", "annuler une intervention", "la hotte doit être nettoyée"],
  "cocher-le-nettoyage": ["qui a nettoyé hier"],
  "changer-le-plan-de-nettoyage": ["ajouter une tache de menage"],
  "controler-une-livraison": ["le livreur est là", "la viande est arrivée chaude", "refuser une livraison"],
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
  "verifier-les-rappels-de-produits": ["rappel produit lidl"],
  "declarer-une-intoxication": ["un client a vomi", "intoxication alimentaire"],
  "envoyer-la-dpae": ["declarer un salarie urssaf"],
  "corriger-un-pointage": [
    "serveur en retard",
    "il a oublié de pointer",
    "corriger un pointage",
    "combien d'heures a fait karim",
  ],
  "distribuer-les-bulletins": ["envoyer la paie", "fiches de paie des salariés"],
  "faire-le-planning": [
    "copier le planning de la semaine derniere",
    "faire le planing",
    "echanger deux services",
    "mettre un jour de repos",
  ],
  "traiter-un-acompte": ["un salarié veut une avance"],
  "faire-un-avenant": ["augmenter un salarié", "passer quelqu'un a 39h"],
  "suivre-un-titre-de-sejour": ["carte de sejour expirée"],
  "suivre-les-visites-medicales": ["medecine du travail"],
  "preparer-un-controle-urssaf": ["l'inspecteur du travail arrive", "inspecteur du travail"],
  "passer-une-commande": ["passer commande metro", "ma commande est pas partie", "commander des tomates"],
  "programmer-une-commande-habituelle": ["refaire la meme commande chaque lundi"],
  "annuler-une-commande": ["j'ai trop commandé"],
  "comparer-les-prix": ["fournisseur trop cher"],
  "importer-une-mercuriale": ["prix du saumon"],
  "voir-les-factures-a-payer": ["payer un fournisseur", "je dois combien"],
  "faire-un-inventaire": ["compter le stock"],
  "creer-une-fiche-technique": ["combien me coute un plat", "calculer la marge d'un burger"],
  "simuler-un-changement-de-prix": ["changer le prix de la carte"],
  "montrer-les-allergenes": ["menu allergenes", "gluten"],
  "savoir-si-je-gagne-de-largent": ["est ce que je gagne des sous", "bénéfice du mois"],
  "demander-un-chiffre": ["chiffre d'affaire d'hier", "combien j'ai vendu", "chiffre du mois"],
  "ajouter-une-charge-fixe": ["mon loyer", "electricité"],
  "suivre-la-tresorerie": ["l'argent sur le compte en banque"],
  "relier-pennylane": ["relier ma banque"],
  "prevoir-la-tva": ["tva"],
  "relier-la-caisse": ["relier ma caisse"],
  "importer-les-ventes": ["importer z de caisse"],
  "publier-sur-instagram": ["poster une photo sur insta"],
  "repondre-a-un-groupe": ["privatiser la salle", "anniversaire 30 personnes"],
  "imprimer-laffichage-obligatoire": ["affiche licence alcool", "interdit de fumer"],
  "creer-les-fiches-de-poste": ["fiche de poste serveur"],
  "fixer-lobjectif-du-mois": ["objectif du mois"],
  "trouver-un-numero-utile": ["contact supprimé par erreur", "numero du plombier"],
  "faire-une-facture-client": ["faire une facture pour une entreprise"],
  "changer-son-mot-de-passe": ["mot de passe oublié", "j'arrive pas a me connecter"],
  "ajouter-un-restaurant": ["ouvrir un deuxieme restaurant"],
  "demander-de-laide": ["le site est lent", "ca marche pas", "parler a quelqu'un"],
  "bien-demarrer": ["comment ça marche", "par ou commencer"],
  "installer-les-applications": ["installer sur ipad"],
  "travailler-sans-wifi": ["wifi coupé", "pas internet en cuisine", "plus d'internet"],
};

describe("aide : questions tapées en plein service", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each(Object.entries(QUESTIONS).flatMap(([slug, list]) => list.map((q) => [q, slug] as const)))(
    "« %s »",
    (q, slug) => {
      expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug);
    },
  );
  it("une lettre oubliée, inversée ou doublée dans le titre : le guide reste dans les trois premiers", () => {
    const wrong = (w: string, i: number) => [
      w.slice(0, i) + w.slice(i + 1),
      w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2),
      w.slice(0, i) + w[i] + w.slice(i),
    ];
    const lost = manager.flatMap((g) => {
      const words = g.title.split(" ");
      const long = words.reduce((a, b) => (b.length > a.length ? b : a));
      return wrong(long, Math.floor(long.length / 2))
        .map((w) => g.title.replace(long, w))
        .filter((q) => !searchHelp(q, manager, 3).guides.includes(g));
    });
    expect(lost).toEqual([]);
  });
  it("« cmbien je dois » est lu « combien je dois »", () => {
    expect(searchHelp("cmbien je dois", manager).guides[0]?.slug).toBe("voir-les-factures-a-payer");
  });
  it("pas de SMS dans ALTAIR : dit franchement", () => {
    expect(searchHelp("sms aux clients", manager).missing).toMatch(/SMS/);
  });
  it.each([
    ["annuler ma demande d'acompte", "annuler-mon-acompte"],
    ["je me suis trompé de montant acompte", "annuler-mon-acompte"],
    ["mauvaise photo transport", "envoyer-mon-justificatif-de-transport"],
    ["pointer depuis mon telephone", "pointer-avec-mon-telephone"],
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
  ])("salarié : « %s »", (q, slug) => {
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).guides[0]?.slug).toBe(slug);
  });
  it("texte trop petit, harcèlement : une vraie réponse", () => {
    expect(searchHelp("texte trop petit", manager).missing).toMatch(/réglages du téléphone/);
    expect(searchHelp("pause", SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toMatch(/20 minutes/);
    expect(searchHelp("harcelement", SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toMatch(/inspection du travail/);
  });
});
