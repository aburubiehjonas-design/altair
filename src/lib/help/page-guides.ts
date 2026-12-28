/**
 * Guides choisis à la main pour « Aide sur cette page », dans l'ordre d'utilité (tour 35). À remplir quand la règle
 * générale (`href`, `pages`, puis la page au-dessus) propose les mauvais gestes ou les met dans le mauvais ordre : une
 * page de détail, une vue d'ensemble. Un guide que la personne n'a pas le droit d'ouvrir est sauté ; s'il n'en reste
 * aucun, la règle générale reprend.
 */
export const PAGE_GUIDES: Record<string, readonly string[]> = {
  "/achats/catalogue": [
    "passer-une-commande",
    "donner-un-prix-a-un-produit",
    "comparer-les-prix",
    "programmer-une-commande-habituelle",
  ],
  "/achats/mercuriales": [
    "comparer-les-prix",
    "importer-une-mercuriale",
    "mettre-la-tva-des-produits",
    "masquer-un-produit-dun-fournisseur",
    "supprimer-les-prix-dun-fournisseur",
  ],
  "/banque/comptes": ["classer-la-banque-toute-seule", "importer-un-releve-de-banque", "supprimer-un-compte-bancaire"],
  "/banque/releves": ["importer-un-releve-de-banque", "suivre-la-tresorerie"],
  "/banque/operations/[id]": [
    "rapprocher-une-facture-de-la-banque",
    "ranger-une-operation-et-les-suivantes",
    "classer-la-banque-toute-seule",
  ],
  "/finance/charges": ["ajouter-une-charge-fixe", "retirer-une-charge", "arreter-une-charge-fixe"],
  "/finance/resultat": [
    "savoir-si-je-gagne-de-largent",
    "completer-une-donnee-manquante",
    "trouver-les-livraisons-sans-facture",
  ],
  "/finance/comptable/ecritures": ["telecharger-le-fec", "comparer-avec-le-comptable"],
  "/fournisseurs/[id]": [
    "changer-la-fiche-dun-fournisseur",
    "passer-une-commande",
    "ecrire-son-numero-client",
    "voir-ses-depenses-par-fournisseur",
    "archiver-un-fournisseur",
  ],
  "/fournisseurs/[id]/tarifs": ["importer-une-mercuriale", "comparer-les-prix", "donner-un-prix-a-un-produit"],
  "/equipe/employeur": [
    "remplir-les-mentions-employeur",
    "changer-la-signature-du-gerant",
    "envoyer-la-dpae",
    "faire-signer-un-contrat",
  ],
  "/maintenance/pannes/[id]": [
    "suivre-une-panne",
    "corriger-un-signalement-de-panne",
    "rouvrir-une-panne",
    "signaler-une-panne",
  ],
  "/xiaohongshu/publier/[id]": ["envoyer-sa-publication-xiaohongshu", "relier-xiaohongshu", "preparer-xiaohongshu"],
  "/stocks/transferts/[id]": ["annuler-un-transfert", "transferer-un-produit"],
  "/haccp/checklists/resultats/[id]": ["annuler-une-liste-de-controle-remplie", "remplir-une-liste-de-controle"],
  "/achats/commandes-groupees/[id]": ["commander-pour-plusieurs-restaurants", "annuler-une-commande-groupee"],
  "/administratif/postes/[id]": ["creer-les-fiches-de-poste", "retirer-une-fiche-de-poste"],
  "/haccp/archives": ["preparer-un-controle-dhygiene"],
  "/haccp/receptions": [
    "controler-une-livraison",
    "corriger-une-livraison-controlee",
    "annuler-un-controle-de-livraison",
  ],
  "/haccp/temperatures": ["relever-les-temperatures", "annuler-un-releve-faux"],
  "/marketing": ["envoyer-une-newsletter", "savoir-si-un-email-est-parti", "renvoyer-une-newsletter-pas-partie"],
  "/menus/[id]/fabrication": ["suivre-une-fiche-de-fabrication", "preparer-la-mise-en-place"],
  "/pointeuse/paie": ["envoyer-la-paie-a-la-comptable", "corriger-un-pointage", "noter-une-saisie-sur-salaire"],
  "/reputation/fiche": [
    "changer-ses-horaires-google",
    "obtenir-plus-davis",
    "repondre-a-un-avis",
    "relier-google-et-les-reseaux",
  ],
  "/stocks/transferts": ["transferer-un-produit", "annuler-un-transfert"],
  "/administratif/pannes": [
    "suivre-une-panne",
    "signaler-une-panne",
    "prevoir-lentretien-dun-equipement",
    "appeler-le-depanneur",
    "rouvrir-une-panne",
  ],
  "/achats/accueil": [
    "passer-une-commande",
    "recevoir-une-livraison",
    "verifier-que-la-commande-est-partie",
    "voir-les-factures-a-payer",
    "faire-un-inventaire",
  ],
  "/achats/commandes": [
    "passer-une-commande",
    "verifier-que-la-commande-est-partie",
    "recevoir-une-livraison",
    "annuler-une-commande",
    "programmer-une-commande-habituelle",
  ],
  "/achats/commandes/[id]": [
    "recevoir-une-livraison",
    "verifier-que-la-commande-est-partie",
    "changer-le-jour-dune-livraison",
    "annuler-une-commande",
    "demander-un-avoir",
  ],
  "/achats/commandes/[id]/bon": ["verifier-que-la-commande-est-partie", "recevoir-une-livraison"],
  "/achats/commandes/nouvelle": [
    "passer-une-commande",
    "programmer-une-commande-habituelle",
    "verifier-que-la-commande-est-partie",
  ],
  "/achats/commandes/recurrentes": ["programmer-une-commande-habituelle"],
  "/achats/commandes/recurrentes/[id]": ["programmer-une-commande-habituelle", "annuler-une-commande"],
  "/achats/factures": [
    "voir-les-factures-a-payer",
    "retrouver-une-facture",
    "saisir-une-facture-a-la-main",
    "demander-un-avoir",
  ],
  "/achats/factures/[id]": [
    "voir-les-factures-a-payer",
    "demander-un-avoir",
    "mettre-a-jour-les-prix-avec-les-factures",
  ],
  "/achats/prix/[id]": ["comparer-les-prix", "voir-les-hausses-de-prix", "negocier-un-prix"],
  "/administratif/pannes/[id]": [
    "prevoir-lentretien-dun-equipement",
    "noter-un-rendez-vous-dentretien",
    "signaler-une-panne",
    "annuler-une-intervention",
    "retirer-un-equipement",
  ],
  "/administration": [
    "inviter-un-collegue",
    "changer-la-fiche-du-restaurant",
    "ajouter-un-restaurant",
    "changer-la-signature-du-gerant",
    "supprimer-un-restaurant",
  ],
  "/administration/etablissements/[id]/supprimer": ["supprimer-un-restaurant", "telecharger-ses-donnees"],
  "/administration/modules": ["afficher-ou-masquer-un-module", "trouver-une-page"],
  "/administration/journal": ["savoir-qui-a-fait-un-changement", "telecharger-ses-donnees"],
  "/administration/membres/[id]": ["changer-les-acces-dun-collegue", "retirer-un-acces", "renvoyer-une-invitation"],
  "/administration/societes/[id]/supprimer": [
    "supprimer-une-societe",
    "supprimer-un-restaurant",
    "telecharger-ses-donnees",
  ],
  "/banque/mouvements": ["rapprocher-une-facture-de-la-banque", "suivre-la-tresorerie"],
  "/banque/mouvements/[id]": ["rapprocher-une-facture-de-la-banque", "suivre-la-tresorerie"],
  "/equipe": [
    "ajouter-un-salarie",
    "donner-un-acces-a-un-salarie",
    "faire-signer-un-contrat",
    "faire-un-avenant",
    "enregistrer-un-depart",
  ],
  "/equipe/[id]": [
    "faire-signer-un-contrat",
    "retrouver-un-document-dun-salarie",
    "changer-les-infos-dun-salarie",
    "faire-un-avenant",
    "enregistrer-un-depart",
  ],
  "/equipe/conges": ["corriger-un-solde-de-conges", "convertir-les-heures-sup-en-repos", "repondre-a-une-absence"],
  "/equipe/conges/[id]": ["corriger-un-solde-de-conges", "convertir-les-heures-sup-en-repos", "repondre-a-une-absence"],
  "/equipe/demandes": ["repondre-a-une-absence", "poser-une-absence"],
  "/equipe/emails": ["savoir-si-un-email-est-parti", "envoyer-les-emails-depuis-votre-adresse"],
  "/equipe/importer": ["importer-son-equipe", "ajouter-un-salarie"],
  "/equipe/nouveau": ["ajouter-un-salarie", "envoyer-la-dpae", "donner-un-acces-a-un-salarie", "importer-son-equipe"],
  "/finance/factures": [
    "voir-les-factures-a-payer",
    "deposer-une-facture",
    "retrouver-une-facture",
    "relier-pennylane",
  ],
  "/finance/factures/[id]": [
    "voir-les-factures-a-payer",
    "corriger-le-classement-des-factures",
    "retrouver-une-facture",
  ],
  "/haccp": [
    "relever-les-temperatures",
    "controler-une-livraison",
    "cocher-le-nettoyage",
    "imprimer-une-etiquette-dlc",
    "travailler-sans-wifi",
  ],
  "/instagram": [
    "publier-sur-instagram",
    "valider-une-publication",
    "relancer-une-publication",
    "relier-google-et-les-reseaux",
  ],
  "/marketing-aujourdhui": [
    "repondre-a-un-avis",
    "publier-sur-instagram",
    "trouver-quoi-publier",
    "recevoir-le-rapport-marketing",
    "relier-google-et-les-reseaux",
  ],
  "/menus": [
    "creer-une-fiche-technique",
    "trouver-son-prix-de-vente",
    "montrer-les-allergenes",
    "relier-les-ventes-aux-fiches",
    "suivre-une-fiche-de-fabrication",
  ],
  "/mon-planning/compte": [
    "changer-mon-mot-de-passe",
    "changer-mon-identifiant",
    "changer-ma-photo-de-profil",
    "me-deconnecter",
    "supprimer-mon-compte",
  ],
  "/mon-planning/compte/appareils": ["deconnecter-mon-telephone-perdu", "me-deconnecter", "changer-mon-mot-de-passe"],
  "/mon-planning/documents": [
    "trouver-ma-fiche-de-paie",
    "envoyer-mon-arret-maladie",
    "signer-un-document",
    "envoyer-un-papier-a-mon-responsable",
    "faire-mon-attestation-employeur",
  ],
  "/mon-planning/documents/signer/[id]": ["signer-un-document", "signer-avec-un-code-recu-par-e-mail"],
  "/maintenance/panne": ["signaler-une-panne", "suivre-une-panne"],
  "/pointeuse": ["corriger-un-pointage", "installer-la-pointeuse", "accepter-les-pointages-hors-ligne"],
  "/reputation/actualites": ["publier-une-actualite-google", "ajouter-des-photos"],
  "/reputation/actualites/[id]": [
    "corriger-une-actualite-avant-envoi",
    "retirer-une-actualite-de-google",
    "publier-une-actualite-google",
  ],
  "/reseaux-sociaux/[id]": ["publier-sur-instagram", "valider-une-publication", "relancer-une-publication"],
  "/rh": [
    "envoyer-la-paie-a-la-comptable",
    "repondre-a-une-absence",
    "traiter-un-acompte",
    "distribuer-les-bulletins",
    "suivre-un-titre-de-sejour",
  ],
  "/rh/presence": ["voir-la-feuille-de-presence", "corriger-un-pointage", "faire-signer-le-planning"],
  "/rh/masse-salariale": [
    "voir-le-cout-de-lequipe",
    "fixer-les-objectifs-du-planning",
    "saisir-une-prime",
    "comparer-les-salaires-aux-ventes",
  ],
  "/stocks": [
    "faire-un-inventaire",
    "comprendre-un-stock-qui-ne-bouge-pas",
    "declarer-une-perte",
    "regler-les-seuils-de-stock",
    "retirer-un-produit",
  ],
  "/stocks/ecarts": ["comprendre-un-ecart-de-stock", "faire-un-inventaire", "relier-les-ventes-aux-fiches"],
  "/stocks/ratio-matiere": ["comparer-deux-inventaires", "comprendre-un-ecart-de-stock", "faire-un-inventaire"],
  "/stocks/produits": [
    "creer-un-produit",
    "retirer-un-produit",
    "compter-un-produit-en-litres",
    "comprendre-un-stock-qui-ne-bouge-pas",
  ],
  "/stocks/produits/[id]": [
    "reverifier-les-allergenes-dun-produit",
    "compter-un-produit-en-litres",
    "retirer-un-produit",
    "comprendre-un-stock-qui-ne-bouge-pas",
    "regler-les-seuils-de-stock",
  ],
};

/**
 * « /menus/* » : les pages en dessous de /menus, mais pas /menus. « /equipe/[id] » : la fiche seulement (un morceau
 * d'adresse avec un chiffre), jamais une page fixe comme « /equipe/employeur ».
 */
export function pageMatches(pattern: string, path: string): boolean {
  if (pattern.endsWith("/*")) return path.startsWith(pattern.slice(0, -1));
  const parts = pattern.split("/"),
    got = path.split("/");
  return parts.length === got.length && parts.every((x, i) => (x === "[id]" ? /\d/.test(got[i]!) : x === got[i]));
}

/** Guides choisis pour cette adresse (sans paramètres), ou aucun. */
export const chosenFor = (page: string): readonly string[] =>
  Object.entries(PAGE_GUIDES).find(([k]) => pageMatches(k, page))?.[1] ?? [];
