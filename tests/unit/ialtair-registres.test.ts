import { describe, expect, it } from "vitest";
import { lotCherche, produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
import { normaliser } from "@/lib/ialtair/texte";

const lu = (q: string) => registreDemande(normaliser(q));

describe("IA.LTAIR : questions sur un registre HACCP (tour 132)", () => {
  it.each([
    ["Combien d'écarts sont ouverts ?", "ecarts"],
    ["Quelles actions correctives restent à traiter ?", "ecarts"],
    ["Quels produits périment aujourd'hui ?", "entames"],
    ["Quelles préparations sont à jeter ?", "entames"],
    ["Quels refroidissements sont en cours ?", "refroidissements"],
    ["Quelles livraisons ont été refusées ?", "refusees"],
    ["Le nettoyage est-il fait ?", "nettoyage"],
    ["Quels nettoyages restent à faire ?", "nettoyage"],
    ["montre-moi les relevés d'hier", "releves"],
    ["les relevés de température de lundi", "releves"],
    // Tour 135 : les mêmes demandes, dites comme en cuisine.
    ["Quels produits je dois jeter ?", "entames"],
    ["Quoi jeter ce soir ?", "entames"],
    ["Qu'est-ce qui périme demain ?", "entames"],
    ["Y a des trucs périmés dans la chambre froide ?", "entames"],
    ["Quel fournisseur a livré non conforme ?", "refusees"],
    ["Quels écarts doivent être validés ?", "ecarts"],
    ["Quelles réceptions hier ?", "receptions"],
    ["Qu'est-ce qu'on a nettoyé hier ?", "nettoyes"],
    ["Le nettoyage de lundi a été fait ?", "nettoyes"],
    ["Résultat de la dernière analyse labo", "analyses"],
    ["Quand est la prochaine analyse ?", "analyses"],
    ["Mes thermomètres sont étalonnés ?", "thermometres"],
    ["Quand vérifier les thermomètres ?", "thermometres"],
    ["La checklist d'ouverture est faite ?", "listes"],
    ["Qu'est-ce qui décongèle ?", "decongelations"],
    ["Décongélations en cours", "decongelations"],
    ["Combien d'étiquettes imprimées aujourd'hui ?", "etiquettes"],
    // C01-405 à 407.
    ["Résultats des analyses de novembre", "analyses"],
    ["Qui est formé à l'hygiène ?", "personnel"],
    ["La formation hygiène de l'équipe est à jour ?", "personnel"],
    ["Qui n'a pas signé les règles d'hygiène ?", "personnel"],
    ["Les sondes marchent ?", "sondes"],
    ["Suis-je prêt pour un contrôle sanitaire ?", "pret"],
    ["Quel est mon score HACCP ?", "pret"],
    ["Le PMS est validé ?", "pms"],
    ["Mon plan de maîtrise sanitaire est à jour ?", "pms"],
    ["Quel thermomètre est faux ?", "thermometres"],
  ])("%s", (q, attendu) => expect(lu(q)).toBe(attendu));

  it.each([
    "Quels sont les écarts de caisse ?",
    "Que faire si une livraison est refusée ?",
    "Comment faire un refroidissement ?",
    "Combien de temps dure un refroidissement ?",
    "Puis-je servir un produit périmé ?",
    "Quand a été fait le dernier nettoyage de la hotte ?",
    "Qui a fait le nettoyage ?",
    "Les relevés bancaires de novembre",
    "Quels relevés manquent hier ?",
    "Quelle température dans le frigo hier ?",
    "Quels produits se vendent le mieux ?",
    "C'est quoi une action corrective ?",
    "Comment noter une réception ?",
    "La réception d'un colis",
    "Résultat des analyses de ventes",
    "Résultat des analyses de ventes de novembre",
    "La formation hygiène est obligatoire ?",
    "Qui doit être formé à l'hygiène ?",
    "Combien coûte une formation hygiène ?",
    "La sonde ne marche plus",
    "Est-ce que je dois avoir un PMS ?",
    "Suis-je prêt pour un contrôle Urssaf ?",
    "C'est quoi une visite blanche ?",
    "Analyse de la marge",
    "Que doit contenir une checklist d'ouverture ? comment faire",
    "Les étiquettes allergènes sont obligatoires ?",
    "Comment étalonner un thermomètre ?",
    "Comment décongeler un produit ?",
  ])("laisse aux autres sujets : %s", (q) => expect(lu(q)).toBeNull());
});

describe("IA.LTAIR : l'étiquette d'un produit nommé (tour 135)", () => {
  it.each([
    ["C'est quand la DLC de la crème ?", { nom: "creme", quoi: "date" }],
    ["La crème a été ouverte quand ?", { nom: "creme", quoi: "ouvert" }],
    ["C'est quoi le numéro de lot du saumon ?", { nom: "saumon", quoi: "lot" }],
  ])("%s", (q, attendu) => expect(produitEtiquete(normaliser(q))).toEqual(attendu));
  it.each(["La date limite de la TVA", "Quand est ouvert le contrat ?", "Quelle température pour la crème ?"])(
    "pas une étiquette : %s",
    (q) => expect(produitEtiquete(normaliser(q))).toBeNull(),
  );
});

describe("IA.LTAIR : un numéro de lot cherché (C01-411)", () => {
  const cherche = (q: string) => lotCherche(q, normaliser(q));
  it.each([
    ["Où est le lot L-T33 ?", "L-T33"],
    ["Retrouve le lot n° 24B/118", "24B/118"],
    ["traçabilité du lot 123", "123"],
  ])("%s", (q, attendu) => expect(cherche(q)).toBe(attendu));
  it.each(["Le lot L-T33 est rappelé, que faire ?", "Où sont mes lots ?", "Comment tracer un lot ?"])(
    "pas une recherche : %s",
    (q) => expect(cherche(q)).toBeNull(),
  );
  it("un lot servi, et le fournisseur le plus refusé d'un mois (C01-467, C01-472)", () => {
    const q = "On a servi le lot L-T33 ?";
    expect(lotCherche(q, normaliser(q))).toBe("L-T33");
    expect(registreDemande(normaliser("Quel fournisseur a le plus de refus ce mois-ci ?"))).toBe("refusees");
  });
  it("les étiquettes à identifier ou sans lot (C01-478)", () => {
    for (const q of ["Combien d'étiquettes à identifier ?", "Quelles étiquettes n'ont pas de lot ?"])
      expect(registreDemande(normaliser(q)), q).toBe("a_identifier");
  });
});

describe("IA.LTAIR : les écarts d'un jour précis (tour 136, C01-520)", () => {
  it.each(["les écarts d'avant-hier", "combien d'écarts avant-hier", "combien d'écarts le 26 décembre"])("%s", (q) =>
    expect(registreDemande(normaliser(q))).toBe("ecarts"),
  );
});
