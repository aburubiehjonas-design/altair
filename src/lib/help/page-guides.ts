/**
 * Guides choisis à la main pour « Aide sur cette page », dans l'ordre d'utilité (tour 35). À remplir quand la règle
 * générale (`href`, `pages`, puis la page au-dessus) propose les mauvais gestes ou les met dans le mauvais ordre : une
 * page de détail, une vue d'ensemble. « * » remplace l'identifiant d'une fiche (un morceau d'adresse avec un chiffre), jamais
 * une page fixe : « /equipe/* » ne couvre pas « /equipe/employeur ». Un guide que la personne n'a pas le
 * droit d'ouvrir est sauté ; s'il n'en reste aucun, la règle générale reprend.
 */
export const PAGE_GUIDES: Record<string, readonly string[]> = {
  "/achats/accueil": [
    "passer-une-commande",
    "recevoir-une-livraison",
    "verifier-que-la-commande-est-partie",
    "voir-les-factures-a-payer",
    "faire-un-inventaire",
  ],
  "/achats/commandes/*": [
    "recevoir-une-livraison",
    "verifier-que-la-commande-est-partie",
    "annuler-une-commande",
    "reclamer-un-ecart-au-fournisseur",
    "demander-un-avoir",
  ],
  "/achats/commandes/*/bon": ["verifier-que-la-commande-est-partie", "recevoir-une-livraison"],
  "/achats/commandes/nouvelle": [
    "passer-une-commande",
    "programmer-une-commande-habituelle",
    "verifier-que-la-commande-est-partie",
  ],
  "/achats/commandes/recurrentes": ["programmer-une-commande-habituelle"],
  "/achats/commandes/recurrentes/*": ["programmer-une-commande-habituelle", "annuler-une-commande"],
  "/achats/factures": [
    "voir-les-factures-a-payer",
    "retrouver-une-facture",
    "saisir-une-facture-a-la-main",
    "demander-un-avoir",
  ],
  "/achats/factures/*": ["voir-les-factures-a-payer", "demander-un-avoir", "mettre-a-jour-les-prix-avec-les-factures"],
  "/achats/prix/*": ["comparer-les-prix", "voir-les-hausses-de-prix", "negocier-un-prix"],
  "/administratif/pannes/*": ["suivre-une-panne", "rouvrir-une-panne", "voir-ce-que-coutent-les-reparations"],
  "/administration": [
    "inviter-un-collegue",
    "changer-la-fiche-du-restaurant",
    "ajouter-un-restaurant",
    "changer-la-signature-du-gerant",
    "supprimer-un-restaurant",
  ],
  "/administration/etablissements/*/supprimer": ["supprimer-un-restaurant", "telecharger-ses-donnees"],
  "/administration/journal": ["savoir-qui-a-fait-un-changement", "telecharger-ses-donnees"],
  "/administration/membres/*": ["inviter-un-collegue", "retirer-un-acces", "renvoyer-une-invitation"],
  "/administration/societes/*/supprimer": ["supprimer-un-restaurant", "telecharger-ses-donnees"],
  "/banque/mouvements": ["rapprocher-une-facture-de-la-banque", "suivre-la-tresorerie"],
  "/banque/mouvements/*": ["rapprocher-une-facture-de-la-banque", "suivre-la-tresorerie"],
  "/equipe": [
    "ajouter-un-salarie",
    "donner-un-acces-a-un-salarie",
    "faire-signer-un-contrat",
    "faire-un-avenant",
    "enregistrer-un-depart",
  ],
  "/equipe/*": [
    "faire-signer-un-contrat",
    "faire-un-avenant",
    "donner-un-acces-a-un-salarie",
    "envoyer-la-dpae",
    "enregistrer-un-depart",
  ],
  "/equipe/conges": ["corriger-un-solde-de-conges", "convertir-les-heures-sup-en-repos", "repondre-a-une-absence"],
  "/equipe/conges/*": ["corriger-un-solde-de-conges", "convertir-les-heures-sup-en-repos", "repondre-a-une-absence"],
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
  "/finance/factures/*": ["voir-les-factures-a-payer", "corriger-le-classement-des-factures", "retrouver-une-facture"],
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
  "/mon-planning/compte": ["changer-mon-mot-de-passe", "me-deconnecter", "supprimer-mon-compte"],
  "/mon-planning/compte/appareils": ["me-deconnecter", "changer-mon-mot-de-passe"],
  "/mon-planning/documents": [
    "trouver-ma-fiche-de-paie",
    "envoyer-mon-arret-maladie",
    "signer-un-document",
    "envoyer-un-papier-a-mon-responsable",
    "faire-mon-attestation-employeur",
  ],
  "/mon-planning/documents/signer/*": ["signer-un-document"],
  "/pointeuse": ["corriger-un-pointage", "installer-la-pointeuse", "accepter-les-pointages-hors-ligne"],
  "/reputation/actualites": ["publier-une-actualite-google", "ajouter-des-photos"],
  "/reputation/actualites/*": ["publier-une-actualite-google", "ajouter-des-photos"],
  "/reseaux-sociaux/*": ["publier-sur-instagram", "valider-une-publication", "relancer-une-publication"],
  "/rh": [
    "envoyer-la-paie-a-la-comptable",
    "repondre-a-une-absence",
    "traiter-un-acompte",
    "distribuer-les-bulletins",
    "suivre-un-titre-de-sejour",
  ],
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
  "/stocks/produits": [
    "creer-un-produit",
    "retirer-un-produit",
    "compter-un-produit-en-litres",
    "comprendre-un-stock-qui-ne-bouge-pas",
  ],
  "/stocks/produits/*": [
    "compter-un-produit-en-litres",
    "retirer-un-produit",
    "comprendre-un-stock-qui-ne-bouge-pas",
    "regler-les-seuils-de-stock",
  ],
};

const PATTERNS = Object.entries(PAGE_GUIDES)
  .filter(([page]) => page.includes("*"))
  .map(([page, slugs]) => ({ re: new RegExp(`^${page.replaceAll("*", "[^/]*\\d[^/]*")}$`), slugs }));

/** Guides choisis pour cette adresse (sans paramètres), ou aucun. */
export const chosenFor = (page: string): readonly string[] =>
  (Object.hasOwn(PAGE_GUIDES, page) ? PAGE_GUIDES[page] : PATTERNS.find((p) => p.re.test(page))?.slugs) ?? [];
