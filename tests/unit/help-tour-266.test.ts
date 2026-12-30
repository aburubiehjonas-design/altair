import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { JE_PEUX_GERANT, JE_PEUX_SALARIE } from "@/lib/help/je-peux";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 266 : cent questions « je peux… ? », posées avant de faire. */
describe("tour 266 : le salarié demande la permission", () => {
  it.each([
    ["je peux resservir le pain non touché", /ne se ressert pas/],
    ["je peux recongeler de la viande décongelée", /ne se recongèle pas/],
    ["je peux décongeler la viande sur le plan de travail", /Mettez le produit au frigo/],
    ["la dlc est d'hier je peux encore cuire la viande", /on ne cuit pas/],
    ["je peux servir un œuf fêlé", /se jette/],
    ["je peux ranger le poulet cru au dessus de la salade", /se range en bas/],
    ["je peux réchauffer deux fois un plat", /une seule fois/],
    ["je peux nettoyer avec de l'eau chaude et de la javel", /eau froide/],
    ["je peux mettre de la javel sur les légumes", /produit fait pour les légumes/],
    ["je peux porter une bague en cuisine", /alliance lisse/],
    ["je peux porter mes baskets en cuisine", /chaussures fermées/],
    ["un client ivre veut une autre bière", /déjà ivre/],
    ["un enfant veut goûter le vin de ses parents", /avant 18 ans/],
    ["je peux servir de l'alcool à un client qui a 17 ans", /avant 18 ans/],
    ["je peux refuser de faire une heure de plus", /3 jours avant/],
    ["je peux quitter mon poste j'ai peur", /danger grave/],
    ["je peux travailler ailleurs pendant mon arrêt maladie", /^Non : pendant un arrêt/],
    ["j'ai 16 ans je peux avoir deux emplois", /35 heures/],
    ["je peux emporter les restes chez moi", /Demandez d'abord/],
    ["je suis enceinte je peux goûter les plats", /lait cru/],
    ["peur de me tromper dans les doses de produit", /étiquette du bidon/],
  ])("« %s »", (q, texte) => expect(salarie(q)).toMatch(texte));

  it.each(["goûter la sauce qui sent bizarre", "goûter le plat resté dehors", "goûter la sauce avec le doigt"])(
    "jamais « oui » : « %s »",
    (q) => expect(salarie(q)).toMatch(/^(?:Ne|Non)/),
  );
});

describe("tour 266 : le responsable demande ce que la loi permet", () => {
  it.each([
    ["je peux refuser une femme voilée", /discrimination/],
    ["je peux retenir une amende sur le salaire", /interdites/],
    ["je peux faire payer la vaisselle cassée", /interdites/],
    ["je peux faire travailler un salarié en arrêt", /même une heure/],
    ["je peux lire les messages d'un salarié", /vie privée/],
    ["je peux demander un test de grossesse", /ni demander un test/],
    ["je peux demander le casier judiciaire", /En général, non/],
    ["je peux annuler une embauche après la promesse", /vaut un contrat/],
    ["je peux utiliser les œufs de mes poules", /centre d'emballage/],
    ["je peux facturer un no show", /accepté en réservant/],
    ["je peux servir de l'alcool sans nourriture", /licence restaurant/],
    ["je peux embaucher sans période d'essai", /jamais obligatoire/],
  ])("« %s »", (q, texte) => expect(gerant(q)).toMatch(texte));

  it("« sans déclarer » ne reçoit plus « c'est permis »", () =>
    expect(gerant("je peux payer un extra en liquide sans déclarer")).toMatch(/^Ne le faites pas/));
});

describe("tour 266 : les phrases voisines n'en reçoivent pas", () => {
  const nouvelles = new Set([...JE_PEUX_GERANT, ...JE_PEUX_SALARIE].map((a) => a.text));
  it.each([
    "remettre du pain à la table 4",
    "arrêter le frigo de sonner",
    "table avec un enfant et une bouteille de vin",
    "réchauffer encore un peu le plat",
    "montre en détail le planning de la cuisine",
    "envoyer une photo à mon responsable",
    "le client a pris une photo",
    "un client a perdu sa bague en cuisine",
    "goûter le vin avec le client",
    "faire venir un remplaçant pour un salarié en arrêt",
    "un salarié m'a envoyé un message où le lire",
    "le client a cassé une assiette il doit payer",
    "changer la date de livraison d'un produit",
    "acheter des légumes au marché",
    "faire une promesse d'embauche",
    "quitter le travail plus tôt",
  ])("« %s »", (q) => {
    expect(nouvelles.has(gerant(q))).toBe(false);
    expect(nouvelles.has(salarie(q))).toBe(false);
  });
});
