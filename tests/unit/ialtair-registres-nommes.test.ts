import { describe, expect, it } from "vitest";
import { registreDemande } from "@/lib/ialtair/registres";
import { nommeDansRegistre } from "@/lib/ialtair/registres-nommes";
import { normaliser } from "@/lib/ialtair/texte";

const lu = (q: string) => nommeDansRegistre(normaliser(q));

describe("IA.LTAIR : ce qu'une question HACCP nomme (C01-412 à 424)", () => {
  it.each([
    ["Quel fournisseur a livré la mozzarella ?", { quoi: "origine", nom: "mozzarella" }],
    ["De quel fournisseur vient le saumon fumé ?", { quoi: "origine", nom: "saumon fume" }],
    ["On a reçu la crème quand ?", { quoi: "origine", nom: "creme" }],
    ["La blanquette a bien refroidi ?", { quoi: "refroidi", nom: "blanquette" }],
    ["Les réceptions de Marée hier", { quoi: "livraisons", nom: "maree", temperature: false }],
    ["Quelle température avait la livraison de Marée ?", { quoi: "livraisons", nom: "maree", temperature: true }],
    ["Le camion de Halles était à combien ?", { quoi: "livraisons", nom: "halles", temperature: true }],
    ["Le saumon est arrivé à quelle heure ?", { quoi: "origine", nom: "saumon" }],
    ["Je peux servir la crème liquide ?", { quoi: "servir", nom: "creme liquide" }],
    ["La mozzarella est encore bonne ?", { quoi: "servir", nom: "mozzarella" }],
    ["Le contrat du labo se termine quand ?", { quoi: "contrat", de: "labo" }],
    ["Le contrat de dératisation expire quand ?", { quoi: "contrat", de: "nuisibles" }],
    ["Lina est formée à l'hygiène ?", { quoi: "formation" }],
    ["Lina a signé les règles d'hygiène ?", { quoi: "signature" }],
    ["Combien de temps a mis la blanquette à refroidir ?", { quoi: "refroidi", nom: "blanquette" }],
    ["Quels lots de saumon j'ai reçus ?", { quoi: "origine", nom: "saumon" }],
    ["Quel est le numéro de certibiocide ?", { quoi: "contrat", de: "nuisibles" }],
    ["Le nettoyage de la trancheuse est fait ?", { quoi: "poste", nom: "trancheuse" }],
  ])("%s", (q, attendu) => {
    expect(lu(q)).toEqual(attendu);
  });
  it.each([
    "Comment nettoyer la hotte ?",
    "La formation hygiène est obligatoire ?",
    "Combien de temps pour refroidir une sauce ?",
    "Quel est le numéro de lot du labo ?",
    "Les livraisons de demain",
    "Combien coûte le contrat nuisibles ?",
  ])("%s : rien de nommé dans un registre", (q) => {
    expect(lu(q)).toBeNull();
  });
  it.each([
    ["Quel est l'écart le plus ancien ?", "ecarts"],
    ["Combien d'écarts ce mois-ci ?", "ecarts"],
    ["Les écarts clos cette semaine", "clos"],
    ["Quels écarts ne sont pas clos ?", "ecarts"],
    ["Les écarts de caisse du mois", null],
    ["Les écarts de caisse réglés", null],
    ["Qu'est-ce qui reste à relever ?", "a_relever"],
    ["Les plats refroidis hier", "refroidissements"],
    ["Dernière vérification des thermomètres ?", "thermometres"],
    ["Le PMS date de quand ?", "pms"],
    ["Quels lots expirent demain ?", "entames"],
    ["Des malades signalés ?", "malades"],
    ["Quel frigo a eu le plus de relevés hors limites ?", "releves"],
    ["La vitrine a dépassé 4 degrés cette semaine ?", null],
    ["Quels écarts de température de caisse ?", null],
    ["Combien d'étiquettes ce mois-ci ?", "etiquettes"],
    ["Combien de salariés malades cette semaine ?", null],
    ["Le bilan du mois", null],
    ["Le bilan HACCP du mois", "bilan"],
    ["Je ne reçois plus le résumé HACCP du lundi", null],
    ["Combien de contrôles URSSAF cette année ?", null],
    ["Quels plats témoins on a gardés ?", "temoins"],
    ["Les plats témoins sont obligatoires ?", null],
    ["On a oublié des relevés la semaine dernière ?", "oublis"],
    ["Quels jours on a oublié de pointer ?", null],
    ["Quels jours je manque de personnel ?", null],
    ["Quels jours on n'a pas fait le nettoyage ?", "oublis"],
    ["Quels écarts entre la commande et la livraison ?", null],
  ])("%s : %s", (q, attendu) => {
    expect(registreDemande(normaliser(q))).toBe(attendu);
  });
});
