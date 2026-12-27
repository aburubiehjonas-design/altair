import { describe, expect, it } from "vitest";
import { produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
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
